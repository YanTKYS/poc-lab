// 現場見取図・写真台帳PoC：登録 → 配置 → 番号変更 → 出力 → 保存・再読込 の流れと、出力ファイルの中身を確かめる。
// 写真は1枚ずつ色の違う架空の画像。色で「どの番号に、どの写真が入ったか」を見分ける。
import { test as base, expect } from '@playwright/test';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { readFile } from 'node:fs/promises';
import * as M from '../field-photo-report/src/model.js';
import { edgeNotes, joinNumbers, layoutPins, layoutSheet } from '../field-photo-report/src/layout.js';
import { exifDate } from '../field-photo-report/src/exif.js';
import { sheetNames } from '../field-photo-report/src/xlsx.js';
import { withExif } from '../field-photo-report/tools/exif-fixture.mjs';

const ORIGIN = 'http://localhost:4173';
const APP = `${ORIGIN}/poc-lab/field-photo-report/`;
const COLORS = ['#e11d48', '#2563eb', '#16a34a', '#f59e0b', '#7c3aed', '#0891b2'];

const test = base.extend({
  page: async ({ page }, use) => {
    const problems = [];
    page.on('request', (r) => { if (/^(https?|wss?):/.test(r.url()) && !r.url().startsWith(APP)) problems.push(`外部への通信: ${r.url()}`); });
    page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
    // 確認には既定で「はい」と答える。page.answer を false にすると「いいえ」
    Object.assign(page, { answer: true, asked: [] });
    page.on('dialog', (d) => { page.asked.push(d.message()); return page.answer ? d.accept() : d.dismiss(); });
    await page.goto('field-photo-report/');
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await use(page);
    expect(problems).toEqual([]);
  },
});

