// 座標は、シートの左上を原点とする px（96dpi）。Excelの図形の単位（EMU）は 1px = 9525。
// 行・列の番号は0から数える。
export const EMU = 9525;
export const round = (v) => Math.round(v * 100) / 100;

export class Axis {
  constructor(sizes, def) {
    this.sizes = sizes;
    this.def = Math.max(def, 1);
    this.pos = [0];
    for (const s of sizes) this.pos.push(this.pos[this.pos.length - 1] + s);
  }

  size(i) { return this.sizes[i] ?? this.def; }

  start(i) {
    const n = this.sizes.length;
    return i <= n ? this.pos[i] : this.pos[n] + (i - n) * this.def;
  }

  /** 位置 v を含む行・列と、その左端（上端）からの距離 */
  at(v) {
    const n = this.sizes.length;
    if (v <= 0) return { index: 0, offset: 0 };
    if (v >= this.pos[n]) {
      const k = Math.floor((v - this.pos[n]) / this.def);
      return { index: n + k, offset: v - this.pos[n] - k * this.def };
    }
    let [lo, hi] = [0, n - 1];
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.pos[mid] <= v) lo = mid; else hi = mid - 1;
    }
    return { index: lo, offset: v - this.pos[lo] };
  }

  /** v に最も近い境目の番号 */
  nearest(v) {
    const { index, offset } = this.at(v);
    return offset > this.size(index) / 2 ? index + 1 : index;
  }
}

export const axesOf = (sheet) => ({ x: new Axis(sheet.cols, sheet.defCol), y: new Axis(sheet.rows, sheet.defRow) });

export function colName(c) {
  let s = '';
  for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export const refOf = (r, c) => `${colName(c)}${r + 1}`;
export const rangeToRef = ({ r1, c1, r2, c2 }) => (r1 === r2 && c1 === c2 ? refOf(r1, c1) : `${refOf(r1, c1)}:${refOf(r2, c2)}`);

export function parseRef(ref) {
  const m = /^\$?([A-Z]{1,3})\$?([1-9]\d{0,6})$/.exec(ref ?? '');
  if (!m) return null;
  let c = 0;
  for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64;
  return c > 16384 || Number(m[2]) > 1048576 ? null : { r: Number(m[2]) - 1, c: c - 1 };
}
export function parseRange(ref) {
  const [a, b = a] = (ref ?? '').split(':');
  const [p, q] = [parseRef(a), parseRef(b)];
  return p && q ? { r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) } : null;
}
export const contains = (g, r, c) => r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2;
export const overlaps = (a, b) => a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2;
export const covers = (a, b) => a.r1 <= b.r1 && a.c1 <= b.c1 && a.r2 >= b.r2 && a.c2 >= b.c2;
export function* cellsIn({ r1, c1, r2, c2 }) {
  for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) yield [r, c];
}

/**
 * 図形の配置（アンカー）が表す矩形。Excelは、回転が縦向きに近い図形（45〜135度、225〜315度）では、
 * 幅と高さを入れ替えた矩形をアンカーに記録する。中心は同じ。
 */
export function anchorBox({ x, y, w, h, rot }) {
  const a = ((rot % 180) + 180) % 180;
  if (a < 45 || a >= 135) return { x, y, w, h };
  return { x: x + (w - h) / 2, y: y + (h - w) / 2, w: h, h: w };
}
