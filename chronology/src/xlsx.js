// 時系列一覧・事案別一覧などを、編集できる XLSX にする。戻り値は { files: { パス: 文字列 }, warnings }
import { caseOf, display, label, TIMES } from './model.js';
import { AXIS_NAME, basisLines, casesInScope, groupByCase } from './query.js';
import { beforeText, NOTICE, OUT_OF_SCOPE } from './report.js';
import { toSerialDate, toSerialTime } from './time.js';
import { wrap } from './text.js';
import { contentTypes, CORE, coreProps, esc, HEAD, R_NS, rels } from './xml.js';

const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const VARIANTS = ['normal', 'high', 'cancel'];
const KINDS = ['text', 'date', 'time'];
const S = { title: 1, info: 2, head: 3 };
const style = (kind, variant) => 4 + VARIANTS.indexOf(variant) * 3 + KINDS.indexOf(kind);

// 文字列の欄は表示形式を「文字列」にする。セルを編集し直しても、= で始まる文が数式にならない
const xf = (fmt, font, fill, border, align) => `<xf numFmtId="${fmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${align}</xf>`;
const WRAP = '<alignment vertical="top" wrapText="1"/>';
const STYLES = `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy/m/d"/><numFmt numFmtId="165" formatCode="h:mm"/></numFmts>`
  + `<fonts count="6">${[[11, '', ''], [14, '<b/>', ''], [10, '', ''], [10, '<b/>', '<color rgb="FFFFFFFF"/>'], [10, '<b/>', '<color rgb="FFA01C1C"/>'], [10, '<strike/>', '<color rgb="FF6B7683"/>']].map(([sz, b, c]) => `<font>${b}<sz val="${sz}"/>${c}<name val="ＭＳ Ｐゴシック"/><family val="3"/><charset val="128"/></font>`).join('')}</fonts>`
  + `<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${['FF26384D', 'FFE9EBEE'].map((c) => `<fill><patternFill patternType="solid"><fgColor rgb="${c}"/><bgColor indexed="64"/></patternFill></fill>`).join('')}</fills>`
  + `<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border>${['left', 'right', 'top', 'bottom'].map((k) => `<${k} style="thin"><color rgb="FF9AA4B1"/></${k}>`).join('')}<diagonal/></border></borders>`
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="13"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + xf(49, 1, 0, 0, '<alignment vertical="center"/>') + xf(49, 2, 0, 0, '<alignment vertical="center"/>') + xf(49, 3, 2, 1, '<alignment horizontal="center" vertical="center" wrapText="1"/>')
  + [[2, 0], [4, 0], [5, 3]].flatMap(([font, fill]) => [49, 164, 165].map((f) => xf(f, font, fill, 1, f === 49 ? WRAP : '<alignment horizontal="center" vertical="top"/>'))).join('')
  + '</cellXfs><cellStyles count="1"><cellStyle name="標準" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