/** 単色の画像。左上の1/4だけ黒くして、向きが分かるようにする。 */
async function image(page, color, w = 400, h = 300, type = 'image/jpeg') {
  const b = await page.evaluate(async (a) => {
    const c = document.createElement('canvas');
    [c.width, c.height] = [a.w, a.h];
    const g = c.getContext('2d');
    g.fillStyle = a.color; g.fillRect(0, 0, a.w, a.h);
    g.fillStyle = '#000'; g.fillRect(0, 0, a.w / 4, a.h / 4);
    const blob = await new Promise((r) => { c.toBlob(r, a.type, 0.9); });
    return [...new Uint8Array(await blob.arrayBuffer())];
  }, { color, w, h, type });
  return Buffer.from(b);
}
/** 画像の大きさと、中央・左上の色（最も近い COLORS の番号、黒は 'k'） */
async function look(page, bytes) {
  return page.evaluate(async ([b, colors]) => {
    const bmp = await createImageBitmap(new Blob([new Uint8Array(b)]));
    const c = document.createElement('canvas');
    [c.width, c.height] = [bmp.width, bmp.height];
    const g = c.getContext('2d');
    g.drawImage(bmp, 0, 0);
    const name = (x, y) => {
      const p = g.getImageData(x, y, 1, 1).data;
      if (p[0] + p[1] + p[2] < 60) return 'k';
      const d = colors.map((q) => [1, 3, 5].reduce((a, k, i) => a + Math.abs(parseInt(q.slice(k, k + 2), 16) - p[i]), 0));
      return d.indexOf(Math.min(...d));
    };
    const [w, h] = [bmp.width, bmp.height];
    return { w, h, mid: name(w >> 1, h >> 1), corners: [name(3, 3), name(w - 4, 3), name(w - 4, h - 4), name(3, h - 4)] };
  }, [[...bytes], COLORS]);
}
async function addPhotos(page, n, make = (i) => image(page, COLORS[i % COLORS.length])) {
  const files = [];
  for (let i = 0; i < n; i++) files.push({ name: `photo-${i + 1}.jpg`, mimeType: 'image/jpeg', buffer: await make(i) });
  await page.setInputFiles('#file-photos', files);
  await expect(page.locator('#message')).toContainText('登録しました');
}
async function save(page, id) {
  const wait = page.waitForEvent('download');
  await page.click(id);
  const d = await wait;
  await expect(page.locator('body')).not.toHaveAttribute('aria-busy', 'true');
  return { name: d.suggestedFilename(), bytes: new Uint8Array(await readFile(await d.path())) };
}
async function output(page, kind, options = {}) {
  await page.click('#output');
  for (const [k, v] of Object.entries(options)) await page.selectOption(`#o-${k}`, v);
  const f = await save(page, `#out-${kind}`);
  await page.click('#out-close');
  return { ...f, zip: kind === 'docx' || kind === 'xlsx' ? unzipSync(f.bytes) : null };
}
/** 図面の mm の位置を、画面の座標にする */
const at = (page, x, y) => page.evaluate(([a, b]) => { const m = document.querySelector('#canvas').getScreenCTM(); return { x: a * m.a + m.e, y: b * m.d + m.f }; }, [x, y]);
async function dragOn(page, from, to) {
  // 直前の操作による画面の変化が、図面の表示に反映されるのを待つ
  await page.evaluate(() => new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }));
  const a = await at(page, ...from);
  const b = await at(page, ...to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
  await page.mouse.move(b.x, b.y);
  await page.mouse.up();
}
const project = (zip) => JSON.parse(strFromU8(zip['project.json'])).project;
const xml = (zip, name) => strFromU8(zip[name]);
const relMap = (zip, name) => Object.fromEntries([...xml(zip, name).matchAll(/Id="(\w+)"[^>]*Target="([^"]+)"/g)].map((m) => [m[1], m[2]]));

/** Word の台帳を [番号, 写真の色] の一覧にする */
async function docxPairs(page, zip) {
  const rels = relMap(zip, 'word/_rels/document.xml.rels');
  const out = [];
  for (const t of xml(zip, 'word/document.xml').match(/<w:tbl>[\s\S]*?<\/w:tbl>/g)) {
    const no = /番号<\/w:t>[\s\S]*?<w:t [^>]*>([^<]*)</.exec(t)[1];
    out.push([no, (await look(page, zip[`word/${rels[/r:embed="(\w+)"/.exec(t)[1]]}`])).mid]);
  }
  return out;
}
/** Excel の台帳を [番号, 写真の色] の一覧にする（写真は、置かれた行の番号と対応させる） */
async function xlsxPairs(page, zip, n) {
  const rels = relMap(zip, `xl/drawings/_rels/drawing${n}.xml.rels`);
  const sheet = xml(zip, `xl/worksheets/sheet${n}.xml`);
  const merges = [...sheet.matchAll(/<mergeCell ref="A(\d+):A(\d+)"/g)].map((m) => [+m[1], +m[2]]);
  const pics = [...xml(zip, `xl/drawings/drawing${n}.xml`).matchAll(/<xdr:row>(\d+)<[\s\S]*?r:embed="(\w+)"/g)];
  const out = [];
  for (const [, row, rid] of pics) {
    const [first] = merges.find(([a, b]) => +row + 1 >= a && +row + 1 <= b);
    const no = new RegExp(`<c r="C${first}"[^>]*>(?:<v>|<is><t[^>]*>)([^<]*)`).exec(sheet)[1];
    out.push([no, (await look(page, zip[`xl/${rels[rid].replace('../', '')}`])).mid]);
  }
  return out;
}

test('登録・配置・番号変更・出力・保存・再読込の一連の流れで、番号と写真と位置の対応が崩れない', async ({ page }) => {
  await page.setInputFiles('#file-bg', { name: 'plan.png', mimeType: 'image/png', buffer: await image(page, '#ffffff', 1300, 800, 'image/png') });
  await expect(page.locator('#message')).toContainText('図面を取り込みました');
  await addPhotos(page, 5);
  await expect(page.locator('#photo-count')).toHaveText('5枚（未配置 5枚）');

  // 順に指定：1〜3枚目は別の位置、4枚目は3枚目と同じ位置で別の方向、5枚目は未配置のまま
  await page.click('#place-all');
  await dragOn(page, [40, 40], [70, 40]);
  await dragOn(page, [100, 60], [100, 30]);
  await dragOn(page, [180, 80], [200, 100]);
  await expect(page.locator('#placing')).toContainText('写真4');
  await dragOn(page, [180, 80], [150, 80]);
  await expect(page.locator('#placing')).toContainText('写真5');
  await page.getByRole('button', { name: 'やめる' }).click();
  await expect(page.locator('#photo-count')).toHaveText('5枚（未配置 1枚）');

  // 5枚目を番号2へ。並び順・位置図・台帳がそろって変わる
  const last = page.locator('.card').nth(4);
  await last.getByLabel('番号').fill('２');
  await last.getByLabel('番号').press('Enter');
  await expect(page.locator('.card .no').nth(1)).toHaveValue('2');
  await page.locator('.card').nth(1).getByLabel('説明').fill('五枚目だった写真');
  await page.locator('#info-title').fill('架空の現場');
  await page.locator('#info-title').blur();

  const want = [['1', 0], ['2', 4], ['3', 1], ['4', 2], ['5', 3]];
  const docx = await output(page, 'docx');
  expect(await docxPairs(page, docx.zip)).toEqual(want);
  const doc = xml(docx.zip, 'word/document.xml');
  for (const n of ['番号 写真1', '番号 写真3', '番号 写真4・5']) expect(doc).toContain(`name="${n}"`);
  expect(doc).not.toContain('name="番号 写真2"');
  expect(doc).toContain('五枚目だった写真');
  expect(doc).toContain('（位置図に記載なし）');
  const xlsx = await output(page, 'xlsx');
  expect(await xlsxPairs(page, xlsx.zip, 2)).toEqual(want);

  // 保存 → 新規 → 再読込で同じ状態に戻り、出力も同じになる
  const work = await save(page, '#save');
  expect(work.name).toMatch(/^架空の現場_作業_\d{8}-\d{4}\.zip$/);
  await page.click('#new');
  await expect(page.locator('.card')).toHaveCount(0);
  await page.setInputFiles('#file-work', { name: work.name, mimeType: 'application/zip', buffer: Buffer.from(work.bytes) });
  await expect(page.locator('#message')).toContainText('開きました');
  await expect(page.locator('#photo-count')).toHaveText('5枚（未配置 1枚）');
  expect(await docxPairs(page, (await output(page, 'docx')).zip)).toEqual(want);
  const before = project(unzipSync(work.bytes));
  const again = project(unzipSync((await save(page, '#save')).bytes));
  const strip = (p) => JSON.stringify({ ...p, sheets: p.sheets.map(({ id, ...s }) => s), pins: p.pins.map(({ x, y, label }) => ({ x, y, label })), photos: p.photos.map(({ id, pinId, ...f }) => ({ ...f, at: p.pins.findIndex((q) => q.id === pinId) })) });
  expect(strip(again)).toBe(strip(before));
  await page.screenshot({ path: 'test-results/field-photo-report.png' });
});

test('削除・並べ替え・図面の操作は元に戻せる。手動の番号は並べ替えても変わらない', async ({ page }) => {
  await addPhotos(page, 3);
  await page.locator('.card').nth(0).getByRole('button', { name: '撮影位置を指定' }).click();
  await dragOn(page, [60, 60], [60, 90]);
  await expect(page.locator('#props')).toContainText('写真1の撮影位置');
  await expect(page.getByLabel('向き(°)')).toHaveValue('180');
  // 選ぶものを変えても、図面の位置と大きさは変わらない（変わると、ドラッグの途中でずれる）
  const area = () => page.locator('#canvas').boundingBox();
  const shown = await area();
  await page.keyboard.press('Escape');
  expect(await area()).toEqual(shown);
  await page.click('#place-all');
  expect(await area()).toEqual(shown);
  await page.keyboard.press('Escape');
  // 位置を動かす → 戻す
  const pin = async () => project(unzipSync((await save(page, '#save')).bytes)).pins.map((q) => [Math.round(q.x), Math.round(q.y)]);
  await dragOn(page, [60, 60], [100, 70]);
  expect(await pin()).toEqual([[100, 70]]);
  await page.click('#undo');
  expect(await pin()).toEqual([[60, 60]]);
  await page.click('#redo');
  expect(await pin()).toEqual([[100, 70]]);
  // 配置済みの写真を消すと位置も消え、元に戻すと両方戻る
  await page.locator('.card').nth(0).getByRole('button', { name: '削除' }).click();
  await expect(page.locator('.card')).toHaveCount(2);
  expect(await pin()).toEqual([]);
  await page.click('#undo');
  await expect(page.locator('#photo-count')).toHaveText('3枚（未配置 2枚）');
  // 手動の番号
  await page.locator('#auto-number').uncheck();
  await page.locator('.card .no').nth(0).fill('A-1');
  await page.locator('.card .no').nth(1).fill('3');
  await page.locator('.card').nth(0).getByRole('button', { name: '後ろへ' }).click();
  await expect(page.locator('.card .no').nth(1)).toHaveValue('A-1');
  await page.click('#output');
  await expect(page.locator('#review')).toContainText('同じ番号の写真があります：3');
  await expect(page.locator('#review')).toContainText('撮影位置が未指定の写真が 2 枚');
});

test('EXIFの向きを反映し、切り抜かず、位置情報・機種名を保存・出力のどれにも残さない', async ({ page }) => {
  const plain = await image(page, COLORS[1], 400, 200);
  await addPhotos(page, 8, (i) => withExif(plain, { orientation: i + 1, gps: true, model: 'KAKUU-CAM', date: '2026:04:08 10:00:00' }));
  await expect(page.locator('.card .date').first()).toHaveValue('2026-04-08');
  const work = unzipSync((await save(page, '#save')).bytes);
  const p = project(work);
  // 黒い角は、向き1〜8で順に 左上・右上・右下・左下・左上・右上・右下・左下 に来る
  for (const [i, f] of p.photos.entries()) {
    const got = await look(page, work[`images/${f.imageId}.jpg`]);
    expect([got.w, got.h], `向き${i + 1}`).toEqual(i < 4 ? [400, 200] : [200, 400]);
    expect(got.corners.indexOf('k'), `向き${i + 1}`).toBe(i % 4);
  }
  const docx = await output(page, 'docx');
  const xlsx = await output(page, 'xlsx');
  for (const zip of [work, docx.zip, xlsx.zip]) {
    for (const [name, bytes] of Object.entries(zip)) {
      const s = Buffer.from(bytes).toString('latin1');
      expect(s.includes('KAKUU-CAM') || (/\.jpg$/.test(name) && s.includes('Exif')), name).toBe(false);
    }
  }
  // 縦横比：縦長・横長とも、画像と枠の比が一致する
  const ext = [...xml(docx.zip, 'word/document.xml').matchAll(/<w:tbl>[\s\S]*?<wp:extent cx="(\d+)" cy="(\d+)"/g)].map((m) => m[1] / m[2]);
  ext.forEach((r, i) => expect(r).toBeCloseTo(i < 4 ? 2 : 0.5, 2));
});

test('Excel：編集できるセル、日付、改ページ、印刷範囲、数式にならない文字列', async ({ page }) => {
  await addPhotos(page, 7, () => image(page, COLORS[0], 80, 60));
  const c = page.locator('.card').nth(0);
  await c.getByLabel('撮影日').fill('2026-04-01');
  await c.getByLabel('場所').fill('=1+1');
  await c.getByLabel('説明').fill('<b>&"引用"\n2行目');
  await c.getByLabel('備考').fill('長い備考'.repeat(60));
  const { zip } = await output(page, 'xlsx', { target: 'ledger' });
  const s = xml(zip, 'xl/worksheets/sheet1.xml');
  expect(s).toContain('<c r="C4" s="7"><v>1</v></c>');
  expect(s).toContain('<c r="C5" s="6"><v>46113</v></c>'); // 2026-04-01 の連番
  expect(s).toContain('t="inlineStr"><is><t xml:space="preserve">=1+1</t>');
  expect(s).not.toContain('<f>');
  expect(s).toContain('&lt;b&gt;&amp;&quot;引用&quot;\n2行目');
  expect(s).toContain('<pageSetup paperSize="9" orientation="portrait"/>');
  // 1枚目は備考が長く、1ページに2枚しか入らない。残りは3枚ずつ
  const no = [...s.matchAll(/<c r="C(\d+)" s="7"><v>/g)].map((m) => +m[1]);
  const breaks = [...s.matchAll(/<brk id="(\d+)"/g)].map((m) => +m[1]);
  expect(breaks.map((b) => no.indexOf(b + 1))).toEqual([2, 5]);
  const wb = xml(zip, 'xl/workbook.xml');
  const end = Math.max(...[...s.matchAll(/<c r="C(\d+)"/g)].map((m) => +m[1]));
  expect(wb).toContain(`'写真台帳'!$A$1:$C$${end}</definedName>`);
  expect(wb).toContain("'写真台帳'!$1:$3</definedName>");
  expect(Object.keys(zip).filter((k) => k.includes('worksheets/sheet'))).toHaveLength(1);
});

test('Word：1ページ2枚・3枚の改ページ、縦横の用紙、図形と画像の切替え', async ({ page }) => {
  await addPhotos(page, 7, () => image(page, COLORS[2], 80, 60));
  await page.selectOption('#orient', 'portrait');
  await page.click('#add-sheet');
  await page.selectOption('#orient', 'landscape');
  const three = xml((await output(page, 'docx')).zip, 'word/document.xml');
  expect(three.match(/<w:pageBreakBefore\/>/g)).toHaveLength(2);
  expect([...three.matchAll(/<w:pgSz w:w="(\d+)" w:h="(\d+)"/g)].map((m) => [+m[1], +m[2]])).toEqual([[11906, 16838], [16838, 11906], [11906, 16838]]);
  expect(three.match(/<wpg:wgp>/g)).toHaveLength(2);
  const two = xml((await output(page, 'docx', { per: '2', diagram: 'image' })).zip, 'word/document.xml');
  expect(two.match(/<w:pageBreakBefore\/>/g)).toHaveLength(3);
  expect(two).not.toContain('wpg:wgp');
  // 図面だけの出力には、台帳の表も写真も入らない
  const only = (await output(page, 'docx', { target: 'diagram', diagram: 'shapes' })).zip;
  expect(xml(only, 'word/document.xml')).not.toContain('<w:tbl>');
  expect(Object.keys(only).filter((k) => /\.jpg$/.test(k))).toEqual([]);
});

test('Word・Excelの部品は、XMLとして正しく、参照先がすべてそろい、図形IDが重ならない', async ({ page }) => {
  await page.selectOption('#sample', 'facility');
  await expect(page.locator('#message')).toContainText('見本を開きました');
  for (const kind of ['docx', 'xlsx']) {
    const { zip } = await output(page, kind);
    expect(Object.keys(zip)[0]).toBe('[Content_Types].xml');
    const parts = Object.entries(zip).filter(([k]) => /\.(xml|rels)$/.test(k)).map(([k, v]) => [k, strFromU8(v)]);
    const bad = await page.evaluate((list) => list.filter(([, t]) => new DOMParser().parseFromString(t, 'application/xml').querySelector('parsererror')).map(([k]) => k), parts);
    expect(bad).toEqual([]);
    for (const [k, t] of parts) {
      if (k.endsWith('.rels')) {
        expect(t).not.toContain('TargetMode="External"');
        const dir = k.replace(/_rels\/[^/]+$/, '');
        for (const target of Object.values(relMap(zip, k))) expect(zip[new URL(target, `http://x/${dir}`).pathname.slice(1)], `${k} → ${target}`).toBeTruthy();
      }
      const choice = t.replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>/g, '');
      const ids = [...choice.matchAll(/<(?:wp:docPr|(?:wps|wpg|xdr):cNvPr) id="(\d+)"/g)].map((m) => m[1]);
      expect(new Set(ids).size, k).toBe(ids.length);
    }
  }
});

