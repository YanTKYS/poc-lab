// 図形の一覧を SVG の文字列にする
import { esc } from './xml.js';
import { FONT, LINE } from './text.js';

const n = (v) => Math.round(v * 100) / 100;
const stroke = (o) => `stroke="${o.stroke ?? o.color}" stroke-width="${o.sw ?? 1}"${o.dash ? ' stroke-dasharray="6 3"' : ''}`;

function lines(list, x, y, w, { size, bold, color, align, strike }) {
  const [tx, anchor] = align === 'right' ? [x + w, 'end'] : align === 'center' ? [x + w / 2, 'middle'] : [x, 'start'];
  return list.map((t, i) => (t ? `<text x="${n(tx)}" y="${n(y + i * size * LINE + size * 1.05)}" font-size="${size}"${anchor === 'start' ? '' : ` text-anchor="${anchor}"`}${bold ? ' font-weight="bold"' : ''}${strike ? ' text-decoration="line-through"' : ''} fill="${color}" xml:space="preserve">${esc(t)}</text>` : '')).join('');
}
function draw(o, interactive) {
  if (o.t === 'rect') return `<rect x="${n(o.x)}" y="${n(o.y)}" width="${n(o.w)}" height="${n(o.h)}" fill="${o.fill}" ${stroke(o)}/>`;
  if (o.t === 'dot') return `<circle cx="${n(o.x + o.w / 2)}" cy="${n(o.y + o.h / 2)}" r="${o.w / 2}" fill="${o.fill}"/>`;
  if (o.t === 'text') return lines(o.lines, o.x, o.y, o.w, o);
  if (o.t === 'path') return `<path d="M${o.pts.map((p) => p.map(n).join(' ')).join('L')}" fill="none" ${stroke(o)}${o.arrow ? ' marker-end="url(#arrow)"' : ''}/>`;
  const total = o.paras.reduce((a, p) => a + p.lines.length * p.size * LINE, 0);
  let y = o.middle ? o.y + (o.h - total) / 2 : o.y + o.pad;
  let s = `<rect x="${n(o.x)}" y="${n(o.y)}" width="${n(o.w)}" height="${n(o.h)}" fill="${o.fill}" ${stroke(o)}/>`;
  if (o.stripe) s += `<rect x="${n(o.x)}" y="${n(o.y)}" width="4" height="${n(o.h)}" fill="${o.stripe}"/>`;
  const x = o.x + o.pad + (o.stripe !== undefined ? 2 : 0);
  for (const p of o.paras) { s += lines(p.lines, x, y, o.x + o.w - o.pad - x, p); y += p.lines.length * p.size * LINE; }
  if (o.more) s += lines([o.more], o.x, o.y + 2, o.w - 5, { size: 8, color: '#4a5360', align: 'right' });
  if (o.title) s = `<title>${esc(o.title)}</title>${s}`;
  return interactive && o.id ? `<g data-id="${o.id}" tabindex="0" role="button" aria-label="${esc(o.title)}">${s}</g>` : `<g>${s}</g>`;
}
/** interactive: 画面用（札を選べる） */
export function toSvg(page, { interactive = false, scale = 1, background = '#ffffff' } = {}) {
  const [w, h] = [n(page.w), n(page.h)];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w * scale)}" height="${n(h * scale)}" viewBox="0 0 ${w} ${h}" font-family="${esc(FONT)}"><defs><marker id="arrow" viewBox="0 0 8 8" refX="7.5" refY="4" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L8 4L0 8z" fill="#5a2ca0"/></marker></defs><rect width="${w}" height="${h}" fill="${background}"/>${page.objects.map((o) => draw(o, interactive)).join('')}</svg>`;
}