const colName = (i) => (i >= 26 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
/** 値を書く。{ date } と { time } は Excel の日付・時刻、ほかは文字列。 */
function cell(ref, v, variant) {
  if (v?.date) return `<c r="${ref}" s="${style('date', variant)}"><v>${toSerialDate(v.date)}</v></c>`;
  if (v?.time) return `<c r="${ref}" s="${style('time', variant)}"><v>${toSerialTime(v.time)}</v></c>`;
  return str(ref, v?.date === '' || v?.time === '' ? '' : v, style('text', variant));
}
const str = (ref, text, s) => (text ? `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>` : `<c r="${ref}" s="${s}"/>`);

function timeNote(project, r) {
  return TIMES.flatMap((k) => {
    const v = r[k];
    const n = [v.a && `${v.t.replace(/^0/, '')}頃`, v.x && `原文「${v.x}」`, (v.d || v.x) && !v.t && '時刻不明', (v.t || v.x) && !v.d && '日付不明'].filter(Boolean);
    return n.length ? [`${AXIS_NAME[k]}：${n.join('、')}`] : [];
  }).join('\n');
}
/** 記録の列。日付と時刻は別の列にし、分からない欄は空けておく。 */
export function recordColumns(project, shown) {
  const l = (k) => label(project, k);
  const t = (key, get, width) => ({ name: l(key), width, get });
  return [
    { name: '記録ID', width: 8, get: (e) => e.id },
    ...TIMES.flatMap((k) => [
      { name: `${l(k).replace(/日時$/, '')}日`, width: 14, get: (e) => ({ date: e.rec[k].d }) },
      { name: `${l(k).replace(/日時$/, '')}時刻`, width: 8, get: (e) => ({ time: e.rec[k].t }) }]),
    { name: '日時の補足', width: 16, get: (e) => timeNote(project, e.rec) },
    t('title', (e) => e.rec.title, 22), t('body', (e) => e.rec.body, 46), t('action', (e) => e.rec.action, 30),
    ...['source', 'to', 'method', 'dept', 'persons', 'category', 'place'].map((k) => t(k, (e) => e.rec[k], 13)),
    { name: l('importance'), width: 8, get: (e) => display(project, 'importance', e.rec.importance) },
    { name: '事案ID', width: 8, get: (e) => e.rec.caseId }, { name: '事案名', width: 18, get: (e) => caseOf(project, e.rec.caseId)?.name ?? '' },
    { name: l('status'), width: 10, get: (e) => e.rec.status }, { name: l('verify'), width: 10, get: (e) => display(project, 'verify', e.rec.verify) },
    { name: '訂正・取消', width: 14, get: (e) => e.revs.map((v) => `${v.type === 'cancel' ? '取消' : '訂正'} ${v.id}`).join('\n') },
    { name: '関連', width: 12, get: (e) => project.links.filter((x) => x.from === e.id || x.to === e.id).map((x) => { const other = x.from === e.id ? x.to : x.from; return `${x.from === e.id ? '→' : '←'}${other}${shown.has(other) ? '' : OUT_OF_SCOPE}`; }).join('\n') },
    { name: l('note'), width: 28, get: (e) => e.rec.note },
  ];
}
const variantOf = (e) => (e.cancelled ? 'cancel' : e.rec.importance === 'high' ? 'high' : 'normal');

export function buildXlsx(project, view, sel, { title, at }) {
  const warnings = [];
  const sheets = [];
  const add = (name, cols, rows, info) => {
    let xml = '';
    let y = 0;
    for (const [i, t] of [name === title ? title : `${title}　${name}`, ...info].entries()) xml += `<row r="${(y += 1)}">${str(`A${y}`, t, i ? S.info : S.title)}</row>`;
    y += 1;
    const headRow = y;
    xml += `<row r="${y}">${cols.map((c, i) => str(`${colName(i)}${y}`, c.name, S.head)).join('')}</row>`;
    for (const r of rows) {
      y += 1;
      const values = cols.map((c) => c.get(r));
      const need = Math.max(...values.map((v, i) => (typeof v === 'string' && v ? wrap(v, 1, Math.max(2, cols[i].width / 2 - 0.8)).length : 1)));
      const ht = need * 13 + 3;
      if (ht > 409) warnings.push(`「${name}」${y}行目は長く、Excelの行の高さの上限を超えるため、表示・印刷で末尾が隠れることがあります（セルには全文が入っています）`);
      xml += `<row r="${y}" ht="${Math.min(409, ht)}" customHeight="1">${values.map((v, i) => cell(`${colName(i)}${y}`, v, r.rec ? variantOf(r) : 'normal')).join('')}</row>`;
    }
    const last = `${colName(cols.length - 1)}${y}`;
    sheets.push({ name, headRow, last, xml: `${HEAD}<worksheet xmlns="${MAIN}" ${R_NS}><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${last}"/><sheetViews><sheetView${sheets.length ? '' : ' tabSelected="1"'} workbookViewId="0"><pane ySplit="${headRow}" topLeftCell="A${headRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="13.5"/>`
      + `<cols>${cols.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"/>`).join('')}</cols><sheetData>${xml}</sheetData>${rows.length ? `<autoFilter ref="A${headRow}:${last}"/>` : ''}`
      + '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="8" orientation="landscape" fitToWidth="1" fitToHeight="0"/><headerFooter><oddFooter>&amp;C&amp;P / &amp;N</oddFooter></headerFooter></worksheet>' });
  };
  const info = [...basisLines(project, view, sel, at), NOTICE];
  // 印刷して読むための一覧（主な項目）と、集計や再取り込みに使う全項目を分ける
  const ids = new Set(sel.rows.map((e) => e.id));
  const all = recordColumns(project, ids);
  const l = (k) => label(project, k);
  const pick = (key, width) => ({ name: l(key), width, get: (e) => e.rec[key] });
  const main = [
    { name: `${l(view.axis).replace(/日時$/, '')}日`, width: 13, get: (e) => ({ date: e.rec[view.axis].d }) }, { name: '時刻', width: 7, get: (e) => ({ time: e.rec[view.axis].t }) },
    all[0], pick('dept', 12), pick('category', 9), pick('title', 20), pick('body', 42), pick('action', 28), pick('source', 12), pick('to', 12), pick('place', 12),
    { name: '事案', width: 17, get: (e) => display(project, 'caseId', e.rec.caseId) },
    ...all.filter((c) => [l('importance'), l('status'), l('verify'), '訂正・取消', '日時の補足'].includes(c.name)), pick('note', 16),
  ].filter((c) => !project.settings.hidden.some((k) => l(k) === c.name));
  add('時系列一覧', main, sel.rows, info);
  const groups = groupByCase(project, sel.rows);
  add('事案別一覧', [{ name: '事案', width: 17, get: (e) => display(project, 'caseId', e.rec.caseId) || '（未分類）' }, { name: '事案の状況', width: 9, get: (e) => caseOf(project, e.rec.caseId)?.status ?? '' }, ...main.filter((c) => c.name !== '事案')], groups.flatMap((g) => g.rows), info);
  add('全項目', all, sel.rows, info);
  add('事案', [{ name: '事案ID', width: 9, get: (c) => c.id }, { name: '事案名', width: 30, get: (c) => c.name }, { name: '事案の状況', width: 12, get: (c) => c.status }, { name: '表示範囲の記録数', width: 12, get: (c) => String(sel.rows.filter((e) => e.rec.caseId === c.id).length) }, { name: 'メモ', width: 50, get: (c) => c.note }], casesInScope(project, view, sel), info);
  const revs = project.revisions.filter((v) => ids.has(v.target));
  if (revs.length) {
    add('訂正・取消', [{ name: '訂正ID', width: 8, get: (v) => v.id }, { name: '対象の記録ID', width: 10, get: (v) => v.target }, { name: '種別', width: 7, get: (v) => (v.type === 'cancel' ? '取消' : '訂正') }, { name: '訂正の記録日', width: 14, get: (v) => ({ date: v.at.d }) }, { name: '訂正の記録時刻', width: 9, get: (v) => ({ time: v.at.t }) },
      { name: '訂正前 → 訂正後', width: 70, get: (v) => beforeText(project, v) }, { name: '理由', width: 34, get: (v) => v.reason }, { name: '訂正者', width: 14, get: (v) => v.by }], revs, info);
  }
  const links = project.links.filter((l) => ids.has(l.from) || ids.has(l.to));
  if (links.length) add('関連', [{ name: '関連ID', width: 8, get: (l) => l.id }, { name: '元の記録ID', width: 10, get: (l) => l.from }, { name: '先の記録ID', width: 10, get: (l) => l.to }, { name: '説明', width: 40, get: (l) => (ids.has(l.from) && ids.has(l.to) ? l.label : OUT_OF_SCOPE.replace('の記録', 'の記録との関連')) }], links, info);

  const q = (s) => `'${s.name}'`;
  const X = 'officedocument.spreadsheetml.';
  const files = {
    '[Content_Types].xml': contentTypes({ 'xl/workbook.xml': `${X}sheet.main`, 'xl/styles.xml': `${X}styles`, 'docProps/core.xml': 'package.core-properties', ...Object.fromEntries(sheets.map((_, i) => [`xl/worksheets/sheet${i + 1}.xml`, `${X}worksheet`])) }),
    '_rels/.rels': rels([['officeDocument', 'xl/workbook.xml'], CORE]),
    'docProps/core.xml': coreProps(title),
    'xl/styles.xml': STYLES,
    'xl/workbook.xml': `${HEAD}<workbook xmlns="${MAIN}" ${R_NS}><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="14000"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>`
      + `<definedNames>${sheets.map((s, i) => (/\d+$/.exec(s.last)[0] > s.headRow ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${q(s)}!$A$${s.headRow}:$${s.last.replace(/(\d+)$/, '$$$1')}</definedName>` : '')).join('')}${sheets.map((s, i) => `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${q(s)}!$${s.headRow}:$${s.headRow}</definedName>`).join('')}</definedNames></workbook>`,
    'xl/_rels/workbook.xml.rels': rels([...sheets.map((_, i) => ['worksheet', `worksheets/sheet${i + 1}.xml`]), ['styles', 'styles.xml']]),
  };
  sheets.forEach((s, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = s.xml; });
  return { files, warnings };
}
