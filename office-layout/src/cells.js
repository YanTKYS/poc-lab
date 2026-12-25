// セルと罫線で描かれた配置を読み、部品の候補を見つける。
//
// sheet = { cols, rows（px の配列）, defCol, defRow, cells, merges, edges, regions }
//   cells  : 値か塗りつぶしのあるセル。結合セルは1つにまとめる（rs, cs が行数・列数）
//   merges : 結合セルの範囲。文字も塗りもないものを含む
//   edges  : 罫線。'h:r:c' はセル(r,c)の上の線、'v:r:c' は左の線。隣り合うセルの指定を合わせたもの
//   regions: 部品の候補になる、四角いセル範囲
import { kid, kids, isTrue } from './xml.js';
import { LIMITS, displayValue, richText } from './workbook.js';
import { axesOf, cellsIn, contains, covers, overlaps, parseRange, parseRef, rangeToRef } from './grid.js';

export const BORDER_PX = { hair: 0.5, dotted: 1, dashed: 1, dashDot: 1, dashDotDot: 1, thin: 1, double: 3, medium: 2, mediumDashed: 2, mediumDashDot: 2, mediumDashDotDot: 2, slantDashDot: 2, thick: 3 };
const WHITE = '#ffffff';

export function readCells(wb, root, notes) {
  const { xfs, mdw } = wb.styles;
  const format = kid(root, 'sheetFormatPr')?.attrs ?? {};
  const base = Number(format.baseColWidth ?? 8);
  const defCol = format.defaultColWidth ? Math.round(Number(format.defaultColWidth) * mdw) : Math.ceil((base * mdw + 5) / 8) * 8;
  const defRow = (Number(format.defaultRowHeight ?? 15) * 96) / 72;

  const rowNodes = kids(kid(root, 'sheetData'), 'row');
  const byPos = new Map();
  const rowSizes = new Map();
  let count = 0;
  let clipped = false;
  let unsolved = 0;
  let maxR = -1;
  let maxC = -1;
  const used = (r, c) => { maxR = Math.max(maxR, r); maxC = Math.max(maxC, c); };
  const formulas = new Set();
  let nextRow = 0;
  for (const row of rowNodes) {
    const r = row.attrs.r ? Number(row.attrs.r) - 1 : nextRow;
    nextRow = r + 1;
    if (r >= LIMITS.rows) { clipped ||= row.children.length > 0; continue; }
    if (isTrue(row.attrs.hidden)) rowSizes.set(r, 0);
    else if (row.attrs.ht) rowSizes.set(r, (Number(row.attrs.ht) * 96) / 72);
    let nextCol = 0;
    for (const cell of kids(row, 'c')) {
      const c = parseRef(cell.attrs.r)?.c ?? nextCol;
      nextCol = c + 1;
      if (++count > LIMITS.cells) throw new Error('セルの数が多すぎます。配置図のあるシートだけのブックで試してください。');
      const xf = xfs[Number(cell.attrs.s ?? 0)];
      const v = kid(cell, 'v')?.text;
      let text = '';
      if (cell.attrs.t === 's') text = wb.strings[Number(v)] ?? '';
      else if (cell.attrs.t === 'inlineStr') text = kid(cell, 'is') ? richText(kid(cell, 'is')) : '';
      else if (cell.attrs.t === 'b') text = v === '1' ? 'TRUE' : 'FALSE';
      else if (cell.attrs.t === 'str' || cell.attrs.t === 'e') text = v ?? '';
      else if (v != null && v !== '') text = displayValue(v, xf, wb.date1904);
      const visible = text !== '' || xf?.fill.css || Object.keys(xf?.border ?? {}).length;
      if (c >= LIMITS.cols) { clipped ||= !!visible; continue; }
      if (kid(cell, 'f')) { formulas.add(`${r},${c}`); if (!v) unsolved++; }
      byPos.set(`${r},${c}`, { r, c, text, xf });
      if (visible) used(r, c);
    }
  }
  const allMerges = kids(kid(root, 'mergeCells'), 'mergeCell').map((m) => parseRange(m.attrs.ref)).filter(Boolean);
  const merges = allMerges.filter((m) => m.r2 < LIMITS.rows && m.c2 < LIMITS.cols);
  const farMerges = allMerges.filter((m) => !merges.includes(m)); // 読み取り範囲を超える結合。部品にしない
  for (const m of merges) if (byPos.has(`${m.r1},${m.c1}`)) used(m.r2, m.c2);

  const cols = Array(maxC + 1).fill(defCol);
  for (const { attrs } of kids(kid(root, 'cols'), 'col')) {
    const px = isTrue(attrs.hidden) ? 0 : attrs.width != null ? Math.round(Number(attrs.width) * mdw) : defCol;
    // 使っている範囲より右の列幅も、図形の位置の計算に要る
    for (let c = Number(attrs.min) - 1; c < Math.min(Number(attrs.max), LIMITS.cols); c++) {
      while (cols.length <= c) cols.push(defCol);
      cols[c] = px;
    }
  }
  const rows = Array.from({ length: Math.max(maxR + 1, ...[...rowSizes.keys()].map((r) => r + 1), 0) }, (_, r) => rowSizes.get(r) ?? defRow);

  const mergeAt = new Map();
  for (const m of merges) for (const [r, c] of cellsIn(m)) mergeAt.set(`${r},${c}`, m);

  // 罫線：隣り合うセルの両方の指定のうち、太い方を採る。結合の内側の線は表示されない
  const edges = {};
  const addEdge = (key, edge) => {
    if (edge && (!edges[key] || BORDER_PX[edge.style] > BORDER_PX[edges[key].style])) edges[key] = edge;
  };
  const cells = [];
  const approx = { fill: 0, rotation: 0, diagonal: 0 };
  for (const { r, c, text, xf } of byPos.values()) {
    const m = mergeAt.get(`${r},${c}`);
    const b = xf?.border ?? {};
    if (!m || r === m.r1) addEdge(`h:${r}:${c}`, b.top);
    if (!m || r === m.r2) addEdge(`h:${r + 1}:${c}`, b.bottom);
    if (!m || c === m.c1) addEdge(`v:${r}:${c}`, b.left);
    if (!m || c === m.c2) addEdge(`v:${r}:${c + 1}`, b.right);
    if (b.diagonal) approx.diagonal++;
    if (m && (r !== m.r1 || c !== m.c1)) continue;
    const fill = xf?.fill.css ?? null;
    if (!text && !fill) continue;
    if (xf?.fill.approx) approx.fill++;
    if (text && xf?.rotation && xf.rotation !== 255) approx.rotation++;
    cells.push({
      r, c, rs: m ? m.r2 - m.r1 + 1 : 1, cs: m ? m.c2 - m.c1 + 1 : 1, text, fill,
      size: ((xf?.font?.size ?? 11) * 96) / 72, bold: !!xf?.font?.bold, color: xf?.font?.color ?? '#000000',
      align: { center: 'center', centerContinuous: 'center', distributed: 'center', right: 'right' }[xf?.h] ?? (xf?.h || !/^[-\d.,/%]+$/.test(text) ? 'left' : 'right'),
      valign: { top: 'top', center: 'middle', distributed: 'middle', justify: 'top' }[xf?.v] ?? 'bottom',
      wrap: !!xf?.wrap, vertical: xf?.rotation === 255,
    });
  }
  if (clipped) notes.push(`${LIMITS.rows}行・${LIMITS.cols}列を超える部分は表示していません（元のブックには残ります）。`);
  if (unsolved) notes.push(`計算結果が保存されていない数式 ${unsolved} 個は、空欄で表示しています。`);
  if (approx.fill) notes.push(`網かけ・グラデーションのセル ${approx.fill} 個は、単色で表示しています。`);
  if (approx.rotation) notes.push(`斜め・横倒しの文字のセル ${approx.rotation} 個は、普通の横書きで表示しています。`);
  if (approx.diagonal) notes.push(`セルの斜め線（${approx.diagonal} 個）は表示していません。`);

  const sheet = { cols, rows, defCol, defRow, cells, merges: allMerges, edges, regions: [] };
  return { sheet, merges, farMerges, mergeAt, formulas, byPos, size: { rows: maxR + 1, cols: maxC + 1 } };
}