test('PNG・SVG は外部参照を持たず、番号と凡例の文字を含む', async ({ page }) => {
  await page.selectOption('#sample', 'road');
  await expect(page.locator('#message')).toContainText('見本を開きました');
  const svg = strFromU8((await output(page, 'svg')).bytes);
  expect(svg).toMatch(/^<\?xml/);
  expect(svg).toContain('href="data:image/png;base64,');
  expect(svg).not.toMatch(/blob:|href="http|<script/);
  for (const t of ['3・4', '凡例', '縁石のずれ']) expect(svg).toContain(`>${t}</text>`);
  const png = await output(page, 'png');
  const size = await look(page, png.bytes);
  expect([size.w, size.h]).toEqual([265 * 12, 160 * 12]); // 約300dpi
});

test('印刷はA4で、図面の向きごと・台帳の枚数ごとにページが分かれる', async ({ page }) => {
  await page.selectOption('#sample', 'road');
  await expect(page.locator('#message')).toContainText('見本を開きました');
  await page.evaluate(() => { window.print = () => { window.printed = true; }; });
  await page.click('#output');
  await page.click('#out-print');
  await page.waitForFunction(() => window.printed);
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
  const boxes = [...pdf.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [Math.round(m[1]), Math.round(m[2])]);
  expect(boxes).toEqual([[842, 595], [595, 842], [595, 842], [595, 842]]); // 図面1、台帳 7枚÷3
});

test('PDFの図面：ページを選んで取り込み、埋め込まれていない日本語フォントも描く', async ({ page }) => {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /JavaScript /JS (app.alert\\(1\\)) >> >>', '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Contents 5 0 R /Resources << /Font << /F 6 0 R >> >> >>',
    (() => { const s = `BT /F 60 Tf 30 200 Td <${Buffer.from([0x89, 0xcb, 0x8b, 0xf3]).toString('hex')}> Tj ET`; return `<< /Length ${s.length} >>\nstream\n${s}\nendstream`; })(),
    '<< /Type /Font /Subtype /Type0 /BaseFont /MS-Gothic /Encoding /90ms-RKSJ-H /DescendantFonts [7 0 R] >>',
    '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /MS-Gothic /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 2 >> /DW 1000 /FontDescriptor 8 0 R >>',
    '<< /Type /FontDescriptor /FontName /MS-Gothic /Flags 4 /FontBBox [0 -137 1000 859] /ItalicAngle 0 /Ascent 859 /Descent -140 /CapHeight 700 /StemV 80 >>',
  ];
  const pdf = `%PDF-1.4\n${objs.map((o, i) => `${i + 1} 0 obj\n${o}\nendobj\n`).join('')}trailer << /Root 1 0 R /Size 9 >>\n%%EOF`;
  await page.setInputFiles('#file-bg', { name: 'plan.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf, 'latin1') });
  await expect(page.locator('#pdf-dialog')).toBeVisible();
  await page.fill('#pdf-page', '2');
  await page.click('#pdf-ok');
  await expect(page.locator('#message')).toContainText('図面を取り込みました');
  await expect(page.locator('#orient')).toHaveValue('portrait');
  const zip = unzipSync((await save(page, '#save')).bytes);
  const bytes = zip[Object.keys(zip).find((k) => k.endsWith('.png'))];
  const dark = await page.evaluate(async (b) => {
    const bmp = await createImageBitmap(new Blob([new Uint8Array(b)]));
    const c = document.createElement('canvas'); [c.width, c.height] = [bmp.width, bmp.height];
    const g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data; let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 100) n++;
    return n / (d.length / 4);
  }, [...bytes]);
  expect(dark).toBeGreaterThan(0.005);
});

test('壊れた・細工された作業ファイルを受け付けず、今の内容を失わない', async ({ page }) => {
  await addPhotos(page, 1);
  const good = unzipSync((await save(page, '#save')).bytes);
  const json = JSON.parse(strFromU8(good['project.json']));
  const key = Object.keys(good).find((k) => k.startsWith('images/'));
  const make = (edit, extra = {}) => { const j = JSON.parse(JSON.stringify(json)); edit(j); return Buffer.from(zipSync({ ...good, 'project.json': strToU8(JSON.stringify(j)), ...extra })); };
  const open = async (buffer) => { await page.setInputFiles('#file-work', { name: 'w.zip', mimeType: 'application/zip', buffer }); await expect(page.locator('body')).not.toHaveAttribute('aria-busy', 'true'); };
  for (const [buffer, message] of [
    [Buffer.from('zipではない'), '開けませんでした'],
    [make((j) => { j.format = 'x'; }), 'このツールの作業ファイルではありません'],
    [make((j) => { j.version = 99; }), '対応していない版'],
    [make((j) => { j.project.photos[0].imageId = 'nothing'; }), '含まれていない画像'],
    [make((j) => { j.project.photos.push(j.project.photos[0]); }), 'IDが重複'],
    [make(() => {}, { [key]: strToU8('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>') }), 'JPEG・PNG以外'],
    [make(() => {}, { [key]: good[key].slice(0, 40) }), '画像として開けませんでした'],
  ]) {
    await open(buffer);
    await expect(page.locator('#message')).toContainText(message);
    await expect(page.locator('.card')).toHaveCount(1);
  }
  // 文字列に混ぜたタグは、ただの文字として扱う。余分なファイルは無視する
  const evil = '"><img src=x onerror="window.pwned=1"><script>window.pwned=1</script>';
  await open(make((j) => {
    const p = j.project;
    Object.assign(p.info, { title: evil }); Object.assign(p.photos[0], { place: evil, desc: evil, no: evil });
    p.autoNumber = false;
    p.sheets[0].name = evil;
    p.sheets[0].shapes = [{ id: 'a', type: 'text', x: 10, y: 10, text: evil, color: '"/><script>window.pwned=1</script>' }, { id: 'b', type: 'script' }];
    p.sheets[0].background = { imageId: p.photos[0].imageId, x: 0, y: 0, w: 1e9, h: '9', opacity: 'x' };
  }, { 'evil.html': strToU8('<script>1</script>') }));
  await expect(page.locator('#message')).toContainText('開きました');
  await output(page, 'docx');
  const svg = strFromU8((await output(page, 'svg')).bytes);
  expect(svg).not.toContain('<script');
  expect(await page.evaluate(() => window.pwned)).toBeUndefined();
  expect(Object.keys(unzipSync((await save(page, '#save')).bytes))).toHaveLength(2);
});

test('画像でないファイルは理由を示して除き、入力内容を端末に自動保存しない', async ({ page }) => {
  await page.setInputFiles('#file-photos', [
    { name: 'memo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('text') },
    { name: 'ok.png', mimeType: 'image/png', buffer: await image(page, COLORS[3], 100, 80, 'image/png') },
  ]);
  await expect(page.locator('#message')).toContainText('1枚の写真を登録しました');
  await expect(page.locator('#message')).toContainText('memo.jpg：JPEG・PNG ではありません');
  await page.locator('.card').getByLabel('説明').fill('架空');
  const kept = await page.evaluate(async () => ({ l: localStorage.length, s: sessionStorage.length, d: (await indexedDB.databases()).length, c: document.cookie }));
  expect(kept).toEqual({ l: 0, s: 0, d: 0, c: '' });
});

test('損傷箇所・線・文字を描き、背景の固定を外して動かせる', async ({ page }) => {
  await page.setInputFiles('#file-bg', { name: 'plan.jpg', mimeType: 'image/jpeg', buffer: await image(page, '#dddddd', 1300, 800) });
  await expect(page.locator('#message')).toContainText('図面を取り込みました');
  await page.click('[data-tool="damage"]');
  await dragOn(page, [100, 50], [140, 70]);
  await page.keyboard.type('架空の陥没');
  await page.click('[data-tool="arrow"]');
  await dragOn(page, [20, 130], [60, 130]);
  await page.click('[data-tool="text"]');
  await dragOn(page, [200, 120], [200, 120]);
  await page.keyboard.type('文字の例');
  await page.click('[data-tool="select"]');
  await page.locator('#north').check();
  const read = async () => project(unzipSync((await save(page, '#save')).bytes)).sheets[0];
  let s = await read();
  expect(s.shapes.map((h) => [h.type, h.text])).toEqual([['damage', '架空の陥没'], ['line', ''], ['text', '文字の例']]);
  expect([s.shapes[0].w, s.shapes[0].h].map(Math.round)).toEqual([40, 20]);
  expect(s.shapes[1].arrow).toBe(true);
  // 固定中は背景が動かない（表示だけが動く）。外すと動く
  await page.click('[data-tool="select"]');
  const x = s.background.x;
  await dragOn(page, [230, 30], [220, 30]);
  expect((await read()).background.x).toBe(x);
  await page.click('#zoom-fit');
  await page.getByLabel('背景を固定').uncheck();
  await dragOn(page, [160, 90], [180, 90]);
  s = await read();
  expect(Math.round(s.background.x - x)).toBe(20);
  await page.click('#undo');
  expect((await read()).background.x).toBe(x);
});

test('配置済みの図面で背景の大きさ・位置を変えても、撮影位置と図形は図面上の同じ場所を指す', async ({ page }) => {
  const plan = async (color) => ({ name: 'plan.png', mimeType: 'image/png', buffer: await image(page, color, 1300, 800, 'image/png') });
  await page.setInputFiles('#file-bg', await plan('#dddddd'));
  await expect(page.locator('#message')).toContainText('図面を取り込みました');
  await addPhotos(page, 2);
  await page.click('#place-all');
  await dragOn(page, [60, 50], [90, 50]);
  await dragOn(page, [200, 120], [200, 90]);
  await page.click('[data-tool="damage"]');
  await dragOn(page, [90, 40], [110, 60]);
  await page.click('[data-tool="select"]');
  /** 背景の左上を (0,0)、右下を (1,1) としたときの、撮影位置と囲みの場所。x は用紙上の位置 */
  const read = async () => {
    const p = project(unzipSync((await save(page, '#save')).bytes));
    const { background: b, shapes } = p.sheets[0];
    return { b, x: p.pins[0].x, rel: [...p.pins, ...shapes].flatMap((o) => [(o.x - b.x) / b.w, (o.y - b.y) / b.h, (o.w ?? 0) / b.w]) };
  };
  const near = (a, b) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], 3));
  const start = await read();
  // 数値で拡大
  await page.getByLabel('背景の大きさ(%)').fill('120');
  await page.getByLabel('背景の大きさ(%)').press('Enter');
  const big = await read();
  expect(big.b.w / start.b.w).toBeCloseTo(1.2, 2);
  near(big.rel, start.rel);
  // ドラッグで移動、角の丸で縮小
  await page.getByLabel('背景を固定').uncheck();
  await dragOn(page, [150, 100], [130, 95]);
  const moved = await read();
  expect(moved.b.x - big.b.x).toBeCloseTo(-20, 0);
  near(moved.rel, start.rel);
  await page.click('#zoom-out');
  await page.click('#zoom-out');
  await dragOn(page, [moved.b.x, moved.b.y], [moved.b.x + 60, moved.b.y + 37]);
  const small = await read();
  expect(small.b.w).toBeLessThan(moved.b.w - 50);
  near(small.rel, start.rel);
  for (let i = 0; i < 4; i++) await page.click('#undo'); // 縮小・移動・固定・拡大
  expect(await read()).toEqual(start);
  // 背景だけを動かすのは、明示的に選んだときだけ
  await page.getByLabel('番号・図形も背景と一緒に動かす').uncheck();
  await page.getByLabel('背景の大きさ(%)').fill('80');
  await page.getByLabel('背景の大きさ(%)').press('Enter');
  const only = await read();
  expect(only.x).toBe(start.x);
  expect(only.b.w).toBeLessThan(start.b.w);
  await page.click('#undo');

  // 差し替え・取り外しは確かめる。やめれば何も変わらない
  page.asked.length = 0;
  page.answer = false;
  await page.setInputFiles('#file-bg', await plan('#bbbbbb'));
  await expect(page.locator('#message')).toContainText('差し替えをやめました');
  await page.getByRole('button', { name: '背景を外す' }).click();
  expect(await read()).toEqual(start);
  expect(page.asked).toHaveLength(2);
  for (const t of page.asked) expect(t).toMatch(/「図面1」には、撮影位置（写真番号 1、2）と、図形 1個があります/);
  // 続けると、置いたものは消さずに残し、確認を促す
  page.answer = true;
  await page.setInputFiles('#file-bg', await plan('#bbbbbb'));
  await expect(page.locator('#message')).toContainText('撮影位置（写真番号 1、2）と、図形 1個の位置が合っているか確認してください');
  const swapped = await read();
  expect(swapped.b.imageId).not.toBe(start.b.imageId);
  expect([swapped.x, swapped.rel.length]).toEqual([start.x, start.rel.length]);
  await page.getByRole('button', { name: '背景を外す' }).click();
  await expect(page.locator('#message')).toContainText('背景を外しました');
  await expect(page.locator('#photo-count')).toHaveText('2枚（すべて配置済み）');
});

