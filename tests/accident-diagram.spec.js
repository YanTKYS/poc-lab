// 事故状況見取図PoC：テンプレートから作図 → 調整 → 保存・再読込 → 画像・印刷の一連の操作を確かめる。
// 閉域のIIS（HTTP）に合わせ、localhost以外のHTTP（安全なコンテキストではない）で動かす。
import { test as base, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const ORIGIN = 'http://intranet.test:4173';
const BASE = `${ORIGIN}/poc-lab/accident-diagram/`;
const PLAN = 'accident-diagram/samples/plan';

const test = base.extend({
  launchOptions: [async ({ launchOptions }, use) => {
    await use({ ...launchOptions, args: [...(launchOptions.args ?? []), '--host-resolver-rules=MAP intranet.test 127.0.0.1', '--no-proxy-server'] });
  }, { scope: 'worker' }],
  page: async ({ page }, use) => {
    const problems = [];
    page.on('request', (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(BASE)) problems.push(`外部: ${r.url()}`); });
    page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) problems.push(m.text()); });
    await page.addInitScript(() => { window.print = () => { window.printed = true; }; });
    await page.goto(BASE);
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await use(page);
    // 自動保存をしていないこと
    expect(await page.evaluate(async () => [localStorage.length, sessionStorage.length, (await indexedDB.databases()).length])).toEqual([0, 0, 0]);
    expect(problems).toEqual([]);
  },
});

async function download(page, button) {
  const wait = page.waitForEvent('download');
  await page.getByRole('button', { name: button, exact: true }).click();
  return readFile(await (await wait).path());
}
const work = async (page) => JSON.parse(await download(page, '作業ファイルを保存')).doc;
const openWork = (page, data) => page.locator('#file-json').setInputFiles({ name: 'work.json', mimeType: 'application/json', buffer: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)) });
const start = (page, name) => page.locator('#start').getByRole('button', { name, exact: true }).click();
const status = (page) => page.locator('#status');
// 図の座標（0.1mm）→ 画面の座標
async function at(page, x, y) {
  const r = await page.locator('#canvas > svg').evaluate((s) => { const b = s.getBoundingClientRect(); return { x: b.x, y: b.y, k: b.width / s.viewBox.baseVal.width }; });
  return [r.x + x * r.k, r.y + y * r.k];
}
async function drag(page, from, to) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2);
  await page.mouse.move(...to);
  await page.mouse.up();
}
const center = async (loc) => { const b = await loc.boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
const handle = (page, h) => page.locator(`[data-h="${h}"]`);

function pngInfo(buf) {
  expect(buf.subarray(1, 4).toString()).toBe('PNG');
  expect(buf.subarray(37, 41).toString()).toBe('pHYs');
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20), dpi: Math.round(buf.readUInt32BE(41) * 0.0254) };
}

