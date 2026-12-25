// 応答時間を測る。`npm run build` と `npm run serve` の後に、件数を指定して実行する。
//   node chronology/tools/measure.mjs 1000 [Chromiumのパス]
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const [, , count = '1000', executablePath] = process.argv;
const browser = await chromium.launch({ executablePath });
const open = async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'ja-JP' });
  page.setDefaultTimeout(20_000);
  await page.goto('http://localhost:4173/poc-lab/chronology/');
  await page.waitForSelector('body[data-ready=true]');
  return page;
};
const page = await open();
/** 操作してから、次の描画が終わるまで（ミリ秒） */
const timed = (fn, arg) => page.evaluate(async ([src, a]) => {
  const t = performance.now();
  await (0, eval)(`(${src})`)(a); // eslint-disable-line no-eval
  await new Promise((r) => { requestAnimationFrame(() => setTimeout(r)); });
  return `${Math.round(performance.now() - t)}ms`;
}, [fn.toString(), arg]);
const change = ([sel, v]) => { const n = document.querySelector(sel); n.value = v; n.dispatchEvent(new Event('change')); };
const click = (sel) => document.querySelector(sel).click();
const show = (k, v) => console.log(`${count}件\t${k}\t${v}`);
const since = (t) => `${((Date.now() - t) / 1000).toFixed(1)}秒`;

show('一覧を開く', await timed(change, ['#sample', count]));
show('検索', await timed(change, ['#f-text', '冠水']));
show('検索の解除', await timed(click, '#f-clear'));
show('受信順へ切替', await timed(change, ['#axis', 'received']));
show('図（縦・等間隔）', await timed(click, '[data-tab="diagram"]'));
show('図（縦・実時間）', await timed(change, ['#d-scale', 'real']));
show('図（横・実時間）', await timed(change, ['#d-orient', 'h']));
show('事案別', await timed(click, '[data-tab="cases"]'));
show('一覧へ戻る', await timed(click, '[data-tab="list"]'));
await page.selectOption('#axis', 'occurred');
await page.click('[data-tab="diagram"]');
await page.selectOption('#d-orient', 'v');
await page.selectOption('#d-scale', 'even');

let book;
for (const kind of Number(count) > 100 ? ['xlsx', 'handover', 'pptx', 'svg'] : ['xlsx', 'handover', 'pptx', 'svg', 'png']) {
  await page.click('#output');
  await page.selectOption('#o-paper', 'A3-landscape');
  const pages = await page.locator('#o-plan').textContent();
  const wait = page.waitForEvent('download');
  const t = Date.now();
  await page.click(`[data-out="${kind}"]`);
  const bytes = await readFile(await (await wait).path());
  show(`出力 ${kind}`, `${since(t)} ${Math.round(bytes.length / 1024)}KB${['pptx', 'svg', 'png'].includes(kind) ? ` A3横${pages}` : ''}`);
  if (kind === 'xlsx') book = bytes;
  await page.waitForFunction(() => !document.body.hasAttribute('aria-busy'));
}
// 出力した「全項目」のシートを、新しい画面で取り込み直す
const other = await open();
let t = Date.now();
await other.setInputFiles('#file-import', { name: 'book.xlsx', mimeType: 'application/zip', buffer: book });
await other.waitForSelector('#m-go');
await other.selectOption('#m-sheet', { label: '全項目' });
show('取り込みの確認画面', since(t));
t = Date.now();
await other.click('#m-go');
await other.waitForSelector('tr[data-id]');
show('取り込みの確定', `${since(t)} ${await other.locator('#count b').first().textContent()}`);
await browser.close();