test('図面の端で欠ける撮影位置は、出力の前に図面名と写真番号を知らせる', async ({ page }) => {
  await addPhotos(page, 3);
  await page.locator('#legend').uncheck();
  await page.click('#place-all');
  await dragOn(page, [150, 80], [180, 80]);
  await dragOn(page, [262, 60], [290, 60]); // 右端で外向き
  await dragOn(page, [100, 40], [100, 20]);
  const review = async () => { await page.click('#output'); const t = await page.locator('#review').textContent(); await page.click('#out-close'); return t; };
  expect(await review()).toBe('「図面1」の端で、撮影位置・方向の矢印・番号が欠けます（写真番号 2）。位置か向きを直してください');
  // 直すと消える。台帳だけの出力でも出さない
  await page.locator('.card').nth(1).getByRole('button', { name: '位置を指定し直す' }).click();
  await dragOn(page, [240, 60], [262, 60]);
  expect(await review()).toBe('');
});

// ---- 画面を使わない確認 ----
const placeAt = (list) => {
  const p = M.newProject();
  p.sheets[0].legend.visible = false;
  for (const [x, y, angle, len, same] of list) {
    const f = M.newPhoto('i');
    p.photos.push(f);
    M.placePhoto(p, f.id, same === undefined ? { sheetId: p.sheets[0].id, x, y, angle, len } : { pinId: p.photos[same].pinId, angle, len });
  }
  M.renumber(p);
  return p;
};
/** 図面からはみ出した撮影位置の部品の名前 */
const outside = (p, m = 0.5) => {
  const { w, h, prims } = layoutSheet(p, p.sheets[0]);
  return prims.filter((q) => q.ref?.type === 'pin').filter((q) => {
    const xs = q.k === 'line' ? [q.x1, q.x2] : [q.x, q.x + q.w];
    const ys = q.k === 'line' ? [q.y1, q.y2] : [q.y, q.y + q.h];
    return Math.min(...xs) < -m || Math.max(...xs) > w + m || Math.min(...ys) < -m || Math.max(...ys) > h + m;
  }).map((q) => q.name);
};