test('十字路から始めて、車両・矢印・注記を置き、保存した作業ファイルから編集を再開できる', async ({ page }) => {
  expect(await page.evaluate(() => window.isSecureContext)).toBe(false);
  await start(page, '十字路');
  const vehicle = (name) => page.locator('#palette').getByRole('button', { name, exact: true });

  // ドラッグで置く → 識別子は A から順に付く
  await drag(page, await center(vehicle('乗用車')), await at(page, 800, 1000));
  await page.getByLabel('説明（凡例）').fill('公用車');
  await page.getByLabel('時点').selectOption('at');
  await page.getByLabel('進行方向').selectOption('straight');

  // 回転（青い丸）、拡大（角の丸）、移動
  await drag(page, await center(handle(page, 'rot')), await at(page, 1200, 1000));
  let [a] = (await work(page)).objects.filter((o) => o.kind === 'car');
  expect(a).toMatchObject({ label: 'A', phase: 'at', arrow: 'straight', rot: 90, x: 800, y: 1000, w: 84, h: 190 });
  await drag(page, await center(handle(page, 'size:1:1')), await at(page, 650, 1100));
  a = (await work(page)).objects.find((o) => o.kind === 'car');
  expect(a.h).toBeGreaterThan(200);
  expect(a.w / a.h).toBeCloseTo(84 / 190, 2);
  await drag(page, await at(page, a.x, a.y), await at(page, a.x + 300, a.y + 50));
  const moved = (await work(page)).objects.find((o) => o.kind === 'car');
  expect([moved.x % 25, moved.y % 25]).toEqual([0, 0]);
  expect(Math.abs(moved.x - a.x - 300)).toBeLessThan(26);

  // 同じ車両の、事故前・事故後の位置
  await page.getByRole('button', { name: '＋事故前の位置' }).click();
  await page.locator('#canvas > svg').press('Escape');
  await page.mouse.click(...(await at(page, moved.x, moved.y)));
  await page.getByRole('button', { name: '＋事故後の位置' }).click();
  await page.getByLabel('確かさ').selectOption('estimated');

  // 矢印を引き、途中を曲げて、曲線にする
  await vehicle('矢印').click();
  await drag(page, await at(page, 1700, 1800), await at(page, 1700, 1400));
  await drag(page, await center(handle(page, 'mid:0')), await at(page, 1900, 1600));
  await page.getByLabel('なめらかな曲線にする').check();
  await page.getByLabel('添え書き').fill('B車の動き');

  // 注記と引出線
  await vehicle('注記').click();
  await page.locator('#label').fill('一時停止あり\n<img src=x onerror=alert(1)>');
  await page.getByLabel('引出線を付ける').check();
  await drag(page, await center(handle(page, 'leader')), await at(page, 1500, 1300));
  await vehicle('衝突地点').click();
  await vehicle('凡例').click();

  const saved = await work(page);
  const cars = saved.objects.filter((o) => o.kind === 'car');
  expect(cars.map((o) => [o.label, o.phase, o.certainty])).toEqual([['A', 'at', 'none'], ['A', 'before', 'none'], ['A', 'after', 'estimated']]);
  expect(cars[1].x).toBeLessThan(cars[0].x);
  expect(cars[2].x).toBeGreaterThan(cars[0].x);
  const arrow = saved.objects.find((o) => o.type === 'arrow');
  expect(arrow).toMatchObject({ points: [[1700, 1800], [1900, 1600], [1700, 1400]], curve: true, text: 'B車の動き' });
  expect(saved.objects.find((o) => o.type === 'text').leader).toEqual([1500, 1300]);
  expect(saved.names).toEqual([{ label: 'A', text: '公用車' }]);

  // 図の中には、識別子・時点・推定が文字で出る。入力したHTMLは文字のまま
  const drawing = page.locator('#canvas > svg');
  for (const t of ['事故前', '事故時', '事故後（推定）', '公用車', '<img src=x onerror=alert(1)>']) await expect(drawing.locator('text', { hasText: t }).first()).toBeAttached();
  await expect(page.locator('#canvas img')).toHaveCount(0);

  // 開き直しても同じ内容で、続けて編集できる
  await page.reload();
  await openWork(page, { format: 'poc-lab/accident-diagram', version: 1, doc: saved });
  await expect(status(page)).toHaveText('作業ファイルを開きました。');
  expect(await work(page)).toEqual(saved);
  await page.mouse.click(...(await at(page, cars[0].x, cars[0].y)));
  await expect(page.getByLabel('識別子', { exact: true })).toHaveValue('A');
  // ダブルクリックで、文字の欄へ移る
  await page.mouse.dblclick(...(await at(page, cars[2].x, cars[2].y)));
  await expect(page.locator('#label')).toBeFocused();
});

