// 図の部品を SVG にする。文字は textContent で入れるので、入力がタグとして働くことはない。
import { FONT, LINE } from './text.js';

const NS = 'http://www.w3.org/2000/svg';
const r = (v) => Math.round(v * 100) / 100;

export function el(name, attrs = {}, text) {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) e.setAttribute(k, typeof v === 'number' ? r(v) : v);
  if (text !== undefined) e.textContent = text;
  return e;
}

function textRows(lines, x, y, size, o = {}) {
  return lines.map((l, i) => {
    const t = el('text', { x: o.align === 'right' ? x + o.w : x, 'text-anchor': o.align === 'right' ? 'end' : null, y: y + i * size * LINE + size * 1.05, 'font-size': size, 'font-weight': o.bold ? 'bold' : null, fill: o.color ?? '#111111' }, l);
    t.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
    return t;
  });
}

export function draw(o) {
  const g = el('g', { 'data-kind': o.t, 'data-id': o.id ?? null });
  const k = o.k ?? 1;
  if (o.t === 'lines') {
    for (const s of o.segs) {
      g.append(el('line', { x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, stroke: '#222222', 'stroke-width': 1.3 * k, 'stroke-linecap': s.dash ? 'butt' : 'square', 'stroke-dasharray': s.dash ? s.dash.map(r).join(' ') : null }));
    }
  } else if (o.t === 'box') {
    g.append(el('rect', { x: o.x, y: o.y, width: o.w, height: o.h, fill: o.fill, stroke: '#222222', 'stroke-width': o.stroke, 'stroke-dasharray': o.dash ? '3 3' : null }));
    let y = o.y + 8 * k;
    for (const p of o.paras) {
      g.append(...textRows(p.lines, o.x + 8 * k, y, p.size, p));
      y += p.lines.length * p.size * LINE;
    }
  } else g.append(...textRows(o.lines, o.x, o.y, o.size, o));
  return g;
}

// 大きさの単位は px（96dpi）。印刷用のページは mm を指定する
export function svgPage({ w, h, objects }, { mm = false } = {}) {
  const unit = (v) => (mm ? `${r((v * 25.4) / 96)}mm` : r(v));
  const svg = el('svg', { viewBox: `0 0 ${r(w)} ${r(h)}`, width: unit(w), height: unit(h), 'font-family': FONT });
  svg.append(el('rect', { x: 0, y: 0, width: w, height: h, fill: '#ffffff' }), ...objects.map(draw));
  return svg;
}

export const svgString = (svg) => `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(svg)}`;

export async function pngBlob(sheet) {
  const scale = Math.min(2, 12000 / Math.max(sheet.w, sheet.h), Math.sqrt(60e6 / (sheet.w * sheet.h)));
  const url = URL.createObjectURL(new Blob([svgString(svgPage(sheet))], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(sheet.w * scale);
    canvas.height = Math.ceil(sheet.h * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((done) => { canvas.toBlob(done, 'image/png'); });
    if (!blob) throw new Error('PNG を作れませんでした。');
    return blob;
  } finally { URL.revokeObjectURL(url); }
}
