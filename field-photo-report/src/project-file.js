// 作業ファイル（ZIP）の中身を組み立てる・検査して読み戻す。
//   project.json … 編集状態。画像はIDで参照する
//   images/<ID>.jpg|png … 図面と写真（取り込み時に位置情報などを除いたもの）
import { FORMAT, sanitizeProject, usedImages, VERSION } from './model.js';

export const MAX_ENTRIES = 1100;
export const MAX_TOTAL = 1024 * 1024 * 1024; // 展開後の合計 1GB
export const MAX_JSON = 20 * 1024 * 1024;
const NAME = /^images\/([A-Za-z0-9-]{1,80})\.(jpg|png)$/;

/** 画像の種類を、拡張子ではなく先頭のバイトで判定する */
export function imageType(u8) {
  if (u8[0] === 0xff && u8[1] === 0xd8 && u8[2] === 0xff) return 'jpg';
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => u8[i] === b)) return 'png';
  return null;
}

/** images: imageId → { bytes, ext } */
export function buildWorkFile(project, images) {
  const files = { 'project.json': JSON.stringify({ format: FORMAT, version: VERSION, project }, null, 1) };
  for (const id of usedImages(project)) files[`images/${id}.${images.get(id).ext}`] = images.get(id).bytes;
  return files;
}

/** 展開する前に、項目の一覧だけで受け入れるかどうかを決める */
export function acceptEntry(state, { name, originalSize }) {
  state.count = (state.count ?? 0) + 1;
  if (state.count > MAX_ENTRIES) throw new Error('作業ファイルの中のファイル数が多すぎます');
  const ok = name === 'project.json' || NAME.test(name);
  if (!ok) return false;
  if (name === 'project.json' && originalSize > MAX_JSON) throw new Error('作業ファイルの編集データが大きすぎます');
  state.total = (state.total ?? 0) + originalSize;
  if (state.total > MAX_TOTAL) throw new Error('作業ファイルを展開すると大きすぎます');
  return true;
}

export function parseWorkFile(entries) {
  const json = entries['project.json'];
  if (!json) throw new Error('このツールの作業ファイルではありません（project.json がありません）');
  let raw;
  try { raw = JSON.parse(new TextDecoder('utf-8').decode(json)); } catch { throw new Error('作業ファイルの編集データが壊れています'); }
  const images = new Map();
  for (const [name, bytes] of Object.entries(entries)) {
    const m = NAME.exec(name);
    if (!m) continue;
    const ext = imageType(bytes);
    if (!ext) throw new Error('作業ファイルに、JPEG・PNG以外の画像が含まれています');
    images.set(m[1], { bytes, ext });
  }
  const project = sanitizeProject(raw, (id) => images.has(id));
  return { project, images };
}
