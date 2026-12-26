// qpdf 更新検証PoC：自前ビルドの qpdf で、コピー禁止・読み上げ許可の設定と確認ができ、確認できないときは保存させない。
// PDFはすべて架空。
import { test as base, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { cleanMessage, comparePages, encryptArgs, judgePermissions, judgeReport, parseReport, PASSWORD } from '../qpdf-wasm/app/policy.js';

const ORIGIN = 'http://localhost:4173';
const APP = `${ORIGIN}/poc-lab/qpdf-wasm/`;
const at = (name) => fileURLToPath(new URL(`../qpdf-wasm/${name}`, import.meta.url));
const SECRET = '-@pw"test\\1';

const test = base.extend({
  page: async ({ page }, use) => {
    const problems = [];
    page.on('request', (r) => { if (/^(https?|wss?):/.test(r.url()) && !r.url().startsWith(APP)) problems.push(`外部への通信: ${r.url()}`); });
    page.on('pageerror', (e) => problems.push(e.message));
    page.logs = [];
    page.on('console', (m) => page.logs.push(m.text()));
    await use(page);
    expect(problems).toEqual([]);
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length, document.cookie])).toEqual([0, 0, '']);
    // パスワードを、画面にもログにも出さない
    expect(page.logs.join('\n')).not.toContain(SECRET);
    expect(await page.locator('body').innerText()).not.toContain(SECRET);
  },
});
const open = async (page) => { await page.goto('qpdf-wasm/'); await expect(page.locator('body')).toHaveAttribute('data-ready', 'true'); };
async function make(page, file, password = SECRET) {
  await page.setInputFiles('#file', at(file));
  await page.fill('#password', password);
  await page.click('#make');
  await expect(page.locator('#make')).toBeEnabled();
}
const blocked = async (page, text) => {
  await expect(page.locator('#status')).toContainText(text);
  await expect(page.locator('#save')).toBeHidden();
  expect(await page.locator('#save').getAttribute('href')).toBeNull();
};
/** 保存したPDFを、ブラウザとは別に Node の PDF.js で読む */
async function read(bytes, password) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), password, isEvalSupported: false, verbosity: 0, cMapUrl: fileURLToPath(new URL('../node_modules/pdfjs-dist/cmaps/', import.meta.url)), cMapPacked: true }).promise;
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const p = await doc.getPage(n);
    const ops = await p.getOperatorList();
    pages.push({ size: [...p.view, p.rotate], text: (await p.getTextContent()).items.map((i) => i.str), images: ops.fnArray.filter((f) => f === pdfjs.OPS.paintImageXObject).length });
  }
  return { pages, permissions: await doc.getPermissions() };
}

test('同梱した qpdf が、記録した版とハッシュのものである', async ({ page }) => {
  const script = await readFile(at('tools/build.sh'), 'utf8');
  for (const [f, key] of [['qpdf.js', 'JS'], ['qpdf.wasm', 'WASM']]) {
    const hash = createHash('sha256').update(await readFile(at(`vendor/${f}`))).digest('hex');
    expect(script).toContain(`${key}_SHA256=${hash}`);
    expect(await readFile(at('README.md'), 'utf8')).toContain(hash);
  }
  await open(page);
  await expect(page.locator('#version')).toHaveText('qpdf version 12.4.4');
});

test('設定を付けたPDFで、文字・画像・寸法・回転が変わらず、続けて使える', async ({ page }) => {
  await open(page);
  for (const f of ['samples/notice.pdf', 'samples/mixed.pdf', 'samples/notice.pdf']) {
    await make(page, f);
    await expect(page.locator('#status')).toHaveText('すべての項目を確認できました。');
    await expect(page.locator('#rows td.ok')).toHaveCount(9);
    await expect(page.locator('#password')).toHaveValue('');
    const wait = page.waitForEvent('download');
    await page.click('#save');
    const bytes = await readFile(await (await wait).path());
    const [a, b] = [await read(await readFile(at(f))), await read(bytes)];
    expect(b.pages).toEqual(a.pages);
    expect(a.permissions).toBeNull();
    expect(judgePermissions(b.permissions)).toBe(true);
    expect(bytes.includes(Buffer.from('/CFM /AESV2'))).toBe(true);
    // 権限制御用パスワードとしても使える（- や @、引用符で始まっても、そのまま渡っている）
    await expect(read(bytes, SECRET)).resolves.toBeTruthy();
    await expect(read(bytes, 'wrong-password')).rejects.toThrow();
  }
});

