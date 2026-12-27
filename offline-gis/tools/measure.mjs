// 速さ・容量の測定と、比較候補（Turf.js・shpjs）との答え合わせ。測定用のデータはその場で作る（架空）。
//   npm run build
//   npm i --no-save @turf/turf@7.5.1 shpjs@6.2.0            # 比較（compare）をするときだけ
//   python offline-gis/tools/make-data.py --pad 100 /tmp/big.bin   # 地図の測定（map）をするときだけ
//   node offline-gis/tools/measure.mjs judge ／ compare ／ map /tmp/big.bin
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { strToU8, unzipSync } from 'fflate';
import proj4 from 'proj4';
import { judge, prepare } from '../src/judge.js';
import { open, toPoints, toZones } from '../src/layer.js';
import { serve } from './server.mjs';

globalThis.proj4 = proj4;
const LL = { datum: 'JGD2011', zone: 0 };
let seed = 1;
const random = () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };

/** 波打った境界を共有する区域（横20×縦n）。1区域あたり約 4×m 頂点 */
function zonesFile(rows, m) {
  const [w, h] = [0.004, 0.003];
  const X = (i, j, t) => [141.15 + (i + 0.06 * Math.sin((j + t) * 40) + 0.03 * Math.sin((j + t) * 170)) * w, 35.98 + (j + t) * h];
  const Y = (i, j, t) => [X(i, j, 0)[0] * (1 - t) + X(i + 1, j, 0)[0] * t, 35.98 + (j + 0.06 * Math.sin(t * Math.PI) * Math.sin((i + t) * 40)) * h];
  const T = Array.from({ length: m }, (_, k) => k / m);
  const features = [];
  for (let j = 0; j < rows; j++) for (let i = 0; i < 20; i++) {
    const ring = [...T.map((t) => Y(i, j, t)), ...T.map((t) => X(i + 1, j, t)), ...T.map((t) => Y(i, j + 1, 1 - t)), ...T.map((t) => X(i, j + 1, -t))].map((p) => p.map((v) => +v.toFixed(8)));
    ring.push(ring[0]);
    features.push({ type: 'Feature', properties: { 名称: `区域${j * 20 + i + 1}` }, geometry: { type: 'Polygon', coordinates: [ring] } });
  }
  return strToU8(JSON.stringify({ type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'EPSG:6668' } }, features }));
}
const pointsFile = (n, rows) => strToU8(`番号,名称,種別,緯度,経度\n${Array.from({ length: n }, (_, i) => `${String(i + 1).padStart(6, '0')},架空施設${i + 1},集会所,${(35.98 + random() * 0.003 * rows).toFixed(8)},${(141.15 + random() * 0.08).toFixed(8)}`).join('\n')}\n`);

async function browser(options, work) {
  const site = await serve(options);
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM });
  const page = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  try {
    await page.goto(`http://127.0.0.1:${site.port}${site.base}`);
    await page.waitForFunction(() => document.body.dataset.ready === 'true');
    return await work(page, site, b);
  } finally { await b.close(); await site.close(); }
}
const settled = (page) => page.evaluate(() => new Promise((ok) => { const m = globalThis.poc.map, f = () => (m.loaded() && m.areTilesLoaded() && !m.isMoving() ? ok() : setTimeout(f, 10)); f(); }));

