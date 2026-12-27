// 前処理と、ONNX のモデルでの読み取りを行うワーカー。中止するときは、呼び出し側が terminate() する。
import * as ort from '../vendor/ort/ort.min.js';
import { eraseRules, prepare, resize, toGray } from '../src/image.js';
import { compose, isVertical } from '../src/order.js';
import * as ndl from '../src/ndl.js';
import * as pp from '../src/ppocr.js';

const url = (p) => new URL(`../vendor/${p}`, import.meta.url).href;
async function load(path) {
  const r = await fetch(url(path));
  if (!r.ok) throw new Error(`${path} を読み込めません（HTTP ${r.status}）`);
  return r;
}
const text = async (p) => (await load(p)).text();
let runtime;
/** 実行環境は1スレッドで動かす。複数スレッドには、サーバーの特別な設定（COOP/COEP）が要るため。 */
const ready = () => (runtime ??= (async () => {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = { mjs: url('ort/ort-wasm.js') };
  ort.env.wasm.wasmBinary = await (await load('ort/ort-wasm.bin')).arrayBuffer(); // 種類（MIME）の設定に左右されないよう、バイト列で渡す
})().catch((e) => { runtime = null; throw e; }));
const session = async (p) => ort.InferenceSession.create(new Uint8Array(await (await load(`models/${p}`)).arrayBuffer()), { executionProviders: ['wasm'] });
const cache = {};
const once = (key, make) => (cache[key] ??= make().catch((e) => { delete cache[key]; throw e; }));

const ENGINES = {
  pp: {
    open: async () => { await ready(); return { det: await session('pp-det.bin'), rec: await session('pp-rec.bin'), ...pp.characters(await text('models/pp-dict.txt')) }; },
    detect: (c, img) => pp.detect(ort, c.det, img),
    read: async (c, img, b) => pp.recognize(ort, c.rec, img, b, c.chars, c.allow),
  },
  ndl: {
    open: async () => { await ready(); return { det: await session('ndl-det.bin'), r30: await session('ndl-r30.bin'), r50: await session('ndl-r50.bin'), r100: await session('ndl-r100.bin'), chars: (await text('models/ndl-dict.txt')).split('\n') }; },
    detect: (c, img) => ndl.detect(ort, c.det, img),
    read: async (c, img, b) => ({ text: await ndl.recognize(ort, c, img, b, c.chars), score: null }),
  },
};
const say = (id, step, rate) => self.postMessage({ id, step, rate });
async function run({ id, bitmap, engine, level }) {
  const c = new OffscreenCanvas(bitmap.width, bitmap.height);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bitmap, 0, 0);
  const gray = toGray(g.getImageData(0, 0, c.width, c.height));
  bitmap.close();
  c.width = 1;
  c.height = 1;
  say(id, '画像を整えています', 0);
  const p = prepare(gray, level);
  if (engine === 'none') { // Tesseract に渡す画像だけを作る
    let img = level === 'full' ? eraseRules(p.image, p.rules) : p.image;
    const k = 2339 / Math.max(img.w, img.h);
    if (k < 1) img = resize(img, Math.round(img.w * k), Math.round(img.h * k));
    return { image: img, skew: p.skew };
  }
  say(id, 'モデルを読み込んでいます', 0);
  const e = ENGINES[engine];
  const ctx = await once(engine, e.open);
  say(id, '文字の場所を探しています', 0);
  const boxes = await e.detect(ctx, p.image);
  let n = 0;
  let low = 0;
  for (const b of boxes) {
    const r = await e.read(ctx, p.image, b);
    // 確からしさがとても低いものは文字ではないとみなすが、捨てた数を知らせる
    if (r.score !== null && r.score < 0.5) { b.text = ''; low += 1; } else { b.text = r.text; b.score = r.score; }
    n += 1;
    say(id, '文字を読んでいます', n / boxes.length);
  }
  const vertical = boxes.filter(isVertical).length > boxes.length / 2;
  const doubt = boxes.filter((b) => b.text && b.score !== null && b.score < 0.9).map((b) => b.text);
  return { text: compose(boxes, p.tables), skew: p.skew, tables: p.tables.length, lines: boxes.filter((b) => b.text).length, low, doubt, vertical };
}
self.onmessage = async ({ data }) => {
  try { const result = await run(data); self.postMessage({ id: data.id, result }, result.image ? [result.image.data.buffer] : []); } catch (e) { self.postMessage({ id: data.id, error: String(e?.message ?? e) }); }
};
