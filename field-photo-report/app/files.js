// ZIP のまとめ・展開と、ファイルの保存
import { strToU8, unzipSync, zipSync } from '../vendor/fflate.js';
import { acceptEntry } from '../src/project-file.js';

/** JPEG・PNG は圧縮済みなので、そのまま入れる */
export function pack(files) {
  const list = {};
  for (const [name, v] of Object.entries(files)) {
    list[name] = [typeof v === 'string' ? strToU8(v) : v, { level: /\.(jpg|png)$/.test(name) ? 0 : 6 }];
  }
  return zipSync(list);
}

export function unpack(bytes) {
  const state = {};
  let failure = null;
  let entries;
  try {
    entries = unzipSync(bytes, { filter: (f) => { try { return acceptEntry(state, f); } catch (e) { failure = e; throw e; } } });
  } catch {
    throw failure ?? new Error('作業ファイル（ZIP）として開けませんでした');
  }
  return entries;
}

export function download(bytes, name, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const safeName = (s) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^[ .]+|[ .]+$/g, '').slice(0, 60);
