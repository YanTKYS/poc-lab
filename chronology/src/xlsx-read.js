// XLSX の全シートを表にする。ファイルは変更しない。entries: パス → Uint8Array
import { kid, kids, parseXml } from './xml.js';
import { fromSerial } from './time.js';

const text = (b) => new TextDecoder().decode(b);
const MAX_CELLS = 2_000_000;

/** 取り込みに要る部品だけを展開する。大きすぎるものは断る。 */
export function acceptEntry(state, f) {
  if (!/^(\[Content_Types\]\.xml|_rels\/\.rels|xl\/(workbook|styles|sharedStrings)\.xml|xl\/_rels\/workbook\.xml\.rels|xl\/worksheets\/[^/]+\.xml)$/i.test(f.name)) return false;
  state.total = (state.total ?? 0) + f.originalSize;
  if (state.total > 300_000_000) throw new Error('展開後の大きさが上限（300MB）を超えています');
  return true;
}

const BUILTIN = { 14: 'date', 15: 'date', 16: 'date', 17: 'date', 18: 'time', 19: 'time', 20: 'time', 21: 'time', 22: 'datetime', 45: 'time', 46: 'time', 47: 'time' };
for (const i of [27, 28, 29, 30, 31, 34, 35, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58]) BUILTIN[i] = 'date';
for (const i of [32, 33]) BUILTIN[i] = 'time';

