// シーンをSVGにする。文字は必ず textContent、値は setAttribute で入れ、入力をHTMLとして解釈しない。
import { INK, itemRect } from './scene.js';
import { LINE, pad } from './geometry.js';

const NS = 'http://www.w3.org/2000/svg';
export const FONT = 'Meiryo, "Yu Gothic UI", "Yu Gothic", "Hiragino Sans", "Noto Sans CJK JP", sans-serif';
const n = (v) => String(Math.round(v * 100) / 100);

export function el(tag, attrs = {}, ...children) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) e.setAttribute(k, typeof v === 'number' ? n(v) : v);
  e.append(...children);
  return e;
}
const pathOf = (pts, closed) => `M${pts.map((p) => `${n(p.x)} ${n(p.y)}`).join('L')}${closed ? 'Z' : ''}`;

/** 矢じりの形と、矢じりに重ならないよう短くした端点。 */
function arrow(tip, from, sw) {
  const len = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const u = { x: (tip.x - from.x) / len, y: (tip.y - from.y) / len };
  const size = 6 + sw * 2;
  const base = { x: tip.x - u.x * size, y: tip.y - u.y * size };
  const half = size * 0.5;
  return { base, pts: [tip, { x: base.x - u.y * half, y: base.y + u.x * half }, { x: base.x + u.y * half, y: base.y - u.x * half }] };
}

function lineNodes(i) {
  const color = i.color || INK;
  const pts = [...i.pts];
  const heads = [];
  if (i.head) { const a = arrow(pts.at(-1), pts.at(-2), i.sw); pts[pts.length - 1] = a.base; heads.push(a.pts); }
  if (i.tail) { const a = arrow(pts[0], pts[1], i.sw); pts[0] = a.base; heads.push(a.pts); }
  return [
    el('path', { d: pathOf(pts, i.closed), fill: 'none', stroke: color, 'stroke-width': i.sw, 'stroke-dasharray': i.dash?.map(n).join(' '), 'stroke-linejoin': 'round' }),
    ...heads.map((p) => el('path', { d: pathOf(p, true), fill: color })),
  ];
}
export function trianglePoints(i) {
  return [{ x: i.x + i.w / 2, y: i.y }, { x: i.x + i.w, y: i.y + i.h }, { x: i.x, y: i.y + i.h }];
}
function shapeNodes(i) {
  const style = { fill: i.fill, stroke: i.stroke || INK, 'stroke-width': i.sw, 'stroke-linejoin': 'round' };
  const node = i.shape === 'ellipse' ? el('ellipse', { cx: i.x + i.w / 2, cy: i.y + i.h / 2, rx: i.w / 2, ry: i.h / 2, ...style })
    : i.shape === 'triangle' ? el('path', { d: pathOf(trianglePoints(i), true), ...style })
      : el('rect', { x: i.x, y: i.y, width: i.w, height: i.h, rx: i.shape === 'round' ? i.w * 0.28 : undefined, ...style });
  if (!i.text) return [node];
  const cy = i.y + i.h * (i.shape === 'triangle' ? 0.68 : 0.5);
  return [node, el('text', { x: i.x + i.w / 2, y: cy + i.fs * 0.36, 'text-anchor': 'middle', 'font-size': i.fs, fill: i.color || INK }, i.text)];
}
function textNodes(i) {
  const t = el('text', {
    'font-size': i.fs, 'font-weight': i.bold ? 'bold' : undefined, 'text-anchor': i.align === 'middle' ? 'middle' : undefined, fill: i.color || INK,
    ...(i.halo ? { stroke: '#ffffff', 'stroke-width': i.fs * 0.28, 'stroke-linejoin': 'round', 'paint-order': 'stroke' } : {}),
  });
  i.lines.forEach((s, k) => t.append(el('tspan', { x: i.x, y: i.y + i.fs * (1.02 + k * LINE) }, s)));
  if (!i.cover) return [t];
  const r = pad(itemRect(i), 1);
  return [el('rect', { x: r.x, y: r.y, width: r.w, height: r.h, fill: '#ffffff' }), t];
}
export const nodesOf = (i) => (i.t === 'line' ? lineNodes(i) : i.t === 'shape' ? shapeNodes(i) : textNodes(i));

/** 画面用。グループごとに data 属性と、選択用の透明な当たり判定を付ける。 */
export function drawGroups(groups) {
  return groups.map((g) => {
    const e = el('g', { 'data-id': g.id, 'data-kind': g.kind });
    e.append(el('title', {}, g.title));
    if (g.hit) for (const pts of Array.isArray(g.hit[0]) ? g.hit : [g.hit]) e.append(el('path', { d: pathOf(pts, Array.isArray(g.hit[0])), fill: 'none', stroke: 'transparent', 'stroke-width': 14, 'pointer-events': 'stroke' }));
    for (const i of g.items) { const nodes = nodesOf(i); if (i.label) nodes.forEach((v) => v.setAttribute('data-label', '')); e.append(...nodes); }
    return e;
  });
}

/** 出力する用紙のSVG。寸法は mm で持たせる。 */
export function sheetSvg(sheet) {
  const svg = el('svg', { xmlns: NS, width: `${sheet.mm[0]}mm`, height: `${sheet.mm[1]}mm`, viewBox: `0 0 ${n(sheet.w)} ${n(sheet.h)}`, 'font-family': FONT });
  svg.append(el('rect', { x: 0, y: 0, width: sheet.w, height: sheet.h, fill: '#ffffff' }));
  for (const g of sheet.groups) svg.append(el('g', {}, ...g.items.flatMap(nodesOf)));
  return svg;
}
export const svgText = (svg) => `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(svg)}\n`;

/** SVGをPNGにする。既定は約288dpi。 */
export async function sheetPng(sheet, ratio = 3) {
  const svg = sheetSvg(sheet);
  const [w, h] = [Math.round(sheet.w * ratio), Math.round(sheet.h * ratio)];
  svg.setAttribute('width', w);
  svg.setAttribute('height', h);
  const url = URL.createObjectURL(new Blob([svgText(svg)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
    return await new Promise((ok, ng) => { canvas.toBlob((b) => (b ? ok(b) : ng(new Error('PNGを作成できませんでした'))), 'image/png'); });
  } finally { URL.revokeObjectURL(url); }
}
