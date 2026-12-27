// XLSX の1シートから値だけを取り出し、文字列の表にする。書式・数式は使わない。元のファイルは変更しない。
import { unzipSync } from '../vendor/fflate.js';

const MAX_EXPANDED = 400_000_000;
const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => (s.includes('&') ? s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e) => (e[0] !== '#' ? ENTITY[e] : String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))))) : s);
const attrs = (s) => Object.fromEntries([...s.matchAll(/([\w:]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((m) => [m[1].replace(/^.*:/, ''), decode(m[2] ?? m[3])]));
const tags = (xml, name) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}(?=[\\s/>])([^>]*)>`, 'g'))].map((m) => attrs(m[1]));
/** <t> をつなぐ。ふりがな（rPh）は除く */
const textOf = (xml) => [...xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map((m) => decode(m[1])).join('').replace(/\r\n?/g, '\n').replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

const isDate = (id, code) => {
  if (code === undefined) return (id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58);
  return /[ymdhsge]/i.test(code.split(';')[0].replace(/"[^"]*"|\\.|_.|\*.|\[(?!h+\]|m+\]|s+\])[^\]]*\]|general/gi, ''));
};
const two = (n) => String(n).padStart(2, '0');
function serial(n, date1904) {
  const ms = Math.round((date1904 ? n + 1462 : n < 60 ? n + 1 : n) * 86400) * 1000;
  const d = new Date(Date.UTC(1899, 11, 30) + ms);
  const time = `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`;
  const day = `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`;
  return n < 1 ? time : n % 1 ? `${day} ${time}` : day;
}
/** Excel と同じ15桁に丸め、指数を使わずに書く */
export function numberText(v) {
  const s = String(Number(Number(v).toPrecision(15)));
  if (!s.includes('e')) return s;
  return Math.abs(Number(v)) >= 1 ? BigInt(s).toString() : Number(s).toFixed(20).replace(/\.?0+$/, '');
}
const column = (ref) => { let n = 0; for (const c of ref.replace(/\d+$/, '')) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };

/** @returns {{sheets: string[], sheet: string, rows: string[][], first: number, notes: string[]}} first は最初の行のシート上の行番号 */
export function readXlsx(bytes, wanted) {
  let total = 0;
  const pick = (test) => unzipSync(bytes, { filter: (f) => {
    if (!test(f.name)) return false;
    if ((total += f.originalSize) > MAX_EXPANDED) throw new Error('ブックを展開した大きさが上限（400MB）を超えます。CSVで保存して読み込んでください');
    return true;
  } });
  let files;
  try { files = pick((n) => /^xl\/(workbook|styles|sharedStrings)\.xml$|^xl\/_rels\/workbook\.xml\.rels$/.test(n)); } catch (e) {
    throw e.message.startsWith('ブック') ? e : new Error('Excelブック（.xlsx）として読めませんでした。パスワード付きや .xls は扱えません');
  }
  const text = (b) => (b ? new TextDecoder().decode(b) : '');
  const book = text(files['xl/workbook.xml']);
  const targets = Object.fromEntries(tags(text(files['xl/_rels/workbook.xml.rels']), 'Relationship').map((r) => [r.Id, r.Target.startsWith('/') ? r.Target.slice(1) : `xl/${r.Target}`]));
  const sheets = tags(book, 'sheet').filter((s) => /worksheets\//.test(targets[s.id] ?? ''));
  const target = sheets.find((s) => s.name === wanted) ?? sheets.find((s) => !s.state || s.state === 'visible') ?? sheets[0];
  if (!target) throw new Error('読み込めるシートがありません');
  const date1904 = ['1', 'true'].includes(tags(book, 'workbookPr')[0]?.date1904);
  const strings = [...text(files['xl/sharedStrings.xml']).matchAll(/<(?:\w+:)?si(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)].map((m) => textOf(m[1] ?? ''));
  const styles = text(files['xl/styles.xml']);
  const codes = Object.fromEntries(tags(styles, 'numFmt').map((f) => [f.numFmtId, f.formatCode]));
  const formats = tags(/<(?:\w+:)?cellXfs\b[\s\S]*?<\/(?:\w+:)?cellXfs>/.exec(styles)?.[0] ?? '', 'xf').map((x) => {
    const code = codes[x.numFmtId];
    return { date: isDate(Number(x.numFmtId ?? 0), code), pad: /^0{2,}$/.test(code ?? '') ? code.length : 0 };
  });

  const xml = text(pick((n) => n === targets[target.id])[targets[target.id]]);
  const count = { hidden: 0, dates: 0, long: 0, errors: 0, uncached: 0, padded: 0 };
  const rows = [];
  let at = -1;
  let col = -1;
  let width = 0;
  const TOKEN = /<(?:\w+:)?(?:row(?=[\s>/])([^>]*)>|c(?=[\s>/])([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>))/g;
  for (const m of xml.matchAll(TOKEN)) {
    if (m[1] !== undefined) {
      const r = /\br="(\d+)"/.exec(m[1]);
      at = r ? Number(r[1]) - 1 : at + 1;
      col = -1;
      if (/\bhidden="(1|true)"/.test(m[1])) count.hidden += 1;
      continue;
    }
    const ref = /\br="([A-Z]+\d+)"/.exec(m[2]);
    col = ref ? column(ref[1]) : col + 1;
    if (m[3] === undefined) continue;
    const type = /\bt="(\w+)"/.exec(m[2])?.[1];
    const raw = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(m[3])?.[1];
    let v;
    if (type === 'inlineStr') v = textOf(m[3]);
    else if (raw === undefined) { if (/<(?:\w+:)?f[\s>/]/.test(m[3])) count.uncached += 1; continue; }
    else if (type === 's') v = strings[Number(raw)] ?? '';
    else if (type === 'b') v = raw === '1' ? 'TRUE' : 'FALSE';
    else if (type === 'str' || type === 'd') v = decode(raw);
    else if (type === 'e') { v = decode(raw); count.errors += 1; } else {
      const f = formats[Number(/\bs="(\d+)"/.exec(m[2])?.[1] ?? 0)];
      if (f?.date && Number(raw) >= 0) { v = serial(Number(raw), date1904); count.dates += 1; } else {
        v = numberText(raw);
        if (/^-?\d{16,}/.test(v)) count.long += 1;
        if (f?.pad > v.length && /^\d+$/.test(v)) { v = v.padStart(f.pad, '0'); count.padded += 1; }
      }
    }
    if (v === '') continue;
    (rows[at] ??= [])[col] = v;
    if (col >= width) width = col + 1;
  }
  const start = rows.findIndex((r) => r);
  if (start < 0) throw new Error(`シート「${target.name}」に値がありません`);
  const body = rows.slice(start);
  for (let i = 0; i < body.length; i++) {
    if (!body[i]) throw new Error(`シート「${target.name}」の${start + i + 1}行目が空行です。途中の空行を取り除いてください`);
    for (let c = 0; c < width; c++) body[i][c] ??= '';
  }
  const merged = tags(xml, 'mergeCell').length;
  const notes = [
    count.dates && `日付・時刻のセル${count.dates}個は「2026-04-01」の形にしました`,
    count.padded && `表示形式で先頭に0を付けたセル${count.padded}個は、表示どおり0を付けました`,
    count.long && `16桁以上の数値が${count.long}個あります。Excelに保存された時点で、下の桁が失われています`,
    count.hidden && `非表示の行${count.hidden}行も対象に含みます`,
    merged && `結合セルが${merged}か所あります。値は左上のセルだけに入ります`,
    count.errors && `エラー値（#N/Aなど）が${count.errors}個あります`,
    count.uncached && `計算結果が保存されていない数式が${count.uncached}個あり、空欄にしました`,
  ].filter(Boolean);
  return { sheets: sheets.map((s) => s.name), sheet: target.name, rows: body, first: start + 1, notes };
}