const isFloor = (fill) => !fill || fill === WHITE;

/**
 * 部品の候補を探す。罫線で囲まれた範囲か、まわりと違う色で塗られた範囲のうち、四角いものを候補にする。
 * 部屋の外枠のように中に机があるものは四角にならないため、自然に背景に残る。
 */
export function findRegions({ sheet, mergeAt, formulas, size }, excluded) {
  const { rows, cols } = size;
  const fillAt = new Map();
  for (const cell of sheet.cells) for (const [r, c] of cellsIn(rangeOfCell(cell))) fillAt.set(`${r},${c}`, isFloor(cell.fill) ? null : cell.fill);
  const seen = new Uint8Array(rows * cols);
  const regions = [];
  const skipped = { shape: 0, formula: 0, table: 0 };
  const steps = [[-1, 0, 'h', 0, 0], [1, 0, 'h', 1, 0], [0, -1, 'v', 0, 0], [0, 1, 'v', 0, 1]];
  for (let start = 0; start < rows * cols; start++) {
    if (seen[start]) continue;
    seen[start] = 1;
    const queue = [start];
    const box = { r1: Infinity, c1: Infinity, r2: -1, c2: -1 };
    let closed = true;
    const fill = fillAt.get(`${Math.floor(start / cols)},${start % cols}`) ?? null;
    for (let i = 0; i < queue.length; i++) {
      const [r, c] = [Math.floor(queue[i] / cols), queue[i] % cols];
      box.r1 = Math.min(box.r1, r); box.r2 = Math.max(box.r2, r);
      box.c1 = Math.min(box.c1, c); box.c2 = Math.max(box.c2, c);
      const m = mergeAt.get(`${r},${c}`);
      for (const [dr, dc, o, er, ec] of steps) {
        const [nr, nc] = [r + dr, c + dc];
        const hasEdge = !!sheet.edges[`${o}:${r + er}:${c + ec}`];
        const inside = nr >= 0 && nc >= 0 && nr < rows && nc < cols;
        const n = inside ? mergeAt.get(`${nr},${nc}`) : null;
        const joined = inside && (m || n ? m === n : !hasEdge && (fillAt.get(`${nr},${nc}`) ?? null) === fill);
        if (!joined) { closed &&= hasEdge; continue; }
        const next = nr * cols + nc;
        if (!seen[next]) { seen[next] = 1; queue.push(next); }
      }
    }
    if (!fill && !closed) continue; // 囲まれても塗られてもいない＝床や余白
    if ((box.r2 - box.r1 + 1) * (box.c2 - box.c1 + 1) !== queue.length) {
      if (fill) skipped.shape++;
      continue;
    }
    if (excluded.some((g) => overlaps(g, box))) { skipped.table++; continue; }
    if (queue.some((i) => formulas.has(`${Math.floor(i / cols)},${i % cols}`))) { skipped.formula++; continue; }
    regions.push(box);
  }
  return { regions, skipped };
}

