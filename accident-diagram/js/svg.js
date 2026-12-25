// SVG要素の組み立てと、線・文字の描画の共通処理。
// Office や印刷でも崩れにくいよう、CSS・marker・filter・clipPath・foreignObject は使わず、基本図形と属性だけで描く。
const NS = 'http://www.w3.org/2000/svg';
export const FONT = "'BIZ UDPGothic','Meiryo','Yu Gothic UI','Yu Gothic','Hiragino Sans','Noto Sans CJK JP',sans-serif";

const n = (v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v);

export function el(name, attrs = {}, ...children) {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) e.setAttribute(k, n(v));
  e.append(...children.filter((c) => c !== null && c !== undefined));
  return e;
}

export const toPath = (pts) => pts.map(([x, y], i) => `${i ? 'L' : 'M'}${n(x)} ${n(y)}`).join('');

// 白黒表示：明るさだけを残す
export function gray(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b).toString(16).padStart(2, '0');
  return `#${y}${y}${y}`;
}
export function tint(hex, t) {
  return `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - t) + 255 * t).toString(16).padStart(2, '0')).join('')}`;
}

// 通過点を滑らかにつなぐ（Catmull-Rom）
export function smooth(points, curve) {
  if (!curve || points.length < 3) return points;
  const out = [points[0]];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const [p1, p2] = [points[i], points[i + 1]];
    const p3 = points[i + 2] ?? p2;
    for (let s = 1; s <= 16; s++) {
      const t = s / 16;
      out.push([0, 1].map((k) => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t ** 3)));
    }
  }
  return out;
}

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const pathLength = (pts) => pts.slice(1).reduce((s, p, i) => s + dist(p, pts[i]), 0);

// 始点から長さ d の位置と向き
export function pointAt(pts, d) {
  for (let i = 1; i < pts.length; i++) {
    const len = dist(pts[i - 1], pts[i]);
    if (d <= len || i === pts.length - 1) {
      const t = len ? Math.min(1, d / len) : 0;
      const [a, b] = [pts[i - 1], pts[i]];
      return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], dir: Math.atan2(b[1] - a[1], b[0] - a[0]) };
    }
    d -= len;
  }
  return { p: pts[0], dir: 0 };
}

export function distToPath([x, y], pts) {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const [[ax, ay], [bx, by]] = [pts[i - 1], pts[i]];
    const l2 = (bx - ax) ** 2 + (by - ay) ** 2;
    const t = l2 ? Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l2)) : 0;
    best = Math.min(best, Math.hypot(x - ax - (bx - ax) * t, y - ay - (by - ay) * t));
  }
  return best;
}

// 先端 tip に、向き dir の矢じり
export function head(tip, dir, size, fill) {
  const at = (back, side) => [tip[0] - Math.cos(dir) * back - Math.sin(dir) * side, tip[1] - Math.sin(dir) * back + Math.cos(dir) * side];
  return el('path', { d: `${toPath([tip, at(size, size * 0.42), at(size, -size * 0.42)])}Z`, fill });
}

export function arrowLine(pts, { stroke, width = 9, dash, size = 46 }) {
  const len = pathLength(pts);
  const s = Math.min(size, len * 0.6);
  const tip = pts.at(-1);
  const back = pointAt(pts, Math.max(0, len - s)).p;
  const dir = Math.atan2(tip[1] - back[1], tip[0] - back[0]);
  // 線の端が矢じりの先から出ないように、手前で止める
  const body = [pts[0]];
  let run = 0;
  for (let i = 1; i < pts.length; i++) {
    run += dist(pts[i - 1], pts[i]);
    if (run >= len - s * 0.8) break;
    body.push(pts[i]);
  }
  body.push(pointAt(pts, len - s * 0.8).p);
  return [el('path', { d: toPath(body), fill: 'none', stroke, 'stroke-width': width, 'stroke-dasharray': dash, 'stroke-linejoin': 'round' }), head(tip, dir, s, stroke)];
}

// 文字幅の見積り（em）。出力先のフォントに左右されないように、半角の大文字を0.75、ほかの半角を0.6、全角を1とする
export const emWidth = (s) => [...s].reduce((w, c) => w + (/[A-Zmw@%]/.test(c) ? 0.75 : /[\u0020-\u007e\uff61-\uff9f]/.test(c) ? 0.6 : 1), 0);

// (x, y) は1行の上下中央。halo を付けると、線や背景と重なっても読める。picture は標識の絵柄の一部で、文字の大きさの確認から除く
export function label(s, x, y, size, { anchor = 'middle', fill = '#111111', weight, halo, picture } = {}) {
  const attrs = { x, y: y + size * 0.36, 'font-size': size, 'font-family': FONT, 'text-anchor': anchor, 'font-weight': weight, 'aria-hidden': picture };
  const g = el('g');
  if (halo) g.append(el('text', { ...attrs, fill: '#ffffff', stroke: '#ffffff', 'stroke-width': size * 0.22, 'stroke-linejoin': 'round' }, s));
  g.append(el('text', { ...attrs, fill }, s));
  return g;
}
