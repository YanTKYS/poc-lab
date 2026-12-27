// 件数ごとの時間・大きさ・メモリーを、公開する画面をそのまま操作して測る（公開しない）。
// 使い方: npm run build && npm run serve（別の端末）、node pdf-mailmerge/tools/measure.mjs [出力の保存先]
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { manyRows, toCsv } from './data.mjs';

const keep = process.argv[2];
const url = process.env.URL || 'http://localhost:4173/poc-lab/pdf-mailmerge/';
console.log('件数\t方法\tCPU\t点検(秒)\t作成と照合(秒)\tうち作成(秒)\t大きさ(MB)\t描画プロセスの最大(MB)');
for (const [n, mode, slow] of [[50, 'merged', 1], [200, 'merged', 1], [500, 'merged', 1], [50, 'zip', 1], [200, 'zip', 1], [500, 'zip', 1], [500, 'merged', 4], [500, 'zip', 4]]) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
  const page = await browser.newPage();
  const idle = () => page.waitForFunction(() => !document.getElementById('run-check').disabled, null, { timeout: 300_000 });
  await page.goto(url);
  await page.waitForSelector('body[data-ready=true]');
  await page.click('#sample');
  await idle();
  await page.setInputFiles('#csv', { name: 'many.csv', mimeType: 'text/csv', buffer: Buffer.from(toCsv(manyRows(n))) });
  await idle();
  if (slow > 1) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: slow });
  const t = Date.now();
  await page.click('#run-check');
  await idle();
  const checked = Date.now() - t;
  const wait = page.waitForEvent('download', { timeout: 300_000 });
  await page.click(`#${mode}`);
  const d = await wait;
  if (keep && slow === 1) await d.saveAs(path.join(keep, `${mode}-${n}.${mode === 'zip' ? 'zip' : 'pdf'}`));
  await idle();
  const { ms, makeMs, bytes } = await page.evaluate(() => ({ ...document.body.dataset }));
  const { processInfo } = await (await browser.newBrowserCDPSession()).send('SystemInfo.getProcessInfo');
  const peak = Math.max(...await Promise.all(processInfo.filter((p) => p.type === 'renderer').map(async (p) => Number((await readFile(`/proc/${p.id}/status`, 'utf8')).match(/VmHWM:\s+(\d+)/)[1]) / 1024)));
  console.log([n, mode, slow === 1 ? 'そのまま' : `1/${slow}`, (checked / 1000).toFixed(1), (ms / 1000).toFixed(1), makeMs ? (makeMs / 1000).toFixed(1) : '-', (bytes / 1048576).toFixed(2), Math.round(peak)].join('\t'));
  await browser.close();
}
