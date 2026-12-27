// PDF様式への差し込みPoC：外部通信なしで差し込み、行の取り違え・欠字・はみ出し・無言の欠落を出力前に止める。
// データはすべて架空（pdf-mailmerge/tools/data.mjs）。できたPDFは、画面とは別に Node で読み直して確かめる。
import { test as base, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import { PDFDocument, StandardFonts, degrees } from '@pdfme/pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { decode, parse, toTable } from '../pdf-mailmerge/src/csv.js';
import { SAMPLE_SCHEMAS } from '../pdf-mailmerge/app/sample.js';
import { cleanSchemas, columnOf, fieldProblems, fileNames, fromTemplate, inputOf, nameFor, toTemplate } from '../pdf-mailmerge/src/plan.js';
import { matchRecord, pageText } from '../pdf-mailmerge/src/verify.js';
import { FORM_ROWS, HEADER, manyRows, toCp932, toCsv } from '../pdf-mailmerge/tools/data.mjs';

const ORIGIN = 'http://localhost:4173';
const APP = `${ORIGIN}/poc-lab/pdf-mailmerge/`;
const sample = (name) => fileURLToPath(new URL(`../pdf-mailmerge/samples/${name}`, import.meta.url));
const utf8 = (s) => new TextEncoder().encode(s);
const table = (s) => toTable(parse(s));

const test = base.extend({
  page: async ({ page, context }, use) => {
    const problems = [];
    await context.route((u) => !u.href.startsWith(APP), (r) => { problems.push(`外部への通信: ${r.request().url()}`); return r.abort(); });
    page.on('pageerror', (e) => problems.push(e.message));
    page.asked = [];
    page.on('dialog', (d) => { page.asked.push(d.message()); d.accept(); });
    await page.goto('pdf-mailmerge/');
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await use(page);
    expect(problems).toEqual([]);
    expect(await page.evaluate(async () => [localStorage.length, sessionStorage.length, (await indexedDB.databases()).length].join())).toBe('0,0,0');
  },
});
const status = (page) => page.locator('#status');
const idle = (page) => expect(page.locator('#run-check')).toBeEnabled();
const put = async (page, id, name, bytes) => { await page.setInputFiles(`#${id}`, typeof bytes === 'string' ? bytes : { name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) }); await idle(page); };
const useSample = async (page) => { await page.click('#sample'); await expect(status(page)).toContainText('見本を読み込みました'); await idle(page); };
const check = async (page) => { await page.click('#run-check'); await expect(status(page)).toContainText('点検しました'); await idle(page); };
async function download(page, id) {
  const wait = page.waitForEvent('download');
  await page.click(`#${id}`);
  const d = await wait;
  await idle(page);
  return { name: d.suggestedFilename(), bytes: new Uint8Array(await readFile(await d.path())) };
}
const open = (bytes) => getDocument({ data: bytes.slice(), verbosity: 0, useSystemFonts: false }).promise;
const squash = (s) => s.replace(/\s/g, '');

test('CSV：文字コード・引用符・セル内改行・先頭ゼロを保ち、壊れた書式は黙って通さない', () => {
  const csv = toCsv(FORM_ROWS);
  for (const [bytes, encoding] of [[utf8(csv), 'utf-8'], [utf8(`\ufeff${csv}`), 'utf-8'], [toCp932(csv), 'shift_jis'], [Buffer.from(`\ufeff${csv}`, 'utf16le'), 'utf-16le']]) {
    const d = decode(new Uint8Array(bytes));
    expect(d.encoding).toBe(encoding);
    expect([HEADER, ...table(d.text).records.map((r) => Object.values(r.values))]).toEqual(FORM_ROWS);
  }
  expect(table(toCsv(FORM_ROWS, '\t')).records.map((r) => r.line)).toEqual([2, 3, 5, 6, 8, 9, 10, 11]); // セル内改行があっても、行番号はファイルのとおり
  expect(() => decode(new Uint8Array([0x41, 0x81]))).toThrow('判定できません');
  expect(() => decode(toCp932('髙'), 'utf-8')).toThrow('読めない文字');
  expect(() => table('a,b\r\n1,"2\r\n3,4')).toThrow('2行目から始まる行');
  expect(() => table('a,a\n1,2')).toThrow('同じ列名');
  expect(() => table('a,\n1,2')).toThrow('列名が空');
  expect(() => table('a,b\n')).toThrow('データの行がありません');
  const t = table('a,b\n001,"x"y\n1,2,3\n\n4');
  expect(t.blankLines).toBe(1);
  expect(t.records.map((r) => r.faults.length)).toEqual([1, 1, 1]);
  expect(t.records[0].values.a).toBe('001');
});

