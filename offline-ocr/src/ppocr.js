// PP-OCRv6 small（文字の位置 → 文字の読み取り）。ort は onnxruntime-web（または互換の実行環境）。
import { crop, resize, rotateLeft } from './image.js';
import { isVertical } from './order.js';

/** 日本語の文書で使う文字（CP932）。中国語の字体を候補から外すために使う。 */
export function japaneseSet() {
  const set = new Set();
  const d = new TextDecoder('shift_jis');
  for (let a = 0x81; a <= 0xfc; a++) { if (a > 0x9f && a < 0xe0) continue; for (let b = 0x40; b <= 0xfc; b++) { const s = d.decode(new Uint8Array([a, b])); if (s.length === 1 && s !== '\ufffd') set.add(s); } }
  for (let c = 0x20; c < 0x7f; c++) set.add(String.fromCharCode(c));
  return set;
}
const tensor = (ort, img, w, h, pad = w) => {
  const s = resize(img, w, h);
  const data = new Float32Array(3 * h * pad);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = s.data[y * w + x] / 127.5 - 1; const i = y * pad + x; data[i] = v; data[h * pad + i] = v; data[2 * h * pad + i] = v; }
  return new ort.Tensor('float32', data, [1, 3, h, pad]);
};
export async function detect(ort, session, img, maxSide = 1600) {
  const k = Math.min(1, maxSide / Math.max(img.w, img.h));
  const [w, h] = [img.w, img.h].map((v) => Math.max(32, Math.round((v * k) / 32) * 32));
  const map = Object.values(await session.run({ [session.inputNames[0]]: tensor(ort, img, w, h) }))[0].data;
  // 文字らしい所のつながりを囲む
  const seen = new Uint8Array(w * h);
  const boxes = [];
  const stack = [];
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || map[s] <= 0.3) continue;
    let [x0, y0, x1, y1, sum, n] = [w, h, 0, 0, 0, 0];
    seen[s] = 1;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop();
      const [x, y] = [i % w, Math.floor(i / w)];
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      sum += map[i]; n += 1;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const [u, v] = [x + dx, y + dy]; if (u < 0 || v < 0 || u >= w || v >= h) continue; const j = v * w + u; if (!seen[j] && map[j] > 0.3) { seen[j] = 1; stack.push(j); } }
    }
    const [bw, bh] = [x1 - x0 + 1, y1 - y0 + 1];
    if (Math.min(bw, bh) < 3 || sum / n < 0.5) continue;
    const grow = (bw * bh * 1.6) / (2 * (bw + bh)); // 検出は文字より内側に出るので、外へ広げる
    const [sx, sy] = [img.w / w, img.h / h];
    boxes.push({ x0: Math.max(0, (x0 - grow) * sx), y0: Math.max(0, (y0 - grow) * sy), x1: Math.min(img.w, (x1 + 1 + grow) * sx), y1: Math.min(img.h, (y1 + 1 + grow) * sy) });
  }
  return boxes;
}
/** chars: 0番が空白記号（出力なし）の文字の一覧。allow: 使ってよい文字 */
export async function recognize(ort, session, img, box, chars, allow) {
  let line = crop(img, box.x0, box.y0, box.x1, box.y1);
  if (isVertical(box)) line = rotateLeft(line);
  const w = Math.max(16, Math.ceil((48 * line.w) / line.h));
  const out = Object.values(await session.run({ [session.inputNames[0]]: tensor(ort, line, w, 48, Math.max(320, Math.ceil(w / 8) * 8)) }))[0];
  const [, steps, n] = out.dims;
  let [text, last, sum, count] = ['', 0, 0, 0];
  for (let t = 0; t < steps; t++) {
    let [best, at] = [-Infinity, 0];
    for (let c = 0; c < n; c++) { const v = out.data[t * n + c]; if (v > best && allow[c]) { best = v; at = c; } }
    if (at && at !== last) { text += chars[at]; sum += best; count += 1; }
    last = at;
  }
  return { text: text.trim(), score: count ? sum / count : 0 };
}
/** 文字の一覧（1行に1文字）を、モデルの番号に合わせる */
export function characters(dict, japaneseOnly = true) {
  const chars = ['', ...dict.split('\n'), ' '];
  const set = japaneseSet();
  return { chars, allow: chars.map((c) => !japaneseOnly || c === '' || Array.from(c).every((x) => set.has(x))) };
}
