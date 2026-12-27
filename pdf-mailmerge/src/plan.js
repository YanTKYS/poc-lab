// 差込の計画：枠と列の対応、レコードごとの点検、ファイル名。PDFは作らない。

export const FONTS = ['BIZ UDゴシック', 'BIZ UD明朝'];
export const MM = 72 / 25.4; // 1mm は何ポイントか

// 枠の名前から差し込む列を決める。同じ列の2つ目以降の枠は「列名 [2]」のように名付ける
export function columnOf(name, columns) {
  const base = name.replace(/ \[\d+\]$/, '');
  if (columns.includes(name)) return base !== name && columns.includes(base) ? null : name;
  return columns.includes(base) ? base : null;
}
export function nameFor(column, used) {
  let name = column;
  for (let i = 2; used.includes(name); i++) name = `${column} [${i}]`;
  return name;
}

const num = (v, min, max, fallback) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);
const pick = (v, list) => (list.includes(v) ? v : list[0]);

// 使う設定だけを取り出す。式・装飾・透明度・自動縮小など、文字が変わったり見えなくなったりする設定は通さない。
// content（編集画面の見本の文字）には列名だけを入れ、CSV の値は入れない
export const cleanField = (f) => ({
  name: String(f.name ?? ''),
  type: 'text',
  content: String(f.name ?? ''),
  position: { x: num(f.position?.x, 0, 5000, 0), y: num(f.position?.y, 0, 5000, 0) },
  width: num(f.width, 1, 5000, 40),
  height: num(f.height, 1, 5000, 8),
  fontName: pick(f.fontName, FONTS),
  fontSize: num(f.fontSize, 1, 200, 11),
  lineHeight: num(f.lineHeight, 0.8, 5, 1.2),
  characterSpacing: num(f.characterSpacing, 0, 50, 0),
  alignment: pick(f.alignment, ['left', 'center', 'right']),
  verticalAlignment: pick(f.verticalAlignment, ['middle', 'top', 'bottom']),
});
export const cleanSchemas = (schemas) => schemas.map((page) => page.map(cleanField));

// 枠そのものの問題（1つでもあれば出力しない）
export function fieldProblems(schemas, columns, pages) {
  const all = schemas.flatMap((fields, p) => fields.map((f) => ({ f, p })));
  const names = all.map(({ f }) => f.name);
  const out = all.length ? [] : ['差し込む枠がありません。'];
  all.forEach(({ f, p }, i) => {
    const where = `${p + 1}ページの枠「${f.name}」`;
    if (names.indexOf(f.name) !== i) out.push(`${where}：同じ名前の枠があります。`);
    if (!columnOf(f.name, columns)) out.push(`${where}：差し込む列が決まっていません。`);
    if (f.position.x + f.width > pages[p].width + 0.05 || f.position.y + f.height > pages[p].height + 0.05) out.push(`${where}：ページの外に出ています。`);
    if (f.width * MM < f.fontSize) out.push(`${where}：幅が1文字分より狭くなっています。`);
  });
  return out;
}

export const inputOf = (record, schemas, columns) => Object.fromEntries(schemas.flat().map((f) => [f.name, record.values[columnOf(f.name, columns)] ?? '']));