test('複数選択・複製・重なり順・削除・取り消しができ、固定した道路は動かない', async ({ page }) => {
  await start(page, '直線道路');
  const svg = page.locator('#canvas > svg');
  const before = await work(page);
  // 道路の上をドラッグしても、固定中は範囲選択になる
  await drag(page, await at(page, 600, 1100), await at(page, 800, 1300));
  expect(await work(page)).toEqual(before);
  await page.mouse.click(...(await at(page, 600, 1100)));
  await expect(status(page)).toContainText('道路は固定されています');

  await drag(page, await center(page.locator('#palette').getByRole('button', { name: 'トラック' })), await at(page, 800, 600));
  await drag(page, await center(page.locator('#palette').getByRole('button', { name: '自転車' })), await at(page, 1300, 600));
  await drag(page, await at(page, 500, 350), await at(page, 1600, 850));
  await expect(page.locator('#panel')).toContainText('2 個を選択中');
  await drag(page, await at(page, 800, 600), await at(page, 900, 700));
  await svg.press('Shift+ArrowRight');
  const kinds = (d) => d.objects.filter((o) => o.label).map((o) => [o.kind, o.x, o.y]);
  expect(kinds(await work(page))).toEqual([['truck', 950, 700], ['bicycle', 1450, 700]]);
  await svg.press('Control+d');
  expect(kinds(await work(page))).toHaveLength(4);
  await page.getByRole('button', { name: '最背面' }).click();
  expect(kinds(await work(page)).slice(0, 2)).toEqual([['truck', 1000, 750], ['bicycle', 1500, 750]]);
  await svg.press('Delete');
  expect(kinds(await work(page))).toHaveLength(2);

  for (let i = 0; i < 7; i++) await page.getByRole('button', { name: '元に戻す' }).click();
  await expect(page.getByRole('button', { name: '元に戻す' })).toBeDisabled();
  expect(await work(page)).toEqual(before);
  for (let i = 0; i < 7; i++) await page.getByRole('button', { name: 'やり直す' }).click();
  expect(kinds(await work(page))).toEqual([['truck', 950, 700], ['bicycle', 1450, 700]]);

  // 固定を外すと、道路の端を動かせる
  await page.getByLabel('道路を固定').uncheck();
  await page.mouse.click(...(await at(page, 600, 1100)));
  await page.getByLabel('歩道の幅mm').fill('0');
  expect((await work(page)).objects[0].sidewalk).toBe(0);
});

test('距離は、縮尺を設定するまで計算しない', async ({ page }) => {
  await start(page, '白紙');
  const dim = async (y, len) => {
    await page.locator('#palette').getByRole('button', { name: '寸法・距離' }).click();
    await drag(page, await at(page, 500, y), await at(page, 500 + len, y));
  };
  const m = page.locator('#canvas text', { hasText: /m$/ });
  await dim(600, 600);
  await expect(status(page)).toContainText('確認した距離を入れてください');
  await expect(m).toHaveCount(0);
  await page.getByLabel('実際の長さm').fill('6');
  await page.getByRole('button', { name: 'この線を縮尺の基準にする' }).click();
  await dim(900, 1000);
  await expect(m.last()).toHaveText('約10.0m');
  await page.getByLabel('表示する文字').fill('9.8m（実測）');
  await expect(page.locator('#canvas text', { hasText: '9.8m（実測）' }).first()).toBeAttached();
});

