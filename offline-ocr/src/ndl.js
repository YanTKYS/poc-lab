// NDLOCR-Lite v2（国立国会図書館、CC BY 4.0）の ONNX モデルを動かす。
// 前処理と後処理は、公式の Python 実装（deim.py・parseq.py・ocr.py）の手順を JavaScript に書き直した。
// 読み順は公式の方法を使わず、order.js で並べる。
import { crop, make, resize, rotateLeft } from './image.js';

const LINES = new Set([1, 2, 3, 4, 5, 8, 9, 16]); // 本文・キャプション・注・柱・ノンブル・見出しの行
export async function detect(ort, session, img) {
  const side = Math.max(img.w, img.h);
  const square = make(side, side, 0);
  for (let y = 0; y < img.h; y++) square.data.set(img.data.subarray(y * img.w, (y + 1) * img.w), y * side);
  const s = resize(square, 800, 800);
  const data = new Float32Array(3 * 800 * 800);
  [[0.485, 0.229], [0.456, 0.224], [0.406, 0.225]].forEach(([m, d], c) => { for (let i = 0; i < 640000; i++) data[c * 640000 + i] = (s.data[i] / 255 - m) / d; });
  const r = await session.run({ images: new ort.Tensor('float32', data, [1, 3, 800, 800]), orig_target_sizes: new ort.Tensor('int64', BigInt64Array.from([800n, 800n]), [1, 2]) });
  const k = side / 800;
  const found = [];
  for (let i = 0; i < r.scores.data.length; i++) {
    if (r.scores.data[i] <= 0.25) continue;
    const [x0, y0, x1, y1] = [0, 1, 2, 3].map((j) => r.boxes.data[i * 4 + j] * k);
    found.push({ kind: Number(r.labels.data[i]) - 1, count: Number(r.char_count.data[i]), x0: Math.max(0, Math.trunc(x0)), y0: Math.max(0, Math.trunc(y0)), x1: Math.min(img.w, Math.trunc(x1)), y1: Math.min(img.h, Math.trunc(y1)) });
  }
  const area = (b) => Math.max(0, b.x1 - b.x0) * Math.max(0, b.y1 - b.y0);
  const over = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
  const lines = [];
  for (const b of found.filter((f) => LINES.has(f.kind) && area(f) > 0).sort((p, q) => area(q) - area(p))) if (!lines.some((l) => over(l, b) / area(b) >= 0.9)) lines.push(b);
  // 行が見つからなかった本文の領域は、領域そのものを1行として読む
  for (const b of found.filter((f) => f.kind === 0 && area(f) > 0)) if (!lines.some((l) => over(l, b) > area(l) * 0.5)) lines.push({ ...b, count: 100 });
  return lines;
}
async function read(ort, session, line, width, chars) {
  const s = resize(line, width, 24);
  const data = new Float32Array(3 * 24 * width);
  for (let c = 0; c < 3; c++) for (let i = 0; i < 24 * width; i++) data[c * 24 * width + i] = s.data[i] / 127.5 - 1;
  const out = Object.values(await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', data, [1, 3, 24, width]) }))[0];
  const [, steps, n] = out.dims;
  let text = '';
  for (let t = 0; t < steps; t++) {
    let [best, at] = [-Infinity, 0];
    for (let c = 0; c < n; c++) if (out.data[t * n + c] > best) { best = out.data[t * n + c]; at = c; }
    if (at === 0) break;
    text += chars[at - 1];
  }
  return text;
}
/** 行の長さの見込みで、短い行向けのモデルから順に使う（公式と同じ基準） */
export async function recognize(ort, sessions, img, box, chars) {
  let line = crop(img, box.x0, box.y0, box.x1, box.y1);
  if (line.h > line.w * 0.8) line = rotateLeft(line);
  let text = '';
  if (box.count === 3) { text = await read(ort, sessions.r30, line, 256, chars); if (Array.from(text).length < 25) return tidy(text); }
  if (box.count === 3 || box.count === 2) { text = await read(ort, sessions.r50, line, 384, chars); if (Array.from(text).length < 45) return tidy(text); }
  text = await read(ort, sessions.r100, line, 768, chars);
  if (Array.from(text).length >= 98) { const h = line.w >> 1; text = await read(ort, sessions.r100, crop(line, 0, 0, h, line.h), 768, chars) + await read(ort, sessions.r100, crop(line, h, 0, line.w, line.h), 768, chars); }
  return tidy(text);
}
const tidy = (s) => s.replace(/ ?([、。]) ?/g, '$1').trim();
