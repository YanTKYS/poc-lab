// 収受印スタンプPoC：画面からPDFを生成し、基本構造と、日付欄に埋め込んだスクリプトの動作を確かめる。
// Acrobat Reader での表示・押印は自動テストの対象外（pdf-stamp/README.md の確認手順を参照）。
import { test as base, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const ORIGIN = 'http://localhost:4173';
const BASE = `${ORIGIN}/poc-lab/`;

const test = base.extend({
  page: async ({ page }, use) => {
    const problems = [];
    page.on('request', (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(BASE)) problems.push(`外部・サブパス外: ${r.url()}`); });
    page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
    page.on('pageerror', (e) => problems.push(e.message));
    await page.goto('pdf-stamp/');
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await use(page);
    expect(problems).toEqual([]);
  },
});

async function generate(page) {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'スタンプPDFを作成' }).click();
  const file = await download;
  return { name: file.suggestedFilename(), pdf: (await readFile(await file.path())).toString('latin1') };
}
const utf16 = (s) => `<FEFF${Buffer.from(s, 'utf16le').swap16().toString('hex').toUpperCase()}>`;
const scripts = (pdf) => [...pdf.matchAll(/\/JS \(((?:\\[\s\S]|[^\\)])*)\)/g)].map((m) => m[1].replace(/\\([\\()])/g, '$1'));

// 端末の日付を 2026-12-23 に固定し、計算イベントを模して実行する
function run(script, { source, answers = [], today = [2026, 11, 23] }) {
  const asked = [];
  const FakeDate = function (...a) { return a.length ? new Date(...a) : new Date(...today); };
  const event = { value: '前回の値', source };
  vm.runInNewContext(script, {
    event, Date: FakeDate, app: { response: (q, title, def) => { asked.push(def); return answers.shift(); } },
  });
  return { value: event.value, asked };
}

test('初期値で、v0.2と同じ構造のPDFを生成する', async ({ page }) => {
  const { name, pdf } = await generate(page);
  const id = /^poc-receipt-stamp-([0-9A-F]{8})\.pdf$/.exec(name)[1];
  expect(pdf).toContain(`/Title ${utf16('収受印（PoC）')}`);
  expect(pdf).toContain(`/Names << /Pages << /Names [${utf16(`#PocReceiptAuto${id}=収受印（当日）`)} 9 0 R ${utf16(`#PocReceiptManual${id}=収受印（日付指定）`)} 10 0 R] >> >>`);
  expect(pdf.match(/\/MediaBox \[0 0 90 90\]/g)).toHaveLength(2);
  expect(pdf).toContain('/Fields [11 0 R 12 0 R] /CO [11 0 R 12 0 R]');
  expect(pdf).toContain('/NeedAppearances false');
  expect(pdf.match(/\/Ff 1 \/F 4 .*\/Rect \[9 35 81 55\] \/Q 1 \/DA \(\/Helv 16 Tf 0 0 0 rg\) \/V \(--\.--\.--\)/g)).toHaveLength(2);
  // 相互参照表のオフセットが、各オブジェクトの先頭を指している
  const start = Number(/startxref\n(\d+)/.exec(pdf)[1]);
  const offsets = [...pdf.slice(start).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
  expect(offsets).toHaveLength(12);
  offsets.forEach((o, i) => expect(pdf.slice(o).startsWith(`${i + 1} 0 obj`)).toBe(true));
  await page.screenshot({ path: 'test-results/pdf-stamp.png', fullPage: true });
});

test('所属名・直径・色・メニュー名を変えて生成できる', async ({ page }) => {
  const first = await generate(page);
  const before = await page.locator('#preview').evaluate((c) => c.toDataURL());
  await page.getByLabel('所属名').fill('架空市企画課');
  expect(await page.locator('#preview').evaluate((c) => c.toDataURL())).not.toBe(before);
  await page.getByLabel('直径').fill('40');
  await page.getByLabel('色').fill('#ff0000');
  await page.getByLabel('Reader のメニューに出る名前').selectOption('en');
  const { name, pdf } = await generate(page);
  expect(name).not.toBe(first.name);
  expect(pdf).toContain('/Title (Receipt Stamp PoC)');
  expect(pdf).toMatch(/\(#PocReceiptAuto[0-9A-F]{8}=Receipt \\\(Today\\\)\)/);
  expect(pdf).toContain('/MediaBox [0 0 120 120]');
  expect(pdf).toContain('/DA (/Helv 21.333 Tf 1 0 0 rg)');

  await page.getByLabel('所属名').fill('　');
  await page.getByRole('button', { name: 'スタンプPDFを作成' }).click();
  await expect(page.locator('#department:invalid')).toHaveCount(1);
  await expect(page.locator('#result')).toBeEmpty();
});

test('日付欄のスクリプト：当日・日付指定・キャンセル', async ({ page }) => {
  const { name, pdf } = await generate(page);
  const id = name.slice(-12, -4);
  const [auto, manual] = scripts(pdf);
  expect(manual).toMatch(/^[\x00-\x7e]*$/);

  expect(run(auto, {})).toEqual({ value: '8.12.23', asked: [] });
  expect(run(auto, { today: [2019, 3, 30] }).value).toBe('2019.4.30');

  // メニュー閲覧時・別のスタンプの押印時・押印以外の計算では入力を求めない
  const stampName = `#PocReceiptManual${id}`;
  for (const source of [undefined, null, { forReal: false, stampName }, { forReal: true, stampName: `#PocReceiptAuto${id}` }]) {
    expect(run(manual, { source }).asked).toEqual([]);
  }

  const source = { forReal: true, stampName };
  expect(run(manual, { source, answers: ['8.12.23'] })).toEqual({ value: '8.12.23', asked: ['8.12.23'] });
  expect(run(manual, { source: { forReal: true, stampName: `${stampName}=収受印（日付指定）` }, answers: ['8.4.1'] }).value).toBe('8.4.1');
  expect(run(manual, { source, answers: ['８．０４．０１'] }).value).toBe('8.4.1');
  expect(run(manual, { source, answers: ['10.2.29'] }).value).toBe('10.2.29');
  // 誤りは理由を示して聞き直し、キャンセルなら前回の日付も当日も残さない
  for (const bad of ['', '8.2.29', '8.13.1', '1.4.30', '0.5.1', '2026.12.23', 'abc']) {
    expect(run(manual, { source, answers: [bad, null] })).toEqual({ value: '--.--.--', asked: ['8.12.23', bad] });
  }
  expect(run(manual, { source, answers: [null] }).value).toBe('--.--.--');
});
