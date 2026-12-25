// SVG・PNG・印刷用の図を作る。出力は外部を参照しない1つのファイルになる。
import { MM, outerRect, pageSize } from './model.js';
import { renderBackground, renderObjects, renderPage } from './render.js';
import { el } from './svg.js';

function loadImage(src) {
  const img = new Image();
  img.src = src;
  return img.decode().then(() => img);
}
// canvas.toBlob はブラウザの手が空くまで待つので（約1秒）、待たない toDataURL を使う
export function encode(canvas, type, quality) {
  const url = canvas.toDataURL(type, quality);
  if (!url.startsWith(`data:${type}`)) throw new Error('画像を作れませんでした。大きさや解像度を下げてください。');
  return url;
}

// 背景の白黒化は、SVGのフィルターを使わず画像そのものを変換する（Officeや印刷で効かないことがあるため）
let grayCache = { src: null, out: null };
export async function graySrc(src) {
  if (grayCache.src === src) return grayCache.out;
  const img = await loadImage(src);
  const cv = document.createElement('canvas');
  [cv.width, cv.height] = [img.naturalWidth, img.naturalHeight];
  const cx = cv.getContext('2d');
  cx.filter = 'grayscale(1)';
  cx.drawImage(img, 0, 0);
  const jpeg = src.startsWith('data:image/jpeg');
  const out = encode(cv, jpeg ? 'image/jpeg' : 'image/png', 0.9);
  grayCache = { src, out };
  return out;
}

// range: 'frame'＝余白を除く（貼り付け用） / 'page'＝用紙全体
export const rangeRect = (doc, range) => (range === 'page' ? { x: 0, y: 0, w: pageSize(doc)[0], h: pageSize(doc)[1] } : outerRect(doc));

export async function buildSvg(doc, { range = 'frame', mono = false, widthMm } = {}) {
  const r = rangeRect(doc, range);
  const w = widthMm ?? r.w / MM;
  const bg = doc.background;
  return el('svg', { width: `${w}mm`, height: `${Math.round(((w * r.h) / r.w) * 100) / 100}mm`, viewBox: `${r.x} ${r.y} ${r.w} ${r.h}` },
    el('title', {}, doc.title || '事故状況見取図'),
    el('rect', { x: r.x, y: r.y, width: r.w, height: r.h, fill: '#ffffff' }),
    bg ? renderBackground(bg, mono ? await graySrc(bg.src) : bg.src) : null,
    ...renderObjects(doc, { mono }), ...renderPage(doc));
}
export const svgText = (svg) => `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(svg)}`;

// PNGに実寸（pHYs）を書き込み、WordやExcelに指定した幅で貼り付くようにする
function withDpi(bytes, dpi) {
  const chunk = new Uint8Array(21);
  const v = new DataView(chunk.buffer);
  const ppm = Math.round(dpi / 0.0254);
  v.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4);
  v.setUint32(8, ppm);
  v.setUint32(12, ppm);
  chunk[16] = 1;
  let crc = ~0;
  for (const b of chunk.subarray(4, 17)) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  v.setUint32(17, ~crc >>> 0);
  // 署名(8) + IHDR(25) の直後に入れる
  return new Blob([bytes.subarray(0, 33), chunk, bytes.subarray(33)], { type: 'image/png' });
}

export async function buildPng(doc, { dpi = 300, ...opt } = {}) {
  const r = rangeRect(doc, opt.range);
  const w = opt.widthMm ?? r.w / MM;
  const svg = await buildSvg(doc, opt);
  const cv = document.createElement('canvas');
  cv.width = Math.round((w / 25.4) * dpi);
  cv.height = Math.round((cv.width * r.h) / r.w);
  svg.setAttribute('width', cv.width);
  svg.setAttribute('height', cv.height);
  const url = URL.createObjectURL(new Blob([svgText(svg)], { type: 'image/svg+xml' }));
  try {
    cv.getContext('2d').drawImage(await loadImage(url), 0, 0, cv.width, cv.height);
  } finally { URL.revokeObjectURL(url); }
  return withDpi(Uint8Array.from(atob(encode(cv, 'image/png').split(',')[1]), (ch) => ch.charCodeAt(0)), dpi);
}

// 図の中で最も小さい文字の、貼り付け後の大きさ（mm）
export function smallestTextMm(svg, doc, { range, widthMm }) {
  const r = rangeRect(doc, range);
  const sizes = [...svg.querySelectorAll('text:not([aria-hidden])')].map((t) => Number(t.getAttribute('font-size')));
  return sizes.length ? (Math.min(...sizes) / r.w) * (widthMm ?? r.w / MM) : null;
}
