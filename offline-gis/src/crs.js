// 座標系の見分けと、経緯度（JGD2011）への変換。わからない座標系・扱えない座標系は、推測せずに止める。
// 変換は proj4js（globalThis.proj4）を使う。平面直角座標系のXは北方向、Yは東方向。

// 平面直角座標系の原点（平成14年国土交通省告示第9号）。[北緯, 東経]
const D = (d, m = 0) => d + m / 60;
export const ORIGINS = [null,
  [33, D(129, 30)], [33, 131], [36, D(132, 10)], [33, D(133, 30)], [36, D(134, 20)], [36, 136], [36, D(137, 10)], [36, D(138, 30)], [36, D(139, 50)], [40, D(140, 50)],
  [44, D(140, 15)], [44, D(142, 15)], [44, D(144, 15)], [26, 142], [26, D(127, 30)], [26, 124], [26, 131], [20, 136], [26, 154]];
export const DATUMS = { JGD2011: 'JGD2011（世界測地系）', JGD2000: 'JGD2000（世界測地系）', WGS84: 'WGS84（GPSなど）', TOKYO: '旧日本測地系（Tokyo Datum）' };

export const label = (c) => `${c.datum}・${c.zone ? `平面直角座標系 ${c.zone}系` : '緯度経度'}`;
export const TOKYO = '旧日本測地系の座標です。そのまま重ねると約400mずれるため、読み込みません。国土地理院の TKY2JGD などで世界測地系に直してから使ってください。';

export function fromEpsg(code) {
  const c = { 6668: ['JGD2011', 0], 4612: ['JGD2000', 0], 4326: ['WGS84', 0], 4301: ['TOKYO', 0] }[code]
    ?? (code >= 6669 && code <= 6687 ? ['JGD2011', code - 6668] : code >= 2443 && code <= 2461 ? ['JGD2000', code - 2442] : code >= 30161 && code <= 30179 ? ['TOKYO', code - 30160] : null);
  if (!c) throw new Error(`この試作で扱えない座標系です（EPSG:${code}）。JGD2011・JGD2000・WGS84の緯度経度か、平面直角座標系に直してください。`);
  if (c[0] === 'TOKYO') throw new Error(TOKYO);
  return { datum: c[0], zone: c[1] };
}

/** GeoJSON の crs（古い書き方）。書かれていなければ null */
export function fromGeojson(crs) {
  if (crs === undefined || crs === null) return null;
  const name = String(crs?.properties?.name ?? '');
  if (/CRS84$/i.test(name)) return { datum: 'WGS84', zone: 0 };
  const m = /EPSG:.*?(\d{4,6})$/i.exec(name);
  if (!m) throw new Error(`座標系の指定を読み取れません（${name || 'crs に name がない'}）。`);
  return fromEpsg(+m[1]);
}

/** Shapefile の .prj（WKT1） */
export function fromPrj(wkt) {
  const text = wkt.trim();
  const datum = /DATUM\s*\[\s*"([^"]+)"/i.exec(text)?.[1] ?? '';
  const d = /2011/.test(datum) ? 'JGD2011' : /JGD.*2000|Japanese_Geodetic_Datum_2000/i.test(datum) ? 'JGD2000' : /WGS_?(19)?84/i.test(datum) ? 'WGS84' : /tokyo/i.test(datum) ? 'TOKYO' : null;
  if (d === 'TOKYO') throw new Error(TOKYO);
  const name = /^\w+\s*\[\s*"([^"]+)"/.exec(text)?.[1] ?? '名前なし';
  const no = new Error(`この試作で扱えない座標系です（${name}）。JGD2011・JGD2000・WGS84の緯度経度か、平面直角座標系に直してください。`);
  if (!d) throw no;
  if (/^GEOGCS/i.test(text)) return { datum: d, zone: 0 };
  const p = {};
  for (const m of text.matchAll(/PARAMETER\s*\[\s*"([^"]+)"\s*,\s*([-+\d.eE]+)/gi)) p[m[1].toLowerCase()] = +m[2];
  const unit = [...text.matchAll(/UNIT\s*\[\s*"[^"]+"\s*,\s*([-+\d.eE]+)/gi)].at(-1)?.[1];
  const zone = ORIGINS.findIndex((o) => o && Math.abs(o[0] - p.latitude_of_origin) < 1e-6 && Math.abs(o[1] - p.central_meridian) < 1e-6);
  if (!/^PROJCS/i.test(text) || !/Transverse_Mercator/i.test(text) || zone < 1 || d === 'WGS84' || p.scale_factor !== 0.9999 || p.false_easting || p.false_northing || +unit !== 1) throw no;
  return { datum: d, zone };
}

const inJapan = (lat, lon) => lat >= 20 && lat <= 46 && lon >= 122 && lon <= 154;
const projections = new Map();

/** 北方向（緯度・X）と東方向（経度・Y）の値を、経緯度に直す。使えない値には理由を付ける */
export function convert(north, east, { zone }) {
  if (north === 0 && east === 0 && !zone) return { problem: '0,0（未入力とみなす）' };
  if (!zone) {
    if (inJapan(north, east)) return { lat: north, lon: east };
    if (inJapan(east, north)) return { problem: '緯度と経度が逆', kind: 'swap' };
    return Math.abs(north) > 90 || Math.abs(east) > 180 ? { problem: '緯度経度の値ではない', kind: 'metre' } : { problem: '日本の範囲の外' };
  }
  if (inJapan(north, east) || inJapan(east, north)) return { problem: '緯度経度の値に見える', kind: 'degree' };
  if (!projections.has(zone)) projections.set(zone, globalThis.proj4(`+proj=tmerc +lat_0=${ORIGINS[zone][0]} +lon_0=${ORIGINS[zone][1]} +k=0.9999 +x_0=0 +y_0=0 +ellps=GRS80 +units=m +no_defs`, '+proj=longlat +ellps=GRS80 +no_defs'));
  // 系の原点から大きく離れた値は、展開式の誤差が増えるうえ、系や単位の間違いが疑われる
  if (Math.abs(north) > 1e6 || Math.abs(east) > 1e6) return { problem: '平面直角座標として大きすぎる値' };
  const [lon, lat] = projections.get(zone).forward([east, north]);
  return inJapan(lat, lon) ? { lat, lon } : { problem: '日本の範囲の外' };
}

const WHY = {
  swap: '緯度と経度が逆になっています。列の選び方、またはファイルの座標の順番を確かめてください。',
  metre: '座標が緯度経度の値ではありません。平面直角座標系（メートル）のデータが疑われます。座標系を確かめてください。',
  degree: '座標が緯度経度の値に見えます。平面直角座標系ではなく、緯度経度を選んでください。',
};
/** ファイル全体で座標系の取り違えが疑われるときは、理由を返す（値のある行の半分以上が同じ疑い） */
export function mistaken(results) {
  const used = results.filter((r) => !r.empty);
  for (const kind of Object.keys(WHY)) if (used.length && used.filter((r) => r.kind === kind).length * 2 >= used.length) return WHY[kind];
  return null;
}