base('図面の端の矢印は、向きを変えずに短くして収める。番号札も中に収める', () => {
  // 四辺から15mmの位置で、外へ向けて長い矢印
  const p = placeAt([[132, 15, 0, 60], [250, 80, 90, 60], [132, 145, 180, 60], [15, 80, 270, 60], [245, 20, 45, 60]]);
  expect(outside(p)).toEqual([]);
  expect(edgeNotes(p)).toEqual([]);
  const arrows = layoutSheet(p, p.sheets[0]).prims.filter((q) => q.name.startsWith('撮影方向'));
  arrows.forEach((a, i) => {
    const angle = (Math.atan2(a.x2 - a.x1, a.y1 - a.y2) * 180) / Math.PI;
    expect((angle + 360) % 360).toBeCloseTo([0, 90, 180, 270, 45][i], 3);
    expect(Math.hypot(a.x2 - a.x1, a.y2 - a.y1)).toBeGreaterThan(3.9);
  });
  expect(p.photos.map((f) => f.len)).toEqual([60, 60, 60, 60, 60]); // 指定した長さは変えない
  // 角に置いて内向き、同じ位置で複数方向、手で外へ離した番号札
  const q = placeAt([[1, 1, 135, 30], [264, 159, 315, 30], [235, 80, 90, 60], [0, 0, 60, 60, 2]]);
  q.pins[2].label = { dx: 90, dy: 0 };
  expect(outside(q)).toEqual([]);
  expect(edgeNotes(q)).toEqual([]);
});