export const rangeOfCell = ({ r, c, rs, cs }) => ({ r1: r, c1: c, r2: r + rs - 1, c2: c + cs - 1 });

/** 範囲の1辺の罫線の番地 */
export function sideKeys(g, side) {
  const keys = [];
  if (side === 'top' || side === 'bottom') for (let c = g.c1; c <= g.c2; c++) keys.push(`h:${side === 'top' ? g.r1 : g.r2 + 1}:${c}`);
  else for (let r = g.r1; r <= g.r2; r++) keys.push(`v:${r}:${side === 'left' ? g.c1 : g.c2 + 1}`);
  return keys;
}
export const SIDES = ['top', 'right', 'bottom', 'left'];

const touching = (key) => {
  const [o, r, c] = key.split(':');
  const [nr, nc] = [Number(r), Number(c)];
  return [[nr, nc], o === 'h' ? [nr - 1, nc] : [nr, nc - 1]];
};
const inRegion = (sheet, r, c) => sheet.regions.some((g) => contains(g, r, c));

/**
 * 範囲の1辺が壁などの長い線の一部なら、その線を返す（部品を動かしても残す線）。
 * 両端の先に同じ線があれば、部品の線で上書きされていても、壁が続いているとみなす。
 */
export function wallEdge(sheet, g, side) {
  const keys = sideKeys(g, side);
  const beyond = (key, d) => {
    const [o, r, c] = key.split(':');
    const next = o === 'h' ? `h:${r}:${Number(c) + d}` : `v:${Number(r) + d}:${c}`;
    return touching(next).some(([nr, nc]) => inRegion(sheet, nr, nc)) ? null : sheet.edges[next];
  };
  const same = (a, b) => a && b && a.style === b.style && a.color === b.color;
  const [before, after] = [beyond(keys[0], -1), beyond(keys[keys.length - 1], 1)];
  if (same(before, after)) return before;
  return [[before, sheet.edges[keys[0]]], [after, sheet.edges[keys[keys.length - 1]]]].find(([a, b]) => same(a, b))?.[0] ?? null;
}