/** 表示形式から、日付・時刻のどちらを表すかを調べる */
export function formatKind(id, code) {
  if (code === undefined) return BUILTIN[id];
  const s = code.split(';')[0].replace(/"[^"]*"|\\.|_.|\*./g, '').replace(/\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, '').toLowerCase();
  if (/general|標準|@/.test(s)) return undefined;
  const time = /h|s|\[m/.test(s);
  const date = /y|d|e|g/.test(s) || (/m/.test(s) && !time);
  return date && time ? 'datetime' : date ? 'date' : time ? 'time' : undefined;
}

/** 文字列（ふりがなは除く） */
const richText = (n) => n.children.map((c) => (c.local === 't' ? c.text : c.local === 'r' ? kids(c, 't').map((t) => t.text).join('') : '')).join('').replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

const column = (ref) => { let n = 0; for (const c of ref.replace(/\d+$/, '')) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };
const hhmm = (t) => t.replace(/^0/, '');

export function readXlsx(entries) {
  const get = (name) => entries[name] ?? entries[Object.keys(entries).find((k) => k.toLowerCase() === name.toLowerCase())];
  const need = (name) => { const b = get(name); if (!b) throw new Error('Excelブック（.xlsx）として読めませんでした'); return parseXml(text(b)); };
  const book = need('xl/workbook.xml');
  const targets = new Map(kids(need('xl/_rels/workbook.xml.rels'), 'Relationship').map((r) => [r.attrs.Id, r.attrs.Target.startsWith('/') ? r.attrs.Target.slice(1) : `xl/${r.attrs.Target.replace(/^\.\//, '')}`]));
  const date1904 = ['1', 'true'].includes(kid(book, 'workbookPr')?.attrs.date1904);
  const strings = get('xl/sharedStrings.xml') ? kids(parseXml(text(get('xl/sharedStrings.xml'))), 'si').map(richText) : [];
  const styles = get('xl/styles.xml') ? parseXml(text(get('xl/styles.xml'))) : null;
  const codes = new Map(kids(kid(styles, 'numFmts'), 'numFmt').map((f) => [f.attrs.numFmtId, f.attrs.formatCode]));
  const kinds = kids(kid(styles, 'cellXfs'), 'xf').map((x) => formatKind(Number(x.attrs.numFmtId ?? 0), codes.get(x.attrs.numFmtId)));

  const cell = (c) => {
    const { t } = c.attrs;
    const v = kid(c, 'v')?.text;
    if (t === 's') return { s: strings[Number(v)] ?? '' };
    if (t === 'inlineStr') { const is = kid(c, 'is'); return { s: is ? richText(is) : '' }; }
    if (t === 'e') return { s: v ?? '', error: true };
    if (v === undefined || v === '') return kid(c, 'f') ? { s: '', uncached: true } : { s: '' };
    if (t === 'str') return { s: v };
    if (t === 'b') return { s: v === '1' ? 'TRUE' : 'FALSE' };
    if (t === 'd') return { s: v };
    const n = Number(v);
    const k = kinds[Number(c.attrs.s ?? 0)];
    if (!Number.isFinite(n)) return { s: v };
    if (!k || n < 0) return { s: String(n), n };
    const f = fromSerial(n, date1904);
    const day = f.d.replaceAll('-', '/');
    return { s: k === 'date' ? day : k === 'time' ? hhmm(f.t) : `${day} ${hhmm(f.t)}`, n, k, date1904 };
  };

  const sheets = [];
  for (const s of kids(kid(book, 'sheets'), 'sheet')) {
    const id = Object.entries(s.attrs).find(([k]) => /:id$/.test(k))?.[1];
    const path = targets.get(id);
    if (!path || !/worksheets\//.test(path) || !get(path)) continue;
    const root = parseXml(text(get(path)));
    const rows = [];
    const notes = [];
    let hidden = 0;
    let cells = 0;
    let errors = 0;
    let uncached = 0;
    let at = -1;
    for (const r of kids(kid(root, 'sheetData'), 'row')) {
      at = r.attrs.r ? Number(r.attrs.r) - 1 : at + 1;
      if (at > 1_048_575) break;
      const row = [];
      let col = -1;
      let filled = false;
      for (const c of kids(r, 'c')) {
        col = c.attrs.r ? column(c.attrs.r) : col + 1;
        if (col < 0 || col > 16383) continue;
        const v = cell(c);
        if (v.s === '' && !v.uncached) continue;
        row[col] = v;
        filled = true;
        if (v.error) errors += 1;
        if (v.uncached) uncached += 1;
        if ((cells += 1) > MAX_CELLS) throw new Error('シートが大きすぎます');
      }
      if (filled) rows[at] = row;
      if (filled && ['1', 'true'].includes(r.attrs.hidden)) hidden += 1;
    }
    // 結合セルは、値を結合した範囲に広げる（日付を縦に結合した様式や、2段の見出しのため）
    const merged = [];
    for (const m of kids(kid(root, 'mergeCells'), 'mergeCell')) {
      const [a, b = a] = m.attrs.ref.split(':');
      const [r1, r2, c1, c2] = [Number(/\d+$/.exec(a)[0]) - 1, Math.min(Number(/\d+$/.exec(b)[0]) - 1, rows.length - 1), column(a), column(b)];
      const v = rows[r1]?.[c1];
      if (!v) continue;
      merged.push({ r1, r2, c1, c2 });
      for (let y = r1 + 1; y <= r2; y++) if (rows[y]) rows[y][c1] = v;
    }
    const width = rows.reduce((w, r) => Math.max(w, r?.length ?? 0), 0);
    for (let y = 0; y < rows.length; y++) { rows[y] ??= []; for (let x = 0; x < width; x++) rows[y][x] ??= { s: '' }; }
    if (hidden) notes.push(`非表示の行が${hidden}行あります（取り込みの対象に含みます）`);
    if (merged.some((m) => m.r2 > m.r1)) notes.push('縦に結合されたセルは、結合範囲のすべての行に同じ値があるものとして読みます');
    if (errors) notes.push(`エラー値（#N/Aなど）のセルが${errors}個あります`);
    if (uncached) notes.push(`計算結果が保存されていない数式が${uncached}個あります（空欄として扱います）。Excelで開いて保存し直すと読めます`);
    sheets.push({ name: s.attrs.name, hidden: s.attrs.state === 'hidden' || s.attrs.state === 'veryHidden', rows, merged, notes });
  }
  if (!sheets.length) throw new Error('読み込めるシートがありません');
  return sheets;
}
