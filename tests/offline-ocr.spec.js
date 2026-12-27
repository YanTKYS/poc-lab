// 日本語OCR検証PoC：外部通信なしで読み取り、失敗・中止・文字なしを成功と区別し、結果を保存できる。
// 試験データはすべて架空（offline-ocr/tools/documents.mjs）。
import { test as base, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parsePages } from '../offline-ocr/app/source.js';
import { eraseRules, findRules, findTables, make, prepare, rotate, skewOf } from '../offline-ocr/src/image.js';
import { compose } from '../offline-ocr/src/order.js';
import { characters, japaneseSet } from '../offline-ocr/src/ppocr.js';
import { score } from '../offline-ocr/src/score.js';
import { DOCUMENTS, truth } from '../offline-ocr/tools/documents.mjs';

const ORIGIN = 'http://localhost:4173';
const APP = `${ORIGIN}/poc-lab/offline-ocr/`;
const data = (name) => fileURLToPath(new URL(`../offline-ocr/test-data/${name}`, import.meta.url));

const test = base.extend({
  page: async ({ page, context }, use) => {
    const problems = [];
    // 配信元以外への通信は、ワーカーからのものも含めて、すべて遮断する
    await context.route((u) => !u.href.startsWith(APP), (r) => { problems.push(`外部への通信: ${r.request().url()}`); return r.abort(); });
    page.on('pageerror', (e) => problems.push(e.message));
    page.asked = [];
    page.on('dialog', (d) => { page.asked.push(d.message()); d.accept(); });
    await page.goto('offline-ocr/');
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await use(page);
    expect(problems).toEqual([]);
    expect(await page.evaluate(async () => [localStorage.length, sessionStorage.length, (await indexedDB.databases()).length, (await caches?.keys?.() ?? []).length].join())).toBe('0,0,0,0');
  },
});
test.setTimeout(300_000); // 1スレッドで動かすため、1ページに10秒ほど（遅い環境ではその数倍）かかる
const open = async (page, name) => { await page.setInputFiles('#file', typeof name === 'string' ? data(name) : name); await expect(page.locator('#status')).toContainText('開きました'); };
const finish = (page) => expect(page.locator('#stop')).toBeHidden({ timeout: 140_000 });
const result = async (page, doc) => score(truth(doc), await page.locator('#text').inputValue(), DOCUMENTS[doc].keys);
async function save(page) {
  const wait = page.waitForEvent('download');
  await page.click('#save');
  const d = await wait;
  return { name: d.suggestedFilename(), text: await readFile(await d.path(), 'utf8') };
}

test('照合：全角・半角と空白をそろえ、誤読・欠落・余分・順番の入れ替わりを区別する', () => {
  expect(score('令和８年 １０月', '令和8年10月').cer).toBe(0);
  expect(score('あいうえお', 'あいウえ')).toMatchObject({ cer: 0.4, wrong: 1, missing: 1, extra: 0 });
  expect(score('あい', 'あxい')).toMatchObject({ extra: 1, wrong: 0, missing: 0 });
  expect(score('一二三四', '三四一二')).toMatchObject({ cer: 1, bag: 1 }); // 文字は全部あるが、順番が違う
  expect(score('番号 0009876', '番号 000987', ['0009876', '番号'])).toMatchObject({ keys: 1, lost: ['0009876'] });
});

test('読み順：表は行ごと、段組は段ごと、縦書きは右から', () => {
  const b = (text, x0, y0, w, h = 20) => ({ text, x0, y0, x1: x0 + w, y1: y0 + h });
  const rules = (xs, ys) => [{ x0: xs[0], x1: xs.at(-1), y0: ys[0], y1: ys.at(-1), h: ys.map((y) => ({ x0: xs[0], x1: xs.at(-1), y0: y, y1: y + 2 })), v: xs.map((x) => ({ x0: x, x1: x + 2, y0: ys[0], y1: ys.at(-1) })) }];
  const table = [b('題名', 100, 0, 80), b('品名', 10, 60, 40), b('金額', 210, 60, 40), b('机', 10, 100, 20), b('8,690', 210, 102, 50), b('長い品名の', 10, 140, 90), b('続き', 10, 162, 40), b('1,078', 210, 150, 50), b('以上', 200, 230, 40)];
  expect(compose(table.toReversed(), rules([0, 200, 400], [50, 90, 130, 190]))).toBe('題名\n品名\t金額\n机\t8,690\n長い品名の続き\t1,078\n以上');
  const col = (x, name) => [0, 1, 2, 3].map((i) => b(`${name}${i + 1}`, x, 60 + i * 30, 180));
  expect(compose([b('見出し', 120, 0, 160, 30), ...col(10, '左'), ...col(230, '右')])).toBe('見出し\n左1\n左2\n左3\n左4\n右1\n右2\n右3\n右4');
  expect(compose([b('三', 10, 0, 20, 200), b('一', 90, 0, 20, 200), b('二', 50, 0, 20, 150), b('署名', 50, 160, 20, 60)])).toBe('一\n二　署名\n三');
  expect(compose([])).toBe('');
});