test('背景の大きさや画像を変えると、縮尺を解除して知らせ、設定し直すまで距離を計算しない', async ({ page }) => {
  const auto = page.locator('#canvas text', { hasText: /^約.*m$/ });
  const warning = page.locator('#panel .warn');
  const dropped = '背景が変わったので、縮尺を解除しました';
  const doc = page.locator('#canvas > svg');
  const ended = async (label) => {
    await expect(auto, label).toHaveCount(0);
    await expect(warning, label).toContainText('距離が表示されない寸法が 2 本あります');
    expect((await work(page)).scale, label).toBeNull();
    // 入力した実測値は残る
    await expect(page.locator('#canvas text', { hasText: '9.8m（実測）' }).first(), label).toBeAttached();
  };
  const undo = async (label) => {
    await page.getByRole('button', { name: '元に戻す' }).click();
    await expect(auto.last(), label).toHaveText('約10.0m');
    await expect(warning, label).toHaveCount(0);
  };
  const dim = async (y, len) => {
    await page.locator('#palette').getByRole('button', { name: '寸法・距離' }).click();
    await drag(page, await at(page, 700, y), await at(page, 700 + len, y));
  };
  const calibrate = async (m) => {
    await page.getByLabel('実際の長さm').fill(m);
    await page.getByRole('button', { name: 'この線を縮尺の基準にする' }).click();
  };

  await page.locator('#file-bg').setInputFiles(`${PLAN}.png`);
  await expect(status(page)).toContainText('背景を取り込みました');
  await dim(600, 600);
  await calibrate('6');
  await dim(800, 1000);
  await dim(1000, 900);
  await page.getByLabel('表示する文字').fill('9.8m（実測）');
  await doc.press('Escape');
  await expect(auto.last()).toHaveText('約10.0m');
  const set = await work(page);

  // 画面のズームと、背景の位置・向き・濃さの変更では解除しない
  await page.getByRole('button', { name: '拡大' }).click();
  await page.getByRole('button', { name: '全体を表示' }).click();
  await page.getByLabel('濃さ').fill('50');
  await page.getByLabel('位置を固定する').uncheck();
  await page.getByLabel('向き（度）').fill('5');
  await page.getByLabel('向き（度）').fill('0');
  await drag(page, await at(page, 2000, 1700), await at(page, 2050, 1750));
  await expect(auto.last()).toHaveText('約10.0m');
  expect((await work(page)).scale).toBe(set.scale);

  // 角の丸で拡大
  await drag(page, await center(handle(page, 'size:-1:-1')), await at(page, 500, 500));
  await expect(status(page)).toContainText(dropped);
  await ended('ハンドル');
  await undo('ハンドル');
  await expect(status(page)).toHaveText('縮尺の設定が戻りました。');
  await page.getByRole('button', { name: 'やり直す' }).click();
  await ended('やり直し');
  await undo('やり直し');

  // 横幅の入力。入力欄からフォーカスを奪わない
  await page.getByLabel('横幅mm').fill('200');
  await expect(status(page)).toContainText(dropped);
  await expect(page.getByLabel('横幅mm')).toBeFocused();
  await ended('横幅');

  // 解除した状態のまま、枠に合わせる → 設定し直す → もう一度大きさを変えて、枠に合わせる
  const row = page.locator('#canvas [data-id="1"] path').last();
  await page.mouse.click(...(await center(row)));
  await calibrate('12');
  await expect(auto.last()).toHaveText('約20.0m');
  await doc.press('Escape');
  await page.getByRole('button', { name: '枠に合わせる' }).click();
  await expect(status(page)).toContainText(dropped);
  await ended('枠に合わせる');
  await page.getByRole('button', { name: '画像・PDFに出力' }).click();
  await expect(page.locator('#checks')).toContainText('距離が表示されない寸法が 2 本あります');
  await page.locator('#export .close').click();

  // 保存・再読込の後も、解除と設定のどちらも保たれる
  const lost = await work(page);
  for (const [d, check] of [[lost, () => ended('再読込')], [set, () => expect(auto.last()).toHaveText('約10.0m')]]) {
    await openWork(page, { format: 'poc-lab/accident-diagram', version: 1, doc: d });
    await expect(status(page)).toHaveText('作業ファイルを開きました。');
    await check();
  }

  // 差し替えと削除
  await page.locator('#file-bg').setInputFiles(`${PLAN}.pdf`);
  await expect(status(page)).toContainText('縮尺は解除したので、設定し直してください');
  await ended('差し替え');
  await undo('差し替え');
  await page.getByRole('button', { name: '背景を消す' }).click();
  await expect(status(page)).toContainText(dropped);
  await ended('削除');
  await undo('削除');

  // 読めない背景を除いて開いたときも、古い縮尺を使わない（未保存の変更は破棄する）
  page.on('dialog', (d) => d.accept());
  await openWork(page, { format: 'poc-lab/accident-diagram', version: 1, doc: { ...set, background: { src: 'https://example.com/a.png' } } });
  await expect(status(page)).toContainText('除きました');
  await ended('読めない背景');
});

