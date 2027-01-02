// 画像の色の見え方とコントラスト確認PoC：計算（独立した実装の値との照合）、画素の取り方、安全な読み込み、通常のHTTPでの動作を確かめる。
// 画像はすべてテストの中で作るか、架空の見本を使う。
import { test as base, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { contrast, parseHex, ratioText, simulateColor, toHex } from '../color-contrast/src/color.js';
import { inspect, LIMITS } from '../color-contrast/src/image-info.js';

const expected = JSON.parse(await readFile(new URL('../color-contrast/test-data/expected.json', import.meta.url), 'utf8'));
const gap = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
const ratio = (a, b) => contrast(parseHex(a), parseHex(b));

const test = base.extend({
  app: async ({ page }, use) => {
    const problems = [];
    page.on('request', (r) => { if (/^(https?|wss?):/.test(r.url()) && !/^http:\/\/[^/]+:4173\/poc-lab\/color-contrast\//.test(r.url())) problems.push(`外部への通信: ${r.url()}`); });
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
    await page.goto('color-contrast/');
    await opened(page, '問題のある画面と図表');
    await use(page);
    expect(problems).toEqual([]);
    expect(await page.evaluate(async () => [localStorage.length, sessionStorage.length, document.cookie, (await indexedDB.databases()).length])).toEqual([0, 0, '', 0]);
  },
});
const opened = (page, name) => expect(page.locator('#status')).toContainText(new RegExp(`${name}.*開きました`));
const pane = (page, key = 'o') => page.locator(`[data-view="${key}"] .view`);
const field = (page, k, name) => page.getByLabel(`${k}の${name}`, { exact: true });
const upload = (page, name, buffer) => page.setInputFiles('#file', { name, mimeType: 'application/octet-stream', buffer });
/** ページの中で画像を作る。kind が position なら、画素の色から位置が分かる */
async function make(page, { w, h, kind = 'position', type = 'image/png', color = '#000' }) {
  const url = await page.evaluate(({ w, h, kind, type, color }) => {
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const g = c.getContext('2d');
    if (kind === 'position') {
      const d = g.createImageData(w, h);
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) d.data.set([x & 255, y & 255, (x >> 8) | ((y >> 8) << 4), 255], i);
      g.putImageData(d, 0, 0);
    } else { g.fillStyle = color; g.fillRect(0, 0, w, h); }
    return c.toDataURL(type, 1);
  }, { w, h, kind, type, color });
  expect(url).toContain(type);
  return Buffer.from(url.split(',')[1], 'base64');
}
const positionColor = (x, y) => toHex([x & 255, y & 255, (x >> 8) | ((y >> 8) << 4)]);

test('見え方の変換が、別の実装で求めた200色の値と一致する', () => {
  for (const [hex, values] of Object.entries(expected.views)) {
    for (const [i, key] of ['p', 'd', 't', 'g'].entries()) {
      // T型は係数が5けたのため、四捨五入の境目で1だけずれることがある
      expect([hex, key, gap(simulateColor(key, parseHex(hex)), parseHex(values[i])) <= (key === 't' ? 1 : 0)]).toEqual([hex, key, true]);
    }
  }
  for (const key of ['p', 'd', 't', 'g']) for (const v of ['#000000', '#FFFFFF', '#808080']) expect([key, v, gap(simulateColor(key, parseHex(v)), parseHex(v)) <= 1]).toEqual([key, v, true]);
});

test('コントラスト比が別の実装と一致し、目安に届かない値を切り上げて見せない', () => {
  for (const [a, b, r] of expected.ratios) expect(ratio(a, b)).toBeCloseTo(r, 5);
  expect(ratio('#000', '#fff')).toBeCloseTo(21, 10);
  expect(ratio('#123456', '#123456')).toBe(1);
  expect(ratio('#123456', '#fedcba')).toBe(ratio('#fedcba', '#123456'));
  expect([ratioText(ratio('#777', '#fff')), ratioText(ratio('#767676', '#fff'))]).toEqual(['4.47', '4.54']);
  expect([ratioText(ratio('#959595', '#fff')), ratioText(ratio('#949494', '#fff'))]).toEqual(['2.99', '3.03']);
  expect([ratioText(4.4999999), ratioText(4.5), ratioText(2.9999), ratioText(21)]).toEqual(['4.49', '4.50', '2.99', '21.00']);
  expect([parseHex('＃１ｂ1F24'), parseHex('abc'), parseHex('#12'), parseHex('red')]).toEqual([[27, 31, 36], [170, 187, 204], null, null]);
});

test('画像を展開する前に、形式と大きさを調べて止める', async () => {
  const png = (w, h) => { const b = Buffer.alloc(33); b.write('\x89PNG\r\n\x1a\n', 0, 'latin1'); b.writeUInt32BE(13, 8); b.write('IHDR', 12); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
  const look = (...parts) => inspect(new Blob(parts)).catch((e) => e.message);
  expect(await look(png(1200, 800))).toEqual({ type: 'image/png', width: 1200, height: 800 });
  expect(await look(png(100_000, 100_000))).toContain('大きすぎます');
  expect(await look(png(LIMITS.side + 1, 10))).toContain('大きすぎます');
  expect(await look(png(0, 10))).toContain('壊れている');
  expect(await look(new Uint8Array(LIMITS.bytes + 1))).toContain('大きすぎます');
  expect(await look('')).toContain('空');
  for (const text of ['<svg xmlns="http://www.w3.org/2000/svg"/>', '<!doctype html><script>1</script>', 'GIF89a', 'BM']) expect(await look(text)).toContain('PNG・JPEG・WebP の画像ではありません');
  // 大きさの情報まで届かない JPEG と、長さの書き方が壊れた JPEG
  for (const b of [[0xff, 0xd8, 0xff], [0xff, 0xd8, 0xff, 0xe0, 0, 0, 1, 1, 1, 1, 1, 1], [0xff, 0xd8, 0xff, 0xda, 0, 8, 1, 1, 1, 1, 1, 1]]) expect(await look(new Uint8Array(b))).toContain('読み取れません');
});

for (const scale of [1, 1.25, 2]) {
  test.describe(`画面の倍率 ${scale}`, () => {
    test.use({ deviceScaleFactor: scale });
    test('どの拡大率でも、クリックした所に見えている元の画素を取る', async ({ app: page }) => {
      await upload(page, 'position.png', await make(page, { w: 1500, h: 1100 }));
      await opened(page, 'position.png');
      const spots = [[3, 3], [190, 149], [333, 288]];
      for (const step of ['全体', '等倍', '800']) {
        if (step === '全体') await page.click('#fit');
        else if (step === '等倍') { await page.click('#actual'); await pane(page).focus(); for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight'); } else while (await page.locator('#zoom').textContent() !== `${step}%`) { await page.click('#in'); await page.waitForTimeout(40); }
        await page.waitForTimeout(60);
        for (const [cx, cy] of spots) {
          await field(page, 'A', '色（HEX）').fill('#000000'); // 印を消してから、画面に見えている色を読む
          await page.check('[name="next"][value="a"]');
          await page.waitForTimeout(40);
          const box = await pane(page).boundingBox();
          // 枠線1pxの内側。クリック位置が乗っている画面の画素を読む
          const seen = await pane(page).locator('canvas').evaluate((c, [x, y]) => [...c.getContext('2d').getImageData(Math.floor((x * c.width) / c.clientWidth), Math.floor((y * c.height) / c.clientHeight), 1, 1).data.slice(0, 3)], [cx + 0.5, cy + 0.5]);
          await page.mouse.click(box.x + 1 + cx + 0.5, box.y + 1 + cy + 0.5);
          const hex = await field(page, 'A', '色（HEX）').inputValue();
          const at = [await field(page, 'A', '横の位置').inputValue(), await field(page, 'A', '縦の位置').inputValue()].map(Number);
          expect(hex).toBe(positionColor(...at));
          // 縮小中は複数の画素が混ざって見えるので、等倍以上のときだけ見えている色と照合する
          if (step !== '全体') expect([step, cx, cy, toHex(seen)]).toEqual([step, cx, cy, hex]);
        }
      }
    });
  });
}

test('PNG・JPEG・WebP を開き、向きの情報が付いた写真は正しい向きで扱う', async ({ app: page }) => {
  for (const type of ['image/png', 'image/jpeg', 'image/webp']) {
    await upload(page, `色.${type.slice(6)}`, await make(page, { w: 64, h: 40, kind: 'flat', type, color: '#3264C8' }));
    await opened(page, '64×40');
    await pane(page).click();
    expect([type, gap(parseHex(await field(page, 'A', '色（HEX）').inputValue()), [50, 100, 200]) <= 3]).toEqual([type, true]);
  }
  // 90度回して表示する指定（Exif の Orientation=6）を JPEG に差し込む
  const jpg = await make(page, { w: 64, h: 40, kind: 'flat', type: 'image/jpeg' });
  const exif = Buffer.from('ffe10022457869660000' + '4d4d002a00000008' + '0001' + '011200030000000100060000' + '00000000', 'hex');
  await upload(page, '縦.jpg', Buffer.concat([jpg.subarray(0, 2), exif, jpg.subarray(2)]));
  await opened(page, '40×64');
});

test('透明な部分は、指定した背景に重ねた色で計算する', async ({ app: page }) => {
  await upload(page, '透明.png', await make(page, { w: 20, h: 20, kind: 'flat', color: 'rgba(200, 40, 80, 0.5)' }));
  await opened(page, '透明.png');
  const over = (bg) => [200, 40, 80].map((v, i) => Math.round(v * (128 / 255) + bg[i] * (127 / 255)));
  await field(page, 'A', '横の位置').fill('5');
  await field(page, 'A', '横の位置').press('Enter');
  expect(gap(parseHex(await field(page, 'A', '色（HEX）').inputValue()), over([255, 255, 255]))).toBeLessThanOrEqual(1);
  await page.fill('#matte', '#104020');
  expect(gap(parseHex(await field(page, 'A', '色（HEX）').inputValue()), over([16, 64, 32]))).toBeLessThanOrEqual(1);
});

test('読み込みの失敗や、途中での選び直しで、前の画像の結果が残らない', async ({ app: page }) => {
  await pane(page).click({ position: { x: 60, y: 60 } });
  await expect(page.locator('[data-point="a"]')).toContainText('画像の色');
  const good = await make(page, { w: 300, h: 200 });
  for (const [name, buffer, message] of [['途中で切れた.png', good.subarray(0, 60), '開けません'], ['中身はSVG.png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'PNG・JPEG・WebP の画像ではありません']]) {
    await upload(page, name, buffer);
    await expect(page.locator('#error')).toContainText(message);
    await expect(page.locator('#status')).toHaveText('画像は開いていません。');
    await expect(page.locator('[data-point="a"]')).toContainText('直接指定');
    await expect(page.locator('.mark:visible')).toHaveCount(0);
    await expect(page.locator('#actual')).toBeDisabled();
    expect(await pane(page).locator('canvas').evaluate((c) => c.width)).toBe(1);
  }
  // 遅い見本を開いている間に別の画像を選ぶ。あとから届いた見本で上書きしない
  let release;
  const held = new Promise((r) => { release = r; });
  await page.route('**/samples/after.png', async (route) => { await held; await route.continue(); });
  await page.selectOption('#sample', 'after.png');
  await page.click('#open-sample');
  await expect(page.locator('#status')).toContainText('読み込んでいます');
  await upload(page, '後から選んだ.png', good);
  await opened(page, '後から選んだ.png');
  const late = page.waitForResponse('**/samples/after.png');
  release();
  await (await late).finished();
  await page.waitForTimeout(300);
  await expect(page.locator('#status')).toContainText('後から選んだ.png（300×200画素）');
});

test('大きな画像を続けて選んでも1枚ずつ展開し、最後に選んだ画像だけを開く', async ({ app: page }) => {
  // 展開が終わる時期をテストから決められるようにし、始めた数と、解放し忘れを数える
  await page.evaluate(() => {
    const real = window.createImageBitmap.bind(window);
    window.t = { started: 0, made: [], finish: null };
    window.createImageBitmap = async (blob) => {
      window.t.started += 1;
      const how = await new Promise((resolve) => { window.t.finish = resolve; });
      window.t.finish = null;
      if (how === 'fail') throw new Error('展開の失敗');
      const bitmap = how === 'huge' ? { width: 9000, height: 9000, closed: false, close() { this.closed = true; } } : await real(blob);
      window.t.made.push(bitmap);
      return bitmap;
    };
  });
  const finish = async (how) => { await page.waitForFunction(() => window.t.finish); await page.evaluate((h) => window.t.finish(h), how); };
  const started = () => page.evaluate(() => window.t.started);
  const closed = () => page.evaluate(() => window.t.made.map((b) => b.closed ?? b.width === 0));
  const choose = async (n) => { await upload(page, `${n}枚目.png`, await make(page, { w: 100 + n, h: 50 })); await expect(page.locator('#status')).toContainText(`${n}枚目.png を読み込んで`); await page.waitForTimeout(100); };

  for (const n of [1, 2, 3]) await choose(n);
  expect(await started()).toBe(1); // 1枚目の展開が終わるまで、次を始めない
  await finish('ok');
  await page.waitForFunction(() => window.t.started === 2 && window.t.finish);
  expect(await closed()).toEqual([true]); // 古い画像は、次を展開する前に解放する
  await finish('ok');
  await opened(page, '3枚目.png（103×50画素）');
  expect([await started(), await closed()]).toEqual([2, [true, false]]); // 2枚目は展開しない

  // 展開中の画像が失敗しても、次の画像は開ける
  await choose(4);
  await choose(5);
  await finish('fail');
  await finish('ok');
  await opened(page, '5枚目.png');
  await expect(page.locator('#error')).toBeEmpty();

  // 申告された大きさと違い、展開した結果が上限を超えたら、解放して止める
  await choose(6);
  await finish('huge');
  await expect(page.locator('#error')).toContainText('大きすぎます（9,000×9,000画素）');
  await expect(page.locator('#actual')).toBeDisabled();
  expect((await closed()).at(-1)).toBe(true);
});

test('キーボードだけで2色を入れて読める。誤った入力では比を出さない', async ({ app: page }) => {
  await field(page, 'A', '色（HEX）').fill('777777');
  await expect(page.locator('#ratio')).toHaveText('コントラスト比 4.47 : 1');
  await expect(page.locator('#levels tbody tr')).toHaveText([/通常の文字4.5以上目安に届かない/, /大きな文字3以上目安以上/, /図形・部品3以上目安以上/]);
  await field(page, 'A', '色（HEX）').fill('#77');
  await expect(page.locator('#ratio')).not.toContainText('1');
  await expect(page.locator('#levels')).not.toContainText('目安以上');
  await expect(page.locator('#pairs, #preview').filter({ visible: true })).toHaveCount(0); // 前の色の見本を残さない
  await field(page, 'A', '色（HEX）').fill('#767676');
  await expect(page.locator('#pairs li')).toHaveCount(5);
  await expect(page.locator('#pairs i').first()).toBeVisible();
  await expect(page.locator('#pairs i').first()).toHaveCSS('background-color', 'rgb(118, 118, 118)');
  await expect(page.locator('#levels tbody tr').first()).toContainText('目安以上');
  // 画像の位置も数値で指定できる。表示位置は矢印キーと＋・−で変わる
  await field(page, 'B', '横の位置').fill('99999');
  await field(page, 'B', '横の位置').press('Enter');
  await expect(field(page, 'B', '横の位置')).toHaveValue('1199');
  await pane(page).focus();
  const zoom = await page.locator('#zoom').textContent();
  await page.keyboard.press('+');
  await expect(page.locator('#zoom')).not.toHaveText(zoom);
});

test('狭い画面で横にはみ出さず、1つだけを大きく表示できる', async ({ app: page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.selectOption('#mode', 'd');
  await expect(page.locator('figure:visible')).toHaveCount(1);
  await expect(page.locator('#small')).toBeVisible();
  await page.click('#actual');
  await expect(page.locator('#zoom')).toHaveText('100%');
  await expect(page.locator('#small')).toBeHidden();
});

test('HTTPSでない通常のHTTPでも、ファイル・貼り付け・ドロップで開ける', async ({ page, app, context }) => {
  // クリップボードに画像を置く（テストの準備。localhost でだけできる）
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await app.evaluate(async () => {
    const c = Object.assign(document.createElement('canvas'), { width: 33, height: 21 });
    c.getContext('2d').fillRect(0, 0, 33, 21);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': await new Promise((r) => { c.toBlob(r); }) })]);
  });
  const png = await make(app, { w: 50, h: 30 });
  const ip = Object.values(networkInterfaces()).flat().find((n) => n.family === 'IPv4' && !n.internal)?.address;
  expect(ip, 'localhost 以外のアドレス').toBeTruthy();
  await page.goto(`http://${ip}:4173/poc-lab/color-contrast/`);
  expect(await page.evaluate(() => window.isSecureContext)).toBe(false);
  await opened(page, '問題のある画面と図表');
  await upload(page, 'http.png', png);
  await opened(page, '50×30');
  await page.keyboard.press('Control+V');
  await opened(page, '33×21');
  const data = await page.evaluateHandle((b) => { const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(b)], 'drop.png')); return d; }, [...png]);
  await page.dispatchEvent('#drop', 'drop', { dataTransfer: data });
  await opened(page, 'drop.png');
});

test('P型・D型の画面全体が、Chromium の色覚エミュレーションの結果と合う', async ({ app: page }) => {
  await page.click('#actual');
  await page.waitForTimeout(100);
  const shot = async (key) => page.evaluate(async (b64) => {
    const i = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))]));
    const c = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }).getContext('2d');
    c.drawImage(i, 0, 0);
    return [...c.getImageData(2, 2, i.width - 4, i.height - 4).data];
  }, (await pane(page, key).screenshot()).toString('base64'));
  const cdp = await page.context().newCDPSession(page);
  for (const [key, type] of [['p', 'protanopia'], ['d', 'deuteranopia']]) {
    const ours = await shot(key);
    await cdp.send('Emulation.setEmulatedVisionDeficiency', { type });
    const theirs = await shot('o');
    await cdp.send('Emulation.setEmulatedVisionDeficiency', { type: 'none' });
    expect(theirs.length).toBe(ours.length);
    let worst = 0;
    for (let i = 0; i < ours.length; i++) worst = Math.max(worst, Math.abs(ours[i] - theirs[i]));
    expect([key, worst <= 2]).toEqual([key, true]); // 実測は1
  }
});
