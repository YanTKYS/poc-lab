// 新しいブックに作り直す（比較用。元のブックがない編集データでも使える）。
// 部品はすべて図形にし、背景のセルは列幅・行の高さ・塗り・罫線・文字だけを再現する。
import { encode } from './xml.js';
import { axesOf, contains, parseRange, rangeToRef, refOf } from './grid.js';
import { remainingEdges } from './cells.js';
import { NS, anchorXml, newPictureXml, newShapeXml } from './shape-xml.js';

const enc = new TextEncoder();
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006';
const MDW = 8; // 游ゴシック 11pt の数字1文字の幅（px）

class Table {
  constructor(...items) { this.items = items; }

  id(xml) {
    const i = this.items.indexOf(xml);
    return i >= 0 ? i : this.items.push(xml) - 1;
  }
}
const argb = (css) => `FF${css.slice(1).toUpperCase()}`;

export function exportNew(doc, zip) {
  const { sheet } = doc;
  const axes = axesOf(sheet);
  const report = { kept: 0, edited: 0, cellsMoved: 0, toShape: 0, added: 0, deleted: 0, warnings: ['ほかのシート、数式、入力規則、印刷設定などは含みません。セルで描かれていた部品も図形になります。'] };
  const places = new Map();

  const taken = doc.taken.map(parseRange);
  const cells = new Map();
  const merges = [];
  const at = (r, c) => {
    const key = `${r},${c}`;
    if (!cells.has(key)) cells.set(key, { r, c, border: {} });
    return cells.get(key);
  };
  for (const c of sheet.cells) {
    if (taken.some((g) => contains(g, c.r, c.c))) continue;
    if (c.rs * c.cs > 1) merges.push(rangeToRef({ r1: c.r, c1: c.c, r2: c.r + c.rs - 1, c2: c.c + c.cs - 1 }));
    for (let r = 0; r < c.rs; r++) for (let k = 0; k < c.cs; k++) at(c.r + r, c.c + k).style = c;
    at(c.r, c.c).text = c.text;
  }
  for (const [key, e] of Object.entries(remainingEdges(sheet, taken))) {
    const [o, r, c] = key.split(':');
    const [nr, nc] = [Number(r), Number(c)];
    at(nr, nc).border[o === 'h' ? 'top' : 'left'] = e;
    if (o === 'h' ? nr : nc) at(o === 'h' ? nr - 1 : nr, o === 'h' ? nc : nc - 1).border[o === 'h' ? 'bottom' : 'right'] = e;
  }
  const fonts = new Table('<font><sz val="11"/><name val="游ゴシック"/></font>');
  const fills = new Table('<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>');
  const borders = new Table('<border><left/><right/><top/><bottom/><diagonal/></border>');
  const xfs = new Table('<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>');
  const rows = new Map();
  for (const { r, c, style, text, border } of [...cells.values()].sort((a, b) => a.r - b.r || a.c - b.c)) {
    const font = style ? fonts.id(`<font>${style.bold ? '<b/>' : ''}<sz val="${Math.round((style.size * 72) / 96 * 100) / 100}"/><color rgb="${argb(style.color)}"/><name val="游ゴシック"/></font>`) : 0;
    const fill = style?.fill ? fills.id(`<fill><patternFill patternType="solid"><fgColor rgb="${argb(style.fill)}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const side = (n) => (border[n] ? `<${n} style="${border[n].style}"><color rgb="${argb(border[n].color)}"/></${n}>` : `<${n}/>`);
    const line = borders.id(`<border>${['left', 'right', 'top', 'bottom'].map(side).join('')}<diagonal/></border>`);
    const align = style ? `<alignment horizontal="${style.align}" vertical="${{ top: 'top', middle: 'center' }[style.valign] ?? 'bottom'}"${style.wrap ? ' wrapText="1"' : ''}${style.vertical ? ' textRotation="255"' : ''}/>` : '';
    const s = xfs.id(`<xf numFmtId="0" fontId="${font}" fillId="${fill}" borderId="${line}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${align}</xf>`);
    if (!rows.has(r)) rows.set(r, []);
    rows.get(r).push(text ? `<c r="${refOf(r, c)}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${encode(text)}</t></is></c>` : `<c r="${refOf(r, c)}" s="${s}"/>`);
  }
  const rowXml = Array.from({ length: Math.max(sheet.rows.length, ...[...rows.keys()].map((r) => r + 1), 0) }, (_, r) => {
    const h = axes.y.size(r);
    return `<row r="${r + 1}" ht="${Math.round(h * 0.75 * 100) / 100}" customHeight="1"${h ? '' : ' hidden="1"'}>${(rows.get(r) ?? []).join('')}</row>`;
  }).join('');
  const colXml = sheet.cols.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w / MDW}" customWidth="1"${w ? '' : ' hidden="1"'}/>`).join('');

  const media = new Map();
  let id = 1;
  const shapes = doc.objects.filter((o) => {
    if (o.locked) {
      if (!o.hidden) { report.deleted++; report.warnings.push(`${o.text}は、新しいブックには含みません。`); }
      return false;
    }
    if (o.approx) report.warnings.push('四角で代用表示している図形は、四角として書き出しました。');
    return true;
  }).map((o) => {
    id++;
    places.set(o.id, { type: 'shape', id });
    report.added++;
    if (o.shape !== 'image') return anchorXml(o, axes, newShapeXml(o, id, `${o.title || '部品'} ${id}`));
    if (!media.has(o.img)) media.set(o.img, `rId${media.size + 1}`);
    return anchorXml(o, axes, newPictureXml(o, id, media.get(o.img)));
  });
  report.warnings = [...new Set(report.warnings)];

  const name = (doc.title || '配置図').replace(/[\\/?*[\]:]/g, ' ').replace(/^'|'$/g, '').slice(0, 31) || '配置図';
  const parts = {
    '[Content_Types].xml': `<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Default Extension="bmp" ContentType="image/bmp"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="${encode(name)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `<styleSheet xmlns="${MAIN}"><fonts count="${fonts.items.length}">${fonts.items.join('')}</fonts><fills count="${fills.items.length}">${fills.items.join('')}</fills><borders count="${borders.items.length}">${borders.items.join('')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.items.length}">${xfs.items.join('')}</cellXfs><cellStyles count="1"><cellStyle name="標準" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${MAIN}" xmlns:r="${REL}"><sheetFormatPr defaultColWidth="${sheet.defCol / MDW}" defaultRowHeight="${Math.round(sheet.defRow * 0.75 * 100) / 100}" customHeight="1"/>${colXml ? `<cols>${colXml}</cols>` : ''}<sheetData>${rowXml}</sheetData>${merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : ''}<drawing r:id="rId1"/></worksheet>`,
    'xl/worksheets/_rels/sheet1.xml.rels': `<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/drawing" Target="../drawings/drawing1.xml"/></Relationships>`,
    'xl/drawings/drawing1.xml': `<xdr:wsDr xmlns:xdr="${NS.xdr}" xmlns:a="${NS.a}">${shapes.join('')}</xdr:wsDr>`,
  };
  const files = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, enc.encode(HEAD + v)]));
  const rels = [...media].map(([key, rId], i) => {
    const [, ext, data] = /^data:image\/(\w+);base64,(.*)$/.exec(doc.images[key]);
    files[`xl/media/image${i + 1}.${ext}`] = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
    return `<Relationship Id="${rId}" Type="${REL}/image" Target="../media/image${i + 1}.${ext}"/>`;
  });
  if (rels.length) files['xl/drawings/_rels/drawing1.xml.rels'] = enc.encode(`${HEAD}<Relationships xmlns="${PKG}/relationships">${rels.join('')}</Relationships>`);
  return { bytes: zip.zip(files), report, places, sheetName: name };
}
