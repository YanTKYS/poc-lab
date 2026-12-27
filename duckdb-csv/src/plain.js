// 比較用：DuckDB を使わず、JavaScript の配列と Map だけで同じ計算をする。
import { toCsv } from './text.js';
import { BLANK, LEADING_ZERO, LIMITS, LONG_DIGITS, NUMBER, NUMERIC, tooMany } from './spec.js';

const numeric = new RegExp(NUMERIC);
const zero = new RegExp(LEADING_ZERO);
const long = new RegExp(LONG_DIGITS);
const blank = new RegExp(BLANK);

/** 数値の形なら 10^-6 単位の整数、違えば null */
export function toUnits(v) {
  if (!numeric.test(v)) return null;
  const s = v.replace(/[ 　,+]/g, '');
  const minus = /^[-△▲−]/.test(s);
  const [i, f = ''] = (minus ? s.slice(1) : s).split('.');
  const n = BigInt(i + f.padEnd(6, '0'));
  return minus ? -n : n;
}
export function fromUnits(n) {
  const s = (n < 0n ? -n : n).toString().padStart(7, '0');
  return (n < 0n ? '-' : '') + `${s.slice(0, -6)}.${s.slice(-6)}`.replace(/\.?0+$/, '');
}
const comparable = (v, asNumber, trim) => {
  if (asNumber) { const n = toUnits(v); if (n !== null) return `n${n}`; }
  return `s${trim ? v.replace(/^[ 　]+|[ 　]+$/g, '') : v}`;
};
/** 複数列のキーを1つの文字列にする。どれかが空欄なら null */
function keyOf(row, keys, trim) {
  let k = '';
  for (const { at, asNumber } of keys) {
    if (blank.test(row[at])) return null;
    const c = comparable(row[at], asNumber, trim);
    k += `${c.length}:${c}`;
  }
  return k;
}

export class PlainEngine {
  tables = {};

  async load(slot, { rows, width, first }) {
    this.tables[slot] = { rows, width, first };
    this.result = null;
    const stat = Array.from({ length: width }, () => ({ filled: 0, numeric: 0, zero: 0, long: 0 }));
    for (const r of rows) for (let c = 0; c < width; c++) {
      if (blank.test(r[c])) continue;
      const s = stat[c];
      s.filled += 1;
      if (numeric.test(r[c])) s.numeric += 1;
      if (zero.test(r[c])) s.zero += 1;
      if (long.test(r[c])) s.long += 1;
    }
    return stat;
  }

  /** 結果の1行は数値の配列。画面と保存のときに、元の値を取り出して文字列にする */
  async match({ keys, compare, trim }) {
    const { rows: a } = this.tables.A;
    const { rows: b } = this.tables.B;
    const side = (rows, s) => {
      const groups = new Map();
      const ks = keys.map((k) => ({ at: k[s], asNumber: k.asNumber }));
      const own = rows.map((r, i) => {
        const k = keyOf(r, ks, trim);
        if (k !== null) { const g = groups.get(k); if (g) g.push(i); else groups.set(k, [i]); }
        return k;
      });
      return { groups, own };
    };
    const A = side(a, 'a');
    const B = side(b, 'b');
    let total = 0;
    for (const k of A.own) total += (k !== null && B.groups.get(k)?.length) || 1;
    for (const k of B.own) if (k === null || !A.groups.has(k)) total += 1;
    if (total > LIMITS.maxPairs) throw tooMany(total);
    const out = [];
    const differs = (x, y) => {
      const d = [];
      compare.forEach((c, i) => { if (x[c.a] !== y[c.b] && comparable(x[c.a], c.asNumber, trim) !== comparable(y[c.b], c.asNumber, trim)) d.push(i); });
      return d;
    };
    A.own.forEach((k, i) => {
      if (k === null) { out.push({ cat: 6, a: i, b: -1, na: 0, nb: 0, d: [] }); return; }
      const na = A.groups.get(k).length;
      const hit = B.groups.get(k);
      if (!hit) { out.push({ cat: 4, a: i, b: -1, na, nb: 0, d: [] }); return; }
      for (const j of hit) {
        const d = differs(a[i], b[j]);
        out.push({ cat: na > 1 || hit.length > 1 ? 3 : d.length ? 2 : 1, a: i, b: j, na, nb: hit.length, d });
      }
    });
    B.own.forEach((k, j) => {
      if (k === null) out.push({ cat: 7, a: -1, b: j, na: 0, nb: 0, d: [] });
      else if (!A.groups.has(k)) out.push({ cat: 5, a: -1, b: j, na: 0, nb: B.groups.get(k).length, d: [] });
    });
    const counts = {};
    const seen = { a: new Uint8Array(a.length), b: new Uint8Array(b.length) };
    for (const r of out) {
      const c = (counts[r.cat] ??= { rows: 0, a: 0, b: 0 });
      c.rows += 1;
      for (const s of ['a', 'b']) if (r[s] >= 0 && !seen[s][r[s]]) { seen[s][r[s]] = 1; c[s] += 1; }
    }
    this.result = { op: 'match', rows: out, compare };
    return { counts, total: out.length };
  }

