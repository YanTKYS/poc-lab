// 描くものの一覧（layout.js）→ SVG。画面・SVG出力・PNG出力・印刷で共通に使う。
import { esc } from './xml.js';

const FONT = "'Yu Gothic UI','Meiryo','MS PGothic','Hiragino Sans','Noto Sans CJK JP','IPAPGothic',sans-serif";
const n = (v) => String(Math.round(v * 1000) / 1000);
const dash = (p) => (p.dash ? ` stroke-dasharray="${n(Math.max(1.2, p.width * 3))} ${n(Math.max(0.9, p.width * 2))}"` : '');

function text(p, x, w, y, h) {
  const lh = p.size * 1.3;
  const tx = p.align === 'left' ? x + 0.5 : x + w / 2;
  const top = y + (h - p.lines.length * lh) / 2;
  const base = `x="${n(tx)}" font-size="${n(p.size)}" font-weight="${p.bold ? 700 : 400}" text-anchor="${p.align === 'left' ? 'start' : 'middle'}" fill="${p.color}"`;
  const halo = p.halo ? ' stroke="#ffffff" stroke-width="0.9" stroke-linejoin="round" paint-order="stroke"' : '';
  return p.lines.map((l, i) => `<text ${base}${halo} y="${n(top + i * lh + lh / 2 + p.size * 0.36)}" xml:space="preserve">${esc(l)}</text>`).join('');
}

function line(p) {
  const len = Math.hypot(p.x2 - p.x1, p.y2 - p.y1) || 1;
  const ux = (p.x2 - p.x1) / len;
  const uy = (p.y2 - p.y1) / len;
  const head = p.arrow ? Math.min(len * 0.6, p.width * 3 + 1.2) : 0;
  const ex = p.x2 - ux * head * 0.8;
  const ey = p.y2 - uy * head * 0.8;
  const d = `x1="${n(p.x1)}" y1="${n(p.y1)}" x2="${n(ex)}" y2="${n(ey)}"`;
  const hw = head * 0.42;
  const tri = `${n(p.x2)},${n(p.y2)} ${n(p.x2 - ux * head - uy * hw)},${n(p.y2 - uy * head + ux * hw)} ${n(p.x2 - ux * head + uy * hw)},${n(p.y2 - uy * head - ux * hw)}`;
  let out = '';
  if (p.halo) {
    out += `<line ${d} stroke="#ffffff" stroke-width="${n(p.width + 1)}"/>`;
    if (p.arrow) out += `<polygon points="${tri}" fill="#ffffff" stroke="#ffffff" stroke-width="1" stroke-linejoin="round"/>`;
  }
  out += `<line ${d} stroke="${p.stroke}" stroke-width="${n(p.width)}"${dash(p)}/>`;
  if (p.arrow) out += `<polygon points="${tri}" fill="${p.stroke}"/>`;
  return out;
}

function shape(p, imageHref) {
  const stroke = `fill="${p.fill ?? 'none'}" stroke="${p.stroke}" stroke-width="${n(p.width ?? 0)}"${dash(p)}`;
  switch (p.k) {
    case 'image': return `<image href="${esc(imageHref(p.imageId))}" x="${n(p.x)}" y="${n(p.y)}" width="${n(p.w)}" height="${n(p.h)}" opacity="${n(p.opacity)}" preserveAspectRatio="none"/>`;
    case 'line': return line(p);
    case 'text': return text(p, p.x, p.w, p.y, p.h);
    case 'ellipse': {
      const g = `cx="${n(p.x + p.w / 2)}" cy="${n(p.y + p.h / 2)}" rx="${n(p.w / 2)}" ry="${n(p.h / 2)}"`;
      return (p.halo ? `<ellipse ${g} fill="none" stroke="#ffffff" stroke-width="${n(p.width + 0.8)}"/>` : '')
        + `<ellipse ${g} ${stroke}/>${p.lines ? text(p, p.x, p.w, p.y, p.h) : ''}`;
    }
    default: {
      const r = p.k === 'badge' ? ` rx="${n(p.h / 2)}"` : '';
      return `<rect x="${n(p.x)}" y="${n(p.y)}" width="${n(p.w)}" height="${n(p.h)}"${r} ${stroke}/>${p.lines ? text(p, p.x, p.w, p.y, p.h) : ''}`;
    }
  }
}

/** 図面の中身。interactive のときだけ、つかみ先を data 属性に書く。 */
export function svgBody(layout, imageHref, interactive = false) {
  return layout.prims.map((p, i) => {
    const s = shape(p, imageHref);
    if (!interactive || !p.ref) return s;
    return `<g data-prim="${i}" data-type="${p.ref.type}">${s}</g>`;
  }).join('');
}

/** 単独で開けるSVGファイル。画像は data URI で埋め込む。 */
export function svgFile(layout, imageHref, title) {
  const { w, h } = layout;
  return `${'<?xml version="1.0" encoding="UTF-8"?>\n'}<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}" font-family="${esc(FONT)}"><title>${esc(title)}</title><rect width="${w}" height="${h}" fill="#ffffff"/>${svgBody(layout, imageHref)}</svg>`;
}
export { FONT };
