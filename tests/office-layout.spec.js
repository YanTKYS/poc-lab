// 執務室レイアウトPoC：Excelの読み取り・座標変換・編集データの往復・出力と、画面での一連の操作を確かめる。
// 見本（samples/）のほか、同じ内容を LibreOffice で保存し直したもの（fixtures/）でも確かめる。Excel実機は対象外。
import { test as base, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { makeZip, openWorkbook } from '../office-layout/src/workbook.js';
import { importSheet, newId, toDoc } from '../office-layout/src/import.js';
import { Axis, anchorBox, parseRange, rangeToRef } from '../office-layout/src/grid.js';
import { parseXml } from '../office-layout/src/xml.js';
import { docSvg } from '../office-layout/src/svg.js';
import { loadProject, saveProject } from '../office-layout/src/project.js';
import { exportPatched } from '../office-layout/src/export-patch.js';
import { exportNew } from '../office-layout/src/export-new.js';
import { verifyExport } from '../office-layout/src/verify.js';

const zip = makeZip({ unzipSync, zipSync });
const dir = new URL('../office-layout/', import.meta.url);
const files = { samples: (n) => `samples/${n}.xlsx`, fixtures: (n) => `fixtures/${n}-lo.xlsx` };
const read = async (name) => new Uint8Array(await readFile(new URL(name, dir)));

async function load(name) {
  const bytes = await read(name);
  const wb = openWorkbook(bytes, zip);
  const sheetName = wb.sheets[0].name;
  const result = importSheet(wb, sheetName);
  return { wb, result, doc: toDoc(result, result.candidates.filter((c) => c.on).map((c) => c.ref), { fileName: 'test.xlsx', sheetName, bytes }) };
}
const find = (doc, text) => doc.objects.find((o) => o.text.startsWith(text));
const box = ({ x, y, w, h, rot }) => [x, y, w, h, rot].map(Math.round);
const changedParts = (a, b) => {
  const [p, q] = [unzipSync(a), unzipSync(b)];
  expect(Object.keys(p).filter((n) => !q[n])).toEqual([]);
  return Object.keys(q).filter((n) => !p[n] || Buffer.compare(Buffer.from(p[n]), Buffer.from(q[n]))).sort();
};

base.describe('変換', () => {
  base('座標：セル番地・行列の位置・回転した図形のアンカー', () => {
    expect(rangeToRef(parseRange('$AA10:C2'))).toBe('C2:AA10');
    const axis = new Axis([10, 0, 30], 20);
    expect([axis.start(2), axis.start(3), axis.start(5)]).toEqual([10, 40, 80]);
    expect(axis.at(39)).toEqual({ index: 2, offset: 29 });
    expect(axis.at(65)).toEqual({ index: 4, offset: 5 });
    expect(axis.nearest(26)).toBe(3);
    const o = { x: 100, y: 50, w: 80, h: 40, rot: 90 };
    expect(anchorBox(o)).toEqual({ x: 120, y: 30, w: 40, h: 80 });
    expect(anchorBox({ ...anchorBox(o), rot: 90 })).toEqual({ x: 100, y: 50, w: 80, h: 40 });
  });

  for (const [kind, path] of Object.entries(files)) {
    base(`読み取り（${kind}）：3方式の部品・位置・文字と、未対応の要素`, async () => {
      const cells = await load(path('cells'));
      expect(cells.wb.sheets.map((s) => [s.name, s.hidden])).toEqual([['執務室', false], ['備品一覧', false], ['作業用', true]]);
      expect(cells.result.candidates).toHaveLength(20);
      expect(find(cells.doc, '職員01')).toMatchObject({ x: 100, y: 120, w: 100, h: 60, fill: '#fff2cc', stroke: '#404040', text: '職員01\n内線1001', src: { ref: 'F7:J9' } });
      expect(find(cells.doc, '書棚').vertical).toBe(true);
      expect(find(cells.doc, '窓口席').text).toBe('窓口席\n内線1099'); // 結合せず外枠だけで描いた机
      expect(cells.result.notes.join()).toMatch(/L字.*1 か所.*数式を含む範囲 1 か所.*コメント/);

      const shapes = await load(path('shapes'));
      expect(shapes.doc.objects).toHaveLength(23);
      expect(box(find(shapes.doc, '職員01'))).toEqual([90, 130, 110, 70, 0]);
      expect(box(find(shapes.doc, '係長席'))).toEqual([420, 150, 110, 70, 90]);
      expect(box(find(shapes.doc, '斜めの机'))).toEqual([600, 140, 110, 60, 30]);
      const table = find(shapes.doc, '打合せ机'); // グループの中（縮尺が違う座標）
      expect(box(table)).toEqual([460, 390, 120, 60, 0]);
      expect(shapes.doc.objects.filter((o) => o.group === table.group)).toHaveLength(3);
      expect(find(shapes.doc, '書棚').vertical).toBe(true);
      expect(shapes.doc.objects.find((o) => o.shape === 'line').flip).toBe(true);
      expect(shapes.result.notes.join()).toContain('形を再現できない図形 1 個');

      const mixed = await load(path('mixed'));
      expect(mixed.result.candidates).toHaveLength(7);
      expect(mixed.doc.objects.find((o) => o.shape === 'image')).toMatchObject({ x: 80, y: 360 });
      // LibreOffice は列幅を狭く解釈して位置を書き直すため、幅は見本でだけ確かめる
      if (kind === 'samples') expect(box(mixed.doc.objects.find((o) => o.shape === 'image'))).toEqual([80, 360, 300, 150, 0]);
      expect(mixed.doc.objects.filter((o) => o.locked).map((o) => o.text)).toEqual(['グラフ']);
      expect(mixed.result.notes.join()).toContain('グラフ 1 個');
      // 図形はセルの部品より上に重なる
      expect(mixed.doc.objects.indexOf(find(mixed.doc, 'PC-001'))).toBeGreaterThan(mixed.doc.objects.indexOf(find(mixed.doc, '職員01')));
    });

    base(`元のブックへの反映（${kind}）：変えなければ全部品が同じ、変えた部分だけが変わる`, async () => {
      for (const n of ['cells', 'shapes', 'mixed']) {
        const { doc } = await load(path(n));
        expect(changedParts(doc.source.bytes, exportPatched(doc, zip).bytes), n).toEqual([]);
      }

      const { doc } = await load(path('cells'));
      for (const n of ['07', '08', '09', '10', '11', '12']) find(doc, `職員${n}`).x += 60;
      find(doc, '係長席').text = '課長席';
      find(doc, '複合機').fill = '#ffcccc';
      find(doc, '書棚').y += 80;
      Object.assign(find(doc, 'PC-002'), { x: 187, y: 353 }); // セルの境目に合わない
      find(doc, '窓口席').text = '総合窓口\n内線1100';
      doc.objects = doc.objects.filter((o) => o.text !== 'PC-003');
      const out = exportPatched(doc, zip);
      expect(out.report).toMatchObject({ cellsMoved: 7, edited: 3, toShape: 1, deleted: 1 });
      expect(out.report.warnings.join()).toMatch(/セルの境目に合わない.*PC-002.*数式/);
      expect(verifyExport(doc, out, zip)).toEqual({ checked: 19, problems: [], unchecked: 0, omitted: 0 });

      // 動かした先も結合セルのままで、もう一度読むと候補になる。元の場所には何も残らない
      const again = importSheet(openWorkbook(out.bytes, zip), '執務室');
      const refs = again.candidates.map((c) => c.ref);
      expect(refs).toEqual(expect.arrayContaining(['W7:AA9', 'B16:C23', 'I4:M5', 'W18:AA20']));
      expect(refs).not.toEqual(expect.arrayContaining(['T7:X9']));
      expect(again.read.merges.map(rangeToRef)).toEqual(expect.arrayContaining(['W7:AA9', 'B16:C23']));
      // 棚を動かした跡の壁がつながる
      expect(again.sheet.edges['v:12:1']).toEqual(again.sheet.edges['v:5:1']);
      // ほかのシートは変わらない
      expect(changedParts(doc.source.bytes, out.bytes).filter((n) => /sheet[23]\.xml$/.test(n))).toEqual([]);
      expect(strFromU8(unzipSync(out.bytes)['xl/worksheets/sheet1.xml'])).toMatch(/<f[^>]*>COUNTIF/);
    });

    base(`図形の書き換え（${kind}）：移動・回転・文字・複製・グループの中`, async () => {
      const { doc } = await load(path('shapes'));
      Object.assign(find(doc, '職員01'), { x: 200, text: '異動 <太郎> & "次郎"\n2行目' });
      find(doc, '係長席').x += 30;
      find(doc, '斜めの机').rot = 60;
      find(doc, '打合せ机').x += 100;
      doc.objects.find((o) => o.approx).y += 20;
      const o = find(doc, '職員02');
      doc.objects.push({ ...o, id: newId(), y: 400, text: '職員07', src: { ...o.src, copy: true } });
      const out = exportPatched(doc, zip);
      expect(verifyExport(doc, out, zip)).toEqual({ checked: 24, problems: [], unchecked: 0, omitted: 0 });
      expect(changedParts(doc.source.bytes, out.bytes)).toEqual(['xl/drawings/drawing1.xml']);
      const xml = strFromU8(unzipSync(out.bytes)['xl/drawings/drawing1.xml']);
      expect(xml).toContain('prst="cloud"'); // 代用表示の図形は、元の形のまま
      expect(xml).not.toContain('grpSp');
      expect(out.report.warnings.join()).toContain('グループを解除');
      const ids = [...xml.matchAll(/cNvPr id="(\d+)"/g)].map((m) => m[1]);
      expect(new Set(ids).size).toBe(ids.length);
    });
  }

  base('混在方式：セル・図形・画像を動かしてもグラフが残る。新規ブックでは除外を知らせる', async () => {
    const { doc } = await load('samples/mixed.xlsx');
    find(doc, '職員03').x += 40;
    find(doc, 'PC-003').x += 40;
    doc.objects.find((o) => o.img).x += 50;
    find(doc, '打合せ場所').text = '相談場所';
    doc.objects.push({ id: newId(), title: 'プリンタ', shape: 'roundRect', x: 500, y: 300, w: 60, h: 40, rot: 0, text: 'プリンタ', fill: '#d9d9d9', stroke: '#404040', sw: 1, size: 12, bold: false, color: '#000000', align: 'center', valign: 'middle', vertical: false, wrap: true, src: null });
    const patched = exportPatched(doc, zip);
    expect(verifyExport(doc, patched, zip)).toEqual({ checked: 16, problems: [], unchecked: 1, omitted: 0 });
    const parts = changedParts(doc.source.bytes, patched.bytes);
    expect(parts.filter((n) => /chart|media/.test(n))).toEqual([]);
    expect(strFromU8(unzipSync(patched.bytes)['xl/drawings/drawing1.xml'])).toContain('graphicFrame');

    const fresh = exportNew(doc, zip);
    expect(verifyExport(doc, fresh, zip)).toEqual({ checked: 16, problems: [], unchecked: 0, omitted: 1 });
    expect(fresh.report.warnings.join()).toMatch(/ほかのシート.*グラフ/);
  });

  base('グループ：扱えない要素を含むものは動かせず、元のブックにそのまま残る', async () => {
    const { doc, result } = await load('fixtures/edge.xlsx');
    expect(result.notes.join()).toContain('グループ 3 個は、扱えない要素や設定を含むため');
    expect(doc.objects.filter((o) => o.pinned && o.text).map((o) => o.text)).toEqual(expect.arrayContaining(['非表示入り', 'EMF入り', '反転']));
    expect(find(doc, '通常').pinned).toBeUndefined();

    // 通常のグループは、これまでどおり中の部品を動かせる
    find(doc, '通常').x += 200;
    const out = exportPatched(doc, zip);
    expect(verifyExport(doc, out, zip)).toEqual({ checked: 8, problems: [], unchecked: 2, omitted: 0 });
    const xml = (bytes) => strFromU8(unzipSync(bytes)['xl/drawings/drawing1.xml']);
    const anchors = (bytes) => xml(bytes).match(/<xdr:twoCellAnchor[\s\S]*?<\/xdr:twoCellAnchor>/g);
    expect(anchors(out.bytes).slice(0, 3)).toEqual(anchors(doc.source.bytes).slice(0, 3));
    expect(xml(out.bytes).match(/<xdr:grpSp>/g)).toHaveLength(3);

    // 新しいブックには入らない要素を、照合の結果と分けて数える
    const fresh = exportNew(doc, zip);
    expect(verifyExport(doc, fresh, zip)).toEqual({ checked: 8, problems: [], unchecked: 0, omitted: 2 });

    // 編集データが書き換えられていても、欠けたブックは作らない
    find(doc, '非表示入り').x += 20;
    expect(() => exportPatched(doc, zip)).toThrow('元のブックには反映できません');
  });

  base('結合セル：一部だけを部品にした編集データは、元のブックに反映しない', async () => {
    const { doc } = await load('fixtures/edge.xlsx');
    const back = loadProject(saveProject(doc, true));
    expect(back.sheet.merges).toEqual(doc.sheet.merges);
    expect(back.sheet.merges.map(rangeToRef)).toEqual(expect.arrayContaining(['F6:J8', 'X6:AB8']));
    expect(openWorkbook(exportNew({ ...doc, taken: [], objects: [] }, zip).bytes, zip).text('xl/worksheets/sheet1.xml')).toContain('ref="F6:J8"');
    back.taken = back.taken.map((r) => (r === 'F6:J8' ? 'F6:G7' : r));
    back.objects.find((o) => o.src?.ref === 'F6:J8').src.ref = 'F6:G7';
    back.objects.find((o) => o.src?.ref === 'F6:G7').x += 400;
    expect(() => exportPatched(back, zip)).toThrow('結合セルと合いません');
  });

  base('編集データ：往復で内容が変わらない。不正な値は受け付けない', async () => {
    const { doc } = await load('samples/mixed.xlsx');
    doc.objects.push({ ...find(doc, '職員01'), id: 'x', group: 'g', rot: 45, text: '<img src=x onerror=alert(1)>' });
    const back = loadProject(saveProject(doc, true));
    expect(docSvg(back)).toBe(docSvg(doc));
    expect(Buffer.compare(Buffer.from(back.source.bytes), Buffer.from(doc.source.bytes))).toBe(0);
    expect(docSvg(back)).not.toContain('<img');
    const light = JSON.parse(saveProject(doc, false));
    expect(light.source.data).toBeNull();
    expect(verifyExport(doc, exportNew(loadProject(JSON.stringify(light)), zip), zip).problems).toEqual([]);

    const image = Object.keys(light.images)[0];
    const attacks = [
      (d) => { d.images[image] = 'https://example.com/a.png'; },
      (d) => { d.objects[0].fill = 'url(https://example.com/a)'; },
      (d) => { d.objects[0].x = '0" onload="alert(1)'; },
      (d) => { d.sheet.edges['h:0:0'] = { style: 'thin', color: '"/><script>' }; },
      (d) => { d.objects[0].src = { type: 'cells', ref: '../x' }; },
      (d) => { d.format = 'other'; },
    ];
    for (const attack of attacks) {
      const d = structuredClone(light);
      attack(d);
      expect(() => loadProject(JSON.stringify(d))).toThrow(/壊れています/);
    }
  });

  base('扱えないファイルは、理由を示して開かない', async () => {
    const parts = unzipSync(await read('samples/cells.xlsx'));
    const rezip = (over) => zipSync({ ...parts, ...over });
    const open = (bytes) => () => openWorkbook(bytes, zip);
    expect(open(strToU8('これはExcelではない'))).toThrow('壊れているか、別の形式');
    expect(open(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]))).toThrow('旧形式');
    expect(open(zipSync({ 'a.txt': strToU8('a') }))).toThrow('ブック（.xlsx）ではありません');
    expect(open(rezip({ 'xl/vbaProject.bin': new Uint8Array(4) }))).toThrow('マクロ付き');
    expect(open(rezip({ 'xl/workbook.xml': strToU8('<!DOCTYPE x [<!ENTITY a "b">]><workbook/>') }))).toThrow('DTD');
    expect(open(rezip({ 'xl/workbook.xml': strToU8('<workbook><sheets></workbook>') }))).toThrow('正しくありません');
    expect(open(zipSync({ ...parts, big: new Uint8Array(201e6) }, { level: 1 }))).toThrow('上限');
    expect(() => parseXml('<a><b:c/></a>')).toThrow('名前空間');
  });
});