test('前処理：傾きを測って直し、罫線を見つけて消す。元の画像は変えない', () => {
  const img = make(1200, 1600);
  const box = (x0, y0, x1, y1) => { for (let y = y0; y < y1; y++) img.data.fill(0, y * 1200 + x0, y * 1200 + x1); };
  for (let r = 0; r < 14; r++) for (let c = 0; c < 22; c++) box(150 + c * 40, 200 + r * 40, 172 + c * 40, 222 + r * 40);
  for (const y of [900, 1000, 1100]) box(150, y, 1050, y + 3);
  for (const x of [150, 600, 1050]) box(x, 900, x + 3, 1103);
  const before = img.data.slice();
  for (const a of [-4, 2.5]) expect(Math.abs(skewOf(rotate(img, a)) - a)).toBeLessThanOrEqual(0.2);
  expect(skewOf(img)).toBe(0);
  const rules = findRules(img);
  expect([rules.h.length, rules.v.length]).toEqual([3, 3]);
  expect(findTables(rules)).toHaveLength(1);
  expect(eraseRules(img, rules).data[901 * 1200 + 300]).toBe(255);
  const p = prepare(rotate(img, 3));
  expect(Math.abs(p.skew - 3)).toBeLessThanOrEqual(0.2);
  expect(p.tables).toHaveLength(1);
  expect(img.data).toEqual(before);
});

test('中国語の字体を候補から外す。ページの指定を読む', () => {
  const set = japaneseSet();
  expect(['査', '単', '髙', '①', '々', 'A', '～'].every((c) => set.has(c))).toBe(true);
  expect(['查', '单', '额', '对'].some((c) => set.has(c))).toBe(false);
  expect(characters('査\n查').allow).toEqual([true, true, false, true]);
  expect(parsePages('', 3)).toEqual([1, 2, 3]);
  expect(parsePages('３、１－２', 4)).toEqual([1, 2, 3]);
  for (const s of ['0', '5', '3-2', 'あ', '1-']) expect(() => parsePages(s, 4), s).toThrow('ページ');
});

test('横書きの表を、外部通信なしで正確に読む（PP-OCRv6）', async ({ page }) => {
  await open(page, 'numbers-200dpi.jpg');
  await page.click('#start');
  await finish(page);
  const s = await result(page, 'numbers');
  expect(s.cer).toBeLessThan(0.01);
  expect(s.lost).toEqual([]);
  expect(await page.locator('#text').inputValue()).toContain('K-2026-000306\t2026/08/28\tノートパソコン\t12\t143,660\t1,723,920');
  await expect(page.locator('#status')).toContainText('必ず元の画像と見比べてください');
  await page.click('#copy');
  await expect(page.locator('#status')).toContainText('コピーしました');
});

test('縦書きを読む（Tesseract）。文字がなければ、成功と区別する', async ({ page }) => {
  await open(page, 'vertical-200dpi.jpg');
  await page.selectOption('#method', 'vert');
  await page.click('#start');
  await finish(page);
  const s = await result(page, 'vertical');
  expect(s.cer).toBeLessThan(0.03);
  expect(s.lost).toEqual([]);
  const blank = await page.evaluate(async () => { const c = new OffscreenCanvas(600, 800); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 600, 800); return [...new Uint8Array(await (await c.convertToBlob()).arrayBuffer())]; });
  await open(page, { name: '白紙.png', mimeType: 'image/png', buffer: Buffer.from(blank) });
  expect(page.asked.join()).toContain('保存していない結果があります');
  for (const m of ['pp', 'vert']) {
    await page.selectOption('#method', m);
    await page.click('#start');
    await finish(page);
    await expect(page.locator('#tabs button')).toHaveText('1：文字なし');
    await expect(page.locator('#status')).toContainText('0ページを読み取りました。文字なし 1ページ');
    await expect(page.locator('#save')).toBeDisabled();
  }
});