const code = (c) => `U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
const shown = (c) => (/[\p{C}\p{Z}\p{M}]/u.test(c) || /[\u{e0100}-\u{e01ef}]/u.test(c) ? code(c) : `「${c}」${code(c)}`);

// レコードごとの点検。has(書体, 文字) と heightOf(枠, 値) は、出力に使う書体とpdfmeの計算をそのまま使う
export async function checkRecords(records, schemas, columns, { has, heightOf }) {
  const fields = schemas.flatMap((page, p) => page.map((f) => ({ f, p, column: columnOf(f.name, columns) })));
  const same = new Map();
  for (const r of records) { const k = JSON.stringify(Object.values(r.values)); same.set(k, [...(same.get(k) ?? []), r.no]); }
  const result = [];
  for (const r of records) {
    const errors = [...r.faults], notes = [], blanks = new Set();
    for (const { f, p, column } of fields) {
      const v = r.values[column] ?? '';
      if (v.trim() === '') { blanks.add(column); continue; }
      const missing = [...new Set(v)].filter((c) => c !== '\n' && !has(f.fontName, c));
      if (missing.length) errors.push(`「${column}」に印字できない文字がある：${missing.map(shown).join('、')}`);
      const h = await heightOf(f, v);
      if (h > f.height + 0.01) errors.push(`「${column}」が${p + 1}ページの枠からはみ出す（必要 ${h.toFixed(1)}mm・枠 ${f.height.toFixed(1)}mm）`);
      if (v !== v.normalize('NFC') && v.normalize('NFC').length < v.length) notes.push(`「${column}」に、濁点などが分かれた文字がある`);
      if (/^\d(\.\d+)?E\+\d+$/i.test(v)) notes.push(`「${column}」が指数の形（${v}）。Excelで桁が失われた可能性がある`);
    }
    const twins = same.get(JSON.stringify(Object.values(r.values))).filter((n) => n !== r.no);
    if (twins.length) notes.push(`全部の列が同じ行がある（データ${twins.join('、')}）`);
    result.push({ errors: [...new Set(errors)], notes: [...new Set(notes)], blanks: [...blanks] });
  }
  return result;
}

const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i;
const TOKEN = /\{([^{}]*)\}/g;

// 個別PDFのファイル名。使えない文字は「_」に変えて知らせ、重なりは番号を足さずにエラーにする（Windowsと同じく大文字・小文字は区別しない）
export function fileNames(records, columns, pattern) {
  const unknown = [...pattern.matchAll(TOKEN)].map((m) => m[1]).filter((t) => t !== '番号' && !columns.includes(t));
  if (unknown.length) return { problem: `ファイル名の ${unknown.map((t) => `{${t}}`).join('、')} は、CSVの列にありません。`, names: [] };
  const width = Math.max(3, String(records.length).length);
  const names = records.map((r) => {
    const errors = [], notes = [];
    const raw = pattern.replace(TOKEN, (_, t) => {
      const v = columns.includes(t) ? r.values[t] : String(r.no).padStart(width, '0');
      if (v.trim() === '') errors.push(`ファイル名に使う「${t}」が空`);
      return v;
    });
    // eslint-disable-next-line no-control-regex
    let base = raw.replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '_').replace(/^\s+|[\s.]+$/g, '');
    if (RESERVED.test(base.split('.')[0])) base = `_${base}`;
    if (base !== raw) notes.push('ファイル名に使えない文字などを直した');
    if (!base) errors.push('ファイル名が空になる');
    if (base.length > 100) errors.push(`ファイル名が長すぎる（${base.length}文字。100文字まで）`);
    return { name: `${base}.pdf`, errors, notes };
  });
  const seen = new Map();
  const key = (n) => n.name.normalize('NFC').toLowerCase();
  names.forEach((n, i) => seen.set(key(n), [...(seen.get(key(n)) ?? []), records[i].no]));
  names.forEach((n, i) => {
    const others = seen.get(key(n)).filter((no) => no !== records[i].no);
    if (others.length && n.name !== '.pdf') n.errors.push(`ファイル名が重なる（${n.name}：データ${others.slice(0, 5).join('、')}${others.length > 5 ? 'ほか' : ''}）`);
  });
  return { problem: '', names };
}

const quote = (v) => (/[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
export const toCsv = (rows) => `\ufeff${rows.map((r) => r.map((v) => quote(String(v))).join(',')).join('\r\n')}\r\n`;

// 保存する配置。様式PDFの中身と CSV の値は入れない
const FORMAT = 'poc-lab/pdf-mailmerge';
export const toTemplate = ({ form, schemas, pattern }) => ({
  format: FORMAT, version: 1,
  form: { name: form.name, sha256: form.sha256, pages: form.pages },
  fileName: pattern,
  schemas: cleanSchemas(schemas).map((page) => page.map(({ content, ...f }) => f)),
});
export function fromTemplate(text) {
  let t;
  try { t = JSON.parse(text); } catch { throw new Error('配置ファイル（JSON）として読めません。'); }
  const ok = t?.format === FORMAT && Array.isArray(t.schemas) && Array.isArray(t.form?.pages) && t.schemas.length === t.form.pages.length && t.schemas.every((p) => Array.isArray(p) && p.every((f) => f && typeof f.name === 'string' && f.type === 'text'));
  if (!ok) throw new Error('この画面で保存した配置ファイルではありません。');
  if (t.version !== 1) throw new Error(`対応していない版の配置ファイルです（${t.version}）。`);
  return { form: t.form, pattern: typeof t.fileName === 'string' ? t.fileName : '', schemas: cleanSchemas(t.schemas) };
}
