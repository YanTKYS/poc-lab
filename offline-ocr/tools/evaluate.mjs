// 架空の試験データを、実際の画面と同じ処理（ブラウザ内）で読み取り、正解と照合する。
// `npm run build` と `npm run serve`、make-testdata.mjs の後に実行する。
//   node offline-ocr/tools/evaluate.mjs 方式 [条件の絞り込み] [前処理 none|deskew|full] [Chromiumのパス]
//   方式：pp / vert / tess / ndl（ndl は OCR_NDL=1 でビルドしたとき）
import { chromium } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { score } from '../src/score.js';
import { CASES, DOCUMENTS, truth } from './documents.mjs';

const [, , method = 'pp', filter = '', level = '', executablePath = process.env.CHROMIUM] = process.argv;
const dir = fileURLToPath(new URL('../test-data/', import.meta.url));
const browser = await chromium.launch({ executablePath });
const page = await browser.newPage();
await page.goto('http://localhost:4173/poc-lab/offline-ocr/');
await page.waitForSelector('body[data-ready=true]');
/** このスクリプトが起動した、描画と計算のプロセスのメモリー（最大値）の合計。Linux だけ */
function memory() {
  const status = (pid, key) => { try { return Number(new RegExp(`${key}:\\s+(\\d+)`).exec(readFileSync(`/proc/${pid}/status`, 'utf8'))[1]); } catch { return 0; } };
  const mine = (pid) => { for (let p = Number(pid); p > 1; p = status(p, 'PPid')) if (p === process.pid) return true; return false; };
  const renderer = (pid) => { try { return readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('--type=renderer'); } catch { return false; } };
  try { return Math.round(readdirSync('/proc').filter((x) => /^\d+$/.test(x) && renderer(x) && mine(x)).reduce((sum, x) => sum + status(x, 'VmHWM'), 0) / 1024); } catch { return '不明'; }
}
console.log('条件\tCER\t誤読\t欠落\t余分\t順番を無視した一致\t重要項目\t秒\t外れた項目');
for (const c of CASES.filter((x) => new RegExp(filter).test(x.id))) {
  const file = readdirSync(dir).find((f) => f.startsWith(`${c.id}.`));
  const type = file.endsWith('png') ? 'image/png' : 'image/jpeg';
  const r = await page.evaluate(async ([b64, t, m, l]) => {
    const { METHODS, recognize } = await import('./app/engines.js');
    if (l) METHODS[m].level = l;
    const bytes = Uint8Array.from(atob(b64), (x) => x.charCodeAt(0));
    const s = performance.now();
    const out = await recognize(await createImageBitmap(new Blob([bytes], { type: t })), m);
    return { ...out, ms: performance.now() - s };
  }, [readFileSync(dir + file).toString('base64'), type, method, level]);
  const s = score(truth(c.doc), r.text, DOCUMENTS[c.doc].keys);
  console.log([c.id, `${(s.cer * 100).toFixed(1)}%`, s.wrong, s.missing, s.extra, `${(s.bag * 100).toFixed(1)}%`, `${s.keys}/${s.total}`, (r.ms / 1000).toFixed(1), s.lost.join('、')].join('\t'));
}
console.log(`ピークメモリー（描画と計算のプロセス）：${memory()}MB`);
await browser.close();