// ---- 画面 ----
const ORIGIN = 'http://localhost:4173';
const test = base.extend({
  page: async ({ page }, use) => {
    const problems = [];
    page.on('request', (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(`${ORIGIN}/poc-lab/`)) problems.push(`外部・サブパス外: ${r.url()}`); });
    page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
    await page.goto('office-layout/');
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await use(page);
    expect(problems).toEqual([]);
  },
});
const part = (page, text) => page.locator('#layer-objects [data-id]', { hasText: text }).first();
async function dragBy(page, from, dx, dy) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2);
  await page.mouse.move(from.x + dx, from.y + dy);
  await page.mouse.up();
}
const center = async (locator) => {
  const b = await locator.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};
async function save(page, button) {
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: button, exact: true }).click();
  const file = await download;
  return { path: await file.path(), bytes: new Uint8Array(await readFile(await file.path())) };
}

test('画面：見本を読み込み、机の島を動かして名称を変え、保存・再読込・Excel出力する', async ({ page }) => {
  await page.getByRole('button', { name: 'セルと罫線' }).click();
  await expect(page.locator('#candidate-count')).toContainText('セルから 20 個');
  await expect(page.locator('#sheet option')).toHaveText(['執務室', '備品一覧']);
  await expect(page.locator('#notes')).toContainText('コメント');
  await page.getByRole('checkbox', { name: 'AH14:AO16 を部品にする' }).click();
  await expect(page.locator('#candidate-count')).toContainText('セルから 19 個');
  await page.getByRole('button', { name: 'この内容で編集を始める' }).click();

  // 右の島を範囲選択して、まとめて右へ2マス。セルの境目にそろう
  const origin = await page.locator('#canvas').boundingBox();
  await dragBy(page, { x: origin.x + 370, y: origin.y + 110 }, 230, 200);
  await expect(page.locator('#selection-note')).toHaveText('6個を選んでいます');
  const before = await center(part(page, '職員07'));
  await dragBy(page, before, 47, 3);
  const after = await center(part(page, '職員07'));
  expect(Math.round(after.x - before.x)).toBe(40);
  expect(Math.round(after.y - before.y)).toBe(0);

  await page.getByRole('button', { name: '元に戻す' }).click();
  expect(await center(part(page, '職員07'))).toEqual(before);
  await page.getByRole('button', { name: 'やり直す' }).click();
  expect(await center(part(page, '職員07'))).toEqual(after);

  await part(page, '係長席').dblclick();
  await page.keyboard.type('課長席');
  await expect(part(page, '課長席')).toBeVisible();

  // 外した範囲も、あとから指定して部品にできる
  await page.getByRole('button', { name: 'セル範囲を部品にする' }).click();
  await dragBy(page, { x: origin.x + 665, y: origin.y + 265 }, 50, 20);
  await expect(page.getByLabel('名称（改行できます）')).toHaveValue('打合せ机');

  // 元のブックは、選んだときだけ編集データに入る
  await expect(page.getByLabel('元のブックも一緒に保存する')).not.toBeChecked();
  const light = await save(page, '編集データを保存');
  expect(JSON.parse(strFromU8(light.bytes)).source.data).toBeNull();
  await expect(page.locator('#result')).toContainText('元のExcelには反映できません');
  await page.getByLabel('元のブックも一緒に保存する').check();
  const json = await save(page, '編集データを保存');
  await expect(page.locator('#result')).toContainText('非表示シートを含む');
  await page.getByRole('button', { name: '最初の画面へ戻る' }).click();
  await page.getByLabel('編集データを開く').setInputFiles(light.path);
  await expect(page.getByRole('button', { name: 'Excel（元のブックに反映）' })).toBeDisabled();
  await page.getByRole('button', { name: '最初の画面へ戻る' }).click();
  await page.getByLabel('編集データを開く').setInputFiles(json.path);
  await expect(part(page, '課長席')).toBeVisible();

  const xlsx = await save(page, 'Excel（元のブックに反映）');
  await expect(page.locator('#result')).toContainText('照合した部品 20個は、');
  const again = importSheet(openWorkbook(xlsx.bytes, zip), '執務室');
  expect(again.sheet.cells.find((c) => c.text === '課長席')).toBeTruthy();
  expect(again.candidates.map((c) => c.ref)).toContain('V7:Z9');
  await page.screenshot({ path: 'test-results/office-layout.png' });
});

