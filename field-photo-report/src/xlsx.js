// 撮影位置図と写真台帳を Excel（.xlsx）の部品一式にする。戻り値は { files, warnings }。
import { contentTypes, coreProps, emu, esc, fit, HEAD, NS, PT, rels } from './xml.js';
import { drawingGroup } from './drawingml.js';
import { diagramTitle, infoLines, LEDGER_XLSX, ledgerRows, photoBox } from './ledger.js';
import { textWidth } from './layout.js';

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const XDR = `xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="${NS.a}" xmlns:r="${NS.r}"`;
const S = { title: 1, info: 2, photo: 3, label: 4, text: 5, date: 6, number: 7 };
const ROW_MAX = 409 / PT; // Excel の行の高さの上限（mm）
const CELL_FONT = 10 / PT; // 台帳の文字 10pt

// 標準フォント（ＭＳ Ｐゴシック 11pt）では、数字1文字が 8px。列の幅は文字数で書く。
const colWidth = (mm) => Math.round((((mm * 96) / 25.4 - 5) / 8) * 100) / 100;
const pt = (mm) => Math.round(mm * PT * 100) / 100;

const STYLES = `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy&quot;年&quot;m&quot;月&quot;d&quot;日&quot;"/></numFmts>`
  + `<fonts count="4">${[['11', 0], ['14', 1], ['10', 0], ['10', 1]].map(([sz, b]) => `<font>${b ? '<b/>' : ''}<sz val="${sz}"/><name val="ＭＳ Ｐゴシック"/><family val="3"/><charset val="128"/></font>`).join('')}</fonts>`
  + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF3F4F6"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${['left', 'right', 'top', 'bottom'].map((k) => `<${k} style="thin"><color rgb="FF808080"/></${k}>`).join('')}<diagonal/></border></borders>`
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="8">'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>'
  + '<xf numFmtId="49" fontId="2" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center" shrinkToFit="1"/></xf>'
  + '<xf numFmtId="0" fontId="2" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
  + '<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
  + '<xf numFmtId="49" fontId="2" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>'
  + '<xf numFmtId="164" fontId="2" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>'
  + '<xf numFmtId="0" fontId="3" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>'
  + '</cellXfs><cellStyles count="1"><cellStyle name="標準" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

