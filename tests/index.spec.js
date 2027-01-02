// トップページ（PoCの一覧）：ビルドした公開物との過不足、検索と分類、JavaScriptなし、狭い画面を確かめる。
// 公開対象や件数をここに並べない。正しい一覧は、build.mjs が dist/ に置いたものから読み取る。
import { test, expect } from '@playwright/test';
import { readdir, readFile, stat } from 'node:fs/promises';

const DIST = new URL('../dist/', import.meta.url);
const top = await readFile(new URL('index.html', DIST), 'utf8');
/** 公開しているPoC：dist/ の直下にあるフォルダ。入口は、その中の index.html だけ */
const published = (await readdir(DIST, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name).sort();

const read = (page) => page.evaluate(() => [...document.querySelectorAll('main > section')].map((s) => ({
  heading: s.querySelector('h2')?.firstChild.textContent.trim(),
  items: [...s.querySelectorAll('.items > li')].map((li) => ({
    href: li.querySelector('h3 a')?.getAttribute('href'), title: li.querySelector('h3')?.textContent.trim(), text: li.querySelector('p')?.textContent.trim(),
    state: li.querySelector('.state strong')?.textContent.trim(), links: li.querySelectorAll('a').length,
  })),
})));
const visible = (page) => page.locator('.items > li:visible');
const choose = (page, name) => page.locator('#groups label').filter({ hasText: name }).locator('input').check();
/** 表示中の件数・見出し・選択肢の数字が、実際に見えている数と合う */
async function consistent(page) {
  const n = await visible(page).count();
  const all = await page.locator('.items > li').count();
  await expect(page.locator('#shown')).toHaveText(n === all ? `全${all}件を表示` : `${all}件中 ${n}件を表示`);
  for (const s of await page.locator('main > section:visible').all()) await expect(s.locator('h2 .count')).toHaveText(`${await s.locator('li:visible').count()}件`);
  const counts = (await page.locator('#groups .count').allTextContents()).map(Number);
  expect(counts[0]).toBe(counts.slice(1).reduce((a, b) => a + b, 0));
  await expect(page.locator('#none')).toBeVisible({ visible: n === 0 });
  return n;
}

test('公開しているPoCが、漏れも重複もなく、どれか1つの分類に載っている', async ({ page, request }) => {
  await page.goto('./');
  const groups = await read(page);
  const items = groups.flatMap((g) => g.items);
  expect(items.map((i) => i.href).sort()).toEqual(published.map((name) => `${name}/`)); // 相対パスで、入口のフォルダを指す
  expect(await page.locator('.items > li').count()).toBe(items.length); // 分類の外に置いた項目がない
  for (const g of groups) { expect(g.heading).toBeTruthy(); expect(g.items.length, g.heading).toBeGreaterThan(0); }
  expect(new Set(groups.map((g) => g.heading)).size).toBe(groups.length);
  expect(new Set(items.map((i) => i.title)).size).toBe(items.length);
  for (const i of items) {
    for (const key of ['title', 'text', 'state']) expect(i[key], `${i.href} の ${key}`).toBeTruthy();
    expect(i.links, i.href).toBe(1);
    expect((await stat(new URL(`${i.href}index.html`, DIST))).isFile()).toBe(true);
    expect([i.href, (await request.get(i.href)).status()]).toEqual([i.href, 200]);
  }
});

test('名前・用途・キーワードで探し、分類と組み合わせ、解除できる', async ({ page }) => {
  const problems = [];
  page.on('request', (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith('http://localhost:4173/poc-lab/')) problems.push(r.url()); });
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto('./');
  const all = await consistent(page);
  expect(all).toBe(published.length);
  await expect(page.locator('#total')).toContainText(`${all}件`);
  await expect(page.locator('#reset')).toBeHidden();

  // 書き方の揺れ：前後の空白、大文字と小文字、全角と半角
  const q = page.locator('#q');
  for (const same of [['OCR', ' ocr ', 'ＯＣＲ'], ['PDF', 'pdf', '　ｐｄｆ　'], ['スキャン', 'ｽｷｬﾝ']]) {
    const results = [];
    for (const text of same) { await q.fill(text); expect(await consistent(page)).toBeGreaterThan(0); results.push((await visible(page).locator('h3').allTextContents()).join()); }
    expect(new Set(results).size, same[0]).toBe(1);
  }
  for (const [text, href] of [['文字認識', 'offline-ocr/'], ['色覚', 'color-contrast/'], ['座席表', 'office-layout/']]) {
    await q.fill(text);
    await expect(visible(page).locator(`a[href="${href}"]`)).toHaveCount(1);
  }

  // 空白で区切ると、すべてを含むものだけになる。分類を選ぶと、さらに絞られる
  await q.fill('pdf');
  const pdf = await consistent(page);
  await q.fill('pdf csv');
  expect(await consistent(page)).toBeLessThan(pdf);
  await q.fill('excel');
  const excel = await consistent(page);
  const names = (await read(page)).map((g) => g.heading);
  let sum = 0;
  for (const name of names) {
    await choose(page, name);
    const n = await consistent(page);
    await expect(page.locator('main > section:visible')).toHaveCount(n ? 1 : 0);
    sum += n;
  }
  expect(sum).toBe(excel);

  await q.fill('どこにもない言葉');
  expect(await consistent(page)).toBe(0);
  await page.click('#reset');
  expect(await consistent(page)).toBe(all);
  await expect(q).toBeFocused();
  await expect(page.locator('#groups input').first()).toBeChecked();
  expect(problems).toEqual([]);
});