test('計画：枠と列の対応、ファイル名の重なり・無効文字、保存する配置', () => {
  expect(nameFor('氏名', ['氏名', '氏名 [2]'])).toBe('氏名 [3]');
  expect(columnOf('氏名 [2]', ['氏名'])).toBe('氏名');
  expect(columnOf('氏名 [2]', ['氏名', '氏名 [2]'])).toBeNull(); // どちらの列か決められないときは止める
  expect(columnOf('名前', ['氏名'])).toBeNull();
  const recs = (...v) => v.map((a, i) => ({ no: i + 1, values: { a } }));
  const { names } = fileNames(recs('X/1', 'x_1', 'con', ' ', '山田.', 'あ'.repeat(101)), ['a'], '{a}');
  expect(names.map((n) => n.name)).toEqual(['X_1.pdf', 'x_1.pdf', '_con.pdf', '.pdf', '山田.pdf', `${'あ'.repeat(101)}.pdf`]);
  expect(names.map((n) => n.errors.length)).toEqual([1, 1, 0, 2, 0, 1]);
  expect(names.map((n) => n.notes.length)).toEqual([1, 0, 1, 1, 1, 0]);
  expect(fileNames(recs('1'), ['a'], '{b}').problem).toContain('{b}');
  const pages = [{ width: 210, height: 297 }, { width: 210, height: 297 }];
  expect(fieldProblems(cleanSchemas(SAMPLE_SCHEMAS), HEADER, pages)).toEqual([]);
  expect(fieldProblems(cleanSchemas([[{ name: '不明', position: { x: 200, y: 0 }, width: 60 }], []]), HEADER, pages)).toHaveLength(2);
  // 配置には値も様式の中身も入れない。読み込むときは、式・装飾などを捨てる
  const json = JSON.stringify(toTemplate({ form: { name: 'f.pdf', sha256: 'x', pages, bytes: 'SECRET' }, schemas: [[{ ...SAMPLE_SCHEMAS[0][0], content: 'SECRET', readOnly: true, opacity: 0, textFormat: 'inline-markdown' }], []], pattern: '{番号}' }));
  expect(json).not.toMatch(/SECRET|readOnly|opacity|markdown/);
  expect(fromTemplate(json).pattern).toBe('{番号}');
  for (const bad of ['{', '{}', json.replace('"type":"text"', '"type":"image"')]) expect(() => fromTemplate(bad)).toThrow();
  expect(() => fromTemplate(json.replace('"version":1', '"version":2'))).toThrow('対応していない版');
});

test('まとめて出力：全件・全ページがCSVの行と一致し、枠の中に収まる。元の様式はそのまま', async ({ page }) => {
  await useSample(page);
  await expect(page.locator('#file-info')).toContainText('8件・8列、Shift_JIS');
  await check(page);
  await expect(page.locator('#summary')).toHaveText('8件：エラー 0件、ファイル名のエラー 0件、注意 0件、空欄あり 2件');
  await expect(page.locator('#plan-merged')).toContainText('対象 8件（16ページ）');
  const { name, bytes } = await download(page, 'merged');
  expect(name).toBe('form_差込_8件.pdf');
  const form = await open(new Uint8Array(await readFile(sample('form.pdf'))));
  const doc = await open(bytes);
  expect(doc.numPages).toBe(16);
  for (let i = 0; i < 8; i++) for (let p = 0; p < 2; p++) {
    const record = Object.fromEntries(HEADER.map((h, k) => [h, FORM_ROWS[i + 1][k]]));
    const input = inputOf({ values: record }, SAMPLE_SCHEMAS, HEADER);
    const base = await pageText(form, p + 1);
    const pg = await doc.getPage(i * 2 + p + 1);
    const { items } = await pg.getTextContent({ disableNormalization: true });
    expect(squash(items.map((t) => t.str).join(''))).toBe(base + SAMPLE_SCHEMAS[p].map((f) => squash(input[f.name])).join(''));
    // 差し込んだ文字の位置が、どれかの枠の中にある
    let seen = 0;
    for (const t of items) {
      const inBase = seen < base.length;
      seen += squash(t.str).length;
      if (inBase || !t.str.trim()) continue;
      const mm = (v) => v * 25.4 / 72;
      const [x, y] = [mm(t.transform[4]), mm(pg.view[3] - t.transform[5])];
      expect(SAMPLE_SCHEMAS[p].some((f) => x >= f.position.x - 0.1 && x + mm(t.width) <= f.position.x + f.width + 0.1 && y >= f.position.y && y <= f.position.y + f.height), `${t.str} (${x}, ${y})`).toBe(true);
    }
  }
  const { bytes: csv } = await download(page, 'save-table');
  const rows = table(decode(csv).text).records.map((r) => Object.values(r.values));
  expect(rows).toHaveLength(8);
  expect(rows[1].slice(0, 4)).toEqual(['2', '3', '出力（照合一致）', '3～4']);
});

