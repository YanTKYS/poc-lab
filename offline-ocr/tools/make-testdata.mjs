// 架空の文書を描き、スキャン風に劣化させて test-data/ に置く。IPA明朝・IPAゴシック・Noto Sans CJK JP が要る。
//   node offline-ocr/tools/make-testdata.mjs [Chromiumのパス]
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { CASES, DOCUMENTS, html, truth, VARIANTS } from './documents.mjs';

const out = fileURLToPath(new URL('../test-data/', import.meta.url));
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.argv[2] });
const SCALE = 600 / 96; // 600dpi で描いてから縮める
const page = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: SCALE });
const lab = await browser.newPage();

/** 描いた画像を、条件に合わせて劣化させる。乱数は種を固定する */
const degrade = (png, v, seed) => lab.evaluate(async ([b64, o, s0]) => {
  const img = new Image();
  img.src = `data:image/png;base64,${b64}`;
  await img.decode();
  let s = s0;
  const rnd = () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const [w, h] = [Math.round((210 / 25.4) * o.dpi), Math.round((297 / 25.4) * o.dpi)];
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  g.imageSmoothingQuality = 'high';
  g.translate(w / 2, h / 2);
  g.rotate(((o.skew ?? 0) * Math.PI) / 180);
  g.filter = `blur(${o.dpi / 300 * 0.7}px)`; // 読み取りのにじみ
  g.drawImage(img, -w / 2, -h / 2, w, h);
  const d = g.getImageData(0, 0, w, h);
  for (let i = 0; i < d.data.length; i += 4) {
    const x = (i / 4) % w; const y = Math.floor(i / 4 / w);
    let v = d.data[i];
    if (o.fade) v = 236 - (255 - v) * 0.5 - 18 * Math.sin((x / w) * 3) * Math.cos((y / h) * 4);
    v += (rnd() + rnd() - 1) * (o.fade ? 34 : 16);
    if (o.fax) { v = v < 150 ? 0 : 255; if (rnd() < 0.0012) v = 255 - v; }
    d.data[i] = d.data[i + 1] = d.data[i + 2] = Math.max(0, Math.min(255, v));
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.putImageData(d, 0, 0);
  const blob = await c.convertToBlob(o.fax ? { type: 'image/png' } : { type: 'image/jpeg', quality: 0.72 });
  const u = new Uint8Array(await blob.arrayBuffer());
  let t = '';
  for (let i = 0; i < u.length; i += 0x8000) t += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(t);
}, [png.toString('base64'), v, seed]);

const images = {};
for (const id of Object.keys(DOCUMENTS)) {
  await page.setContent(html(id));
  await page.evaluate(() => document.fonts.ready);
  images[id] = await page.screenshot();
  await writeFile(`${out}${id}.txt`, `${truth(id)}\n`);
}
const files = {};
for (const [i, c] of CASES.entries()) {
  const b = Buffer.from(await degrade(images[c.doc], VARIANTS[c.variant], 1000 + i), 'base64');
  files[c.id] = b;
  await writeFile(`${out}${c.id}.${VARIANTS[c.variant].fax ? 'png' : 'jpg'}`, b);
}
// PDF：スキャンだけの4ページと、文字のあるページ・スキャンのページが混ざるもの
const pdf = async (name, pages) => {
  await page.setContent(`<style>@page{size:A4;margin:0}body{margin:0}section{height:297mm;overflow:hidden;break-after:page}section:last-child{break-after:auto}img{display:block;width:210mm;height:297mm}</style>${pages.map((x) => `<section>${x}</section>`).join('')}`);
  await page.evaluate(() => Promise.all([...document.images].map((m) => m.decode())));
  await writeFile(`${out}${name}.pdf`, await page.pdf({ preferCSSPageSize: true, printBackground: true }));
};
const scan = (id) => `<img src="data:image/jpeg;base64,${files[id].toString('base64')}">`;
await pdf('scan-4pages', ['notice-200dpi', 'form-200dpi', 'vertical-200dpi', 'numbers-200dpi'].map(scan));
await pdf('mixed', [`<div style="padding:25mm;font:14pt/2 IPAGothic">このページには、もともと文字が入っています（架空）。<br>会議資料の表紙　令和８年度　第２回</div>`, scan('columns-200dpi'), `<div style="padding:20mm;font:12pt/2 IPAMincho">図１　文字とスキャン画像が混ざるページ（架空）<div style="height:150mm;overflow:hidden">${scan('notice-200dpi')}</div></div>`]);
await browser.close();
