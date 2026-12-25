// ZIP のまとめ・展開、ファイルの保存、画像への変換
import { strToU8, unzipSync, zipSync } from '../vendor/fflate.js';
import { acceptEntry } from '../src/xlsx-read.js';

export const pack = (files) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : [v, { level: /\.png$/.test(k) ? 0 : 6 }]])));

export function unpackXlsx(bytes) {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error('古い形式（.xls）か、パスワード付きのブックは読み込めません。Excelで .xlsx として、パスワードなしで保存し直してください。');
  const state = {};
  let failure = null;
  try {
    return unzipSync(bytes, { filter: (f) => { try { return acceptEntry(state, f); } catch (e) { failure = e; throw e; } } });
  } catch {
    throw failure ?? new Error('Excelブック（.xlsx）として読めませんでした');
  }
}
export function download(data, name, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
export const safeName = (s) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^[ .]+|[ .]+$/g, '').slice(0, 60) || 'クロノロジー';

/** SVG を PNG にする（約192dpi） */
export async function toPng(svg, w, h, scale = 2) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    [c.width, c.height] = [Math.round(w * scale), Math.round(h * scale)];
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => { c.toBlob(r, 'image/png'); });
    if (!blob) throw new Error('画像を作れませんでした');
    return new Uint8Array(await blob.arrayBuffer());
  } finally { URL.revokeObjectURL(url); }
}