test('1件ずつ出力：ファイルごとに本人の内容だけが入り、対応表が付く', async ({ page }) => {
  await useSample(page);
  await check(page);
  const { name, bytes } = await download(page, 'zip');
  expect(name).toBe('form_差込_8件.zip');
  const files = unzipSync(bytes);
  expect(Object.keys(files)).toEqual([...FORM_ROWS.slice(1).map((r) => `${r[0]}_${r[3]}.pdf`), '_対応表.csv']);
  for (const r of FORM_ROWS.slice(1)) {
    const doc = await open(files[`${r[0]}_${r[3]}.pdf`]);
    expect(doc.numPages).toBe(2);
    const all = await pageText(doc, 1) + await pageText(doc, 2);
    for (const v of r) expect(all).toContain(squash(v));
    for (const other of FORM_ROWS.slice(1)) if (other !== r) expect(all).not.toContain(other[0]);
  }
  expect(table(decode(files['_対応表.csv']).text).records).toHaveLength(8);
});

test('照合：別の行の値・欠けた文字・ページのずれを見つける', async ({ page }) => {
  await useSample(page);
  await check(page);
  const doc = await open((await download(page, 'merged')).bytes);
  const form = await open(new Uint8Array(await readFile(sample('form.pdf'))));
  const texts = [await pageText(form, 1), await pageText(form, 2)];
  const input = (i, more = {}) => inputOf({ values: { ...Object.fromEntries(HEADER.map((h, k) => [h, FORM_ROWS[i][k]])), ...more } }, SAMPLE_SCHEMAS, HEADER);
  const match = (first, value) => matchRecord(doc, first, texts, SAMPLE_SCHEMAS, value);
  expect(await match(1, input(1))).toEqual([]);
  expect(await match(1, input(6))).toEqual([1, 2]); // 同姓同名の別の行
  expect(await match(3, input(1))).toEqual([1, 2]);
  expect(await match(1, input(1, { 支給金額: '10,00円' }))).toEqual([1]);
  expect(await match(1, input(1, { 整理番号: '101' }))).toEqual([1, 2]);
});