test('画面：拡大中も正しく動き、図形の回転・複製・削除・大きさ変更と、画像の出力ができる', async ({ page }) => {
  await page.getByRole('button', { name: '図形', exact: true }).click();
  await page.getByRole('button', { name: 'この内容で編集を始める' }).click();
  // 部屋の外枠は最初から固定されていて、部屋の中から範囲選択できる
  const origin = await page.locator('#canvas').boundingBox();
  await dragBy(page, { x: origin.x + 85, y: origin.y + 120 }, 230, 230);
  await expect(page.locator('#selection-note')).toHaveText('12個を選んでいます');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '固定を解除（1）' }).click();
  await part(page, '職員01').click();
  await page.locator('#zoom').selectOption('1.5');
  await page.getByLabel('そろえ方').selectOption('10');
  const before = await center(part(page, '職員01'));
  await dragBy(page, before, 30, 45); // 画面で30×45px＝シート上で20×30px
  const after = await center(part(page, '職員01'));
  expect([after.x - before.x, after.y - before.y].map(Math.round)).toEqual([30, 45]);

  await page.getByRole('button', { name: '90度回す' }).click();
  await expect(page.getByLabel('回転（度）')).toHaveValue('90');
  await page.getByLabel('幅（mm）').fill('40');
  await page.keyboard.press('Tab');
  await page.getByRole('button', { name: '複製' }).click();
  await expect(page.locator('#layer-objects [data-id]', { hasText: '職員01' })).toHaveCount(2);
  await page.locator('#canvas-box').press('ArrowRight');
  await page.locator('#canvas-box').press('Delete');
  await expect(page.locator('#layer-objects [data-id]', { hasText: '職員01' })).toHaveCount(1);

  const svg = await save(page, 'SVG');
  const text = strFromU8(svg.bytes);
  expect(() => parseXml(text)).not.toThrow();
  expect(text).toContain('職員01');
  const png = await save(page, 'PNG');
  expect([...png.bytes.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
  await save(page, 'Excel（元のブックに反映）');
  await expect(page.locator('#result')).toContainText('照合した部品 23個は、');
});

