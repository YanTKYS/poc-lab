// 閉域GIS検証PoC：外部通信なしで地図を出し、区域の判定が正解と合い、誤った座標系では処理しないこと。
// 正解は offline-gis/tools/make-data.py が PROJ・Shapely で計算したもの。データはすべて架空。
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { strToU8, unzipSync, zipSync } from 'fflate';
import proj4 from 'proj4';
import { convert, fromEpsg, fromGeojson, fromPrj } from '../offline-gis/src/crs.js';
import { guessColumns, number, parseCsv, writeCsv } from '../offline-gis/src/csv.js';
import { judge, prepare } from '../offline-gis/src/judge.js';
import { open, toPoints, toZones } from '../offline-gis/src/layer.js';
import { group } from '../offline-gis/src/shp.js';
import { serve } from '../offline-gis/tools/server.mjs';

globalThis.proj4 = proj4;
const at = (p) => new URL(`../offline-gis/${p}`, import.meta.url);
const samples = unzipSync(readFileSync(at('samples/samples.zip')));
const expected = JSON.parse(readFileSync(at('test-data/expected.json'), 'utf8'));
const crsData = JSON.parse(readFileSync(at('test-data/crs.json'), 'utf8'));
const shape = unzipSync(samples['zones-shapefile.zip']);
const load = (name, bytes = samples[name]) => open([{ name, bytes }], unzipSync);
const shapefile = (change) => load('zones.zip', zipSync({ ...shape, ...change }));
const zoneOf = (src, crs = src.crs) => toZones(src, crs, src.headers.indexOf('区域名'));
const csv = (text) => load('a.csv', strToU8(text));
const LL = { datum: 'JGD2011', zone: 0 };

test('座標変換：平面直角座標系1〜19系が PROJ の結果と0.1mm以内で一致する', () => {
  expect(crsData.points).toHaveLength(76);
  for (const [datum, zone, north, east, lat, lon] of crsData.points) {
    const r = convert(north, east, { datum, zone });
    expect(Math.hypot(r.lat - lat, r.lon - lon) * 111_000, `${zone}系`).toBeLessThan(0.0001);
  }
});

test('座標系の記載：JGD2011・JGD2000・WGS84だけを受け付け、旧日本測地系などは止める', () => {
  for (const [code, wkt] of Object.entries(crsData.prj)) {
    const n = +code.slice(0, 5);
    if (n === 4301 || n === 30169) expect(() => fromPrj(wkt), code).toThrow('旧日本測地系');
    else if (n === 32654) expect(() => fromPrj(wkt), code).toThrow('扱えない座標系');
    else expect(fromPrj(wkt), code).toEqual(fromEpsg(n));
  }
  expect(() => fromPrj('こわれた記載')).toThrow('扱えない座標系');
  expect(() => fromEpsg(30169)).toThrow('旧日本測地系');
  expect(fromGeojson({ properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } })).toEqual({ datum: 'WGS84', zone: 0 });
  expect(fromGeojson({ properties: { name: 'EPSG:6677' } })).toEqual({ datum: 'JGD2011', zone: 9 });
  expect(() => fromGeojson({ properties: { name: 'なにか' } })).toThrow('読み取れません');
});

test('判定：GeoJSONとShapefile、緯度経度と平面直角のどの組でも正解と一致する', () => {
  for (const zoneFile of ['zones.geojson', 'zones-shapefile.zip']) for (const [file, zone, count] of [['points.csv', 0, 317], ['points-xy-cp932.csv', 9, 311]]) {
    const zones = prepare(zoneOf(load(zoneFile)).zones);
    const src = load(file), g = guessColumns(src.headers), layer = toPoints(src, { datum: 'JGD2011', zone }, g.north, g.east);
    expect(layer.rows).toHaveLength(count);
    layer.points.forEach((p, i) => {
      const e = expected[layer.rows[i][0]], r = judge(p, zones, 5);
      expect([r.state, r.near], `${zoneFile} ${layer.rows[i][0]}`).toEqual([e.state, e.near]);
      if (e.dist) expect(r.inside).toEqual(e.inside); // 境界の真上（0m）は、どちらの側に入るかを決められない
      if (e.dist !== null) expect(Math.abs(r.distance - e.dist)).toBeLessThan(0.11);
    });
  }
});