base('収まらない矢印・用紙の外に出た撮影位置や図形は、図面名と番号を挙げて知らせる', () => {
  const p = placeAt([[132, 1, 0, 30], [264, 80, 90, 30], [100, 80, 90, 30], [2, 80, 270, 30], [0, 0, 90, 30, 3]]);
  p.sheets[0].name = '1階';
  expect(outside(p).length).toBeGreaterThan(0);
  expect(edgeNotes(p)).toEqual(['「1階」の端で、撮影位置・方向の矢印・番号が欠けます（写真番号 1、2、4）。位置か向きを直してください']);
  // 背景を大きく拡大して外へ出たものは、端で止めずに知らせる。戻せば元の位置に戻る
  const q = placeAt([[30, 20, 90, 18], [132, 80, 90, 18]]);
  const s = q.sheets[0];
  s.shapes.push(M.newShape('rect', 20, 20, 10, 10));
  M.fitBackground(s, 'i', 1300, 800);
  const before = [q.pins[0].x, q.pins[0].y, s.shapes[0].x];
  M.placeBackground(q, s, M.scaledBackground(s, 3), true);
  expect(q.pins[0].x).toBeLessThan(0);
  expect(edgeNotes(q)).toEqual(['「図面1」の端で、撮影位置・方向の矢印・番号が欠けます（写真番号 1）。位置か向きを直してください', '「図面1」の端で欠けるものがあります（四角）']);
  M.placeBackground(q, s, M.scaledBackground(s, 1), true);
  [q.pins[0].x, q.pins[0].y, s.shapes[0].x].forEach((v, i) => expect(v).toBeCloseTo(before[i], 1));
  // 用紙の向きを変えても、背景に対する位置は変わらない
  M.placeBackground(q, s, M.scaledBackground(s, 1.5), true);
  const rel = () => q.pins.map((o) => (o.x - s.background.x) / s.background.w);
  const r = rel();
  M.setOrient(q, s, 'portrait');
  rel().forEach((v, i) => expect(v).toBeCloseTo(r[i], 3));
});

