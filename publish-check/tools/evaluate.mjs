// 実際のブラウザ（Chromium）で検査し、期待する項目と比べて、検出・見落とし・誤検知・時間を出す。
// ブラウザの場所を変えるときは環境変数 CHROMIUM_PATH。使い方：npm run build の後に npm run serve を動かし、別の端末で
//   node publish-check/tools/evaluate.mjs              架空の試験ファイル
//   node publish-check/tools/evaluate.mjs --dir フォルダ  手元のファイル（期待値なし。項目ごとの件数だけを出す）
import { chromium } from '@playwright/test';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { ITEMS } from '../src/items.js';

const base = path.resolve(import.meta.dirname, '..');
const dir = process.argv.includes('--dir') ? path.resolve(process.argv[process.argv.indexOf('--dir') + 1]) : null;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
const outside = [];
const url = 'http://localhost:4173/poc-lab/publish-check/';
/** 画面を4つ開き、並べて検査する。--one を付けると1つだけ（時間を測るとき） */
const pages = await Promise.all(Array.from({ length: process.argv.includes('--one') ? 1 : 4 }, () => browser.newPage()));
for (const page of pages) {
  page.on('request', (r) => { if (!r.url().startsWith(url)) outside.push(r.url()); });
  page.on('pageerror', (e) => { console.log('画面のエラー', e.message); process.exit(1); });
  page.on('console', (m) => { if (m.type() === 'error') console.log('画面のエラー', m.text()); });
  await page.goto(url);
}

async function check(files) {
  const queue = files.map((f, i) => [f, i]);
  const out = [];
  await Promise.all(pages.map(async (page) => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      await page.setInputFiles('#file', next[0]);
      await page.waitForFunction(() => document.querySelectorAll('#results > details').length === 1 && document.getElementById('run').hidden, null, { timeout: 120_000, polling: 20 });
      out[next[1]] = await page.$eval('#results > details', (d) => ({ name: d.dataset.file, ...JSON.parse(d.dataset.result), text: d.innerText }));
    }
  }));
  return out;
}

if (dir) {
  const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile() && /\.(xls[xm]|doc[xm]|ppt[xm]|pdf|jpe?g|png)$/i.test(f.name)).map((f) => path.join(f.parentPath, f.name));
  const count = {};
  const add = (k, f) => { (count[k] ??= []).push(f); };
  for (const r of await check(files)) {
      if (r.error) add(`検査できず ${r.error}`, r.name);
      if (r.gaps) add('一部検査できず', r.name);
      if (!r.error && !r.gaps && !r.items.some((k) => ITEMS[k].level === 'check')) add('要確認なし', r.name);
      for (const k of r.items) add(k, r.name);
      if (r.ms > 10000) add('10秒以上', `${r.name} ${r.ms}`);
      if (process.argv.includes('--verbose')) console.log(`\n=== ${r.name}\n${r.text}`);
  }
  console.log(`${files.length}件`);
  for (const [k, v] of Object.entries(count)) console.log(`${k}: ${v.length}件  ${v.slice(0, 8).join(' ')}`);
} else {
  const expected = JSON.parse(await readFile(path.join(base, 'test-data/expected.json'), 'utf8'));
  const has = new Set(await readdir(path.join(base, 'samples')));
  const got = await check(Object.keys(expected).map((n) => path.join(base, has.has(n) ? 'samples' : 'test-data', n)));
  let [hit, miss, extra, clean, wrong, state, known] = [0, 0, 0, 0, 0, 0, 0];
  for (const r of got) {
    const e = expected[r.name];
    const found = r.items.filter((k) => ITEMS[k].level === 'check');
    const lost = e.items.filter((k) => !found.includes(k));
    const more = found.filter((k) => !e.items.includes(k));
    hit += e.items.length - lost.length;
    miss += lost.length;
    extra += more.length;
    known += e.miss?.length ?? 0;
    if (!e.items.length && !e.error && !e.gap) { clean += 1; if (more.length) wrong += 1; }
    const ok = (r.error ?? '') === (e.error ?? '') && !!r.gaps === !!e.gap;
    if (!ok) state += 1;
    console.log(`${lost.length || more.length || !ok ? '×' : '○'} ${r.name} ${r.ms}ms${r.error ? ` 検査できず(${r.error})` : ''}${r.gaps ? ' 一部検査できず' : ''} ${found.join(' ')}${lost.length ? ` 【見落とし ${lost}】` : ''}${more.length ? ` 【余分 ${more}】` : ''}${ok ? '' : ` 【状態が違う 期待:${e.error ?? (e.gap ? '一部' : '通常')}】`}`);
  }
  console.log(`\n仕込んだ項目 ${hit + miss}件のうち検出 ${hit}件、見落とし ${miss}件（ほかに、対象外と分かっている仕込み ${known}件）\n余分な検出 ${extra}件、正常例 ${clean}件のうち要確認になったもの ${wrong}件、状態の不一致 ${state}件`);
}
console.log(`外部への通信 ${outside.length}件`);
await browser.close();
