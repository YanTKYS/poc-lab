// Shapefile（点・ポリゴン）の読み取り。形は .shp の座標のまま、属性は文字のまま返す。
import { decode, SJIS, UTF8 } from './text.js';

const fail = (m) => { throw new Error(m); };
const KINDS = { 0: '形なし', 1: '点', 3: '線', 5: 'ポリゴン', 8: '複数の点' };

function area(ring) {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[j][0] - ring[0][0]) * (ring[i][1] - ring[0][1]) - (ring[i][0] - ring[0][0]) * (ring[j][1] - ring[0][1]);
  return s / 2;
}
/** 点が輪の中なら1、外なら-1、辺の上なら0 */
function side(p, ring) {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[j], [bx, by] = ring[i];
    const cross = (bx - ax) * (p[1] - ay) - (by - ay) * (p[0] - ax);
    if (cross === 0 && Math.min(ax, bx) <= p[0] && p[0] <= Math.max(ax, bx) && Math.min(ay, by) <= p[1] && p[1] <= Math.max(ay, by)) return 0;
    if ((ay > p[1]) !== (by > p[1]) && (cross > 0) === (by > ay)) odd = !odd;
  }
  return odd ? 1 : -1;
}
/** 輪の並びを、外周と穴の組に分ける。向きの誤ったファイルもあるため、何重に囲まれているかで見分ける */
export function group(rings) {
  const list = rings.map((ring) => ({ ring, size: Math.abs(area(ring)), holes: [], depth: 0, parent: null, box: [Math.min(...ring.map((p) => p[0])), Math.min(...ring.map((p) => p[1])), Math.max(...ring.map((p) => p[0])), Math.max(...ring.map((p) => p[1]))] })).sort((a, b) => b.size - a.size);
  list.forEach((r, i) => {
    for (let k = i - 1; k >= 0 && !r.parent; k--) { // 小さい方から探し、最初に見つかったものが直近の囲み
      const o = list[k];
      if (r.box[0] < o.box[0] || r.box[1] < o.box[1] || r.box[2] > o.box[2] || r.box[3] > o.box[3]) continue;
      const at = r.ring.map((p) => side(p, o.ring)).find((s) => s !== 0);
      if (at === 1) { r.parent = o; r.depth = o.depth + 1; }
    }
    if (r.depth % 2) r.parent.holes.push(r.ring);
  });
  return list.filter((r) => r.depth % 2 === 0).map((r) => [r.ring, ...r.holes]);
}

function shapes(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 100 || v.getInt32(0) !== 9994) fail('.shp ファイルの形式ではありません。');
  if (v.getInt32(24) * 2 !== bytes.length) fail('.shp ファイルの大きさが、記録された値と合いません。途中で切れている可能性があります。');
  const out = [];
  for (let at = 100; at < bytes.length;) {
    const size = v.getInt32(at + 4) * 2, o = at + 8;
    if (size < 4 || o + size > bytes.length) fail('.shp ファイルが途中で切れています。');
    const kind = v.getInt32(o, true) % 10;
    const xy = (p) => [v.getFloat64(p, true), v.getFloat64(p + 8, true)];
    if (kind === 0) out.push(null);
    else if (kind === 1) out.push({ type: 'Point', coordinates: xy(o + 4) });
    else if (kind === 5) {
      const parts = v.getInt32(o + 36, true), n = v.getInt32(o + 40, true), base = o + 44 + parts * 4;
      if (parts < 0 || n < 0 || base + n * 16 > o + size) fail(`.shp の${out.length + 1}件目が壊れています。`);
      const starts = Array.from({ length: parts }, (_, i) => v.getInt32(o + 44 + i * 4, true));
      const rings = starts.map((s, i) => Array.from({ length: (starts[i + 1] ?? n) - s }, (_, k) => xy(base + (s + k) * 16)));
      out.push({ type: 'MultiPolygon', coordinates: group(rings) });
    } else fail(`${KINDS[kind] ?? '未対応の形'}のデータは扱えません。点かポリゴンの Shapefile を選んでください。`);
    at = o + size;
  }
  return out;
}

