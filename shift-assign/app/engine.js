// ワーカーの起動・打ち切り。同時に動かすのは1つだけ。
let worker = null;
let cancel = null;
/** HiGHS が自分の制限時間を守らないときに、外から止めるまでの余裕（秒） */
const GRACE = 5;

/** 解なしの説明にも制限時間と同じだけ使うので、外からの打ち切りは2倍と余裕を見る */
export function start(problem, timeLimit, grace = GRACE) {
  stop();
  return new Promise((resolve) => {
    worker ??= new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    const w = worker;
    let timer = null;
    const end = (value, kill) => {
      clearTimeout(timer); w.onmessage = null; w.onerror = null; cancel = null;
      if (kill) { w.terminate(); worker = null; } // 異常のあったワーカーは捨て、次の回は作り直す
      resolve(value);
    };
    cancel = () => end({ status: 'aborted' }, true);
    w.onmessage = ({ data }) => {
      if (data.started) timer = setTimeout(() => end({ status: 'timeout', forced: true }, true), (timeLimit * 2 + grace) * 1000);
      else if (data.error) end({ status: 'error', message: data.error }, true);
      else end(data.result, false);
    };
    w.onerror = (e) => { e.preventDefault(); end({ status: 'error', message: '計算部品を読み込めないか、計算中に異常終了しました' }, true); };
    w.postMessage({ problem, timeLimit });
  });
}
export function stop() { cancel?.(); }