test('PNG・JPEG・PDFを背景にでき、付帯情報を残さず、位置を調整できる', async ({ page }) => {
  await page.locator('#file-bg').setInputFiles(`${PLAN}.png`);
  await expect(status(page)).toContainText('背景を取り込みました');
  const { background: b } = await work(page);
  expect(b).toMatchObject({ locked: true, rot: 0 });
  expect(b.w / b.h).toBeCloseTo(1600 / 1012, 2);

  // 白黒で確認している間は、背景も白黒にする
  const shown = page.locator('#canvas image');
  const color = await shown.getAttribute('href');
  await page.getByLabel('白黒で確認').check();
  await expect(shown).not.toHaveAttribute('href', color);
  await page.getByLabel('白黒で確認').uncheck();
  await expect(shown).toHaveAttribute('href', color);

  await page.getByLabel('位置を固定する').uncheck();
  await drag(page, await at(page, b.x, b.y), await at(page, b.x + 200, b.y + 100));
  await page.getByLabel('向き（度）').fill('10');
  await page.getByLabel('濃さ').fill('40');
  const { background: b2 } = await work(page);
  expect(b2).toMatchObject({ rot: 10, opacity: 0.4 });
  expect(b2.x - b.x).toBeCloseTo(200, -1);

  // 位置情報などのEXIFを含む写真（架空）
  const jpeg = Buffer.from(await page.evaluate(() => {
    const c = document.createElement('canvas');
    [c.width, c.height] = [60, 40];
    return c.toDataURL('image/jpeg').split(',')[1];
  }), 'base64');
  const exif = Buffer.from('Exif\0\0MM\0*\0\0\0\x08\0\0GPS-SECRET', 'latin1');
  const photo = Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, exif.length + 2]), exif, jpeg.subarray(2)]);
  await page.locator('#file-bg').setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: photo });
  await expect.poll(async () => (await work(page)).background.src.slice(0, 22)).toBe('data:image/jpeg;base64');
  expect(Buffer.from((await work(page)).background.src.split(',')[1], 'base64').includes('GPS-SECRET')).toBe(false);

  await page.locator('#file-bg').setInputFiles(`${PLAN}.pdf`);
  await expect.poll(async () => (await work(page)).background.src.slice(0, 21)).toBe('data:image/png;base64');
  // 建物の色が、元の平面図と同じ場所にある
  const px = await page.evaluate(async (src) => {
    const i = new Image();
    i.src = src;
    await i.decode();
    const c = document.createElement('canvas');
    [c.width, c.height] = [i.width, i.height];
    const x = c.getContext('2d');
    x.drawImage(i, 0, 0);
    return { size: Math.max(i.width, i.height), color: [...x.getImageData(i.width * 0.12, i.height * 0.15, 1, 1).data] };
  }, (await work(page)).background.src);
  expect(px).toEqual({ size: 3000, color: [0xf7, 0xef, 0xe0, 255] });

  await page.locator('#file-bg').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') });
  await expect(status(page)).toHaveText('PNG・JPEG・PDF以外は取り込めません。');
});

