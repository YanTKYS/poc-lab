// 配置図をSVGの文字列にする。編集画面・比較用のプレビュー・SVG/PNG出力のすべてが、この描画を使う。
import { encode } from './xml.js';
import { anchorBox, axesOf, parseRange, contains, round } from './grid.js';
import { BORDER_PX, remainingEdges } from './cells.js';

const FONT = "'Yu Gothic UI','Yu Gothic','Meiryo','Hiragino Sans','Noto Sans CJK JP','IPAexGothic',sans-serif";
const LINE = 1.25;

const charWidth = (ch) => (/[\u0000-\u00ff\uff61-\uff9f]/.test(ch) ? 0.55 : 1);
const textWidth = (s) => Array.from(s).reduce((sum, ch) => sum + charWidth(ch), 0);

// 幅は文字数から見積もる（端末のフォントで少し変わる）
function wrapLines(text, em, wrap) {
  return text.split('\n').flatMap((line) => {
    if (!wrap || em < 1 || textWidth(line) <= em) return [line];
    const rows = [''];
    let w = 0;
    for (const ch of line) {
      const cw = charWidth(ch);
      if (w + cw > em && rows[rows.length - 1]) { rows.push(''); w = 0; }
      rows[rows.length - 1] += ch;
      w += cw;
    }
    return rows;
  });
}

const UPRIGHT_TURN = /[ー－―‐\-—–〜～~…（）()「」『』【】〔〕［］[\]〈〉《》<>：:＝=]/;

export function textSvg(o, padX, padY) {
  if (!o.text) return '';
  const attrs = `font-size="${round(o.size)}" fill="${o.color}"${o.bold ? ' font-weight="bold"' : ''}`;
  const px = Math.min(padX, o.w * 0.1);
  const py = Math.min(padY, o.h * 0.1);
  if (o.vertical) {
    const per = Math.max(1, Math.floor((o.h - py * 2) / (o.size * 1.05)));
    const columns = o.text.split('\n').flatMap((line) => {
      const chars = Array.from(line);
      return Array.from({ length: Math.max(1, Math.ceil(chars.length / per)) }, (_, i) => chars.slice(i * per, (i + 1) * per));
    });
    const pitch = o.size * LINE;
    const right = o.x + o.w / 2 + (pitch * columns.length) / 2;
    return `<g ${attrs} text-anchor="middle">${columns.map((chars, i) => {
      const cx = right - pitch * (i + 0.5);
      const top = o.y + (o.h - chars.length * o.size * 1.05) / 2;
      return chars.map((ch, j) => {
        const cy = top + o.size * 1.05 * (j + 0.5);
        const turn = UPRIGHT_TURN.test(ch) ? ` transform="rotate(90 ${round(cx)} ${round(cy)})"` : '';
        return `<text x="${round(cx)}" y="${round(cy + o.size * 0.35)}"${turn}>${encode(ch)}</text>`;
      }).join('');
    }).join('')}</g>`;
  }
  const lines = wrapLines(o.text, (o.w - px * 2) / o.size, o.wrap);
  const height = lines.length * o.size * LINE;
  const top = o.valign === 'top' ? o.y + py : o.valign === 'bottom' ? o.y + o.h - py - height : o.y + (o.h - height) / 2;
  const [x, anchor] = { left: [o.x + px, 'start'], right: [o.x + o.w - px, 'end'] }[o.align] ?? [o.x + o.w / 2, 'middle'];
  return `<g ${attrs} text-anchor="${anchor}">${lines.map((line, i) => (line ? `<text x="${round(x)}" y="${round(top + o.size * (LINE * i + 1))}" xml:space="preserve">${encode(line)}</text>` : '')).join('')}</g>`;
}

function shapeSvg(o, images) {
  const { x, y, w, h } = o;
  const paint = `fill="${o.fill ?? 'none'}" ${o.stroke ? `stroke="${o.stroke}" stroke-width="${o.sw}"` : 'stroke="none"'}`;
  const poly = (...pts) => `<polygon points="${pts.map((p) => p.map(round).join(',')).join(' ')}" ${paint}/>`;
  switch (o.shape) {
    case 'ellipse': return `<ellipse cx="${round(x + w / 2)}" cy="${round(y + h / 2)}" rx="${round(w / 2)}" ry="${round(h / 2)}" ${paint}/>`;
    case 'roundRect': return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${round(Math.min(w, h) / 6)}" ${paint}/>`;
    case 'triangle': return poly([x + w / 2, y], [x + w, y + h], [x, y + h]);
    case 'diamond': return poly([x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]);
    case 'line': return `<line x1="${x}" y1="${o.flip ? y + h : y}" x2="${round(x + w)}" y2="${o.flip ? y : round(y + h)}" stroke="${o.stroke ?? '#000000'}" stroke-width="${o.sw}"/>`;
    case 'image': return images[o.img] ? `<image x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="none" href="${images[o.img]}"/>` : '';
    case 'locked': return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#f2f2f2" fill-opacity="0.6" stroke="#8a8a8a" stroke-dasharray="5 3"/>`;
    default: return `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${paint}/>`;
  }
}

