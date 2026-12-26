// ワーカーの起動・再利用・打ち切り。同時に動かすのは1つだけ。
let worker = null;
let queue = Promise.resolve();

function call(message, timeoutMs) {
  return new Promise((resolve, reject) => {
    worker ??= new Worker(new URL('./worker.js', import.meta.url));
    const w = worker;
    const timer = setTimeout(() => stop(new Error(`処理が${Math.round(timeoutMs / 1000)}秒以内に終わらないため、中止しました`)), timeoutMs);
    // 異常のあったワーカーは捨て、次の回は作り直す
    const stop = (error) => { clearTimeout(timer); w.terminate(); if (worker === w) worker = null; reject(error); };
    w.onmessage = ({ data }) => {
      if (!data.ok) { stop(new Error(data.message)); return; }
      clearTimeout(timer);
      resolve(data.result);
    };
    w.onerror = (e) => { e.preventDefault(); stop(new Error('qpdf を読み込めないか、実行中に異常終了しました')); };
    w.postMessage(message);
  });
}
/** qpdf を1回動かす。{ exitCode, stdout, stderr, bytes } を返す。 */
export function runQpdf(args, inputs = {}, output = null, timeoutMs = 60_000) {
  const next = queue.then(() => call({ args, inputs, output }, timeoutMs));
  queue = next.catch(() => {});
  return next;
}