test('CSV：文字コード・引用符・先頭の0を保ち、使えない座標は理由を付けて残す', () => {
  expect(load('points-xy-cp932.csv').notes[0]).toContain('CP932');
  expect(load('points.csv').rows[0].slice(0, 1).concat(load('points.csv').rows[0][5])).toEqual(['0001', 'カンマ,と"引用符"と\n改行を含む備考']);
  const t = parseCsv('a,b\r\n"1,""x""\n",02\r\n');
  expect(parseCsv(writeCsv([t.headers, ...t.rows]).slice(1))).toEqual(t);
  expect(() => parseCsv('a,b\n"1,2')).toThrow('閉じていません');
  expect([number(' ３６．５ '), number(''), number('36°'), number('1e3'), number('1,000')]).toEqual([36.5, null, NaN, NaN, NaN]);
  const p = toPoints(csv('緯度,経度\n36.0,141.2\n36.0\n36.0,141.2,x\n36.1,141.2\n36.2,141.2\n'), LL, 0, 1).points;
  expect(p.map((x) => x.problem ?? '')).toEqual(['', '列の数が見出しと違う（1列）', '列の数が見出しと違う（3列）', '', '']);
});

test('座標系の取り違え：緯度と経度の逆、度とメートルの混同では重ねない', () => {
  expect(() => toPoints(csv('緯度,経度\n141.2,36.0\n141.3,36.1\n'), LL, 0, 1)).toThrow('緯度と経度が逆');
  expect(() => toPoints(csv('X,Y\n2522.8,123180.5\n'), LL, 0, 1)).toThrow('平面直角座標系（メートル）のデータが疑われます');
  expect(() => toPoints(csv('X,Y\n36.0,141.2\n'), { datum: 'JGD2011', zone: 9 }, 0, 1)).toThrow('緯度経度の値に見えます');
  const plain = JSON.parse(new TextDecoder().decode(samples['zones.geojson']));
  delete plain.crs;
  expect(load('a.geojson', strToU8(JSON.stringify(plain)))).toMatchObject({ crs: { datum: 'WGS84', zone: 0 }, loose: true });
  for (const f of plain.features) f.geometry.coordinates = JSON.parse(JSON.stringify(f.geometry.coordinates).replace(/\[([\d.]+),([\d.]+)\]/g, '[$2,$1]'));
  expect(() => zoneOf(load('a.geojson', strToU8(JSON.stringify(plain))))).toThrow('緯度と経度が逆');
});

test('Shapefile：文字コードの指定が無くても・違っても読め、壊れたファイルと読めない区域は止める', () => {
  const names = zoneOf(load('zones.geojson')).zones.map((z) => z.name);
  for (const cpg of ['932', 'CP932', 'SHIFT_JIS', 'UTF-8']) expect(zoneOf(shapefile({ 'zones.cpg': strToU8(cpg) })).zones.map((z) => z.name), cpg).toEqual(names);
  const src = shapefile({});
  expect([src.rows[0][2], src.rows[0][3], src.rows[1][3]]).toEqual(['', '', '2026-04-01']); // 空の数値・日付を0や1899年にしない
  const { 'zones.prj': _, ...noPrj } = shape;
  expect(load('zones.zip', zipSync(noPrj)).crs).toBeNull();
  expect(() => shapefile({ 'zones.prj': strToU8(crsData.prj['30169']) })).toThrow('旧日本測地系');
  expect(() => shapefile({ 'zones.shp': shape['zones.shp'].slice(0, -40) })).toThrow('途中で切れている');
  expect(() => load('zones.zip', zipSync({ 'zones.shp': shape['zones.shp'] }))).toThrow('.shp と .dbf');
  const g = JSON.parse(new TextDecoder().decode(samples['zones.geojson']));
  g.features[3].geometry = null;
  expect(() => zoneOf(load('a.geojson', strToU8(JSON.stringify(g))))).toThrow('4件目：形がない');
  const sq = (x, y, s) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]];
  expect(group([sq(4, 4, 2), sq(0, 0, 10), sq(20, 0, 5), sq(2, 2, 6)]).map((p) => p.length)).toEqual([2, 1, 1]); // 外周＋穴、別の島、穴の中の島
});