/** シート名に使えない文字を除き、31文字以内で重ならない名前にする */
export function sheetNames(names) {
  const used = new Set();
  return names.map((raw) => {
    const base = (raw.replace(/[\\/?*[\]:\u0000-\u001f]/g, '_').replace(/^'+|'+$/g, '').trim() || '図面').slice(0, 31);
    let name = base;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base.slice(0, 31 - String(i).length - 2)}(${i})`;
    used.add(name.toLowerCase());
    return name;
  });
}

const str = (ref, text, s) => (text === '' ? `<c r="${ref}" s="${s}"/>` : `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`);
const val = (ref, v, s) => `<c r="${ref}" s="${s}"><v>${v}</v></c>`;
const serial = (iso) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86400000) + 25569;
const anchor = (row, col, x, y, w, h, inner) => `<xdr:oneCellAnchor><xdr:from><xdr:col>${col}</xdr:col><xdr:colOff>${emu(x)}</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>${emu(y)}</xdr:rowOff></xdr:from><xdr:ext cx="${emu(w)}" cy="${emu(h)}"/>${inner}<xdr:clientData/></xdr:oneCellAnchor>`;

/** 折り返したときの行数の見積もり */
const lineCount = (text, mm) => text.split('\n').reduce((a, l) => a + Math.max(1, Math.ceil(textWidth(l, CELL_FONT) / mm)), 0);

function picture(rid, id, name, w, h) {
  return `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${id}" name="${esc(name)}" descr="${esc(name)}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>`;
}

export function buildXlsx({ project, layouts, images, fallback }) {
  const files = {};
  const warnings = [];
  const mediaPath = new Map();
  const sheets = [];
  const [line1, line2] = infoLines(project.info);
  const withDiagram = project.output.target !== 'ledger';
  const withLedger = project.output.target !== 'diagram' && project.photos.length > 0;

  /** シート1枚分の図の部品。画像はブック全体で使い回す。 */
  const drawing = () => {
    const r = rels();
    const ids = new Map();
    let id = 1;
    return {
      nextId: () => (id += 1),
      embed(key, img) {
        if (!mediaPath.has(key)) {
          const p = `media/image${mediaPath.size + 1}.${img.ext}`;
          files[`xl/${p}`] = img.bytes;
          mediaPath.set(key, p);
        }
        if (!ids.has(key)) ids.set(key, r.add('image', `../${mediaPath.get(key)}`));
        return ids.get(key);
      },
      rels: r,
    };
  };
  const add = (name, xml, body, d) => {
    const n = sheets.length + 1;
    files[`xl/worksheets/sheet${n}.xml`] = xml;
    files[`xl/drawings/drawing${n}.xml`] = `${HEAD}<xdr:wsDr ${XDR}>${body}</xdr:wsDr>`;
    files[`xl/drawings/_rels/drawing${n}.xml.rels`] = d.rels.xml();
    const r = rels();
    r.add('drawing', `../drawings/drawing${n}.xml`);
    files[`xl/worksheets/_rels/sheet${n}.xml.rels`] = r.xml();
    sheets.push(name);
  };
  const SHEET = `${HEAD}<worksheet xmlns="${MAIN}" xmlns:r="${NS.r}">`;
  const view = (first) => `<sheetViews><sheetView showGridLines="0"${first ? ' tabSelected="1"' : ''} workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="13.5"/>`;
  const inch = (mm) => (mm / 25.4).toFixed(4);
  const margins = (s, t, b) => `<pageMargins left="${inch(s)}" right="${inch(s)}" top="${inch(t)}" bottom="${inch(b)}" header="${inch(5)}" footer="${inch(5)}"/>`;
  const footer = '<headerFooter><oddFooter>&amp;C- &amp;P -</oddFooter></headerFooter><drawing r:id="rId1"/></worksheet>';

  if (withDiagram) {
    for (const { sheet, layout } of layouts) {
      const d = drawing();
      const title = diagramTitle(project, sheet);
      const inner = project.output.diagram === 'shapes'
        ? drawingGroup('excel', layout, { nextId: d.nextId, embed: (k) => d.embed(k, images.get(k)), name: title })
        : picture(d.embed(`sheet:${sheet.id}`, { ...fallback.get(sheet.id), ext: 'png' }), d.nextId(), title, layout.w, layout.h);
      const xml = `${SHEET}<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>${view(sheets.length === 0)}<sheetData>`
        + `<row r="1" ht="22" customHeight="1">${str('A1', title, S.title)}</row>${[line1, line2].map((t, i) => `<row r="${i + 2}" ht="15" customHeight="1">${str(`A${i + 2}`, t, 0)}</row>`).join('')}</sheetData>`
        + `<printOptions horizontalCentered="1"/>${margins(10, 9, 13)}<pageSetup paperSize="9" orientation="${sheet.orient}" fitToWidth="1" fitToHeight="1"/>${footer}`;
      add(sheet.name, xml, anchor(3, 0, 0, 1, layout.w, layout.h, inner), d);
    }
  }

  let ledger = null;
  if (withLedger) {
    const d = drawing();
    const dim = LEDGER_XLSX[project.output.perPage];
    const bx = photoBox(dim, true);
    const head = [8, 5.6, 5.6];
    let rowNo = head.length;
    let used = 0;
    let onPage = 0;
    const usable = 297 - 10 - 13 - head.reduce((a, b) => a + b, 0) - 2;
    let rowsXml = `<row r="1" ht="${pt(head[0])}" customHeight="1">${str('A1', '写真台帳', S.title)}</row>`
      + [line1, line2].map((t, i) => `<row r="${i + 2}" ht="${pt(head[i + 1])}" customHeight="1">${str(`A${i + 2}`, t, S.info)}</row>`).join('');
    const merges = ['A2:C2', 'A3:C3'];
    const breaks = [];
    let body = '';
    project.photos.forEach((f) => {
      const rows = ledgerRows(project, f, dim).map((r) => {
        const need = lineCount(r.text, dim.value - 5) * 4.7 + 1.5;
        if (need > ROW_MAX) warnings.push(`番号${f.no}の「${r.label}」が長く、Excelでは1行の高さの上限を超えるため、表示・印刷で末尾が隠れることがあります（セルには全文が入っています）`);
        return { ...r, h: Math.min(ROW_MAX, Math.max(r.h, need)) };
      });
      const height = rows.reduce((a, r) => a + r.h, 0);
      if (onPage === project.output.perPage || (onPage > 0 && used + height > usable)) {
        breaks.push(rowNo);
        used = 0;
        onPage = 0;
      }
      const first = rowNo + 1;
      rows.forEach((r) => {
        rowNo += 1;
        const c = `C${rowNo}`;
        let value = str(c, r.text, S.text);
        if (r.key === 'no') value = /^(0|[1-9]\d{0,8})$/.test(r.text) ? val(c, r.text, S.number) : str(c, r.text, S.number);
        if (r.key === 'date' && r.date) value = val(c, serial(r.date), S.date);
        rowsXml += `<row r="${rowNo}" ht="${pt(r.h)}" customHeight="1"><c r="A${rowNo}" s="${S.photo}"/>${str(`B${rowNo}`, r.label, S.label)}${value}</row>`;
      });
      merges.push(`A${first}:A${rowNo}`);
      const img = images.get(f.imageId);
      const s = fit(img.w, img.h, bx.w, bx.h);
      // 上下の中央に置く。行をまたぐときは、始まる行とその中の位置で表す
      let y = (height - s.h) / 2;
      let k = 0;
      while (y > rows[k].h) { y -= rows[k].h; k += 1; }
      body += anchor(first - 1 + k, 0, (dim.photo - s.w) / 2, y, s.w, s.h, picture(d.embed(f.imageId, img), d.nextId(), `写真${f.no}`, s.w, s.h));
      rowNo += 1;
      rowsXml += `<row r="${rowNo}" ht="${pt(dim.gap)}" customHeight="1"/>`;
      used += height + dim.gap;
      onPage += 1;
    });
    const xml = `${SHEET}${view(sheets.length === 0)}<cols>${[dim.photo, dim.label, dim.value].map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${colWidth(w)}" customWidth="1"/>`).join('')}</cols><sheetData>${rowsXml}</sheetData>`
      + `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells><printOptions horizontalCentered="1"/>${margins(8, 10, 13)}<pageSetup paperSize="9" orientation="portrait"/>`
      + footer.replace('<drawing', `${breaks.length ? `<rowBreaks count="${breaks.length}" manualBreakCount="${breaks.length}">${breaks.map((b) => `<brk id="${b}" max="16383" man="1"/>`).join('')}</rowBreaks>` : ''}<drawing`);
    ledger = { index: sheets.length, last: rowNo - 1 };
    add('写真台帳', xml, body, d);
  }
  if (!sheets.length) throw new Error('出力する写真がありません');

  // 「写真台帳」という名前は台帳のシートに優先して割り当てる
  const order = ledger ? [ledger.index, ...sheets.keys()].filter((v, i, a) => a.indexOf(v) === i) : [...sheets.keys()];
  const named = sheetNames(order.map((i) => sheets[i]));
  const names = sheets.map((_, i) => named[order.indexOf(i)]);
  const book = rels();
  const tags = names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="${book.add('worksheet', `worksheets/sheet${i + 1}.xml`)}"/>`).join('');
  book.add('styles', 'styles.xml');
  const q = ledger && esc(`'${names[ledger.index].replace(/'/g, "''")}'`);
  files['xl/workbook.xml'] = `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${NS.r}"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="14000"/></bookViews><sheets>${tags}</sheets>`
    + (ledger ? `<definedNames><definedName name="_xlnm.Print_Area" localSheetId="${ledger.index}">${q}!$A$1:$C$${ledger.last}</definedName><definedName name="_xlnm.Print_Titles" localSheetId="${ledger.index}">${q}!$1:$3</definedName></definedNames>` : '') + '</workbook>';
  files['xl/_rels/workbook.xml.rels'] = book.xml();
  files['xl/styles.xml'] = STYLES;
  files['docProps/core.xml'] = coreProps(project.info.title || '写真台帳');
  const top = rels();
  top.add('officeDocument', 'xl/workbook.xml');
  top.add('http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml');
  files['_rels/.rels'] = top.xml();
  const X = 'officedocument.spreadsheetml.';
  const parts = { 'xl/workbook.xml': `${X}sheet.main`, 'xl/styles.xml': `${X}styles`, 'docProps/core.xml': 'package.core-properties' };
  sheets.forEach((_, i) => { parts[`xl/worksheets/sheet${i + 1}.xml`] = `${X}worksheet`; parts[`xl/drawings/drawing${i + 1}.xml`] = 'officedocument.drawing'; });
  files['[Content_Types].xml'] = contentTypes(parts);
  return { files, warnings };
}
