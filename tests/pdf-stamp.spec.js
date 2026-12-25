// 収受印スタンプPoC：画面からPDFを生成し、基本構造と、日付欄に埋め込んだスクリプトの動作を確かめる。
// Acrobat Reader での表示・押印は自動テストの対象外（pdf-stamp/README.md の確認手順を参照）。
import { test as base, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { LINE, R_INNER, R_OUTER } from '../pdf-stamp/geometry.js';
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

test('収受印の印影は、直径30mm・内円の半径10mm以内で、文字が線に重ならない', async ({ page }) => {
  const mm = (pt) => (pt * 25.4) / 72;
  expect(mm(R_OUTER + LINE / 2) * 2).toBeCloseTo(30, 5);
  expect(mm(R_INNER + LINE / 2)).toBeLessThanOrEqual(10);

  for (const department of ['総務課', '総務課サンプル', '架空市役所総務部企画情報政策課長']) {
    await page.getByLabel('所属名').fill(department);
    const { pdf } = await generate(page);
    // 文字の画像（7番のオブジェクト）で、塗られた画素の中心からの位置を調べる
    const m = /7 0 obj\n<<[^>]*\/Width (\d+)[^>]*\/Length (\d+) >>\nstream\n/.exec(pdf);
    const start = m.index + m[0].length;
    const bits = inflateSync(Buffer.from(pdf.slice(start, start + Number(m[2])), 'latin1'));
    const size = Number(m[1]);
    let touching = 0;
    let painted = 0;
    for (let i = 0; i < size * size; i++) {
      if (!(bits[i >> 3] & (0x80 >> (i & 7)))) continue;
      painted++;
      const x = ((i % size) + 0.5) * (90 / size) - 45;
      const y = (Math.floor(i / size) + 0.5) * (90 / size) - 45;
      const r = Math.hypot(x, y);
      // 線の幅に加えて0.3ptの余白を求める。日付帯（中央の±10pt）にも入らない
      const near = (d) => Math.abs(d) < LINE / 2 + 0.3;
      if (r > R_OUTER - LINE / 2 - 0.3 || near(r - R_INNER) || Math.abs(y) < 10 + LINE / 2 + 0.3) touching++;
    }
    expect(painted).toBeGreaterThan(0);
    expect(touching, department).toBe(0);
  }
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

const chooseCirculation = (page) => page.getByLabel('回覧印（役職名付き）').check();
// 生成したPDFの印影（圧縮された描画命令）を読む
const content = (pdf) => {
  const m = /5 0 obj\n<<[^>]*\/Length (\d+) >>\nstream\n/.exec(pdf);
  const start = m.index + m[0].length;
  return inflateSync(Buffer.from(pdf.slice(start, start + Number(m[1])), 'latin1')).toString();
};
const verticalLines = (pdf) => [...content(pdf).matchAll(/^([\d.]+) [\d.]+ m \1 [\d.]+ l S$/gm)].map((m) => Math.round((m[1] * 25.4) / 72 * 10) / 10);

test('回覧印：初期設定で、75×15mmの静的な1ページPDFを生成する', async ({ page }) => {
  const receipt = await generate(page);
  await chooseCirculation(page);
  await expect(page.getByText('全体の寸法は 75 × 15 mm です。')).toBeVisible();
  const { name, pdf } = await generate(page);
  const id = /^poc-circulation-stamp-([0-9A-F]{8})\.pdf$/.exec(name)[1];
  expect(name).not.toBe(receipt.name);
  expect(pdf).toContain(`/Title ${utf16('回覧印（PoC）')}`);
  expect(pdf).toContain(`/Names << /Pages << /Names [${utf16(`#PocCirculation${id}=回覧印`)} 4 0 R] >> >>`);
  expect(pdf).toContain('/Kids [4 0 R] /Count 1');
  expect(pdf).toContain('/MediaBox [0 0 212.598 42.52]');
  expect(pdf).not.toMatch(/JavaScript|AcroForm|Annots/);
  // 役職名欄と押印欄の境目だけに線があり、2マス分の係員の欄（45〜75mm）の中に区切り線はない
  expect(verticalLines(pdf)).toEqual([5, 20, 25, 40, 45]);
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
  await expect(size).toContainText('90 × 15 mm');
  expect(verticalLines((await generate(page)).pdf)).toEqual([5, 20, 25, 40, 45]);

  await page.getByRole('button', { name: '項目を追加' }).click();
  await expect(page.getByLabel('4番目の役職名')).toBeFocused();
  await page.keyboard.type('市長');
  for (const n of [4, 3, 2]) await page.getByRole('button', { name: `${n}番目の項目を上へ` }).click();
  await page.getByRole('button', { name: '3番目の項目を削除' }).click();
  expect(await titles()).toEqual(['市長', '参事・課長', '係員']);
  await expect(size).toContainText('90 × 15 mm');
  // 幅は項目と一緒に移動する（3マス分の係員が最後のまま）
  expect(verticalLines((await generate(page)).pdf)).toEqual([5, 20, 25, 40, 45]);

  await page.getByLabel('役職名欄の幅').fill('8');
  await page.getByLabel('高さ（mm、10〜50）', { exact: true }).fill('25');
  await expect(size).toContainText('99 × 25 mm');

  // 長い役職名は省略せず小さくし、小さくなりすぎたら知らせる
  await page.getByLabel('1番目の役職名').fill('架空市役所総務部企画情報政策課長補佐兼情報化推進担当主幹架空市役所総務部企画情報政策課長補佐');
  await expect(size).toContainText('文字が小さくなっています');

  await page.getByLabel('高さ（mm、10〜50）', { exact: true }).fill('5');
  await expect(size).toContainText('寸法や数を、欄に示した範囲で');
  await page.getByRole('button', { name: 'スタンプPDFを作成' }).click();
  await expect(page.locator('#result')).toBeEmpty();

  // 回覧印の欄に誤りが残っていても、収受印は作れる
  await page.getByLabel('収受印', { exact: true }).check();
  expect((await generate(page)).name).toMatch(/^poc-receipt-stamp-/);
});

// 静的スタンプの文字の画像（6番のオブジェクト）で、塗られた範囲（mm）を求める。area を渡すとその範囲だけを見る
function inkBox(pdf, widthMm, heightMm, [x0, y0, x1, y1] = [0, 0, widthMm, heightMm]) {
  const m = /6 0 obj\n<<[^>]*\/Width (\d+) \/Height (\d+)[^>]*\/Length (\d+) >>\nstream\n/.exec(pdf);
  const [w, h] = [Number(m[1]), Number(m[2])];
  const start = m.index + m[0].length;
  const bits = inflateSync(Buffer.from(pdf.slice(start, start + Number(m[3])), 'latin1'));
  let box = null;
  for (let i = 0; i < w * h; i++) {
    if (!(bits[i >> 3] & (0x80 >> (i & 7)))) continue;
    const x = (((i % w) + 0.5) * widthMm) / w;
    const y = ((Math.floor(i / w) + 0.5) * heightMm) / h;
    if (x < x0 || x > x1 || y < y0 || y > y1) continue;
    box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] : [x, y, x, y];
  }
  return box;
}

test('テキスト印：2行を100×15mmの枠線なし・透過で生成し、長い文字も収める', async ({ page }) => {
  await page.getByLabel('テキスト印（自由記入）').check();
  const size = page.locator('#size-note');
  await expect(size).toHaveText('全体の寸法は 100 × 15 mm です。');
  const { name, pdf } = await generate(page);
  const id = /^poc-text-stamp-([0-9A-F]{8})\.pdf$/.exec(name)[1];
  expect(pdf).toContain(`/Title ${utf16('テキスト印（PoC）')}`);
  expect(pdf).toContain(`/Names << /Pages << /Names [${utf16(`#PocText${id}=テキスト印`)} 4 0 R] >> >>`);
  expect(pdf).toContain('/MediaBox [0 0 283.465 42.52]');
  expect(pdf).not.toMatch(/JavaScript|AcroForm|Annots/);
  expect(pdf).toContain('/ImageMask true');
  // 枠線・塗りつぶしがなく、文字の画像を置く命令だけがある
  expect(content(pdf)).toBe('0 0 0 RG 0 0 0 rg\nq 283.465 0 0 42.52 0 0 cm /Text Do Q');
  // 入力した2行が上下の半分ずつに分かれ、左右の中央にある
  for (const area of [[0, 0, 100, 7.4], [0, 7.6, 100, 15]]) {
    const [left, , right] = inkBox(pdf, 100, 15, area);
    expect(Math.abs((left + right) / 2 - 50)).toBeLessThan(2);
  }
  expect(inkBox(pdf, 100, 15, [0, 7.4, 100, 7.6])).toBeNull();

  await page.getByLabel('文字の位置').selectOption('left');
  await page.getByLabel('全体の幅').fill('120');
  await page.getByLabel('全体の高さ').fill('20');
  await expect(size).toContainText('120 × 20 mm');
  expect(inkBox((await generate(page)).pdf, 120, 20)[0]).toBeLessThan(2);

  // 長い行は折り返して読める大きさを保ち、端で切れない
  const text = page.getByLabel('印にする文字');
  await text.fill(`${'長い格納先の見本です。'.repeat(8)}\n2行目`);
  await expect(size).toContainText('途中で折り返しました');
  await expect(size).not.toContainText('小さく');
  const [left, top, right, bottom] = inkBox((await generate(page)).pdf, 120, 20);
  expect(left).toBeGreaterThan(0.2);
  expect(top).toBeGreaterThan(0.2);
  expect(right).toBeLessThan(119.8);
  expect(bottom).toBeLessThan(19.8);

  // 空や、読めないほど多い文字では作成しない
  for (const [value, message] of [[' \n　', '文字を入力してください'], ['多すぎる文字'.repeat(1000), '読める大きさに収まりません']]) {
    await text.fill(value);
    await expect(size).toContainText(message);
    await page.getByRole('button', { name: 'スタンプPDFを作成' }).click();
    await expect(page.locator('#result')).toBeEmpty();
  }
});

test('氏名欄付き回覧印：2行5列を生成し、氏名・行列・寸法を変えられる', async ({ page }) => {
  await page.getByLabel('回覧印（氏名欄付き）').check();
  const size = page.locator('#size-note');
  const nameAt = (r, c) => page.getByLabel(`${r}行目${c}列目の氏名`, { exact: true });
  await expect(size).toHaveText('全体の寸法は 100 × 40 mm です。');
  await expect(page.locator('#names input')).toHaveCount(10);
  // 実在の職員名を初期値にしない（すべて空欄）
  expect(await page.locator('#names input').evaluateAll((els) => els.map((e) => e.value).join(''))).toBe('');
  expect(inkBox((await generate(page)).pdf, 100, 40)).toBeNull();

  await nameAt(1, 1).fill('架空 太郎');
  await nameAt(1, 5).fill('課長補佐 見本 花子（兼務）');
  await nameAt(2, 1).fill('試験 次郎');
  const { name, pdf } = await generate(page);
  const id = /^poc-name-circulation-stamp-([0-9A-F]{8})\.pdf$/.exec(name)[1];
  expect(pdf).toContain(`/Title ${utf16('氏名欄付き回覧印（PoC）')}`);
  expect(pdf).toContain(`/Names << /Pages << /Names [${utf16(`#PocNameTable${id}=回覧印（氏名欄付き）`)} 4 0 R] >> >>`);
  expect(pdf).toContain('/MediaBox [0 0 283.465 113.386]');
  expect(pdf).not.toMatch(/JavaScript|AcroForm|Annots/);
  expect(content(pdf)).not.toMatch(/\b(f|F|B|b)\*?$/m);
  // 横線は上から 5・20・25mm（氏名欄5mmと押印欄15mmの組が2段）、縦線は20mmごと
  const horizontal = [...content(pdf).matchAll(/^[\d.]+ ([\d.]+) m [\d.]+ \1 l S$/gm)].map((m) => Math.round((40 - (m[1] * 25.4) / 72) * 10) / 10);
  expect(horizontal).toEqual([5, 20, 25]);
  expect(verticalLines(pdf)).toEqual([20, 40, 60, 80]);
  // 氏名は、入力したセルの氏名欄の中だけに左寄せで入る。空欄のセルと押印欄には何も描かない
  for (const [x, y] of [[0, 0], [80, 0], [0, 20]]) {
    const box = inkBox(pdf, 100, 40, [x, y, x + 20, y + 20]);
    expect(box[0] - x).toBeGreaterThan(0.4);
    expect(box[0] - x).toBeLessThan(2);
    expect(box[2]).toBeLessThan(x + 19.8);
    expect(box[1]).toBeGreaterThan(y + 0.3);
    expect(box[3]).toBeLessThan(y + 4.8);
  }
  expect(inkBox(pdf, 100, 40, [20, 0, 80, 40])).toBeNull();
  expect(inkBox(pdf, 100, 40, [20, 20, 100, 40])).toBeNull();

  // 行・列を増減しても、重なる範囲の入力は残る
  await page.getByLabel('行数').fill('3');
  await page.getByLabel('列数').fill('4');
  await expect(size).toContainText('80 × 60 mm');
  await expect(nameAt(1, 1)).toHaveValue('架空 太郎');
  await expect(nameAt(2, 1)).toHaveValue('試験 次郎');
  await expect(page.locator('#names input')).toHaveCount(12);
  await page.getByLabel('セルの幅').fill('25');
  await page.getByLabel('氏名欄の高さ').fill('6');
  await page.getByLabel('押印欄の高さ').fill('14');
  await expect(size).toContainText('100 × 60 mm');
  expect((await generate(page)).pdf).toContain('/MediaBox [0 0 283.465 170.079]');

  await page.getByLabel('列数').fill('11');
  await expect(size).toContainText('欄に示した範囲で');
  await page.getByRole('button', { name: 'スタンプPDFを作成' }).click();
  await expect(page.locator('#result')).toBeEmpty();
});
