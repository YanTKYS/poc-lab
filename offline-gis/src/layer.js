// 選ばれたファイルを読み、座標系を確かめてから、判定と表示に使う形にそろえる。元のファイルは変更しない。
import { convert, fromGeojson, fromPrj, label, mistaken } from './crs.js';
import { number, parseCsv } from './csv.js';
import { readShapefile } from './shp.js';
import { decode, NAMES } from './text.js';

const fail = (m) => { throw new Error(m); };
const ext = (name) => name.split('.').pop().toLowerCase();
const show = (v) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** files：[{ name, bytes }]。unzip は fflate の unzipSync。返す crs が null なら、利用者に選んでもらう */
export function open(files, unzip) {
  let list = files;
  let name = list.map((f) => f.name).join('・');
  if (list.length === 1 && ext(name) === 'zip') list = Object.entries(unzip(list[0].bytes)).filter(([n]) => !n.includes('__MACOSX') && !n.endsWith('/')).map(([n, bytes]) => ({ name: n, bytes }));
  const of = (e) => list.filter((f) => ext(f.name) === e);
  if (of('shp').length > 1 || of('dbf').length > 1) fail('Shapefile が2組以上あります。1組ずつ選んでください。');
  if (of('shp').length || of('dbf').length) {
    const stem = of('shp')[0]?.name.replace(/\.[^.]+$/, '').toLowerCase();
    const parts = Object.fromEntries(['shp', 'dbf', 'prj', 'cpg'].map((e) => [e, of(e).find((f) => f.name.replace(/\.[^.]+$/, '').toLowerCase() === stem)?.bytes]));
    const s = readShapefile(parts);
    if (list.length > 1 && files.length > 1) name = of('shp')[0].name;
    return { name, headers: s.headers, rows: s.rows, geoms: s.geoms, crs: s.prj ? fromPrj(s.prj) : null, notes: [`文字コード：${NAMES[s.encoding]}（${s.note}）`, s.prj ? '座標系は .prj の記載どおり' : '.prj がないため、座標系を選んでください'] };
  }
  if (list.length !== 1) fail('ファイルは1つだけ選んでください（Shapefile は一式を一緒に選べます）。');
  const { text, encoding } = decode(list[0].bytes);
  const notes = [`文字コード：${NAMES[encoding]}`];
  if (/^(geo)?json$/.test(ext(list[0].name))) return { name, notes, ...geojson(text, notes) };
  if (ext(list[0].name) === 'csv') return { name, notes, ...parseCsv(text), table: true, crs: null };
  return fail('CSV・GeoJSON・Shapefile（ZIP、または .shp と .dbf など一式）を選んでください。');
}

function geojson(text, notes) {
  let g;
  try { g = JSON.parse(text); } catch { fail('GeoJSONを読み取れません。ファイルが壊れているか、途中で切れています。'); }
  if (g?.type !== 'FeatureCollection' || !Array.isArray(g.features) || !g.features.length) fail('GeoJSONに地物（FeatureCollection の features）がありません。');
  const headers = [...new Set(g.features.flatMap((f) => Object.keys(f?.properties ?? {})))];
  const crs = fromGeojson(g.crs);
  notes.push(crs ? '座標系は crs の記載どおり' : '座標系の記載がないため、規格（RFC 7946）どおりWGS84の経度・緯度として扱います。違う場合は選び直してください');
  return { headers, rows: g.features.map((f) => headers.map((h) => show(f?.properties?.[h]))), geoms: g.features.map((f) => f?.geometry ?? null), crs: crs ?? { datum: 'WGS84', zone: 0 }, loose: !crs };
}

/** 区域にする。1つでも読めない区域があれば止める（除いて続けると「該当なし」を誤って出すため） */
export function toZones(src, crs, nameColumn) {
  if (src.table) fail('CSVは区域として読めません。GeoJSON か Shapefile を選んでください。');
  const checks = [], bad = [];
  const polygons = src.geoms.map((g, i) => {
    const parts = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : null;
    if (!parts?.length) { bad.push(`${i + 1}件目：${g ? `ポリゴンではない（${g.type}）` : '形がない'}`); return null; }
    return parts.map((rings) => rings.map((ring) => {
      const [a, z] = [ring[0], ring.at(-1)];
      if (ring.length < 4 || a[0] !== z[0] || a[1] !== z[1]) bad.push(`${i + 1}件目：輪が閉じていない`);
      return ring.map(([e, n]) => {
        const r = convert(n, e, crs);
        checks.push(r);
        if (r.problem) bad.push(`${i + 1}件目：${r.problem}`);
        return [r.lon, r.lat];
      });
    }));
  });
  const why = mistaken(checks);
  if (why) fail(why);
  if (bad.length) { const u = [...new Set(bad)]; fail(`読めない区域があるため、読み込みを止めました（除いて判定すると、誤って「該当なし」になるため）。\n${u.slice(0, 5).join('\n')}${u.length > 5 ? `\nほか${u.length - 5}件` : ''}`); }
  return { ...src, crs, zones: polygons.map((p, i) => ({ name: src.rows[i][nameColumn] || `（名前なし ${i + 1}件目）`, polygons: p })) };
}

/** 地点にする。座標のわからない行も、理由を付けて残す */
export function toPoints(src, crs, north, east) {
  const points = src.rows.map((row, i) => {
    let n, e;
    if (src.table) {
      if (row.length !== src.headers.length) return { problem: `列の数が見出しと違う（${row.length}列）` };
      [n, e] = [number(row[north]), number(row[east])];
      if (n === null || e === null) return { problem: '座標が空欄', empty: true };
      if (Number.isNaN(n) || Number.isNaN(e)) return { problem: '座標が数値ではない', empty: true };
    } else {
      const g = src.geoms[i];
      if (!g) return { problem: '形がない', empty: true };
      if (g.type !== 'Point') fail(`地点には点のデータを選んでください（${i + 1}件目は ${g.type}）。`);
      [e, n] = g.coordinates;
    }
    return convert(n, e, crs);
  });
  const why = mistaken(points);
  if (why) fail(why);
  if (points.every((p) => p.problem)) fail(`使える座標が1件もありません（1件目：${points[0].problem}）。列と座標系を確かめてください。`);
  return { ...src, crs, points, basis: label(crs) };
}