test('複数ページ：指定したページだけ読み、中止とやり直しができ、読めていないページを書き出しに明記する', async ({ page }) => {
  await open(page, 'scan-4pages.pdf');
  await expect(page.locator('#tabs button')).toHaveCount(4);
  await page.fill('#pages', '5');
  await page.click('#start');
  await expect(page.locator('#status')).toContainText('はありません（1〜4ページ）');
  await page.selectOption('#method', 'tess');
  await page.fill('#pages', '1,2,4');
  await page.click('#start');
  await expect(page.locator('#status')).toContainText('3ページ中 2ページ目（文書の2ページ）', { timeout: 60_000 });
  await page.click('#stop');
  await expect(page.locator('#status')).toContainText('読み取っていないページ：2、4');
  await expect(page.locator('#tabs button')).toHaveText(['1：読み取り済み', '2：中止', '3', '4：中止']);
  const cut = await save(page);
  expect(cut.name).toBe('scan-4pages_OCR.txt');
  expect(cut.text).toMatch(/^\ufeff※ OCRで読み取った文章です。誤読があります/);
  expect(cut.text).toMatch(/===== 1ページ =====\r\n(?!（)[\s\S]+===== 2ページ =====\r\n（中止）[\s\S]+===== 3ページ =====\r\n（読み取っていません）[\s\S]+===== 4ページ =====\r\n（中止）/);
  // 中止した後に、続けてやり直せる
  await page.fill('#pages', '4');
  await page.click('#start');
  await finish(page);
  await expect(page.locator('#tabs button').nth(3)).toHaveText('4：読み取り済み');
  await expect(page.locator('#text')).toHaveValue(/物品購入実績一覧/);
  // 直した内容は、書き出しに入る
  await page.fill('#text', '人が直した文章');
  expect((await save(page)).text).toContain('===== 4ページ =====\r\n人が直した文章');
  await page.click('#start');
  expect(page.asked.join()).toContain('直した結果があります');
  await page.click('#stop');
});

test('失敗を成功扱いにしない。もともと文字のあるページを知らせる', async ({ page, context }) => {
  let broken = true;
  await context.route('**/vendor/tesseract/lang/*', (r) => (broken ? r.fulfill({ status: 404 }) : r.continue()));
  await context.route('**/vendor/models/pp-det.bin', (r) => (broken ? r.fulfill({ status: 404 }) : r.continue()));
  await open(page, 'mixed.pdf');
  await page.fill('#pages', '1');
  await page.click('#start');
  await finish(page);
  await expect(page.locator('#status')).toContainText('0ページを読み取りました。失敗 1ページ');
  await expect(page.locator('#notes')).toContainText('HTTP 404');
  await page.selectOption('#method', 'vert');
  await page.click('#start');
  await finish(page);
  await expect(page.locator('#tabs button').first()).toHaveText('1：失敗');
  await expect(page.locator('#text')).toBeDisabled();
  await expect(page.locator('#save')).toBeDisabled();
  await page.selectOption('#method', 'pp');
  broken = false;
  await page.click('#start');
  await finish(page);
  await expect(page.locator('#text')).toHaveValue(/会議資料の表紙/);
  await expect(page.locator('#notes')).toContainText('もともと文字が');
});