test('エラーのある行：理由を示して止め、除いて出力すると選んだときだけ進む。除いた行は対応表に残る', async ({ page }) => {
  await useSample(page);
  const row = (more) => HEADER.map((h) => ({ 整理番号: '0000001', 郵便番号: '0000001', 住所: '見本県架空市1-1', 氏名: '見本　太郎', 対象年度: '令和8年度', 支給金額: '1円', 振込予定日: '令和9年1月29日', 備考: '', ...more })[h]);
  const csv = `${toCsv([HEADER, row({ 整理番号: '0000001' }), row({ 整理番号: '0000002', 氏名: '𠮷田　😀' }), row({ 整理番号: '0000003', 備考: 'あふれる長い文章。'.repeat(30) }), row({ 整理番号: '0000004', 氏名: 'A/B' }), row({ 整理番号: '0000004', 氏名: 'A:B' })])}0000006,列が足りない\r\n\r\n`;
  await put(page, 'csv', 'errors.csv', utf8(csv));
  await expect(page.locator('#file-info')).toContainText('6件・8列、UTF-8、カンマ区切り、空の行1行を飛ばした');
  await check(page);
  await expect(page.locator('#summary')).toContainText('6件：エラー 3件、ファイル名のエラー 2件');
  const rows = page.locator('#rows tbody tr');
  await expect(rows.nth(1)).toContainText('「氏名」に印字できない文字がある：「𠮷」U+20BB7、「😀」U+1F600');
  await expect(rows.nth(2)).toContainText('「備考」が1ページの枠からはみ出す');
  await expect(rows.nth(3)).toContainText('ファイル名が重なる（0000004_A_B.pdf：データ5）');
  await expect(rows.nth(5)).toContainText('列の数が違う（列名は8列、この行は2列）');
  await expect(page.locator('#merged')).toBeDisabled();
  await expect(page.locator('#zip')).toBeDisabled();
  await page.check('#skip');
  await expect(page.locator('#plan-merged')).toContainText('対象 3件（6ページ）、エラーのため出力できない行 3件');
  const merged = await download(page, 'merged');
  expect((await open(merged.bytes)).numPages).toBe(6);
  await expect(page.locator('#done')).toContainText('エラーのある3件は出力していません');
  const files = unzipSync((await download(page, 'zip')).bytes);
  expect(Object.keys(files)).toEqual(['0000001_見本　太郎.pdf', '_対応表.csv']);
  const log = table(decode(files['_対応表.csv']).text).records.map((r) => Object.values(r.values));
  expect(log.map((r) => r[2])).toEqual(['出力（照合一致）', ...Array(5).fill('出力していない')]);
  expect(log[4][4]).toContain('ファイル名が重なる');
  // 設定を変えたら、古い点検結果では出力できない
  await page.fill('#pattern', '{番号}');
  await expect(page.locator('#output')).toBeHidden();
  // 読めないCSVに替えたら、前のデータは残さない
  await put(page, 'csv', 'broken.csv', utf8('a,b\n1,"2'));
  await expect(status(page)).toContainText('引用符（"）が閉じていません');
  await expect(page.locator('#check')).toBeHidden();
});

test('文字：CP932の全文字（外字を除く）が、欠けずにPDFへ入る', async ({ page }) => {
  const dec = new TextDecoder('shift_jis', { fatal: true });
  const chars = new Set();
  for (let h = 0x81; h <= 0xfc; h++) if (h < 0xa0 || h > 0xdf) for (let l = 0x40; l <= 0xfc; l++) { try { const c = dec.decode(new Uint8Array([h, l])); if ([...c].length === 1 && !/[\p{Co}\s]/u.test(c)) chars.add(c); } catch { /* 割当てなし */ } }
  for (let i = 0x21; i < 0x7f; i++) chars.add(String.fromCharCode(i));
  for (let i = 0xff61; i < 0xffa0; i++) chars.add(String.fromCharCode(i));
  const all = [...chars];
  expect(all.length).toBeGreaterThan(7400);
  const rows = [HEADER];
  for (let i = 0; i < all.length; i += 100) rows.push(['', '', '', '', '', '', '', all.slice(i, i + 100).join('')]);
  await useSample(page);
  await put(page, 'csv', 'all.csv', toCp932(toCsv(rows)));
  await page.fill('#pattern', '{番号}');
  await check(page);
  await expect(page.locator('#summary')).toContainText('エラー 0件');
  const doc = await open((await download(page, 'merged')).bytes);
  let got = '';
  for (let n = 1; n <= doc.numPages; n += 2) got += (await pageText(doc, n)).split('見本（架空）')[1];
  expect(got).toBe(all.join(''));
});