// 庁内のPDFに多い、日本語フォントを埋め込んでいない複数ページのPDF（架空）
function cjkPdf() {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 200] /Contents 5 0 R /Resources << /Font << /F 6 0 R >> >> >>',
    // 「架空」を 90ms-RKSJ-H（Shift_JIS）で書く
    '<< /Length 39 >>\nstream\nBT /F 40 Tf 10 100 Td <89CB8BF3> Tj ET \nendstream',
    '<< /Type /Font /Subtype /Type0 /BaseFont /MS-Gothic /Encoding /90ms-RKSJ-H /DescendantFonts [7 0 R] >>',
    '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /MS-Gothic /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 2 >> /DW 1000 /FontDescriptor 8 0 R >>',
    '<< /Type /FontDescriptor /FontName /MS-Gothic /Flags 5 /FontBBox [0 -137 1000 859] /ItalicAngle 0 /Ascent 859 /Descent -140 /CapHeight 769 /StemV 78 >>',
  ];
  let out = '%PDF-1.4\n';
  const pos = objs.map((o, i) => { const p = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}
test('複数ページで日本語フォントを埋め込んでいないPDFは、選んだページを文字付きで取り込む', async ({ page }) => {
  page.on('dialog', (d) => d.accept('2'));
  const cmap = page.waitForResponse((r) => r.url().endsWith('/vendor/cmaps/90ms-RKSJ-H.bin'));
  await page.locator('#file-bg').setInputFiles({ name: 'map.pdf', mimeType: 'application/pdf', buffer: cjkPdf() });
  await expect(status(page)).toContainText('背景を取り込みました');
  expect((await cmap).ok()).toBe(true);
  const { background } = await work(page);
  const dark = await page.evaluate(async (src) => {
    const i = new Image();
    i.src = src;
    await i.decode();
    const c = document.createElement('canvas');
    [c.width, c.height] = [i.width, i.height];
    const x = c.getContext('2d');
    x.drawImage(i, 0, 0);
    // 2文字それぞれの範囲で、塗られた画素を数える
    return [0.1, 0.5].map((l) => { const d = x.getImageData(i.width * l, i.height * 0.3, i.width * 0.4, i.height * 0.22).data; let n = 0; for (let k = 0; k < d.length; k += 4) if (d[k] < 100) n++; return n / (d.length / 4); });
  }, background.src);
  expect(background.h).toBeGreaterThan(background.w);
  for (const r of dark) expect(r).toBeGreaterThan(0.05);
});

test('不正な作業ファイルは、外部参照やスクリプトを取り込まず、作業中の図も壊さない', async ({ page }) => {
  await start(page, '十字路');
  const before = await work(page);
  for (const [data, message] of [
    ['{', '作業ファイルとして読めません（JSONの形式ではありません）。'],
    [{ format: 'other', version: 1, doc: {} }, 'このツールの作業ファイルではありません。'],
    [{ format: 'poc-lab/accident-diagram', version: 99, doc: {} }, '対応していない版の作業ファイルです（版: 99）。'],
    [{ format: 'poc-lab/accident-diagram', version: 1, doc: { objects: [], background: { src: 'data:image/png;base64,AAAA' } } }, '作業ファイルの背景画像が壊れています。'],
  ]) {
    await openWork(page, data);
    await expect(status(page)).toHaveText(message);
  }
  expect(await work(page)).toEqual(before);

  await openWork(page, JSON.stringify({
    format: 'poc-lab/accident-diagram', version: 1,
    doc: {
      title: '</text><script>alert(1)</script>\u0000', margin: 1e9, orientation: 'constructor', scale: 'x', names: [null, { label: '__proto__', text: 5 }],
      background: { src: 'https://example.com/a.png' },
      objects: [
        { type: 'part', kind: '__proto__' }, { type: 'script' }, null, { type: 'arrow', points: [[0, 0], ['a', 1]] },
        { type: 'part', kind: 'car', x: 500, y: 'x', w: -5, color: 'url(https://example.com/)', phase: 'toString', label: '<b>A</b>', onclick: 'alert(1)' },
      ],
    },
  }));
  await expect(status(page)).toHaveText('作業ファイルを開きました。読めない項目が 5 個あり、除きました。');
  const doc = await work(page);
  expect(doc).toMatchObject({ title: '</text><script>alert(1)</script>', margin: 30, orientation: 'landscape', scale: null, background: null });
  expect(doc.objects).toHaveLength(1);
  expect(doc.objects[0]).toMatchObject({ x: 500, y: 0, w: 10, color: '#ffffff', phase: 'none', label: '<b>A</b>' });
  expect(doc.objects[0]).not.toHaveProperty('onclick');
  await expect(page.locator('#canvas script')).toHaveCount(0);
});

test('見本を、幅と解像度を指定したPNG・単独で表示できるSVG・A4の1ページに出力できる', async ({ page, context }) => {
  for (const name of ['交差点での出会い頭', '駐車場での後退時接触', '直線道路での追突', '背景の平面図を使った例']) {
    if (await page.locator('#start').isHidden()) await page.getByRole('button', { name: '新規' }).click();
    await start(page, name);
    await expect(status(page)).toContainText(name);
    await page.getByRole('button', { name: '画像・PDFに出力' }).click();
    // 見本は、文字が小さすぎず、欠ける部品もない
    await expect(page.locator('#checks')).toHaveText(/^いちばん小さい文字：約2\.\dmm（約6pt）$/);
    await expect(page.locator('#png')).toBeEnabled();
    const png = await download(page, 'PNGを保存');
    expect(pngInfo(png)).toMatchObject({ w: 1772, dpi: 300 });
    if (name !== '背景の平面図を使った例') await page.locator('#export .close').click();
  }
  // HTTPではコピーのボタンを出さず、右クリックを案内する
  await expect(page.locator('#copy')).toBeHidden();
  await expect(page.locator('#copy-help')).toBeVisible();

  // 白黒：背景の画像も含めて、色が残らない
  await page.getByLabel('白黒にする').check();
  await expect(page.locator('#png')).toBeEnabled();
  const colored = await page.evaluate(async () => {
    const i = document.getElementById('preview');
    await i.decode();
    const c = document.createElement('canvas');
    [c.width, c.height] = [i.naturalWidth, i.naturalHeight];
    const x = c.getContext('2d');
    x.drawImage(i, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let k = 0; k < d.length; k += 4) if (Math.max(d[k], d[k + 1], d[k + 2]) - Math.min(d[k], d[k + 1], d[k + 2]) > 3) n++;
    return n;
  });
  expect(colored).toBe(0);
  await page.getByLabel('白黒にする').uncheck();

  // SVG：外部参照・スクリプト・スタイルシートを含まず、通信できない別ページでも背景ごと表示できる
  const svg = (await download(page, 'SVGを保存')).toString('utf8');
  expect(svg).toMatch(/<svg [^>]*width="150mm"/);
  expect([...svg.matchAll(/(?:href|src)="([^"]{0,22})/g)].map((m) => m[1])).toEqual(['data:image/png;base64,']);
  expect(svg).not.toMatch(/<script|<style|<foreignObject|url\(|data-id/);
  const alone = await context.newPage();
  await alone.route('**/*', (r) => r.abort());
  await alone.setContent(svg.replace(/^<\?xml.*\n/, ''));
  const shot = await alone.locator('svg').screenshot();
  await alone.close();
  expect(shot.length).toBeGreaterThan(30_000);

  // 印刷：余白設定に左右されず、A4横の1ページに収まる
  await page.getByRole('button', { name: '印刷・PDFに保存（A4）' }).click();
  await expect.poll(() => page.evaluate(() => window.printed)).toBe(true);
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
  const [, w, h] = /\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/.exec(pdf);
  expect(Number(w)).toBeCloseTo(841.9, -0.5);
  expect(Number(h)).toBeCloseTo(595.3, -0.5);
  // 文字は画像ではなく、フォントとして入る
  expect(pdf).toContain('/Type /Font');
});

test('A4縦に変えても図の中心を保ち、枠からはみ出した部品を知らせる', async ({ page }) => {
  await start(page, '交差点での出会い頭');
  await page.locator('#panel').getByLabel('用紙').selectOption('portrait');
  await expect(status(page)).toContainText('枠からはみ出した部品が');
  await page.getByRole('button', { name: '画像・PDFに出力' }).click();
  await expect(page.locator('#checks')).toContainText('欠ける部品が');
  await expect(page.locator('#checks')).toHaveClass('warn');
  await page.locator('#export .close').click();
  await page.getByRole('button', { name: '新規' }).click();
  page.on('dialog', (d) => d.accept());
  await page.getByLabel('縦', { exact: true }).check();
  await start(page, 'T字路');
  await page.getByRole('button', { name: '画像・PDFに出力' }).click();
  await page.locator('#print').click();
  await expect.poll(() => page.evaluate(() => window.printed)).toBe(true);
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
  expect(Number(/\/MediaBox\s*\[0 0 ([\d.]+)/.exec(pdf)[1])).toBeCloseTo(595.3, -0.5);
});