base('近い撮影位置の番号札は互いに重ならず、離したものは引き出し線でつながる', () => {
  const p = M.newProject();
  for (let i = 0; i < 9; i++) {
    const f = M.newPhoto('i');
    p.photos.push(f);
    M.placePhoto(p, f.id, { sheetId: p.sheets[0].id, x: 100 + (i % 3) * 4, y: 80 + Math.floor(i / 3) * 4, angle: i * 40, len: 20 });
  }
  M.renumber(p);
  const pins = layoutPins(p, p.sheets[0]);
  for (const a of pins) for (const b of pins) if (a !== b) expect(a.box.x < b.box.x + b.box.w && b.box.x < a.box.x + a.box.w && a.box.y < b.box.y + b.box.h && b.box.y < a.box.y + a.box.h, `${a.text}と${b.text}`).toBe(false);
  expect(pins.filter((q) => q.away).length).toBeGreaterThan(5);
  // 離れていれば、撮影位置の真上に置く
  const q = M.newProject();
  const f = M.newPhoto('i');
  q.photos.push(f);
  M.placePhoto(q, f.id, { sheetId: q.sheets[0].id, x: 100, y: 80 });
  expect(layoutPins(q, q.sheets[0])[0].away).toBe(false);
});

base('番号のまとめ方・用紙の向き・日付・シート名', () => {
  expect(joinNumbers(['1', '2', '3', '5', 'A-1', ''])).toBe('1〜3・5・A-1・？');
  const p = M.newProject();
  const s = p.sheets[0];
  M.fitBackground(s, 'i', 400, 300);
  s.shapes.push(M.newShape('rect', 60, 40, 20, 10));
  const before = [s.background.w, s.shapes[0].x, s.shapes[0].w];
  M.setOrient(p, s, 'portrait');
  expect(s.background.w).toBeCloseTo(180, 0);
  M.setOrient(p, s, 'landscape');
  [s.background.w, s.shapes[0].x, s.shapes[0].w].forEach((v, i) => expect(v).toBeCloseTo(before[i], 0));
  expect([M.validDate('2026-02-29'), M.validDate('2028-02-29'), M.validDate('abc')]).toEqual(['', '2028-02-29', '']);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  expect(exifDate(withExif(jpeg, { date: '2026:04:08 10:00:00', gps: true }))).toBe('2026-04-08');
  expect(exifDate(withExif(jpeg, { date: '0000:00:00 00:00:00' }))).toBe('');
  expect(exifDate(withExif(jpeg, { gps: true }))).toBe('');
  expect(sheetNames(['写真台帳', '写真台帳', 'a/b:[c]', "'x'", '長'.repeat(40)])).toEqual(['写真台帳', '写真台帳(2)', 'a_b__c_', 'x', '長'.repeat(31)]);
});