test('使えないPDFでは理由を示して保存させず、その後も使える', async ({ page }) => {
  await open(page);
  await make(page, 'samples/notice.pdf');
  await expect(page.locator('#save')).toBeVisible();
  for (const [f, text] of [['image-only.pdf', '読み上げる文字がない'], ['open-password.pdf', '開くためのパスワード'], ['truncated.pdf', '保存できるPDFはありません'], ['not-pdf.pdf', 'PDFとして開けません']]) {
    await make(page, `test-data/${f}`);
    await blocked(page, text);
  }
  await make(page, 'samples/notice.pdf', 'あいうえお');
  await blocked(page, '半角の英数字・記号');
  // 軽い破損は qpdf が直す。直したことを知らせる
  await make(page, 'test-data/broken-xref.pdf');
  await expect(page.locator('#notes')).toContainText('直しながら処理しました');
  await expect(page.locator('#save')).toBeVisible();
  // すでに制限の付いたPDFは、置き換わることを知らせる
  await make(page, 'test-data/restricted.pdf');
  await expect(page.locator('#notes')).toContainText('すでに権限の制限が付いていました');
});

test('WASMを読み込めないとき・終わらないときは止まり、直れば再試行できる', async ({ page }) => {
  let broken = true;
  await page.route('**/vendor/qpdf.wasm', (r) => (broken ? r.fulfill({ status: 404 }) : r.continue()));
  await open(page);
  await expect(page.locator('#version')).toHaveText('読み込めません');
  await make(page, 'samples/notice.pdf');
  await blocked(page, 'HTTP 404');
  broken = false;
  await make(page, 'samples/notice.pdf');
  await expect(page.locator('#save')).toBeVisible();
  // 時間切れのワーカーは打ち切り、次の処理は新しいワーカーで動く
  const r = await page.evaluate(async () => {
    const { runQpdf } = await import('./app/engine.js');
    const cut = await runQpdf(['--version'], {}, null, 0).catch((e) => e.message);
    return [cut, (await runQpdf(['--version'])).stdout[0]];
  });
  expect(r).toEqual(['処理が0秒以内に終わらないため、中止しました', 'qpdf version 12.4.4']);
});

test('暗号化の設定が違う・足りない・読めないときは、確認済みにしない', async ({ page }) => {
  await open(page);
  const source = [...await readFile(at('samples/notice.pdf'))];
  /** 引数を変えて作ったPDFを判定し、不合格になった項目を返す */
  const failed = (args) => page.evaluate(async ([a, src]) => {
    const { runQpdf } = await import('./app/engine.js');
    const { REPORT_ARGS } = await import('./app/policy.js');
    const made = await runQpdf(a, { 'in.pdf': new Uint8Array(src) }, 'out.pdf');
    return { code: made.exitCode, out: (await runQpdf(REPORT_ARGS, { 'out.pdf': made.bytes })).stdout };
  }, [args, source]).then(({ code, out }) => { expect(code).toBe(0); return judgeReport(parseReport(out)).filter((r) => !r.ok).map((r) => r.key); });
  const good = encryptArgs('test-owner');
  const swap = (from, to) => good.map((x) => (x === from ? to : x));
  expect(await failed(good)).toEqual([]);
  expect(await failed(swap('--extract=n', '--extract=y'))).toEqual(['extract']);
  expect(await failed(swap('--modify=none', '--modify=annotate'))).toEqual(['modify']);
  expect(await failed(swap('--print=full', '--print=low'))).toEqual(['print']);
  expect(await failed(['--encrypt', '--user-password=', '--owner-password=test-owner', '--bits=256', '--extract=n', '--modify=none', '--', '/work/in.pdf', '/work/out.pdf'])).toEqual(['aes']);
  expect(await failed(['/work/in.pdf', '/work/out.pdf'])).toEqual(expect.arrayContaining(['aes', 'open', 'extract', 'modify']));

  expect(() => parseReport(['壊れたJSON'])).toThrow('解釈できません');
  expect(() => parseReport(['{"version":3,"encrypt":{"parameters":{},"capabilities":{}}}'])).toThrow('想定した形');
  expect(judgeReport({ parameters: {}, capabilities: {} }).every((r) => !r.ok)).toBe(true); // 値が無ければ、すべて不合格
  expect([judgePermissions(null), judgePermissions([4, 0x800, 0x200]), judgePermissions([4, 0x800, 0x200, 0x10])]).toEqual([false, true, false]);
  const pages = [{ size: [0, 0, 1, 1, 0], text: ['あ'] }];
  expect(comparePages(pages, [{ ...pages[0], text: ['い'] }])).toEqual({ count: true, size: true, text: false });
  expect(comparePages(pages, [])).toEqual({ count: false, size: false, text: false });
  expect(cleanMessage(`qpdf: unrecognized argument --owner-password=${SECRET}`, SECRET)).not.toContain(SECRET);
  expect(['abc', 'パスワード', 'a b c d', 'x'.repeat(33)].some((s) => PASSWORD.test(s))).toBe(false);
});
