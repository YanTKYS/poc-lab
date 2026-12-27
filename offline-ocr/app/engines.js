// 読み取りの実行。1ページずつ順に行い、stop() でいつでも打ち切れる。
const vendor = new URL('../vendor/', import.meta.url).href;
export const METHODS = {
  pp: { name: '横書き・表（PP-OCRv6）', engine: 'pp', level: 'full' },
  vert: { name: '縦書き（Tesseract）', tess: 'jpn_vert', psm: '5', level: 'deskew' },
  tess: { name: '比較用：横書き（Tesseract）', tess: 'jpn', psm: '3', level: 'deskew' },
  ndl: { name: '縦書き・段組（NDLOCR-Lite）', engine: 'ndl', level: 'full' },
};
let worker = null;
let tess = null; // { lang, promise, instance }
let fail = null;
let count = 0;
let stops = 0; // 中止した回数
/** この時点より後に中止されたら、例外を投げる関数を返す。待つ処理の後で毎回呼び、古い処理が続くのを防ぐ */
const guard = () => { const at = stops; return () => { if (at !== stops) throw Object.assign(new Error('中止しました'), { stopped: true }); }; };

function call(message, transfer, onStep) {
  return new Promise((resolve, reject) => {
    const mine = (worker ??= new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }));
    const drop = () => { mine.terminate(); if (worker === mine) worker = null; };
    const id = (count += 1);
    fail = reject;
    mine.onmessage = ({ data }) => {
      if (data.id !== id) return;
      // 失敗した後の実行環境は使い回さない。次のページは新しく始める
      if (data.error) { drop(); reject(new Error(data.error)); } else if (data.result) resolve(data.result); else onStep(data.step, data.rate);
    };
    mine.onerror = (e) => { e.preventDefault(); drop(); reject(new Error('読み取りの処理が異常終了しました（メモリー不足の可能性があります）')); };
    mine.postMessage({ ...message, id }, transfer);
  });
}
async function tesseract(lang, onStep, check) {
  if (tess?.lang === lang) return tess;
  tess?.instance.terminate();
  tess = null;
  onStep('Tesseract を読み込んでいます', 0);
  const lib = await import('../vendor/tesseract/tesseract.min.js');
  check();
  const { createWorker } = lib.default ?? lib;
  const state = { lang, step: null };
  // 言語データを読めるか、先に確かめる。ライブラリは、読めないときに失敗を返さず待ち続けるため（エラー通知も下で受け取る）
  const r = await fetch(`${vendor}tesseract/lang/${lang}.traineddata.gz`);
  if (!r.ok) throw new Error(`${lang} の言語データを読み込めません（HTTP ${r.status}）`);
  await r.arrayBuffer();
  check();
  // 読み込み元はすべて同梱物にする。cacheMethod: 'none' で、ブラウザへの保存（IndexedDB）をしない
  const broken = new Promise((_, reject) => { state.fail = reject; });
  broken.catch(() => {});
  state.instance = await Promise.race([broken, createWorker(lang, 1, {
    workerPath: `${vendor}tesseract/worker.min.js`, corePath: `${vendor}tesseract/core`, langPath: `${vendor}tesseract/lang`, workerBlobURL: false, cacheMethod: 'none', gzip: true,
    logger: (m) => { if (m.status === 'recognizing text') state.step?.('文字を読んでいます', m.progress); }, errorHandler: (e) => state.fail(new Error(String(e?.message ?? e))),
  })]);
  try { check(); } catch (e) { state.instance.terminate(); throw e; }
  tess = state;
  return state;
}
/** 1ページを読み取る。{ text, skew, notes: [...], doubtful } を返す。文字がなければ text は空。 */
export async function recognize(bitmap, method, onStep = () => {}) {
  const m = METHODS[method];
  const check = guard();
  if (m.engine) {
    const r = await call({ bitmap, engine: m.engine, level: m.level }, [bitmap], onStep);
    const notes = [];
    // 半分以上の行が読めていなければ、向きや方式の違い・文字でないものを読んだ疑いがある
    const doubtful = r.lines > 0 && (r.low + r.doubt.length) / (r.low + r.lines) >= 0.5;
    if (r.low) notes.push(`読めなかった所が${r.low}か所あります`);
    if (r.doubt.length) notes.push(`自信の低い行が${r.doubt.length}行あります：${r.doubt.slice(0, 5).map((t) => `「${t.slice(0, 20)}」`).join('')}`);
    if (method === 'pp' && r.vertical) notes.push('縦書きのようです。句読点が抜けやすいため、縦書き用の方式を試してください');
    return { text: r.text, skew: r.skew, notes, doubtful };
  }
  const p = await call({ bitmap, engine: 'none', level: m.level }, [bitmap], onStep);
  const c = document.createElement('canvas');
  [c.width, c.height] = [p.image.w, p.image.h];
  const g = c.getContext('2d');
  const d = g.createImageData(c.width, c.height);
  const px = new Uint32Array(d.data.buffer);
  for (let i = 0; i < px.length; i++) px[i] = 0xff000000 | (p.image.data[i] * 0x010101);
  g.putImageData(d, 0, 0);
  const stopped = new Promise((_, reject) => { fail = reject; });
  const work = (async () => {
    // 画像の変換を先に済ませ、中止されていないかを確かめてから渡す。変換中に中止されると、終了したワーカーへ送ってしまうため
    const blob = await new Promise((resolve) => { c.toBlob(resolve); });
    if (!blob) throw new Error('画像を変換できません（メモリー不足の可能性があります）');
    const image = new Uint8Array(await blob.arrayBuffer());
    check();
    const t = await tesseract(m.tess, onStep, check);
    check();
    t.step = onStep;
    t.fail = fail;
    await t.instance.setParameters({ tessedit_pageseg_mode: m.psm, preserve_interword_spaces: '1', user_defined_dpi: '200' });
    const { data } = await t.instance.recognize(image, {}, { text: true });
    const text = data.text.replace(/\n{3,}/g, '\n\n').trim();
    return { text, skew: p.skew, doubtful: Boolean(text) && data.confidence < 50, notes: text && data.confidence < 75 ? [`全体の自信が低めです（${Math.round(data.confidence)}／100）`] : [] };
  })();
  // 失敗した後の Tesseract も使い回さない。中止されたときは、次の処理のものかもしれないので触らない
  work.catch((e) => { if (!e?.stopped) { tess?.instance.terminate(); tess = null; } });
  return Promise.race([work, stopped]).finally(() => { c.width = 0; c.height = 0; }); // 使い終えた画像をすぐ手放す
}
export function stop() {
  stops += 1;
  worker?.terminate();
  worker = null;
  tess?.instance.terminate();
  tess = null;
  fail?.(Object.assign(new Error('中止しました'), { stopped: true }));
  fail = null;
}