/** 部品にした範囲（ranges）を取り除いた後に残る罫線 */
export function remainingEdges(sheet, ranges) {
  const taken = new Set();
  const rest = new Set();
  for (const g of ranges) for (const [r, c] of cellsIn(g)) taken.add(`${r},${c}`);
  for (const g of sheet.regions) if (!ranges.some((t) => covers(t, g))) for (const [r, c] of cellsIn(g)) rest.add(`${r},${c}`);
  const out = {};
  for (const [key, edge] of Object.entries(sheet.edges)) {
    const near = touching(key).map(([r, c]) => `${r},${c}`);
    if (!near.some((k) => taken.has(k)) || near.some((k) => rest.has(k))) out[key] = edge;
  }
  for (const g of ranges) {
    for (const side of SIDES) {
      const wall = wallEdge(sheet, g, side);
      if (wall) for (const key of sideKeys(g, side)) out[key] = wall;
    }
  }
  return out;
}

/** セル範囲を部品（図の1要素）にする。色・文字・枠線は、範囲の中の代表的なものを使う */
export function partFromRange(sheet, g) {
  const { x, y } = axesOf(sheet);
  const inside = sheet.cells.filter((c) => overlaps(g, rangeOfCell(c)));
  const texts = inside.filter((c) => c.text).sort((a, b) => a.r - b.r || a.c - b.c);
  const main = texts[0] ?? inside[0];
  const sides = SIDES.filter((s) => !wallEdge(sheet, g, s)).flatMap((s) => sideKeys(g, s)).map((k) => sheet.edges[k]).filter(Boolean);
  return {
    shape: 'rect',
    x: x.start(g.c1), y: y.start(g.r1), w: x.start(g.c2 + 1) - x.start(g.c1), h: y.start(g.r2 + 1) - y.start(g.r1), rot: 0,
    text: texts.map((t) => t.text).join('\n'),
    fill: inside.find((c) => c.fill)?.fill ?? null,
    stroke: sides.length ? sides[0].color : null,
    sw: sides.length ? BORDER_PX[sides[0].style] ?? 1 : 1,
    size: main?.size ?? 14.67, bold: !!main?.bold, color: main?.color ?? '#000000',
    align: main?.align ?? 'center', valign: main?.valign ?? 'middle', vertical: !!main?.vertical, wrap: !!main?.wrap || texts.length > 1,
    src: { type: 'cells', ref: rangeToRef(g) },
  };
}

/** 結合セルを途中で切らないように範囲を広げる（空の結合セルも対象） */
export function expandToMerges(sheet, range) {
  let g = { ...range };
  for (let changed = true; changed;) {
    changed = false;
    for (const m of sheet.merges) {
      if (overlaps(g, m) && !covers(g, m)) {
        g = { r1: Math.min(g.r1, m.r1), c1: Math.min(g.c1, m.c1), r2: Math.max(g.r2, m.r2), c2: Math.max(g.c2, m.c2) };
        changed = true;
      }
    }
  }
  return g;
}
