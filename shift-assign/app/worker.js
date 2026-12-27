// HiGHS（WASM）を動かすワーカー。計算中も画面を止めず、呼び出し側が terminate() で打ち切れる。
import { solve } from '../src/solve.js';

let ready = null;
function load() {
  ready ??= (async () => {
    // .wasm を配信しないサーバーがあるため、拡張子を .bin にしてある
    const res = await fetch(new URL('../vendor/highs.bin', import.meta.url));
    if (!res.ok) throw new Error(`計算部品（highs.bin）を読み込めません（HTTP ${res.status}）`);
    // 種類（MIME）の設定に左右されないよう、バイト列からコンパイルする。
    // highs 1.16.1 は、型定義にある wasmBinary を渡しても使わない（highs.wasm を取りに行く）ため、instantiateWasm で渡す
    const [{ default: loadHighs }, compiled] = await Promise.all([import('../vendor/highs.js'), res.arrayBuffer().then((b) => WebAssembly.compile(b))]);
    return new Promise((resolve, reject) => {
      loadHighs({ instantiateWasm(imports, done) { WebAssembly.instantiate(compiled, imports).then((instance) => done(instance, compiled)).catch(reject); return {}; } }).then(resolve, reject);
    });
  })().catch((e) => { ready = null; throw e; });
  return ready;
}
self.onmessage = async ({ data }) => {
  try {
    const highs = await load();
    self.postMessage({ started: true });
    self.postMessage({ result: solve(highs, data.problem, data.timeLimit) });
  } catch (e) { self.postMessage({ error: String(e?.message ?? e) }); }
};