test('キーボードだけで、探して開ける', async ({ page }) => {
  await page.goto('./');
  await page.locator('#q').focus();
  await page.keyboard.type('学区');
  await page.keyboard.press('Tab');
  await expect(page.locator('#groups input').first()).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#groups input').nth(1)).toBeChecked();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Tab');
  await expect(page.locator('#reset')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('a[href="offline-gis/"]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/poc-lab\/offline-gis\/$/);
});

test('項目と分類が増えても、一覧に足すだけで件数・分類・検索が動く', async ({ page }) => {
  const item = (i) => `<li data-words="架空のことば${i}"><h3><a href="fiction-${i}/">架空の道具${i}</a></h3><p>説明${i}</p><p class="state"><strong>未確認</strong>補足</p></li>`;
  const section = (name, from, to) => `<section><h2>${name}</h2><ul class="items">${Array.from({ length: to - from }, (_, i) => item(from + i)).join('')}</ul></section>`;
  await page.route('**/poc-lab/', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: top.replace('</section>\n  </main>', `</section>${section('架空の分類 あ', 100, 120)}${section('架空の分類 い', 120, 133)}</main>`) }));
  await page.goto('./');
  expect(await consistent(page)).toBe(published.length + 33);
  await choose(page, '架空の分類 い');
  expect(await consistent(page)).toBe(13);
  await page.fill('#q', '架空のことば125');
  expect(await consistent(page)).toBe(1);
  await choose(page, '架空の分類 あ');
  expect(await consistent(page)).toBe(0);
});

test.describe('JavaScriptなし', () => {
  test.use({ javaScriptEnabled: false });
  test('すべてのPoCを開け、動かない検索欄は出さない', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('.items a:visible')).toHaveCount(published.length);
    await expect(page.locator('#finder')).toBeHidden();
    await page.locator('.items a').first().click();
    await expect(page).toHaveURL(new RegExp(`/poc-lab/(${published.join('|')})/$`));
  });
});

test('幅に合わせて1〜3列に並び、狭い画面で横にはみ出さない', async ({ page }) => {
  for (const [width, columns] of [[1400, 3], [800, 2], [375, 1], [320, 1]]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('./');
    expect([width, await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)]).toEqual([width, 0]);
    expect([width, await page.locator('.items').first().evaluate((ul) => getComputedStyle(ul).gridTemplateColumns.split(' ').length)]).toEqual([width, columns]);
  }
});