export function objectSvg(o, images) {
  if (o.hidden) return '';
  const cell = o.src?.type === 'cells';
  const text = o.shape === 'line' || o.shape === 'image' ? '' : textSvg(o, cell ? 2 : 9.6, cell ? 1 : 4.8);
  // 透明な図形もつかめるように、見えない当たり判定を重ねる
  const hit = o.shape === 'line'
    ? `<line x1="${o.x}" y1="${o.flip ? o.y + o.h : o.y}" x2="${o.x + o.w}" y2="${o.flip ? o.y : o.y + o.h}" stroke="transparent" stroke-width="10"/>`
    : `<rect x="${o.x}" y="${o.y}" width="${o.w}" height="${o.h}" fill="transparent"/>`;
  const turn = o.rot ? ` transform="rotate(${o.rot} ${round(o.x + o.w / 2)} ${round(o.y + o.h / 2)})"` : '';
  return `<g data-id="${encode(o.id ?? '')}"${turn}>${shapeSvg(o, images)}${text}${hit}</g>`;
}

const DASH = { dotted: '1 2', hair: '1 2', dashed: '4 2', mediumDashed: '6 3', dashDot: '5 2 1 2', mediumDashDot: '6 3 2 3', dashDotDot: '5 2 1 2 1 2', mediumDashDotDot: '6 3 2 3 2 3', slantDashDot: '6 3 2 3' };

/** 部品にしていないセルと罫線 */
export function backgroundSvg(doc) {
  const { sheet } = doc;
  const { x, y } = axesOf(sheet);
  const ranges = doc.taken.map(parseRange);
  const filled = new Set(sheet.cells.filter((c) => c.text).map((c) => `${c.r},${c.c}`));
  const fills = [];
  const texts = [];
  for (const c of sheet.cells) {
    if (ranges.some((g) => contains(g, c.r, c.c))) continue;
    const box = { x: x.start(c.c), y: y.start(c.r), w: x.start(c.c + c.cs) - x.start(c.c), h: y.start(c.r + c.rs) - y.start(c.r) };
    if (!box.w || !box.h) continue;
    if (c.fill) fills.push(`<rect x="${round(box.x)}" y="${round(box.y)}" width="${round(box.w)}" height="${round(box.h)}" fill="${c.fill}"/>`);
    if (!c.text) continue;
    const svg = textSvg({ ...c, ...box }, 2, 1);
    // Excelと同じく、右隣に文字があるときは、はみ出した分を切り取る
    texts.push(filled.has(`${c.r},${c.c + c.cs}`)
      ? `<svg x="${round(box.x)}" y="${round(box.y)}" width="${round(box.w)}" height="${round(box.h)}" viewBox="${round(box.x)} ${round(box.y)} ${round(box.w)} ${round(box.h)}">${svg}</svg>` : svg);
  }
  const lines = Object.entries(remainingEdges(sheet, ranges)).map(([key, e]) => {
    const [o, r, c] = key.split(':');
    const [x1, y1] = [x.start(Number(c)), y.start(Number(r))];
    const [x2, y2] = o === 'h' ? [x.start(Number(c) + 1), y1] : [x1, y.start(Number(r) + 1)];
    const w = BORDER_PX[e.style] ?? 1;
    return `<line x1="${round(x1)}" y1="${round(y1)}" x2="${round(x2)}" y2="${round(y2)}" stroke="${e.color}" stroke-width="${w}" stroke-linecap="${DASH[e.style] || w <= 1 ? 'butt' : 'square'}"${DASH[e.style] ? ` stroke-dasharray="${DASH[e.style]}"` : ''}/>`;
  });
  return fills.join('') + lines.join('') + texts.join('');
}

export function docSize(doc) {
  const { x, y } = axesOf(doc.sheet);
  let w = 200;
  let h = 150;
  for (const c of doc.sheet.cells) { w = Math.max(w, x.start(c.c + c.cs)); h = Math.max(h, y.start(c.r + c.rs)); }
  for (const key of Object.keys(doc.sheet.edges)) {
    const [o, r, c] = key.split(':');
    w = Math.max(w, x.start(Number(c) + (o === 'h' ? 1 : 0)));
    h = Math.max(h, y.start(Number(r) + (o === 'v' ? 1 : 0)));
  }
  for (const o of doc.objects) {
    const b = anchorBox(o);
    w = Math.max(w, b.x + b.w);
    h = Math.max(h, b.y + b.h);
  }
  if (!doc.source) { w = Math.max(w, x.start(doc.sheet.cols.length)); h = Math.max(h, y.start(doc.sheet.rows.length)); }
  return { w: Math.ceil(w + 20), h: Math.ceil(h + 20) };
}

/** 単独で開けるSVG。画像は埋め込み済みで、外部を参照しない */
export function docSvg(doc) {
  const { w, h } = docSize(doc);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${FONT}"><rect width="${w}" height="${h}" fill="#ffffff"/>${backgroundSvg(doc)}${doc.objects.map((o) => objectSvg(o, doc.images)).join('')}</svg>`;
}
export { FONT };
