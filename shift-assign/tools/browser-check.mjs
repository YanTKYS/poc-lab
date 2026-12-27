// 実ブラウザでの確認。localhost ではない IP アドレスの通常HTTP、空白と日本語を含むフォルダ、
// IIS が既定で配信する種類のファイルだけを返すサーバーで動かし、配信元以外への通信は遮断する。
// 使い方： npm run build のあと node shift-assign/tools/browser-check.mjs [Chromiumのパス]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { slotsCsv, staffCsv } from '../src/csv.js';
import { makeStaff, month, range, scatter } from '../src/samples.js';
import { dense } from './problems.mjs';

const dist = fileURLToPath(new URL('../../dist/shift-assign', import.meta.url));
const BASE = '/庁内 ツール/割当/';
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.txt': 'text/plain', '.bin': 'application/octet-stream' };
const server = createServer(async (req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.join(dist, url.slice(BASE.length) || 'index.html');
  const type = TYPES[path.extname(file)];
  if (!url.startsWith(BASE) || !file.startsWith(dist) || !type) { res.writeHead(404).end(); return; }
  try { const body = await readFile(file); res.writeHead(200, { 'Content-Type': type }).end(body); } catch { res.writeHead(404).end(); }
}).listen(0, '0.0.0.0');
await new Promise((r) => { server.once('listening', r); });
const ip = Object.values(networkInterfaces()).flat().find((n) => n.family === 'IPv4' && !n.internal)?.address ?? '127.0.0.1';
const origin = `http://${ip}:${server.address().port}`;

const browser = await chromium.launch({ executablePath: process.argv[2] });
const context = await browser.newContext({ locale: 'ja-JP', viewport: { width: 1300, height: 900 } });
const outside = [];
await context.route((u) => u.origin !== origin && /^(https?|wss?):$/.test(u.protocol), (r) => { outside.push(r.request().url()); return r.abort(); });
const page = await context.newPage();
const problems = [];
page.on('pageerror', (e) => problems.push(e.message));
page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
page.on('dialog', (d) => d.accept());
await page.goto(origin + encodeURI(BASE));
await page.waitForSelector('[data-ready="true"]');
console.log(`Chromium ${browser.version()}、配信元 http://<IPアドレス>${BASE}`);
console.log('環境', await page.evaluate(() => ({ isSecureContext, crossOriginIsolated, SharedArrayBuffer: typeof SharedArrayBuffer })));

const enter = async (p) => {
  await page.click('#clear');
  await page.locator('#csv').evaluate((el) => { el.open = true; });
  await page.setInputFiles('#file', [['a.csv', staffCsv(p)], ['b.csv', slotsCsv(p)]].map(([name, text]) => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) })));
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('取り込みました'));
  await page.fill('#gap', String(p.gap)); await page.locator('#gap').blur(); await page.check(`[name="priority"][value="${p.priority}"]`);
};
/** 押してから結果が出るまでと、その間に画面が止まった最長の時間 */
const go = (stopAfter = 0) => page.evaluate((ms) => new Promise((resolve) => {
  const t0 = performance.now(); let last = t0; let hold = 0; let asked = 0;
  const beat = setInterval(() => { const n = performance.now(); hold = Math.max(hold, n - last); last = n; }, 5);
  document.querySelector('#solve').click();
  if (ms) setTimeout(() => { asked = performance.now(); document.querySelector('#stop').click(); }, ms);
  const wait = setInterval(() => { if (document.querySelector('#stop').hidden) { clearInterval(wait); clearInterval(beat); const n = performance.now(); resolve({ total: Math.round(n - t0), hold: Math.round(Math.max(hold, n - last)), stop: asked ? Math.round(n - asked) : null, text: document.querySelector('#status').textContent }); } }, 5);
}), stopAfter);
const show = (name, r) => console.log(`${name}：${r.total}ms（画面の停止 最長${r.hold}ms${r.stop === null ? '' : `、中止まで${r.stop}ms`}）${r.text}`);

show('窓口当番 初回（読み込みを含む）', await go());
show('窓口当番 2回目', await go());
await enter(month()); show('30人×31日', await go());
await enter(dense(471)); await page.selectOption('#limit', '60');
show('難しい問題を1秒で中止', await go(1000));
show('難しい問題を最後まで', await go());
const dates = range('2027-07-01', 31); const frames = ['A', 'B', 'C'];
const big = { gap: 1, priority: 'wish', staff: makeStaff(100, (i) => ({ exp: i % 4 === 0, max: 12 })), slots: dates.flatMap((date) => frames.map((frame) => ({ date, frame, need: 7, exp: 2 }))) };
scatter(big.staff, dates, frames, 51, 0.15, 0.3);
await enter(big); show('100人×31日×3枠', await go());
const t = await page.evaluate(() => { const s = performance.now(); document.querySelector('#staff td.mark button').click(); return Math.round(performance.now() - s); });
console.log(`100人の表で印を1つ付ける：${t}ms`);
console.log(`外部への通信 ${outside.length}件、エラー ${problems.length}件`, ...outside, ...problems);
await browser.close(); server.close();