/** 項目の幅で文字が途中で切れている場合に限り、末尾の半端なバイトを除いて読む */
function field(bytes, encoding) {
  let end = bytes.indexOf(0) < 0 ? bytes.length : bytes.indexOf(0);
  while (end > 0 && bytes[end - 1] === 32) end--;
  const d = new TextDecoder(encoding, { fatal: true });
  for (let cut = 0; cut <= (end === bytes.length ? 3 : 0); cut++) {
    try { return d.decode(bytes.subarray(0, Math.max(0, end - cut))).trim(); } catch { /* 1バイト減らして試す */ }
  }
  return null;
}

function table(bytes, cpg) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = v.getUint32(4, true), head = v.getUint16(8, true), size = v.getUint16(10, true);
  if (bytes.length < head + count * size) fail('.dbf ファイルが途中で切れています。');
  const cols = [];
  for (let o = 32, at = 1; o + 32 <= head && bytes[o] !== 13; o += 32) { cols.push({ name: bytes.subarray(o, o + 11).slice(0, 10), type: String.fromCharCode(bytes[o + 11]), at, len: bytes[o + 16] }); at += bytes[o + 16]; }
  const read = (encoding) => {
    const headers = cols.map((c) => field(c.name, encoding));
    const rows = [];
    for (let i = 0; i < count; i++) {
      const o = head + i * size;
      rows.push(cols.map((c) => field(bytes.subarray(o + c.at, o + c.at + c.len), encoding)));
      if (rows[i].includes(null)) return null;
    }
    return headers.includes(null) ? null : { headers, rows };
  };
  // .cpg →.dbf の言語番号 の順に従い、それで読めなければ中身で見分ける
  const said = /utf-?8|65001/i.test(cpg ?? '') ? UTF8 : /932|s(hift)?[-_]?jis|windows-31j/i.test(cpg ?? '') ? SJIS : [0x13, 0x7b].includes(bytes[29]) ? SJIS : null;
  for (const encoding of said ? [said, said === UTF8 ? SJIS : UTF8] : [UTF8, SJIS]) {
    const t = read(encoding);
    if (!t) continue;
    // 空の数値は「***」、空の日付は「00000000」と書かれることがある
    for (const [i, c] of cols.entries()) for (const r of t.rows) r[i] = c.type === 'D' ? r[i].replace(/^0+$/, '').replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3') : 'NF'.includes(c.type) ? r[i].replace(/^\*+$/, '') : r[i];
    return { ...t, encoding, deleted: Array.from({ length: count }, (_, i) => bytes[head + i * size] === 0x2a), note: said && said !== encoding ? '文字コードの指定と中身が違うため、中身に合わせました' : said ? '指定どおり' : '指定がないため、中身で見分けました' };
  }
  return fail('.dbf の文字コードを読み取れません。UTF-8 か Shift_JIS（CP932）で保存し直してください。');
}

/** files：拡張子（小文字）→ バイト列。.shp と .dbf が必要 */
export function readShapefile(files) {
  if (!files.shp || !files.dbf) fail('Shapefile は、.shp と .dbf（あれば .prj・.cpg も）を一緒に選ぶか、ZIPにまとめて選んでください。');
  const geoms = shapes(files.shp), t = table(files.dbf, files.cpg && decode(files.cpg).text);
  if (geoms.length !== t.rows.length) fail(`図形（${geoms.length}件）と属性（${t.rows.length}件）の数が合いません。`);
  const keep = geoms.map((_, i) => !t.deleted[i]);
  return { geoms: geoms.filter((_, i) => keep[i]), headers: t.headers, rows: t.rows.filter((_, i) => keep[i]), prj: files.prj ? decode(files.prj).text : null, encoding: t.encoding, note: t.note };
}