// ---- 画面。IISに近い条件（既定の種類のファイルだけ・別の仮想ディレクトリ・HTTP）で動かす ----
const ui = test.extend({
  site: async ({}, use) => { const s = await serve(); await use(s); await s.close(); },
  go: async ({ page, context, site }, use) => {
    const problems = [];
    const origin = `http://127.0.0.1:${site.port}`;
    await context.route((u) => !u.href.startsWith(origin + site.base) && !u.href.startsWith('blob:'), (r) => { problems.push(`外部への通信: ${r.request().url()}`); return r.abort(); });
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => { if (/Content Security Policy/.test(m.text())) problems.push(m.text()); });
    page.asked = [];
    page.on('dialog', (d) => { page.asked.push(d.message()); d.dismiss(); });
    await use(async () => { await page.goto(origin + site.base); await expect(page.locator('body')).toHaveAttribute('data-ready', 'true'); });
    expect(problems).toEqual([]);
    expect(await page.evaluate(async () => [localStorage.length, sessionStorage.length].join())).toBe('0,0');
  },
});
const idle = (page) => page.evaluate(() => globalThis.poc.ready.then(() => new Promise((ok) => { const m = globalThis.poc.map; const f = () => (m.areTilesLoaded() && !m.isMoving() ? ok() : setTimeout(f, 50)); f(); })));
const shown = (page, layer) => page.evaluate((l) => globalThis.poc.map.queryRenderedFeatures({ layers: [l] }).length, layer);
const sample = async (page) => { await page.click('#sample'); await expect(page.locator('#message')).toContainText('地点を311件重ねました'); };
const put = (page, kind, name, bytes = samples[name]) => page.setInputFiles(`#${kind}-file`, { name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
async function save(page) {
  const wait = page.waitForEvent('download');
  await page.click('#save');
  const d = await wait;
  return { name: d.suggestedFilename(), ...parseCsv((await readFile(await d.path(), 'utf8')).slice(1)) };
}
const states = { すべて: 317, 該当: 268, 境界付近: 11, 重複: 12, 該当なし: 20, 座標不明: 6 };

ui('見本：地図に重ね、判定・絞り込み・選択・CSV保存ができる（部分取得あり）', async ({ page, site, go }) => {
  await go();
  await idle(page);
  expect(await shown(page, 'land')).toBeGreaterThan(0);
  expect(await shown(page, 'label')).toBeGreaterThan(0); // 文字データのファイルなしで地名が出る
  await sample(page);
  await page.click('#judge');
  for (const [s, n] of Object.entries(states)) await expect(page.locator('#filter button', { hasText: new RegExp(`^${s} ${n}$`) })).toBeVisible();
  await page.locator('#filter button', { hasText: '境界付近' }).click();
  await expect(page.locator('#table tbody tr')).toHaveCount(11);
  await page.click('#table tr[data-i="302"]');
  await expect(page.locator('#attributes')).toContainText('境界から4.9m');
  await expect.poll(() => page.evaluate(() => globalThis.poc.map.getZoom())).toBeGreaterThanOrEqual(15);
  await idle(page);
  expect(await shown(page, 'building')).toBeGreaterThan(0);
  await page.locator('#map canvas').click(); // 地図の中央＝選んだ地点
  await expect(page.locator('#info-title')).toHaveText('地点');
  const out = await save(page);
  expect(out.name).toBe('points_区域判定.csv');
  const original = parseCsv(new TextDecoder().decode(samples['points.csv']));
  expect(out.headers.slice(0, 6)).toEqual(original.headers);
  expect(out.rows.map((r) => r.slice(0, 6))).toEqual(original.rows);
  for (const r of out.rows) expect(r[6], r[0]).toBe(expected[r[0]].state);
  expect(out.rows[302].slice(7, 12)).toEqual(['見本六区自治会', '1', '4.9', '見本五区自治会／見本六区自治会', '境界から5m以内。どの区域か確認が必要']);
  // 地図は部分取得だけで読み、404は1つもない
  const town = site.log.filter((l) => l.name.endsWith('town.bin'));
  expect(town.length).toBeGreaterThan(3);
  expect(town.every((l) => l.range && [206, 304].includes(l.code))).toBe(true);
  expect(site.log.filter((l) => l.code === 404)).toEqual([]);
  await expect(page.locator('#map-state')).toHaveAttribute('data-mode', 'range');
  // 重なった区域を地図で選ぶと、両方の属性が出る
  await page.evaluate(() => globalThis.poc.map.jumpTo({ center: [141.2035, 36.0050], zoom: 16 }));
  await idle(page);
  const [x, y] = await page.evaluate(() => { const m = globalThis.poc.map; for (let i = 60; i < 460; i += 20) for (let j = 330; j < 900; j += 20) if (!m.queryRenderedFeatures([[j - 9, i - 9], [j + 9, i + 9]], { layers: ['point'] }).length && new Set(m.queryRenderedFeatures([j, i], { layers: ['zone-fill'] }).map((f) => f.properties.i)).size === 2) return [j, i]; return []; });
  await page.locator('#map canvas').click({ position: { x, y } });
  await expect(page.locator('#info-title')).toContainText('2つ重なっています');
});

ui('部分取得のないサーバー：全体を1回だけ読んで表示し、地図が無くても判定は続けられる', async ({ page, site, go }) => {
  site.options.range = false;
  await go();
  await idle(page);
  await expect(page.locator('#map-state')).toHaveAttribute('data-mode', 'whole');
  expect(await shown(page, 'land')).toBeGreaterThan(0);
  expect(site.log.filter((l) => l.name.endsWith('town.bin') && !l.range)).toHaveLength(1);
  site.options.town = '/ない/town.bin';
  await go();
  await expect(page.locator('#map-state')).toContainText('背景地図を読み込めません');
  await sample(page);
  await page.click('#judge');
  await expect(page.locator('#message')).toContainText('317件を判定しました');
  await expect.poll(() => shown(page, 'point')).toBeGreaterThan(0);
});

ui('座標系：書かれていなければ選ぶまで重ねず、旧日本測地系・系の間違いを知らせる', async ({ page, go }) => {
  await go();
  const { 'zones.prj': _, ...noPrj } = shape;
  await put(page, 'zones', 'zones.zip', zipSync(noPrj));
  await expect(page.locator('#message')).toContainText('座標系と列を確かめて');
  const apply = page.locator('#zones-form button');
  await apply.click();
  await expect(page.locator('#message')).toContainText('測地系と座標の形を選んでください');
  await page.selectOption('#zones-zone', '9');
  for (const [v, m] of [['TOKYO', '約400mずれる'], ['?', 'わからないままでは重ねられません']]) { await page.selectOption('#zones-datum', v); await apply.click(); await expect(page.locator('#message')).toContainText(m); }
  await page.selectOption('#zones-datum', 'JGD2011');
  await apply.click();
  await expect(page.locator('#message')).toContainText('区域を11件重ねました');
  await put(page, 'points', 'points-xy-cp932.csv');
  await page.selectOption('#points-datum', 'JGD2011');
  await page.selectOption('#points-zone', '8'); // 正しくは9系
  await page.click('#points-form button');
  await expect(page.locator('#message')).toContainText('区域の範囲に入る地点が1つもありません');
  await page.click('#judge');
  expect(page.asked).toHaveLength(1);
  await expect(page.locator('#save')).toBeDisabled(); // 確認で取りやめたので、結果は作られない
  await page.selectOption('#points-zone', '9');
  await page.click('#points-form button');
  await page.click('#judge');
  await expect(page.locator('#message')).toContainText('311件を判定しました');
  // 誤ったファイルに差し替えたら、前の区域と結果を残さない
  await put(page, 'zones', 'zones.zip', zipSync({ ...shape, 'zones.prj': strToU8(crsData.prj['30169']) }));
  await expect(page.locator('#message')).toContainText('旧日本測地系');
  await expect(page.locator('#judge')).toBeDisabled();
  await expect(page.locator('#save')).toBeDisabled();
});

ui('WebGLが使えない端末：地図なしで判定と保存ができる', async ({ page, go }) => {
  await page.addInitScript(() => { const f = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/.test(t) ? null : f.call(this, t, ...a); }; });
  await go();
  await expect(page.locator('#map-state')).toContainText('地図を表示できません');
  await sample(page);
  await page.click('#judge');
  expect((await save(page)).rows).toHaveLength(317);
});

ui('背景地図の差し替え：開いたままの画面でも、古い目次で新しいファイルを読まない', async ({ page, site, go }, info) => {
  const file = info.outputPath('town.bin'), town = readFileSync(at('map/town.bin'));
  await writeFile(file, town);
  site.options.town = file;
  await go();
  await idle(page);
  await rm(file);
  await writeFile(file, town); // 更新日時（ETag）だけが変わる
  await page.evaluate(() => globalThis.poc.map.jumpTo({ center: [141.21, 36.02], zoom: 15 }));
  await idle(page);
  await expect.poll(() => shown(page, 'building')).toBeGreaterThan(0);
  expect(site.log.filter((l) => l.name.endsWith('town.bin') && l.range === 'bytes=0-16383').length).toBeGreaterThan(1); // 目次を読み直した
  await expect(page.locator('#map-state')).toHaveAttribute('data-mode', 'range');
});