test('向きの違う紙は、成功と区別して知らせる。向きを直せば読める', async ({ page }) => {
  const b64 = (await readFile(data('notice-150dpi.jpg'))).toString('base64');
  const side = await page.evaluate(async (s) => { // 左へ90度回した画像を作る
    const b = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${s}`)).blob());
    const c = new OffscreenCanvas(b.height, b.width);
    const g = c.getContext('2d');
    g.translate(0, b.width);
    g.rotate(-Math.PI / 2);
    g.drawImage(b, 0, 0);
    return [...new Uint8Array(await (await c.convertToBlob()).arrayBuffer())];
  }, b64);
  await open(page, { name: '横向き.png', mimeType: 'image/png', buffer: Buffer.from(side) });
  for (const m of ['pp', 'vert']) {
    await page.selectOption('#method', m);
    await page.click('#start');
    await finish(page);
    await expect(page.locator('#tabs button')).toHaveText('1：要注意');
    await expect(page.locator('#status')).toContainText('0ページを読み取りました。読めていない疑い 1ページ');
  }
  expect((await save(page)).text).toContain('（要注意：正しく読めていない疑いがあります）');
  await page.selectOption('#method', 'pp');
  await page.selectOption('#turn', '90');
  await page.click('#start');
  await finish(page);
  await expect(page.locator('#tabs button')).toHaveText('1：読み取り済み');
  expect((await result(page, 'notice')).cer).toBeLessThan(0.01);
});

test('Tesseract の読み込み中に中止しても、ワーカーを残さず、やり直せる', async ({ page, context }) => {
  let hold = () => {};
  const held = new Promise((r) => { hold = r; });
  let first = true;
  await context.route('**/vendor/tesseract/lang/*', async (r) => { if (first) { first = false; await held; } await r.continue(); });
  await open(page, 'vertical-200dpi.jpg');
  await page.selectOption('#method', 'vert');
  await page.click('#start');
  await expect(page.locator('#status')).toContainText('Tesseract を読み込んでいます', { timeout: 30_000 });
  await expect.poll(() => first).toBe(false);
  await page.click('#stop');
  hold();
  await expect(page.locator('#tabs button')).toHaveText('1：中止');
  await expect.poll(() => page.workers().length).toBe(0);
  await page.click('#start');
  await finish(page);
  await expect(page.locator('#tabs button')).toHaveText('1：読み取り済み');
});

test('中止してすぐ再実行しても、古い処理が新しい処理に割り込まない', async ({ page, context }) => {
  let hold = () => {};
  const held = new Promise((r) => { hold = r; });
  let asked = false;
  await context.route('**/vendor/tesseract/tesseract.min.js', async (r) => { asked = true; await held; await r.continue(); });
  await open(page, 'vertical-200dpi.jpg');
  await page.selectOption('#method', 'vert');
  await page.click('#start');
  await expect.poll(() => asked, { timeout: 60_000 }).toBe(true);
  for (let i = 0; i < 2; i++) { // Tesseract の部品を待っている間に、中止と再実行を繰り返す
    await page.click('#stop');
    await page.click('#start');
    await expect(page.locator('#status')).toContainText('Tesseract を読み込んでいます', { timeout: 60_000 });
  }
  hold();
  await finish(page);
  await expect(page.locator('#tabs button')).toHaveText('1：読み取り済み');
  expect((await result(page, 'vertical')).cer).toBeLessThan(0.03);
  await page.waitForTimeout(1500); // 古い処理が残っていれば、この間にワーカーを作る
  expect(page.workers().length).toBe(2); // 前処理用と Tesseract 用の1つずつ
});

test('Tesseract に画像を渡す準備の途中で中止しても、裏でエラーを出さず、やり直せる', async ({ page }) => {
  await open(page, 'vertical-200dpi.jpg');
  await page.selectOption('#method', 'vert');
  await page.evaluate(() => { // 最初の1回だけ、画像の変換を止めておく
    const real = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function toBlob(done, ...rest) {
      HTMLCanvasElement.prototype.toBlob = real;
      real.call(this, (blob) => { window.release = () => done(blob); }, ...rest);
    };
  });
  await page.click('#start');
  await page.waitForFunction(() => window.release, null, { timeout: 60_000 });
  await page.click('#stop');
  await page.evaluate(() => window.release());
  await expect(page.locator('#tabs button')).toHaveText('1：中止');
  await page.click('#start');
  await finish(page);
  await expect(page.locator('#tabs button')).toHaveText('1：読み取り済み');
});

test('読めないファイルは理由を示す', async ({ page }) => {
  for (const [name, bytes, text] of [['a.txt', 'これは文書ではありません', 'PNG・JPEG・PDF のどれでもありません'], ['a.pdf', '%PDF-1.7\n壊れています', 'PDFを開けません'], ['a.png', '\x89PNG\r\n\x1a\nxx', '画像を開けません']]) {
    await page.setInputFiles('#file', { name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes, name.endsWith('png') ? 'latin1' : 'utf8') });
    await expect(page.locator('#status')).toContainText(text);
    await expect(page.locator('#start')).toBeDisabled();
  }
});
