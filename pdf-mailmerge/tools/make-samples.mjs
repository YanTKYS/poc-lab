// 架空の様式PDF・CSVを作り直す道具（公開しない）。様式は Chromium の「PDFに保存」で作る。
// 使い方: node pdf-mailmerge/tools/make-samples.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { FORM_ROWS, toCsv, toCp932 } from './data.mjs';

const at = (p) => fileURLToPath(new URL(p, import.meta.url));
const font = async (p) => `url(data:font/ttf;base64,${(await readFile(at(`../../node_modules/@expo-google-fonts/${p}.ttf`))).toString('base64')})`;
const css = `
@font-face { font-family: M; src: ${await font('biz-udmincho/400Regular/BIZUDMincho_400Regular')}; }
@font-face { font-family: G; src: ${await font('biz-udgothic/400Regular/BIZUDGothic_400Regular')}; }
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; font: 10.5pt/1.7 M; }
.p { position: relative; width: 210mm; height: 296mm; overflow: hidden; break-after: page; }
.p:last-child { break-after: auto; }
.p > * { position: absolute; margin: 0; }
h1 { font-size: 16pt; font-weight: normal; letter-spacing: .2em; text-align: center; left: 20mm; right: 20mm; }
table { border-collapse: collapse; left: 25mm; width: 160mm; }
th, td { border: .3mm solid #000; padding: 0 2mm; font-weight: normal; text-align: left; }
th { width: 40mm; background: #eee; }
.n { font: 8pt/1.5 G; color: #444; }
.sample { font: 9pt/1 G; color: #b00; right: 10mm; bottom: 6mm; }`;
const row = (name, mm) => `<tr style="height:${mm}mm"><th>${name}</th><td></td></tr>`;
const html = `<!doctype html><html lang="ja"><meta charset="utf-8"><title>架空の通知様式</title><style>${css}</style>
<div class="p">
  <p style="left:25mm;top:17mm">〒</p><p style="left:92mm;top:42mm">様</p>
  <p style="left:138mm;top:17mm">整理番号</p>
  <p style="left:138mm;top:48mm">見本県架空市長</p>
  <h1 style="top:82mm">架空給付金　支給決定通知書</h1>
  <p style="left:25mm;right:25mm;top:100mm">　申請のありました架空給付金について、次のとおり支給することに決定しましたので通知します。</p>
  <table style="top:118mm">${row('対象年度', 10)}${row('支給金額', 10)}${row('振込予定日', 10)}${row('備考', 26)}</table>
  <p class="n" style="left:25mm;right:25mm;top:184mm">この様式は検証用の架空のものです。実在の制度・団体・人物とは関係ありません。</p>
  <p class="sample">見本（架空）</p>
</div>
<div class="p">
  <h1 style="top:25mm">受取確認書</h1>
  <p style="left:25mm;right:25mm;top:45mm">　通知の内容を確認しました。</p>
  <table style="top:60mm">${row('整理番号', 10)}${row('住所', 18)}${row('氏名', 10)}${row('確認した日', 10)}</table>
  <p class="sample">見本（架空）</p>
</div></html>`;

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || undefined });
const page = await browser.newPage();
await page.setContent(html);
await page.evaluate(() => document.fonts.ready);
const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true, tagged: false });
await browser.close();
await writeFile(at('../samples/form.pdf'), pdf);
await writeFile(at('../samples/data-utf8.csv'), `\ufeff${toCsv(FORM_ROWS)}`);
await writeFile(at('../samples/data-cp932.csv'), toCp932(toCsv(FORM_ROWS)));
console.log(`form.pdf ${pdf.length} bytes`);