test('様式：回転・保護・破損は止め、フォームや注釈は消えることを知らせる', async ({ page }) => {
  const make = async (edit) => { const d = await PDFDocument.create(); const p = d.addPage([595, 842]); p.drawText('BASE', { x: 50, y: 700, font: await d.embedFont(StandardFonts.Helvetica) }); await edit(d, p); return d.save(); };
  await put(page, 'form', 'rot.pdf', await make((d, p) => p.setRotation(degrees(90))));
  await expect(status(page)).toContainText('回転の指定（90度）');
  await put(page, 'form', 'broken.pdf', utf8('%PDF-1.7 broken'));
  await expect(status(page)).toContainText('PDFとして読めません');
  await put(page, 'form', 'locked.pdf', fileURLToPath(new URL('../pdf-mailmerge/test-data/protected.pdf', import.meta.url)));
  await expect(status(page)).toContainText('保護（印刷やコピーの制限）');
  await expect(page.locator('#file-info li')).toHaveCount(0);
  await put(page, 'form', 'fields.pdf', await make((d, p) => { const t = d.getForm().createTextField('a'); t.setText('FILLED'); t.addToPage(p, { x: 50, y: 500, width: 200, height: 30 }); }));
  await expect(page.locator('#file-info')).toContainText('入力フォームが1か所あります。出力では、フォームの枠と入力済みの内容が消えます');
});

test('配置：列のボタンで枠を置き、動かし、文字の大きさを変え、保存して読み込むと元に戻る', async ({ page }) => {
  await put(page, 'form', 'form.pdf', sample('form.pdf'));
  await put(page, 'csv', 'data.csv', sample('data-utf8.csv'));
  await page.click('#run-check');
  await expect(status(page)).toContainText('差し込む枠がありません');
  await page.getByRole('button', { name: '＋ 氏名' }).click();
  await page.getByRole('button', { name: '＋ 整理番号' }).click();
  await expect(page.locator('#unused')).toContainText('差し込んでいない列：郵便番号、住所');
  const field = page.locator('#designer .selectable[title="氏名"]');
  await field.click();
  await page.locator('#designer #fontSize').fill('18');
  await page.locator('#designer #fontSize').press('Tab');
  const before = await field.boundingBox();
  await page.mouse.move(before.x + 20, before.y + 8);
  await page.mouse.down();
  await page.mouse.move(before.x + 100, before.y + 88, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await field.boundingBox()).y - before.y).toBeGreaterThan(60);
  const saved = await download(page, 'save-template');
  const json = new TextDecoder().decode(saved.bytes);
  const [f] = JSON.parse(json).schemas[0];
  expect([f.name, f.fontSize]).toEqual(['氏名', 18]);
  expect(f.position.x).toBeGreaterThan(35);
  expect(json).not.toContain('見本　太郎');
  // 列を付け替えると枠の名前も変わり、選択と実際の差し込みが食い違わない
  await page.locator('#fields select').nth(1).selectOption('備考');
  await expect(page.locator('#fields tbody tr').nth(1)).toContainText('備考');
  await page.locator('#fields button').nth(0).click();
  await expect(page.locator('#fields tbody tr')).toHaveCount(1);
  await put(page, 'template', saved.name, saved.bytes);
  await expect(status(page)).toContainText('配置を読み込みました');
  expect(page.asked).toEqual([]);
  expect(new TextDecoder().decode((await download(page, 'save-template')).bytes)).toBe(json);
  await check(page);
  expect((await open((await download(page, 'merged')).bytes)).numPages).toBe(16);
  // 列のないCSVに替えると、対応が決まらない枠として止まる
  await put(page, 'csv', 'other.csv', utf8('番号,名前\n1,見本\n'));
  await expect(page.locator('#field-problems li')).toHaveCount(2);
  await page.click('#run-check');
  await expect(status(page)).toContainText('差し込む列が決まっていません');
  // 大きさの違う様式の配置は読み込まない
  await put(page, 'template', 'x.json', utf8(json.replaceAll(/"width": 209\.\d+/g, '"width": 100')));
  await expect(status(page)).toContainText('ページ数か大きさが違います');
});

test('件数の多い出力：200件でも欠けず、途中で中止すると保存しない', async ({ page }) => {
  await useSample(page);
  await put(page, 'csv', 'many.csv', utf8(toCsv(manyRows(200))));
  await check(page);
  let saved = 0;
  page.on('download', () => saved++);
  await page.click('#zip');
  await page.click('#stop');
  await expect(status(page)).toContainText('中止しました。ファイルは保存していません');
  await idle(page);
  expect(saved).toBe(0);
  const files = unzipSync((await download(page, 'zip')).bytes);
  expect(Object.keys(files)).toHaveLength(201);
});
