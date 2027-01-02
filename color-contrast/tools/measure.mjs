// 大きな画像を開く時間、画面の描き直しにかかる時間、ブラウザのメモリを測る（Linux の Chromium）。npm run build のあとに実行する。
//   node scripts/serve.mjs 4173 &  node color-contrast/tools/measure.mjs [png|jpeg]
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const SIZES = [[1920, 1080, 'png'], [4000, 3000, 'jpeg'], [6000, 4000, 'jpeg'], [8000, 6000, 'jpeg'], [8000, 6000, 'png'], [1600, 30000, 'png']];
const dir = await mkdtemp(path.join(tmpdir(), 'cc-'));

/** 起動したブラウザとその子プロセスが使うメモリ（PSS、MB） */
async function memory(mark) {
  const rows = execFileSync('ps', ['-eo', 'pid=,ppid=,args='], { encoding: 'utf8', maxBuffer: 1e8 }).split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean);
  const ids = new Set(rows.filter((r) => r[3].includes(mark)).map((r) => r[1]));
  for (let n = 0; n !== ids.size;) { n = ids.size; for (const r of rows) if (ids.has(r[2])) ids.add(r[1]); }
  let sum = 0;
  for (const id of ids) sum += Number(/^Pss:\s+(\d+)/m.exec(await readFile(`/proc/${id}/smaps_rollup`, 'utf8').catch(() => ''))?.[1] ?? 0);
  return Math.round(sum / 1024);
}

for (const [w, h, type] of SIZES.filter((v) => !process.argv[2] || v[2] === process.argv[2])) {
  const mark = `--cc-measure=${w}x${h}${type}`;
  const browser = await chromium.launch({ args: [mark] });
  const maker = await browser.newPage();
  const file = path.join(dir, `${w}x${h}.${type}`);
  // JPEG は写真のように細かいむらを重ねる。PNG は画面の画像に近い、むらのない絵にする（むらがあるとファイルの上限を超える）
  const b64 = await maker.evaluate(async ([w, h, type]) => {
    const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, w, h); ['#3f7fc0', '#f6efe0', '#3c6b3f', '#b04030'].forEach((k, i) => grad.addColorStop(i / 3, k));
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    if (type === 'png') { g.fillStyle = '#222'; for (let y = 40; y < h; y += 28) for (let x = 20; x < w; x += 90) g.fillRect(x, y, 30 + ((x * y) % 50), 12); }
    const t = new OffscreenCanvas(512, 512), tg = t.getContext('2d'), d = tg.createImageData(512, 512);
    for (let i = 0; i < d.data.length; i += 4) { const v = Math.random() * 255; d.data.set([v, v, v, 24], i); }
    if (type === 'jpeg') { tg.putImageData(d, 0, 0); g.fillStyle = g.createPattern(t, 'repeat'); g.fillRect(0, 0, w, h); }
    const bytes = new Uint8Array(await (await c.convertToBlob({ type: `image/${type}`, quality: 0.85 })).arrayBuffer());
    let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(s);
  }, [w, h, type]);
  await writeFile(file, Buffer.from(b64, 'base64'));
  await maker.close();

  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
  await page.goto('http://localhost:4173/poc-lab/color-contrast/');
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('開きました'));
  const before = await memory(mark);
  await page.evaluate(() => { // 読み込みの始まりと終わり、画面が止まった最長の時間を記録する
    window.m = { longest: 0 };
    let last = performance.now();
    const tick = () => { const n = performance.now(); window.m.longest = Math.max(window.m.longest, n - last); last = n; requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    new MutationObserver(() => { const t = document.querySelector('#status').textContent; if (t.includes('読み込んで')) window.m.start = performance.now(); else if (t.includes('開きました')) requestAnimationFrame(() => setTimeout(() => { window.m.end = performance.now(); })); }).observe(document.querySelector('#status'), { childList: true });
  });
  await page.setInputFiles('#file', file);
  await page.waitForFunction(() => window.m.end, null, { timeout: 60_000 }).catch(() => {});
  const load = await page.evaluate(() => ({ time: Math.round(window.m.end - window.m.start), longest: Math.round(window.m.longest), text: document.querySelector('#status').textContent + document.querySelector('#error').textContent }));
  const loaded = await memory(mark);
  // 表示を動かしたときの、1回の描き直しの時間
  const draws = {};
  for (const [name, id] of [['全体', '#fit'], ['等倍', '#actual']]) {
    await page.click(id);
    draws[name] = await page.evaluate(async () => {
      const times = [], right = document.querySelector('[data-pan="1,0"]'), left = document.querySelector('[data-pan="-1,0"]');
      for (let i = 0; i < 10; i++) { const t = performance.now(); (i % 2 ? left : right).click(); await new Promise((r) => { requestAnimationFrame(() => setTimeout(r)); }); times.push(performance.now() - t); }
      return Math.round(times.sort((a, b) => a - b)[5]);
    });
  }
  // 続けて開き直しても、メモリが積み上がらないか
  for (let i = 0; i < 3; i++) { await page.evaluate(() => { window.m.end = 0; }); await page.setInputFiles('#file', file); await page.waitForFunction(() => window.m.end, null, { timeout: 60_000 }); }
  console.log(JSON.stringify({ size: `${w}x${h} ${type}`, fileMB: +(b64.length * 0.75 / 1048576).toFixed(1), loadMs: load.time, freezeMs: load.longest, drawMs: draws, memoryMB: { before, loaded, afterReopen: await memory(mark) }, text: load.text }));
  await browser.close();
}
await rm(dir, { recursive: true });