async function judgeInBrowser() {
  for (const [rows, m, counts] of [[2, 25, [1000, 5000, 10000, 50000]], [15, 250, [1000, 5000, 10000, 50000]]]) {
    const zones = zonesFile(rows, m);
    await browser({}, async (page) => {
      const say = (t) => page.waitForFunction((x) => document.getElementById('message').textContent.includes(x), t, { timeout: 60_000 });
      let t = performance.now();
      await page.setInputFiles('#zones-file', { name: 'z.geojson', mimeType: 'text/plain', buffer: Buffer.from(zones) });
      await say('重ねました'); await settled(page);
      console.log(`区域 ${rows * 20}件・1件あたり${m * 4}頂点（${(zones.length / 1e6).toFixed(1)}MB）：開いて表示まで ${((performance.now() - t) / 1000).toFixed(1)}秒`);
      for (const n of counts) {
        const file = pointsFile(n, rows);
        t = performance.now();
        await page.setInputFiles('#points-file', { name: 'p.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
        await say('列を確かめて');
        await page.selectOption('#points-datum', 'JGD2011');
        await page.click('#points-form button');
        await say('重ねました'); await settled(page);
        const open = performance.now() - t, ms = [];
        for (let k = 0; k < 5; k++) { await page.click('#judge'); await say('件を判定しました'); ms.push(+(await page.evaluate(() => document.body.dataset.judged))); }
        console.log(`  地点 ${n}件（${(file.length / 1e6).toFixed(1)}MB）：開いて表示まで ${(open / 1000).toFixed(1)}秒、判定 ${ms.sort((a, b) => a - b)[2]}ミリ秒（5回の中央値）`);
      }
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('HeapProfiler.collectGarbage');
      console.log(`  画面側のJavaScriptのメモリー ${((await cdp.send('Runtime.getHeapUsage')).usedSize / 1e6).toFixed(0)}MB`);
    });
  }
}

async function compare() {
  const turf = await import('@turf/turf');
  const rows = 15, src = open([{ name: 'z.geojson', bytes: zonesFile(rows, 250) }]);
  const p = open([{ name: 'p.csv', bytes: pointsFile(5000, rows) }]);
  const layer = toZones(src, src.crs, 0), points = toPoints(p, LL, 3, 4).points;
  const polys = layer.zones.map((z) => turf.multiPolygon(z.polygons));
  const time = (f) => { const ms = []; let r; for (let k = 0; k < 3; k++) { const t = performance.now(); r = f(); ms.push(performance.now() - t); } return [r, ms.sort((a, b) => a - b)[1].toFixed(0)]; };
  const zones = prepare(layer.zones);
  const [mine, a] = time(() => points.map((q) => judge(q, zones, 5)));
  const [theirs, b] = time(() => points.map((q) => polys.flatMap((z, i) => (turf.booleanPointInPolygon([q.lon, q.lat], z) ? [layer.zones[i].name] : []))));
  console.log(`5,000点×300区域（1,000頂点）：独自の判定（境界までの距離も計算）${a}ミリ秒、Turf.js の内外判定だけ ${b}ミリ秒`);
  for (const z of polys) z.bbox = turf.bbox(z); // 範囲を付けておくと、離れた区域を飛ばせる
  const [, b2] = time(() => points.map((q) => polys.filter((z) => turf.booleanPointInPolygon([q.lon, q.lat], z)).length));
  console.log(`Turf.js に範囲（bbox）を付けた場合 ${b2}ミリ秒`);
  console.log(`内外の違い ${mine.filter((m, i) => m.inside.join() !== theirs[i].join()).length}点`);
  const some = mine.map((m, i) => i).filter((i) => mine[i].inside.length === 1).slice(0, 200);
  const [d, c] = time(() => some.map((i) => Math.abs(turf.pointToPolygonDistance([points[i].lon, points[i].lat], polys[layer.zones.findIndex((z) => z.name === mine[i].inside[0])], { units: 'meters' }))));
  console.log(`境界までの距離：Turf.js は200点で ${c}ミリ秒。独自の計算との差は最大 ${(Math.max(...some.map((i, k) => Math.abs(d[k] - mine[i].distance) / mine[i].distance)) * 100).toFixed(2)}%`);
  const shp = await import('shpjs');
  const z = unzipSync(unzipSync(readFileSync(new URL('../samples/samples.zip', import.meta.url)))['zones-shapefile.zip']);
  for (const cpg of ['SHIFT_JIS', '932', 'CP932', undefined]) console.log(`shpjs の属性（.cpg：${cpg ?? 'なし'}）`, JSON.stringify(shp.parseDbf(z['zones.dbf'], cpg)[0]));
  const { prj } = JSON.parse(readFileSync(new URL('../test-data/crs.json', import.meta.url)));
  const xy = (s) => (s.type === 'MultiPolygon' ? s.coordinates[0] : s.coordinates)[0][0];
  const [j, k] = ['6677', '30169'].map((c) => xy(shp.parseShp(z['zones.shp'], prj[c])[0]));
  const real = proj4('+proj=longlat +ellps=bessel +towgs84=-146.414,507.337,680.507,0,0,0,0 +no_defs', '+proj=longlat +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +no_defs').forward([...k]);
  console.log(`shpjs：旧日本測地系の .prj を付けた場合、JGD2011との差は${turf.distance(j, k, { units: 'meters' }).toFixed(1)}m（正しく変換した場合の差は約${turf.distance(j, real, { units: 'meters' }).toFixed(0)}m）`);
}

async function mapSize(town) {
  for (const [name, options] of [['見本の地図・部分取得あり', {}], ['見本の地図・部分取得なし', { range: false }], ['大きな地図・部分取得あり', { town }], ['大きな地図・部分取得なし', { town, range: false }]]) {
    await browser(options, async (page, site) => {
      const t = performance.now();
      await page.waitForFunction(() => document.getElementById('map-state').dataset.mode, null, { timeout: 30_000 });
      if (await page.getAttribute('#map-state', 'data-mode') !== 'error') await settled(page);
      const sum = () => { const l = site.log.filter((x) => x.name.endsWith('town.bin')); return `${l.length}回・${(l.reduce((a, x) => a + (x.code === 304 ? 0 : x.bytes), 0) / 1e3).toFixed(0)}kB`; };
      const first = `${sum()}、${(performance.now() - t).toFixed(0)}ミリ秒`;
      await page.evaluate(() => globalThis.poc.map.jumpTo({ zoom: 15 }));
      await page.waitForTimeout(300); await settled(page).catch(() => {});
      console.log(`${name}：最初の表示 ${first}／拡大後の累計 ${sum()}／${await page.textContent('#map-state')}`);
    });
  }
}

const [what, file] = process.argv.slice(2);
await { judge: judgeInBrowser, compare, map: () => mapSize(file) }[what]();