  async duplicates({ keys, trim }) {
    const { rows } = this.tables.A;
    const groups = new Map();
    let blanks = 0;
    rows.forEach((r, i) => {
      const k = keyOf(r, keys.map((c) => ({ at: c.a, asNumber: c.asNumber })), trim);
      if (k === null) { blanks += 1; return; }
      const g = groups.get(k);
      if (g) g.push(i); else groups.set(k, [i]);
    });
    const out = [];
    let g = 0;
    for (const list of groups.values()) if (list.length > 1) { g += 1; for (const i of list) out.push({ g, n: list.length, a: i }); }
    this.result = { op: 'duplicates', rows: out };
    return { groups: g, blanks, total: out.length };
  }

  async aggregate({ by, sums, trim }) {
    const { rows } = this.tables.A;
    const groups = new Map();
    const fresh = (first) => ({ first, n: 0, sum: sums.map(() => 0n), blank: sums.map(() => 0), bad: sums.map(() => 0) });
    const all = fresh(null);
    for (const r of rows) {
      const k = by.map((c) => { const v = blank.test(r[c.at]) ? '' : comparable(r[c.at], c.asNumber, trim); return `${v.length}:${v}`; }).join('');
      let g = groups.get(k);
      if (!g) groups.set(k, g = fresh(by.map((c) => r[c.at])));
      g.n += 1;
      all.n += 1;
      sums.forEach((c, i) => {
        if (blank.test(r[c])) { g.blank[i] += 1; all.blank[i] += 1; return; }
        const v = toUnits(r[c]);
        if (v === null) { g.bad[i] += 1; all.bad[i] += 1; } else { g.sum[i] += v; all.sum[i] += v; }
      });
    }
    const flat = (g) => [String(g.n), ...sums.flatMap((_, i) => [fromUnits(g.sum[i]), String(g.blank[i]), String(g.bad[i])])];
    this.result = { op: 'aggregate', rows: [...groups.values()].map((g) => [...g.first, ...flat(g)]) };
    return { all: flat(all), total: groups.size };
  }

  #cells(r) {
    const { op, compare } = this.result;
    if (op === 'aggregate') return r;
    const { A, B } = this.tables;
    const side = (t, i) => (i < 0 ? Array(t.width + 1).fill('') : [String(i + t.first), ...t.rows[i]]);
    if (op === 'duplicates') return [String(r.g), String(r.n), ...side(A, r.a)];
    const count = (n) => (r.cat >= 6 ? '' : String(n));
    return [String(r.cat), r.d.map((i) => compare[i].label).join('、'), count(r.na), count(r.nb), ...side(A, r.a), ...side(B, r.b)];
  }

  #pick(cat) { return cat ? this.result.rows.filter((r) => r.cat === cat) : this.result.rows; }

  async page({ cat, from, size }) { return this.#pick(cat).slice(from, from + size).map((r) => this.#cells(r)); }

  async csv({ cat, head, labels }) {
    const rows = this.#pick(cat);
    const parts = [toCsv([head])];
    for (let i = 0; i < rows.length; i += 5000) parts.push(toCsv(rows.slice(i, i + 5000).map((r) => { const c = this.#cells(r); if (labels) c[0] = labels[c[0]]; return c; })));
    return new Blob(parts);
  }
}
