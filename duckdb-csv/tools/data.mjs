// 架空の2つの表と、その正解を作る。正解は作るときに決めたもので、突合の計算結果は使わない。
// 使い方：node duckdb-csv/tools/data.mjs 出力先 行数（1000の倍数）
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HEAD_A = ['宛名番号', '整理番号', '氏名', '区分コード', '地区', '金額', '更新日', '備考'];
export const HEAD_B = ['宛名番号', '氏名', '金額', '収納日', '備考'];
const SEI = ['架空', '見本', '試験', '仮名', '髙例', '例﨑', '仮田'];
const MEI = ['一郎', '花子', '次郎', '光', '梅子', '三千代', 'ミドリ'];
const NOTES = ['', '', '', '', '①確認済み', '住所、カンマ,あり', '引用符"あり"', '改行\nあり', '～―‐', '0012'];
const comma = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');

export function make(n, seed = 79) {
  let s = seed;
  const rand = (k) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 2 ** 32) * k); };
  const a = [];
  const b = []; // {row, from: 相手のAの行（複数可）, cat}
  const pairs = []; // [判定, Aの行, Bの元の順番]
  const sums = {}; // 区分コード → {n, tenths, blank, bad}
  const id = (i) => String(i * 7 + 13).padStart(10, '0');
  for (let i = 0; i < n; i++) {
    const m = i % 1000;
    const shared = m === 18 || m === 20 ? i - 1 : i; // 18・20 は前の行と同じキー
    const key = m === 21 ? '' : id(shared);
    const yen = rand(300_000);
    const minus = m % 97 === 0;
    const tenth = m % 211 === 0 ? 5 : 0;
    const special = m === 30 ? '' : m === 31 ? '不明' : null;
    const amount = special ?? `${minus ? '△' : ''}${comma(yen)}${tenth ? '.5' : ''}`;
    const code = `0${1 + rand(5)}`;
    const name = `${SEI[rand(7)]}　${MEI[rand(7)]}`;
    a.push([key, `9${String(i).padStart(19, '0')}`, name, code, `第${1 + rand(9)}地区`, amount, `2026-${String(1 + rand(12)).padStart(2, '0')}-${String(1 + rand(28)).padStart(2, '0')}`, NOTES[rand(10)]]);
    const g = (sums[code] ??= { n: 0, tenths: 0n, blank: 0, bad: 0 });
    g.n += 1;
    if (special === '') g.blank += 1; else if (special) g.bad += 1; else g.tenths += BigInt(yen * 10 + tenth) * (minus ? -1n : 1n);

    const line = i + 2;
    const pay = (extra = 0) => [key, name, special ?? `${minus ? '-' : ''}${yen + extra}${tenth ? '.5' : ''}`, `2026-10-${String(1 + rand(28)).padStart(2, '0')}`, NOTES[rand(10)]];
    const add = (row, links) => { b.push(row); for (const [cat, at] of links) pairs.push([cat, at, b.length - 1]); };
    if (m < 5) { pairs.push([4, line, null]); add([`8${key.slice(1)}`, ...pay().slice(1)], [[5, null]]); } // Aだけ・Bだけ
    else if (m < 15) add(pay(1), [[2, line]]); // 金額が1円違う
    else if (m < 17) { add(pay(), [[3, line]]); add(pay(100), [[3, line]]); } // 1対2
    else if (m === 17 || m === 19) { /* 次の行でまとめて作る */ }
    else if (m === 18) add(pay(), [[3, line - 1], [3, line]]); // 2対1
    else if (m === 20) { add(pay(), [[3, line - 1], [3, line]]); add(pay(), [[3, line - 1], [3, line]]); } // 2対2
    else if (m === 21) { pairs.push([6, line, null]); add(pay(), [[7, null]]); } // キーが空欄
    else add(pay(), [[1, line]]);
  }
  // Bの順番を入れ替える
  const order = b.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) { const j = rand(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
  const where = new Int32Array(b.length);
  order.forEach((from, to) => { where[from] = to + 2; });
  const truth = pairs.map(([cat, x, y]) => [cat, x ?? '', y === null ? '' : where[y]].join('|')).sort();
  return { a, b: order.map((i) => b[i]), truth, sums, headA: HEAD_A, headB: HEAD_B };
}

const cell = (v) => (/[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
export const csv = (head, rows, sep = ',') => [head, ...rows].map((r) => `${r.map((v) => (v.includes(sep) ? `"${v.replaceAll('"', '""')}"` : cell(v))).join(sep)}\r\n`).join('');

let table;
/** Shift_JIS（CP932）にする。表せない文字があれば例外 */
export function cp932(text) {
  if (!table) {
    table = new Map();
    const d = new TextDecoder('shift_jis', { fatal: true });
    const put = (bytes) => { try { const c = d.decode(Uint8Array.from(bytes)); if ([...c].length === 1 && !/[\ue000-\uf8ff]/.test(c) && !table.has(c)) table.set(c, bytes); } catch { /* 割り当てのない番号 */ } };
    for (let i = 0; i < 256; i++) put([i]);
    for (const h of [...Array(0x20).keys()].map((i) => i + 0x80).concat([...Array(0x1d).keys()].map((i) => i + 0xe0))) for (let l = 0x40; l < 0xfd; l++) if (h > 0x80) put([h, l]);
  }
  const out = Buffer.alloc(text.length * 2);
  let n = 0;
  for (const c of text) { const b = table.get(c); if (!b) throw new Error(`CP932 にない文字：${c}`); for (const x of b) out[n++] = x; }
  return out.subarray(0, n);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [dir, n = '1000'] = process.argv.slice(2);
  if (!dir || Number(n) % 1000) throw new Error('出力先と、1000の倍数の行数を指定してください');
  const d = make(Number(n));
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'a-cp932.csv'), cp932(csv(d.headA, d.a)));
  await writeFile(path.join(dir, 'b-utf8.csv'), `\ufeff${csv(d.headB, d.b)}`);
  console.log(`${dir} に A ${d.a.length}行・B ${d.b.length}行を作りました`);
}