test('画面：白紙から作って新しいExcelに出力する。開けないファイルは理由を示す', async ({ page }) => {
  await page.getByLabel('Excelファイルを開く').setInputFiles({ name: 'x.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('x') });
  await expect(page.getByRole('alert')).toContainText('Excelのブック（.xlsx）として開けません');
  await page.getByRole('button', { name: '新しく作る' }).click();
  await expect(page.getByRole('button', { name: 'Excel（元のブックに反映）' })).toBeDisabled();
  for (const name of ['机', '椅子', 'PC', 'プリンタ', '棚', '四角', '文字']) await page.locator('#palette').getByRole('button', { name, exact: true }).click();
  await page.getByLabel('名称（改行できます）').fill('出入口');
  const { bytes } = await save(page, 'Excel（新しいブック）');
  await expect(page.locator('#result')).toContainText('照合した部品 7個は、');
  expect(importSheet(openWorkbook(bytes, zip), '新しい配置図').objects.map((o) => o.text)).toEqual(['机', '', 'PC', 'プリンタ', '棚', '', '出入口']);
});

test('画面：罫線だけの空の結合セルは、一部を指定しても全体が部品になる（保存・再読込の後も）', async ({ page }) => {
  const edge = await readFile(new URL('fixtures/edge.xlsx', dir));
  await page.getByLabel('Excelファイルを開く').setInputFiles({ name: 'edge.xlsx', mimeType: 'application/octet-stream', buffer: edge });
  await page.getByRole('button', { name: 'すべて外す' }).click();
  await page.getByRole('button', { name: 'この内容で編集を始める' }).click();
  await page.getByLabel('元のブックも一緒に保存する').check();
  const json = await save(page, '編集データを保存');
  await page.getByRole('button', { name: '最初の画面へ戻る' }).click();
  await page.getByLabel('編集データを開く').setInputFiles(json.path);

  const canvas = async (x, y) => { const b = await page.locator('#canvas').boundingBox(); return { x: b.x + x, y: b.y + y }; };
  const pick = async (x, y) => {
    await page.getByRole('button', { name: 'セル範囲を部品にする' }).click();
    await dragBy(page, await canvas(x, y), 25, 5); // 結合（5列×3行）のうち2列だけ
    await expect(page.locator('#selection-note')).toContainText('セルの部品');
  };
  const merges = async () => {
    const { bytes } = await save(page, 'Excel（元のブックに反映）');
    await expect(page.locator('#result .ok')).toBeVisible();
    const { read: r, sheet } = importSheet(openWorkbook(bytes, zip), '境界条件');
    return { refs: r.merges.map(rangeToRef).sort(), sheet };
  };

  // 移動：結合全体が動き、隣の空席と下の机は変わらない
  await pick(125, 125);
  await expect(page.getByLabel('幅（mm）')).toHaveValue('26.5');
  await dragBy(page, await canvas(150, 130), 400, 320);
  const moved = await merges();
  expect(moved.refs).toEqual(['F9:J11', 'K6:O8', 'X6:AB8', 'Z22:AD24']);
  expect(moved.sheet.edges['v:5:10']).toBeTruthy(); // 隣と共有していた線
  expect(moved.sheet.edges['h:5:6']).toBeUndefined();
  expect(moved.sheet.edges['h:21:26']).toBeTruthy();

  // 削除：罫線のない結合セルも、全体が対象になる
  await pick(465, 105);
  await page.locator('#canvas-box').press('Delete');
  expect((await merges()).refs).toEqual(['F9:J11', 'K6:O8', 'Z22:AD24']);
});

test('画面：扱えない要素を含むグループは、押すと理由を示して動かない', async ({ page }) => {
  const edge = await readFile(new URL('fixtures/edge.xlsx', dir));
  await page.getByLabel('Excelファイルを開く').setInputFiles({ name: 'edge.xlsx', mimeType: 'application/octet-stream', buffer: edge });
  await page.getByRole('button', { name: 'この内容で編集を始める' }).click();
  const before = await center(part(page, '非表示入り'));
  await dragBy(page, before, 60, 40);
  expect(await center(part(page, '非表示入り'))).toEqual(before);
  await page.mouse.click(before.x, before.y);
  await expect(page.locator('#selection-note')).toContainText('グループのため、動かせません');
});
