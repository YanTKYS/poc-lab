// 公開前ファイル点検PoC：架空の試験ファイルで、検出・誤検知・検査不能の区別・安全な停止を確かめる
import { test as base, expect } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ITEMS } from '../publish-check/src/items.js';

const APP = 'http://localhost:4173/poc-lab/publish-check/';
const dir = (d) => fileURLToPath(new URL(`../publish-check/${d}/`, import.meta.url));
const expected = JSON.parse(readFileSync(`${dir('test-data')}expected.json`, 'utf8'));
const samples = new Set(readdirSync(dir('samples')));
const file = (n) => `${dir(samples.has(n) ? 'samples' : 'test-data')}${n}`;

const test = base.extend({
  page: async ({ page }, use) => {
    const problems = [];
    page.on('request', (r) => { if (/^(https?|wss?):/.test(r.url()) && !r.url().startsWith(APP)) problems.push(`外部への通信: ${r.url()}`); if (r.method() !== 'GET') problems.push(`送信: ${r.url()}`); });
    page.on('pageerror', (e) => problems.push(e.message));
    await page.goto('publish-check/');
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await use(page);
    expect(problems).toEqual([]);
    expect(await page.evaluate(async () => [localStorage.length, sessionStorage.length, document.cookie, (await indexedDB.databases()).length])).toEqual([0, 0, '', 0]);
  },
});
const finished = (page, n) => expect(page.locator('#status')).toContainText(`${n}件`, { timeout: 90_000 }).then(() => expect(page.locator('#run')).toBeHidden({ timeout: 90_000 }));
const results = (page) => page.$$eval('#results > details', (all) => all.map((d) => ({ name: d.dataset.file, ...JSON.parse(d.dataset.result), text: d.textContent })));
async function check(page, names) {
  await page.setInputFiles('#file', names.map((n) => (typeof n === 'string' ? file(n) : n)));
  await finished(page, names.length);
  return results(page);
}

const groups = { Office: /\.(xls|xlsx|docx|pptx|ods)$/, PDF: /\.pdf$/, 画像など: /\.(jpg|png|gif|webp|txt)$/ };
for (const [name, re] of Object.entries(groups)) {
  test(`${name}：仕込んだ項目だけを見つけ、検査できないものを「該当なし」にしない`, async ({ page }) => {
    const names = Object.keys(expected).filter((n) => re.test(n));
    const got = await check(page, names);
    const view = (o) => ({ items: o.items, error: o.error, partial: o.partial });
    expect(Object.fromEntries(got.map((r) => [r.name, view({ items: r.items.filter((i) => ITEMS[i].level === 'check').sort(), error: r.error ?? '', partial: r.gaps > 0 })]))).toEqual(Object.fromEntries(names.map((n) => [n, view({ items: expected[n].items, error: expected[n].error ?? '', partial: !!expected[n].gap })])));
    for (const r of got) if (r.error || r.gaps) { expect(r.status).toContain('stop'); expect(r.status).not.toContain('none'); }
  });
}
test('試験ファイルは、すべてどれかの組で確かめている', () => {
  expect(Object.keys(expected).filter((n) => !Object.values(groups).some((re) => re.test(n)))).toEqual([]);
});

test('見本を開くと、場所と確認方法を示し、見つけた中身は表示しない', async ({ page }) => {
  await page.click('#sample');
  await finished(page, 12);
  const xlsx = page.locator('details[data-file="xlsx-risk.xlsx"]');
  await expect(xlsx.locator('[data-item="hidden-sheet"]')).toContainText('シート「名簿」');
  await expect(xlsx.locator('[data-item="hidden-sheet"]')).toContainText('VeryHidden');
  await expect(xlsx.locator('[data-item="filter-row"]')).toContainText('4〜13行');
  await expect(xlsx.locator('[data-item="hidden-row"]')).toContainText('20〜21行');
  await expect(xlsx.locator('[data-item="hidden-col"]')).toContainText('D列');
  await expect(page.locator('details[data-file="pdf-risk.pdf"] [data-item="pdf-covered"]')).toContainText('1ページ（上から約10%・左から約20%）：黒っぽい図形の下に約4文字');
  await expect(page.locator('details[data-file="pptx-risk.pptx"] [data-item="embedded"]')).toContainText('スライド 3');
  await expect(page.locator('details[data-file="locked.pdf"] summary')).toContainText('暗号化');
  const text = await page.locator('#results').innerText();
  for (const secret of ['架空花子', '架空次郎', '架空太郎', '隠した文', 'ここだけの話', '架空の内部コメント', '3割', 'Kakuu', 'SN-0000001', '10.34']) expect(text).not.toContain(secret);
});

test('時間切れのファイルは止めて、次のファイルを検査する。中止もできる', async ({ page }) => {
  await page.goto('publish-check/?seconds=0.5');
  let got = await check(page, ['docx-bomb.docx', 'photo-risk.jpg']);
  expect(got.map((r) => [r.error, r.items.includes('gps')])).toEqual([['limit', false], [undefined, true]]);
  await page.goto('publish-check/');
  await page.setInputFiles('#file', ['docx-bomb.docx', 'photo-risk.jpg'].map(file));
  await page.click('#stop');
  await finished(page, 2);
  got = await results(page);
  expect(got.map((r) => r.error)).toEqual(['stopped', 'stopped']);
  await expect(page.locator('#status')).toContainText('中止');
  expect((await check(page, ['photo-risk.jpg']))[0].items).toContain('gps');
});

test('部品を読み込めないときも「該当なし」にしない', async ({ page }) => {
  await page.route('**/cmaps/**', (r) => r.abort());
  let [r] = await check(page, ['pdf-risk.pdf']);
  expect(r.gaps).toBeGreaterThan(0);
  await page.route('**/vendor/**', (x) => x.abort());
  await page.reload();
  [r] = await check(page, ['pdf-clean.pdf']);
  expect(r.error).toBe('broken');
});

test('ファイル名は文字として表示する。ドロップでも検査できる', async ({ page }) => {
  const name = '<img src=x onerror=alert(1)>.txt';
  await check(page, [{ name, mimeType: 'text/plain', buffer: Buffer.from('a') }]);
  await expect(page.locator('.name')).toHaveText(name);
  await expect(page.locator('#results img')).toHaveCount(0);
  await page.evaluate((b64) => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'drop.jpg'));
    document.body.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, readFileSync(file('photo-risk.jpg')).toString('base64'));
  await expect(page.locator('details[data-file="drop.jpg"] summary')).toContainText('要確認 2項目');
});
