// 公開する画面をそのまま操作し、正解との一致・時間・ピークメモリーを測る（Linux のみ。/proc を読む）。
// 使い方：DUCKDB=1 npm run build の後、npm run serve を別に動かし、node duckdb-csv/tools/measure.mjs 方式 行数 [回数] [xlsx]
import { chromium } from '@playwright/test';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { parse } from '../src/text.js';
import { cp932, csv, make } from './data.mjs';

const [engine = 'duck', size = '10000', times = '1', format = 'csv'] = process.argv.slice(2);
const CODE = { 一致: 1, 値が違う: 2, 複数対応: 3, Aだけ: 4, Bだけ: 5, Aのキーが空欄: 6, Bのキーが空欄: 7 };
const URL_ = process.env.APP_URL ?? 'http://localhost:4173/poc-lab/duckdb-csv/';
const dir = await mkdtemp(path.join(tmpdir(), 'duckdb-csv-'));
const d = make(Number(size));

function xlsx(head, rows) {
  const esc = (v) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const name = (i) => String.fromCharCode(65 + i);
  const body = [head, ...rows].map((r, y) => `<row r="${y + 1}">${r.map((v, x) => (v ? `<c r="${name(x)}${y + 1}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>` : '')).join('')}</row>`).join('');
  return zipSync({
    'xl/workbook.xml': strToU8('<workbook xmlns:r="r"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet><sheetData>${body}</sheetData></worksheet>`),
  }, { level: 6 });
}
const files = format === 'xlsx'
  ? { A: ['a.xlsx', xlsx(d.headA, d.a)], B: ['b.xlsx', xlsx(d.headB, d.b)] }
  : { A: ['a.csv', cp932(csv(d.headA, d.a))], B: ['b.csv', Buffer.from(csv(d.headB, d.b))] };
for (const [name, data] of Object.values(files)) await writeFile(path.join(dir, name), data);

/** ブラウザの表示用プロセスのうち、最も大きいもののピーク */
async function peak() {
  let max = 0;
  for (const p of (await readdir('/proc')).filter((n) => /^\d+$/.test(n))) {
    try {
      if (!(await readFile(`/proc/${p}/cmdline`, 'utf8')).includes('--type=renderer')) continue;
      max = Math.max(max, Number(/VmHWM:\s+(\d+)/.exec(await readFile(`/proc/${p}/status`, 'utf8'))[1]));
    } catch { /* 終わったプロセス */ }
  }
  return Math.round(max / 1024);
}

const out = [];
try {
  for (let i = 0; i < Number(times); i++) {
    const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
    const page = await browser.newPage({ locale: 'ja-JP' });
    page.on('dialog', (x) => x.accept());
    let bytes = 0;
    page.context().on('response', async (r) => { bytes += Number((await r.allHeaders())['content-length'] ?? (await r.body().catch(() => '')).length); });
    await page.goto(URL_);
    if (engine === 'duck') await page.selectOption('#engine', engine);
    const settled = async () => { // 「停止する」が隠れるまで待ち、画面の経過秒を読む
      await page.locator('#stop').waitFor({ state: 'hidden', timeout: 300_000 });
      const t = await page.locator('#status').innerText();
      if (await page.locator('#status.error').count()) throw new Error(t);
      return Number(/（([\d.]+)秒）$/.exec(t)[1]);
    };
    const r = { engine, format, rows: Number(size), MB: Object.values(files).map(([, b]) => +(b.length / 1e6).toFixed(1)).join('+') };
    try {
      await page.setInputFiles('#fileA', path.join(dir, files.A[0]));
      r.A読込_初回準備込み = await settled();
      await page.setInputFiles('#fileB', path.join(dir, files.B[0]));
      r.B読込 = await settled();
      await page.setInputFiles('#fileA', path.join(dir, files.A[0]));
      r.A読込 = await settled();
      for (const s of 'AB') await page.locator(`[data-slot="${s}"]`).getByLabel('金額の扱い').selectOption('number');
      await page.click('[data-add="same"]');
      await page.locator('[data-pairs="compare"] button', { hasText: '外す' }).last().click();
      await page.click('#run');
      r.突合 = await settled();
      const wait = page.waitForEvent('download', { timeout: 300_000 });
      await page.click('#save');
      const saved = await (await wait).path();
      r.CSV作成 = await settled();
      // 正解と全行を照合し、元の値が変わっていないことも全セルで確かめる
      const got = parse((await readFile(saved, 'utf8')).slice(1), ',').slice(1);
      const keys = got.map((x) => [CODE[x[0]], x[4], x[13]].join('|')).sort();
      const same = (x, y) => x.length === y.length && x.every((v, k) => v === y[k]);
      r.正解と一致 = same(keys, d.truth) && got.every((x) => (!x[4] || same(x.slice(5, 13), d.a[x[4] - 2])) && (!x[13] || same(x.slice(14), d.b[x[13] - 2])));
      r.結果 = got.length;
      await page.click('[value="aggregate"]');
      await page.locator('[data-checks="by"]').getByLabel('区分コード').check();
      await page.locator('[data-checks="sums"]').getByLabel('金額').check();
      await page.click('#run');
      r.集計 = await settled();
      r.ピークMB = await peak();
      // 計算中に止め、画面が戻るまでの時間と、読み直しを含む再実行の時間
      await page.click('[value="match"]');
      const t = await page.evaluate(async () => {
        document.querySelector('#run').click();
        await new Promise((f) => { setTimeout(f, 300); });
        if (document.querySelector('#stop').hidden) return null; // 300ミリ秒で終わっていた
        const from = performance.now();
        document.querySelector('#stop').click();
        while (!document.querySelector('#stop').hidden) await new Promise((f) => { setTimeout(f, 1); });
        return Math.round(performance.now() - from);
      });
      r.停止ms = t;
      if (t !== null) { await page.click('#run'); r.停止後の再実行 = await settled(); }
      r.転送MB = +(bytes / 1e6).toFixed(1);
    } catch (e) { r.失敗 = e.message.split('\n')[0]; r.ピークMB = await peak(); }
    out.push(r);
    console.log(JSON.stringify(r));
    await browser.close();
  }
} finally { await rm(dir, { recursive: true }); }
if (out.length > 1 && !out.some((r) => r.失敗)) {
  const mid = (k) => out.map((r) => r[k]).sort((x, y) => x - y)[Math.floor(out.length / 2)];
  console.log(`中央値 ${JSON.stringify(Object.fromEntries(Object.entries(out[0]).filter(([, v]) => typeof v === 'number').map(([k]) => [k, mid(k)])))}`);
}
