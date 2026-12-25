// 画像の取り込みと作り直し。取り込んだ画像は必ず描き直して保存するため、EXIF（位置情報・機種名など）は残らない。
// 解像度は3段階：一覧用の縮小版 / 作業用（作業ファイルに入る） / 出力用（Word・Excelに入る）。
import { exifDate } from '../src/exif.js';
import { imageType } from '../src/project-file.js';

export const WORK_MAX = 2560;
const BACKGROUND_MAX = 4000;
export const QUALITY = {
  light: { max: 1000, q: 0.8 }, standard: { max: 1600, q: 0.85 }, high: { max: 2560, q: 0.9 },
};

const TYPES = { jpg: 'image/jpeg', png: 'image/png' };

/** 向き（EXIF Orientation）を反映して読み込む。切り抜きはしない。 */
async function decode(blob) {
  try {
    return await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('画像として開けませんでした（ファイルが壊れているか、大きすぎます）');
  }
}

export async function encode(source, sw, sh, max, ext, q) {
  const s = Math.min(1, max / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * s));
  canvas.height = Math.max(1, Math.round(sh * s));
  const g = canvas.getContext('2d');
  if (ext === 'jpg') { g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height); }
  g.imageSmoothingQuality = 'high';
  g.drawImage(source, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((r) => { canvas.toBlob(r, TYPES[ext], q); });
  if (!blob) throw new Error('画像を変換できませんでした（大きすぎる可能性があります）');
  const out = { bytes: new Uint8Array(await blob.arrayBuffer()), ext, w: canvas.width, h: canvas.height };
  canvas.width = 0; // 高解像度の画像を続けて扱うため、すぐに解放する
  return out;
}

const url = (img) => URL.createObjectURL(new Blob([img.bytes], { type: TYPES[img.ext] }));

async function withThumb(img, bmp) {
  const t = await encode(bmp, bmp.width, bmp.height, 320, 'jpg', 0.8);
  return { ...img, url: url(img), thumb: url(t) };
}

async function read(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = imageType(bytes);
  if (!ext) throw new Error('JPEG・PNG ではありません');
  return { bytes, ext };
}

/** 写真1枚を取り込む。撮影日は readDate が真のときだけ読む。 */
export async function importPhoto(file, readDate) {
  const { bytes, ext } = await read(file);
  const date = readDate && ext === 'jpg' ? exifDate(bytes) : '';
  const bmp = await decode(file);
  try {
    return { image: await withThumb(await encode(bmp, bmp.width, bmp.height, WORK_MAX, 'jpg', 0.9), bmp), date };
  } finally { bmp.close(); }
}

/** 図面の画像を取り込む。線がにじまないよう、PNGはPNGのまま扱う。 */
export async function importBackground(blob) {
  const { ext } = await read(blob);
  const bmp = await decode(blob);
  try {
    return await withThumb(await encode(bmp, bmp.width, bmp.height, BACKGROUND_MAX, ext, 0.92), bmp);
  } finally { bmp.close(); }
}

/** 作業ファイルの画像を、開けることを確かめて戻す */
export async function restoreImage({ bytes, ext }) {
  const bmp = await decode(new Blob([bytes], { type: TYPES[ext] }));
  try {
    return await withThumb({ bytes, ext, w: bmp.width, h: bmp.height }, bmp);
  } finally { bmp.close(); }
}

/** 出力用に作り直す。写真は選んだ画質、図面は作業用のままの大きさ。 */
export async function outputImage(img, quality, isPhoto) {
  const bmp = await decode(new Blob([img.bytes], { type: TYPES[img.ext] }));
  try {
    const { max, q } = QUALITY[quality];
    return isPhoto ? await encode(bmp, bmp.width, bmp.height, max, 'jpg', q) : await encode(bmp, bmp.width, bmp.height, BACKGROUND_MAX, img.ext, 0.92);
  } finally { bmp.close(); }
}

export function dataUri(img) {
  let s = '';
  for (let i = 0; i < img.bytes.length; i += 0x8000) s += String.fromCharCode(...img.bytes.subarray(i, i + 0x8000));
  return `data:${TYPES[img.ext]};base64,${btoa(s)}`;
}

/** SVG（文字列）を画像にする。scale は 1mm あたりの画素数 */
export async function rasterize(svg, w, h, scale) {
  const src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    return await encode(img, w * scale, h * scale, Infinity, 'png');
  } finally { URL.revokeObjectURL(src); }
}

export function release(img) {
  URL.revokeObjectURL(img.url);
  URL.revokeObjectURL(img.thumb);
}
