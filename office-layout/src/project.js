// 編集データ（JSON）の保存と読み込み。
// 読み込むファイルは信用せず、描画に使う値の型と範囲をすべて確かめる（色や画像に紛れた外部参照・スクリプトを通さない）。
import { parseRange } from './grid.js';
import { BORDER_PX } from './cells.js';

const FORMAT = 'office-layout';
const VERSION = 1;
const SHAPES = ['rect', 'roundRect', 'ellipse', 'triangle', 'diamond', 'line', 'image', 'locked'];

export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** includeSource: 元のブックを一緒に保存する（元のブックに反映する出力に必要） */
export function saveProject(doc, includeSource) {
  const { source, ...rest } = doc;
  return JSON.stringify({
    format: FORMAT, version: VERSION, ...rest,
    source: source && { fileName: source.fileName, sheetName: source.sheetName, data: includeSource && source.bytes ? toBase64(source.bytes) : null },
  });
}

const bad = () => { throw new Error('このPoCで保存した編集データではないか、内容が壊れています。'); };
const list = (v, max) => (Array.isArray(v) && v.length <= max ? v : bad());
const number = (v, min = -1e6, max = 1e6) => (typeof v === 'number' && v >= min && v <= max ? v : bad());
const text = (v, max = 10000) => (typeof v === 'string' && v.length <= max ? v : bad());
const color = (v) => (v === null || /^#[0-9a-f]{6}$/i.test(v) ? v : bad());
const oneOf = (v, values) => (values.includes(v) ? v : bad());
const ref = (v) => (typeof v === 'string' && parseRange(v) ? v : bad());

const style = (o) => ({
  text: text(o.text), fill: color(o.fill), size: number(o.size, 1, 500), bold: !!o.bold, color: color(o.color) ?? '#000000',
  align: oneOf(o.align, ['left', 'center', 'right']), valign: oneOf(o.valign, ['top', 'middle', 'bottom']), vertical: !!o.vertical, wrap: !!o.wrap,
});
const edge = (e) => ({ style: oneOf(e.style, Object.keys(BORDER_PX)), color: color(e.color) ?? '#000000' });

function object(o) {
  const src = o.src == null ? null
    : o.src.type === 'cells' ? { type: 'cells', ref: ref(o.src.ref) }
      : o.src.type === 'drawing' && /^\d+(\/\d+)*$/.test(o.src.key) ? { type: 'drawing', key: o.src.key } : bad();
  if (src && o.src.copy) src.copy = true;
  return {
    id: text(o.id, 60), shape: oneOf(o.shape, SHAPES), x: number(o.x), y: number(o.y), w: number(o.w, 0), h: number(o.h, 0), rot: number(o.rot, 0, 360),
    ...style(o), stroke: color(o.stroke), sw: number(o.sw, 0, 100), src,
    ...(o.title && { title: text(o.title) }), ...(o.group && { group: text(o.group, 60) }), ...(o.img && { img: text(o.img, 300) }),
    ...(o.approx && { approx: text(o.approx, 100) }), ...(o.flip && { flip: true }), ...(o.locked && { locked: true }), ...(o.fixed && { fixed: true }), ...(o.pinned && { pinned: true }), ...(o.hidden && { hidden: true }),
  };
}

export function loadProject(json) {
  let d;
  try { d = JSON.parse(json); } catch { bad(); }
  if (d?.format !== FORMAT) bad();
  if (d.version !== VERSION) throw new Error('この編集データは、別の版で保存されたため開けません。');
  try {
    const images = {};
    for (const [k, v] of Object.entries(d.images)) images[text(k, 300)] = /^data:image\/(png|jpeg|gif|bmp);base64,[A-Za-z0-9+/=]*$/.test(v) ? v : bad();
    const edges = {};
    for (const [k, v] of Object.entries(d.sheet.edges)) edges[/^[hv]:\d+:\d+$/.test(k) ? k : bad()] = edge(v);
    const sizes = (v) => list(v, 20000).map((n) => number(n, 0, 5000));
    const range = (g) => ({ r1: number(g.r1, 0), c1: number(g.c1, 0), r2: number(g.r2, 0), c2: number(g.c2, 0) });
    return {
      title: text(d.title), images,
      sheet: {
        cols: sizes(d.sheet.cols), rows: sizes(d.sheet.rows), defCol: number(d.sheet.defCol, 0, 5000), defRow: number(d.sheet.defRow, 0, 5000), edges,
        regions: list(d.sheet.regions, 200000).map(range), merges: list(d.sheet.merges, 200000).map((g) => { const m = range(g); return m.r1 <= m.r2 && m.c1 <= m.c2 ? m : bad(); }),
        cells: list(d.sheet.cells, 200000).map((c) => ({ r: number(c.r, 0), c: number(c.c, 0), rs: number(c.rs, 1), cs: number(c.cs, 1), ...style({ ...c, text: c.text }) })),
      },
      objects: list(d.objects, 20000).map(object),
      taken: list(d.taken, 20000).map(ref),
      notes: list(d.notes, 100).map((n) => text(n)),
      source: d.source && { fileName: text(d.source.fileName), sheetName: text(d.source.sheetName), bytes: d.source.data ? fromBase64(d.source.data) : null },
    };
  } catch {
    return bad();
  }
}
