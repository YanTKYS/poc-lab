// 検査を1ファイルずつ行う。画面から切り離し、時間切れや中止のときに丸ごと止められるようにする。
import { inspect } from '../src/inspect.js';
import { Stop } from '../src/limits.js';

self.onmessage = async ({ data: { file } }) => {
  try {
    let bytes;
    try { bytes = new Uint8Array(await file.arrayBuffer()); } catch { throw new Stop('broken', 'ファイルを読み込めません（移動・変更されたか、開く権限がない可能性）'); }
    self.postMessage({ result: await inspect(bytes, (text) => self.postMessage({ progress: text })) });
  } catch (e) {
    self.postMessage({ error: e instanceof Stop ? { kind: e.kind, message: e.message } : { kind: 'broken', message: '解析に失敗しました' } });
  }
};
self.postMessage({ ready: true });
