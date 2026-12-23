// 収受印スタンプPoC：画面からPDFを生成し、基本構造と、日付欄に埋め込んだスクリプトの動作を確かめる。
// Acrobat Reader での表示・押印は自動テストの対象外（pdf-stamp/README.md の確認手順を参照）。
import { test as base, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { inflateSync } from 'node:zlib';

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

const chooseCirculation = (page) => page.getByLabel('回覧印', { exact: true }).check();
// 生成したPDFの印影（圧縮された描画命令）を読む
const content = (pdf) => {
  const m = /5 0 obj\n<<[^>]*\/Length (\d+) >>\nstream\n/.exec(pdf);
  const start = m.index + m[0].length;
  return inflateSync(Buffer.from(pdf.slice(start, start + Number(m[1])), 'latin1')).toString();
};
const verticalLines = (pdf) => [...content(pdf).matchAll(/^([\d.]+) [\d.]+ m \1 [\d.]+ l S$/gm)].map((m) => Math.round((m[1] * 25.4) / 72 * 10) / 10);

test('回覧印：初期設定で、98×22mmの静的な1ページPDFを生成する', async ({ page }) => {
  const receipt = await generate(page);
  await chooseCirculation(page);
  await expect(page.getByText('全体の寸法は 98 × 22 mm です。')).toBeVisible();
  const { name, pdf } = await generate(page);
  const id = /^poc-circulation-stamp-([0-9A-F]{8})\.pdf$/.exec(name)[1];
  expect(name).not.toBe(receipt.name);
  expect(pdf).toContain(`/Title ${utf16('回覧印（PoC）')}`);
  expect(pdf).toContain(`/Names << /Pages << /Names [${utf16(`#PocCirculation${id}=回覧印`)} 4 0 R] >> >>`);
  expect(pdf).toContain('/Kids [4 0 R] /Count 1');
  expect(pdf).toContain('/MediaBox [0 0 277.795 62.362]');
  expect(pdf).not.toMatch(/JavaScript|AcroForm|Annots/);
  // 役職名欄と押印欄の境目だけに線があり、2マス分の係員の欄（58〜98mm）の中に区切り線はない
  expect(verticalLines(pdf)).toEqual([6, 26, 32, 52, 58]);
  // 塗りつぶしの命令がなく、文字の画像も塗る部分以外は透明（ImageMask）
  expect(content(pdf)).not.toMatch(/\b(f|F|B|b)\*?$/m);
  expect(pdf).toContain('/ImageMask true');
  // プレビューも、役職名と線以外は透明
  const alpha = await page.locator('#preview').evaluate((c) => c.getContext('2d').getImageData(c.width * 0.8, c.height / 2, 1, 1).data[3]);
  expect(alpha).toBe(0);
  await page.screenshot({ path: 'test-results/pdf-stamp-circulation.png', fullPage: true });

  await page.getByLabel('Reader のメニューに出る名前').selectOption('en');
  const en = (await generate(page)).pdf;
  expect(en).toContain('/Title (Circulation Stamp PoC)');
  expect(en).toMatch(/\(#PocCirculation[0-9A-F]{8}=Circulation\)/);
});

test('回覧印：役職名・幅・順序・寸法を変えられ、範囲外では生成しない', async ({ page }) => {
  await chooseCirculation(page);
  const titles = () => page.locator('#items input').evaluateAll((els) => els.map((e) => e.value));
  const size = page.locator('#size-note');

  await page.getByLabel('3番目の押印欄の幅').selectOption('3');
  await expect(size).toContainText('118 × 22 mm');
  expect(verticalLines((await generate(page)).pdf)).toEqual([6, 26, 32, 52, 58]);

  await page.getByRole('button', { name: '項目を追加' }).click();
  await expect(page.getByLabel('4番目の役職名')).toBeFocused();
  await page.keyboard.type('市長');
  for (const n of [4, 3, 2]) await page.getByRole('button', { name: `${n}番目の項目を上へ` }).click();
  await page.getByRole('button', { name: '3番目の項目を削除' }).click();
  expect(await titles()).toEqual(['市長', '参事・課長', '係員']);
  await expect(size).toContainText('118 × 22 mm');
  // 幅は項目と一緒に移動する（3マス分の係員が最後のまま）
  expect(verticalLines((await generate(page)).pdf)).toEqual([6, 26, 32, 52, 58]);

  await page.getByLabel('役職名欄の幅').fill('8');
  await page.getByLabel('高さ').fill('25');
  await expect(size).toContainText('124 × 25 mm');

  // 長い役職名は省略せず小さくし、小さくなりすぎたら知らせる
  await page.getByLabel('1番目の役職名').fill('架空市役所総務部企画情報政策課長補佐兼情報化推進担当主幹架空市役所総務部企画情報政策課長補佐');
  await expect(size).toContainText('文字が小さくなっています');

  await page.getByLabel('高さ').fill('5');
  await expect(size).toContainText('寸法を、欄に示した範囲で');
  await page.getByRole('button', { name: 'スタンプPDFを作成' }).click();
  await expect(page.locator('#result')).toBeEmpty();

  // 回覧印の欄に誤りが残っていても、収受印は作れる
  await page.getByLabel('収受印', { exact: true }).check();
  expect((await generate(page)).name).toMatch(/^poc-receipt-stamp-/);
});
