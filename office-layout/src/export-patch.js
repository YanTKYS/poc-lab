// 元のブックを保ったまま、対象シートのうち変えた部分だけを書き換える。
//
// - 触らない部品（ほかのシート・書式・画像・グラフなど）は、展開後の内容が元と同じ。
// - セルの部品は、移動先がセルの境目に合い、空いていれば、書式・結合・罫線ごとセルのまま動かす。
//   合わないものは、元のセルを空にして図形に変える（理由を report に残す）。
import { parseXml, kid, kids, prefixOf, applyEdits, appendEdit, setAttrs, encode } from './xml.js';
import { openWorkbook, relsPath } from './workbook.js';
import { importSheet } from './import.js';
import { anchorBox, axesOf, cellsIn, contains, covers, overlaps, parseRange, rangeToRef, refOf, parseRef } from './grid.js';
import { BORDER_PX, SIDES, partFromRange, rangeOfCell, remainingEdges, sideKeys, wallEdge } from './cells.js';
import { NS, anchorXml, editLeafXml, moved, newShapeXml } from './shape-xml.js';

const enc = new TextEncoder();
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export function exportPatched(doc, zip) {
  const wb = openWorkbook(doc.source.bytes, zip);
  const base = importSheet(wb, doc.source.sheetName);
  const files = { ...wb.files };
  const report = { kept: 0, edited: 0, cellsMoved: 0, toShape: 0, added: 0, deleted: 0, warnings: [] };
  const places = new Map(); // 部品 → 書いた場所（再取り込みでの照合に使う）
  const warn = (text) => { if (!report.warnings.includes(text)) report.warnings.push(text); };

  const shapes = patchCells(doc, wb, base, files, report, places, warn);
  patchDrawing(doc, wb, base, files, report, places, warn, shapes);
  doc.objects.forEach((o, i) => {
    if (places.get(o.id)?.type !== 'cells') return;
    const a = anchorBox(o);
    const hides = doc.objects.slice(0, i).some((p) => {
      const b = anchorBox(p);
      return places.get(p.id)?.type === 'shape' && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    });
    if (hides) warn(`Excelでは、セルはいつも図形の後ろに表示されます。画面で図形より前に置いたセルの部品は、図形に隠れます（例：${label(o)}）。`);
  });
  return { bytes: zip.zip(files), report, places };
}

const same = (a, b) => ['text', 'fill', 'size'].every((k) => a[k] === b[k]) && !moved(a, b);

// ---- セル ----------------------------------------------------------------
function patchCells(doc, wb, base, files, report, places, warn) {
  const { sheet, read } = base;
  const axes = axesOf(sheet);
  const taken = doc.taken.map(parseRange);
  const toShape = new Set();
  const plans = [];
  const stays = new Set();
  for (const o of doc.objects) {
    if (o.src?.type !== 'cells') continue;
    const from = parseRange(o.src.ref);
    const before = partFromRange(sheet, from);
    if (!o.src.copy && same(before, o)) {
      report.kept++;
      stays.add(o.src.ref);
      places.set(o.id, { type: 'cells', ref: o.src.ref });
    } else plans.push({ o, from, before });
  }
  const vacated = taken.filter((g) => !stays.has(rangeToRef(g)));
  const present = new Set(doc.objects.filter((o) => o.src?.type === 'cells' && !o.src.copy).map((o) => o.src.ref));
  report.deleted += taken.filter((g) => !present.has(rangeToRef(g))).length;
  if (!plans.length && !vacated.length) return toShape;

  // 結合セルの一部だけを動かすと、選んでいない部分まで壊れる。画面では起きないが、編集データが食い違う場合に備えて止める
  if (vacated.some((g) => sheet.merges.some((m) => overlaps(g, m) && !covers(g, m)))) {
    throw new Error('部品の範囲が、元のブックの結合セルと合いません。元のブックには反映できません。');
  }

  const isVacated = (r, c) => vacated.some((g) => contains(g, r, c));
  const edges = remainingEdges(sheet, vacated);
  const cellAt = new Map(sheet.cells.flatMap((cell) => [...cellsIn(rangeOfCell(cell))].map(([r, c]) => [`${r},${c}`, cell])));
  const claimed = new Set();
  const floorOf = (g) => {
    for (const [r, c] of [[g.r1 - 1, g.c1], [g.r1, g.c1 - 1], [g.r2 + 1, g.c1], [g.r1, g.c2 + 1]]) {
      if (r >= 0 && c >= 0 && !sheet.regions.some((q) => contains(q, r, c)) && !isVacated(r, c) && !cellAt.get(`${r},${c}`)?.text && !read.mergeAt.has(`${r},${c}`)) {
        return { style: read.byPos.has(`${r},${c}`) ? styleOf(wb, base, r, c) : null, fill: cellAt.get(`${r},${c}`)?.fill ?? null };
      }
    }
    return { style: null, fill: null };
  };

  // セルのまま動かせるかを調べる。動かせないときは理由を返す
  const target = ({ o, from, before }) => {
    if (o.rot) return '回転した';
    if (Math.abs(o.w - before.w) > 0.5 || Math.abs(o.h - before.h) > 0.5) return '大きさを変えた';
    const [c, r] = [axes.x.nearest(o.x), axes.y.nearest(o.y)];
    const g = { r1: r, c1: c, r2: r + from.r2 - from.r1, c2: c + from.c2 - from.c1 };
    if (Math.abs(axes.x.start(c) - o.x) > 1 || Math.abs(axes.y.start(r) - o.y) > 1) return 'セルの境目に合わない位置に置いた';
    if (Math.abs(axes.x.start(g.c2 + 1) - o.x - o.w) > 1 || Math.abs(axes.y.start(g.r2 + 1) - o.y - o.h) > 1) return '列幅や行の高さが違う場所に置いた';
    const floor = floorOf(from).fill;
    for (const [i, j] of cellsIn(g)) {
      const key = `${i},${j}`;
      const cell = cellAt.get(key);
      const free = isVacated(i, j) || (!read.mergeAt.has(key) && !read.formulas.has(key) && !cell?.text && (!cell?.fill || cell.fill === floor || cell.fill === '#ffffff'));
      if (!free || claimed.has(key) || base.excluded.some((e) => contains(e, i, j))) return '文字・色・数式のあるセルや、ほかの部品と重なる位置に置いた';
      if ((i > g.r1 && edges[`h:${i}:${j}`]) || (j > g.c1 && edges[`v:${i}:${j}`])) return '罫線をまたぐ位置に置いた';
    }
    return g;
  };
  const moves = [];
  for (const plan of plans) {
    const g = target(plan);
    if (typeof g === 'string') {
      toShape.add(plan.o.id);
      report.toShape++;
      warn(`${g}部品は、セルから図形に変えました（例：${label(plan.o)}）。`);
      continue;
    }
    for (const [r, c] of cellsIn(g)) claimed.add(`${r},${c}`);
    moves.push({ ...plan, to: g });
    if (moved(plan.before, plan.o) || plan.o.src.copy) report.cellsMoved++; else report.edited++;
    places.set(plan.o.id, { type: 'cells', ref: rangeToRef(g) });
  }

  const styles = new StyleWriter(wb);
  const nodes = new Map();
  for (const row of kids(kid(wb.tree(base.info.path), 'sheetData'), 'row')) {
    let next = 0;
    for (const cell of kids(row, 'c')) {
      const p = parseRef(cell.attrs.r) ?? { r: Number(row.attrs.r) - 1, c: next };
      next = p.c + 1;
      nodes.set(`${p.r},${p.c}`, cell);
    }
  }
  const src = wb.text(base.info.path);
  const out = new Map(); // 'r,c' → {s, body}（body は t 属性と中身）
  for (const g of vacated) {
    const floor = floorOf(g);
    for (const [r, c] of cellsIn(g)) out.set(`${r},${c}`, { s: floor.style, body: null });
  }
  for (const { o, from, before, to } of moves) {
    const fill = o.fill !== before.fill ? { fill: o.fill } : null;
    const size = o.size !== before.size ? { size: (o.size * 72) / 96 } : null;
    const lines = o.text.split('\n');
    const withText = sheet.cells.filter((c) => c.text && overlaps(from, rangeOfCell(c))).sort((a, b) => a.r - b.r || a.c - b.c);
    // セルごとの行数で切り分けられるなら元のセルに1つずつ、できなければ先頭のセルにまとめる
    const parts = new Map();
    if (o.text !== before.text) {
      const counts = withText.map((c) => c.text.split('\n').length);
      const fits = counts.reduce((s, n) => s + n, 0) === lines.length;
      const first = withText[0] ?? { r: from.r1, c: from.c1 };
      let at = 0;
      withText.forEach((c, i) => { parts.set(`${c.r},${c.c}`, fits ? lines.slice(at, at += counts[i]).join('\n') : ''); });
      if (!fits) parts.set(`${first.r},${first.c}`, o.text);
    }
    for (const [r, c] of cellsIn(from)) {
      const node = nodes.get(`${r},${c}`);
      const text = parts.get(`${r},${c}`);
      let body = node && kid(node, 'v') || node && kid(node, 'is') ? { t: node.attrs.t, inner: src.slice(node.innerStart, node.innerEnd) } : null;
      if (text !== undefined) body = text ? { t: 'inlineStr', inner: `<is><t xml:space="preserve">${encode(text)}</t></is>` } : null;
      const s = fill || size || node ? styles.derive(node?.attrs.s ?? '0', { ...fill, ...size }) : null;
      out.set(`${to.r1 + r - from.r1},${to.c1 + c - from.c1}`, { s, body });
    }
    // 罫線：部品の外周と内側の線を、動かした先に写す。壁に接していた辺は、ほかの辺と同じ線にする
    const copy = (key, edge) => {
      const [k, r, c] = key.split(':');
      const dest = `${k}:${Number(r) + to.r1 - from.r1}:${Number(c) + to.c1 - from.c1}`;
      if (!edges[dest] || BORDER_PX[edge.style] > BORDER_PX[edges[dest].style]) edges[dest] = edge;
    };
    for (const side of SIDES) {
      const wall = wallEdge(sheet, from, side);
      for (const key of sideKeys(from, side)) {
        const edge = wall ? (o.stroke ? sideEdge(sheet, from) : null) : sheet.edges[key];
        if (edge) copy(key, edge);
      }
    }
    for (const [r, c] of cellsIn(from)) {
      if (r > from.r1 && sheet.edges[`h:${r}:${c}`]) copy(`h:${r}:${c}`, sheet.edges[`h:${r}:${c}`]);
      if (c > from.c1 && sheet.edges[`v:${r}:${c}`]) copy(`v:${r}:${c}`, sheet.edges[`v:${r}:${c}`]);
    }
  }

  // 影響を受けるセルとその周囲1マスについて、あるべき罫線になるように書式を作る
  const area = new Set();
  for (const g of [...vacated, ...moves.map((m) => m.to)]) {
    for (const [r, c] of cellsIn({ r1: Math.max(0, g.r1 - 1), c1: Math.max(0, g.c1 - 1), r2: g.r2 + 1, c2: g.c2 + 1 })) area.add(`${r},${c}`);
  }
  const merges = [...read.merges.filter((m) => !vacated.some((g) => overlaps(g, m))), ...moves.flatMap(({ from, to }) => read.merges.filter((m) => overlaps(from, m)).map((m) => ({
    r1: m.r1 + to.r1 - from.r1, c1: m.c1 + to.c1 - from.c1, r2: m.r2 + to.r1 - from.r1, c2: m.c2 + to.c1 - from.c1,
  })))];
  const around = (map, r, c) => ({ top: map[`h:${r}:${c}`], bottom: map[`h:${r + 1}:${c}`], left: map[`v:${r}:${c}`], right: map[`v:${r}:${c + 1}`] });
  const eq = (a, b) => SIDES.every((s) => a[s]?.style === b[s]?.style && a[s]?.color === b[s]?.color);
  for (const key of area) {
    const [r, c] = key.split(',').map(Number);
    const want = around(edges, r, c);
    if (!out.has(key)) {
      if (eq(want, around(sheet.edges, r, c))) continue;
      const node = nodes.get(key);
      const body = node && node.innerStart !== node.innerEnd ? { t: node.attrs.t, inner: src.slice(node.innerStart, node.innerEnd) } : null;
      out.set(key, { s: node?.attrs.s ?? null, body });
    }
    const cell = out.get(key);
    if (cell.s != null || SIDES.some((s) => want[s])) cell.s = styles.derive(cell.s ?? '0', { border: want });
  }

  files[base.info.path] = enc.encode(writeSheet(wb, base, out, merges));
  styles.save(files);
  if (moves.length || vacated.length) {
    if (read.formulas.size) warn('シート内の数式は変えていません。動かしたセルを参照している数式がないか、Excelで確認してください。');
    const root = wb.tree(base.info.path);
    if (kid(root, 'conditionalFormatting') || kid(root, 'dataValidations')) warn('条件付き書式・入力規則は、元の番地に残っています。');
    if (wb.rels(base.info.path).some((r) => /comments/i.test(r.type))) warn('コメント（メモ）は、元の番地に残っています。');
  }
  return toShape;
}

const label = (o) => (o.text || o.title || '名称なし').split('\n')[0].slice(0, 20);
const styleOf = (wb, base, r, c) => {
  const row = kids(kid(wb.tree(base.info.path), 'sheetData'), 'row').find((n) => Number(n.attrs.r) === r + 1);
  return kids(row, 'c').find((n) => n.attrs.r === refOf(r, c))?.attrs.s ?? null;
};
function sideEdge(sheet, g) {
  for (const side of SIDES) if (!wallEdge(sheet, g, side)) for (const k of sideKeys(g, side)) if (sheet.edges[k]) return sheet.edges[k];
  return null;
}

function writeSheet(wb, base, out, merges) {
  const src = wb.text(base.info.path);
  const root = wb.tree(base.info.path);
  const p = prefixOf(root);
  const data = kid(root, 'sheetData');
  const cellXml = (r, c, { s, body }) => {
    const attrs = `r="${refOf(r, c)}"${s != null ? ` s="${s}"` : ''}${body?.t ? ` t="${body.t}"` : ''}`;
    return body ? `<${p}c ${attrs}>${body.inner}</${p}c>` : s != null ? `<${p}c ${attrs}/>` : '';
  };
  const byRow = new Map();
  for (const [key, cell] of out) {
    const [r, c] = key.split(',').map(Number);
    if (!byRow.has(r)) byRow.set(r, new Map());
    byRow.get(r).set(c, cell);
  }
  const edits = [];
  const rowsOut = [];
  let nextRow = 0;
  for (const row of kids(data, 'row')) {
    const r = row.attrs.r ? Number(row.attrs.r) - 1 : nextRow;
    nextRow = r + 1;
    const changed = byRow.get(r);
    if (!changed) { rowsOut.push([r, src.slice(row.start, row.end)]); continue; }
    byRow.delete(r);
    const cells = new Map();
    let nextCol = 0;
    for (const cell of kids(row, 'c')) {
      const c = parseRef(cell.attrs.r)?.c ?? nextCol;
      nextCol = c + 1;
      cells.set(c, src.slice(cell.start, cell.end));
    }
    for (const [c, cell] of changed) cells.set(c, cellXml(r, c, cell));
    const head = setAttrs(src.slice(row.start, row.innerStart).replace(/\s*\/>$/, '>'), { spans: null });
    rowsOut.push([r, `${head}${[...cells].sort((a, b) => a[0] - b[0]).map((e) => e[1]).join('')}</${row.name}>`]);
  }
  for (const [r, cells] of byRow) {
    const inner = [...cells].sort((a, b) => a[0] - b[0]).map(([c, cell]) => cellXml(r, c, cell)).join('');
    if (inner) rowsOut.push([r, `<${p}row r="${r + 1}">${inner}</${p}row>`]);
  }
  const open = src.slice(data.start, data.innerStart).replace(/\s*\/>$/, '>');
  edits.push({ start: data.start, end: data.end, text: `${open}${rowsOut.sort((a, b) => a[0] - b[0]).map((e) => e[1]).join('')}</${data.name}>` });

  const old = kid(root, 'mergeCells');
  // 読み取り範囲の外にある結合は、そのまま残す
  const far = kids(old, 'mergeCell').map((m) => m.attrs.ref).filter((ref) => !base.read.merges.some((m) => rangeToRef(m) === ref));
  const refs = [...merges.map(rangeToRef), ...far];
  const text = refs.length ? `<${p}mergeCells count="${refs.length}">${refs.map((ref) => `<${p}mergeCell ref="${ref}"/>`).join('')}</${p}mergeCells>` : '';
  if (old) edits.push({ start: old.start, end: old.end, text });
  else if (text) {
    const before = ['sheetData', 'sheetCalcPr', 'sheetProtection', 'protectedRanges', 'scenarios', 'autoFilter', 'sortState', 'dataConsolidate', 'customSheetViews'];
    const at = root.children.filter((c) => before.includes(c.local)).pop();
    if (at === data) edits[0].text += text; else edits.push({ start: at.end, end: at.end, text });
  }
  const dim = kid(root, 'dimension');
  const range = parseRange(dim?.attrs.ref);
  if (range) {
    for (const key of out.keys()) {
      const [r, c] = key.split(',').map(Number);
      range.r1 = Math.min(range.r1, r); range.r2 = Math.max(range.r2, r);
      range.c1 = Math.min(range.c1, c); range.c2 = Math.max(range.c2, c);
    }
    edits.push({ start: dim.start, end: dim.end, text: `<${dim.name} ref="${rangeToRef(range)}"/>` });
  }
  return applyEdits(src, edits);
}

/** styles.xml の末尾に、元の書式を少し変えた書式を追加する（既存の書式は変えない） */
class StyleWriter {
  constructor(wb) {
    this.wb = wb;
    this.src = wb.stylesPath ? wb.text(wb.stylesPath) : null;
    this.root = wb.stylesPath ? wb.tree(wb.stylesPath) : null;
    this.added = { fonts: [], fills: [], borders: [], cellXfs: [] };
    this.cache = new Map();
    this.p = this.root ? prefixOf(this.root) : '';
    this.xfs = kids(kid(this.root, 'cellXfs'), 'xf').map((n) => this.src.slice(n.start, n.end));
  }

  add(group, xml) {
    const at = this.added[group].indexOf(xml);
    const n = kid(this.root, group)?.children.length ?? 0;
    return n + (at >= 0 ? at : this.added[group].push(xml) - 1);
  }

  derive(s, change) {
    if (!this.root || !Object.keys(change).length) return s;
    const key = JSON.stringify([s, change]);
    if (this.cache.has(key)) return this.cache.get(key);
    const { p } = this;
    const xf = this.xfs[Number(s)] ?? this.xfs[0];
    const attrs = parseXml(xf.replace(/^<[\w:]+/, '<x').replace(/<\/[\w:]+>$/, xf.endsWith('/>') ? '$&' : '</x>')).attrs;
    const set = {};
    if ('fill' in change) {
      set.fillId = change.fill ? this.add('fills', `<${p}fill><${p}patternFill patternType="solid"><${p}fgColor rgb="FF${change.fill.slice(1).toUpperCase()}"/><${p}bgColor indexed="64"/></${p}patternFill></${p}fill>`) : 0;
      set.applyFill = 1;
    }
    if ('size' in change) {
      const font = kids(kid(this.root, 'fonts'), 'font')[Number(attrs.fontId ?? 0)];
      const xml = this.src.slice(font.start, font.end);
      const sz = kid(font, 'sz');
      const tag = `<${p}sz val="${Math.round(change.size * 100) / 100}"/>`;
      set.fontId = this.add('fonts', sz ? applyEdits(xml, [{ start: sz.start - font.start, end: sz.end - font.start, text: tag }]) : applyEdits(xml, [{ ...appendEdit(this.src, font, tag), start: font.innerEnd - font.start, end: font.innerEnd - font.start }]));
      set.applyFont = 1;
    }
    if (change.border) {
      const side = (name) => {
        const e = change.border[name];
        return e ? `<${p}${name} style="${e.style}"><${p}color rgb="FF${e.color.slice(1).toUpperCase()}"/></${p}${name}>` : `<${p}${name}/>`;
      };
      set.borderId = this.add('borders', `<${p}border>${['left', 'right', 'top', 'bottom'].map(side).join('')}<${p}diagonal/></${p}border>`);
      set.applyBorder = 1;
    }
    const text = xf.replace(/^<[^>]*>/, (tag) => setAttrs(tag, set));
    const id = String(this.add('cellXfs', text));
    this.xfs[Number(id)] = text;
    this.cache.set(key, id);
    return id;
  }

  save(files) {
    const edits = [];
    for (const [group, list] of Object.entries(this.added)) {
      if (!list.length) continue;
      const node = kid(this.root, group);
      const head = this.src.slice(node.start, node.innerStart);
      edits.push({ start: node.start, end: node.innerStart, text: setAttrs(head, { count: node.children.length + list.length }) });
      edits.push({ start: node.innerEnd, end: node.innerEnd, text: list.join('') });
    }
    if (edits.length) files[this.wb.stylesPath] = enc.encode(applyEdits(this.src, edits));
  }
}

// ---- 図形 ----------------------------------------------------------------
function patchDrawing(doc, wb, base, files, report, places, warn, toShape) {
  const axes = axesOf(base.sheet);
  const path = base.drawingPath;
  const src = path ? wb.text(path) : null;
  const root = path ? wb.tree(path) : null;
  const before = new Map(base.objects.map((o) => [o.src.key, o]));
  const PARTS = ['sp', 'cxnSp', 'pic', 'grpSp', 'graphicFrame', 'contentPart', 'AlternateContent'];
  const nodeOf = (key) => {
    const [i, ...rest] = key.split('/').map(Number);
    return rest.reduce((n, k) => n.children.filter((c) => PARTS.includes(c.local))[k], root.children[i].children.find((c) => PARTS.includes(c.local)));
  };
  let maxId = root ? Math.max(1, ...[...src.matchAll(/cNvPr\b[^>]*?\sid="(\d+)"/g)].map((m) => Number(m[1]))) : 1;
  const idOf = (key) => Number(kid(nodeOf(key).children.find((c) => /^nv/.test(c.local)), 'cNvPr')?.attrs.id);

  const shapes = doc.objects.filter((o) => o.src?.type === 'drawing' || !o.src || toShape.has(o.id));
  const originals = new Map(shapes.filter((o) => o.src?.type === 'drawing' && !o.src.copy).map((o) => [o.src.key, o]));
  report.deleted += [...before.keys()].filter((k) => !originals.has(k)).length;

  // グループは、中身がすべて元のままで、重なり順も続いているときだけそのまま残す
  const groups = new Map();
  for (const key of before.keys()) if (key.includes('/')) groups.set(key.split('/')[0], [...(groups.get(key.split('/')[0]) ?? []), key]);
  const intact = new Set();
  for (const [g, keys] of groups) {
    const at = shapes.findIndex((o) => o.src?.key === keys[0] && !o.src.copy);
    if (keys.every((k, i) => { const o = shapes[at + i]; return o && !o.src?.copy && o.src?.key === k && same(before.get(k), o); })) intact.add(g);
    else if (keys.some((k) => before.get(k).pinned)) throw new Error('解除すると壊れるグループの中身が、元のブックと違います。元のブックには反映できません。');
    else if (keys.some((k) => originals.has(k))) warn('中の部品を変えたグループは、グループを解除して1つずつの図形にしました。');
  }

  const chunks = [];
  const done = new Set();
  let changed = false;
  for (const o of shapes) {
    if (o.src?.type !== 'drawing') {
      const id = ++maxId;
      changed = true;
      if (!toShape.has(o.id)) report.added++;
      places.set(o.id, { type: 'shape', id });
      chunks.push(anchorXml(o, axes, newShapeXml(o, id, `${o.title || '部品'} ${id}`), root ? prefixOf(root) || 'xdr:' : 'xdr:'));
      continue;
    }
    const { key, copy } = o.src;
    const [top] = key.split('/');
    const anchor = root.children[Number(top)];
    const old = before.get(key);
    if (!copy && intact.has(top)) {
      if (!done.has(top)) chunks.push(src.slice(anchor.start, anchor.end));
      done.add(top);
      report.kept++;
      places.set(o.id, { type: 'shape', id: idOf(key) });
      continue;
    }
    if (o.locked) {
      chunks.push(src.slice(anchor.start, anchor.end));
      report.kept++;
      continue;
    }
    const isMoved = moved(old, o);
    if (!copy && !key.includes('/') && same(old, o)) {
      chunks.push(src.slice(anchor.start, anchor.end));
      report.kept++;
      places.set(o.id, { type: 'shape', id: idOf(key) });
      continue;
    }
    changed = true;
    const id = copy ? ++maxId : idOf(key);
    const node = nodeOf(key);
    const leaf = editLeafXml(src, node, old, o, { force: copy || key.includes('/'), cNvId: copy ? id : null });
    if (copy) report.added++; else if (same(old, o)) report.kept++; else report.edited++;
    places.set(o.id, { type: 'shape', id });
    if (copy || key.includes('/') || isMoved) {
      const p = prefixOf(root) || 'xdr:';
      const client = kid(anchor, 'clientData');
      const xml = anchorXml(o, axes, leaf, p);
      chunks.push(client && !copy && !key.includes('/') ? xml.replace(`<${p}clientData/>`, src.slice(client.start, client.end)) : xml);
    } else {
      chunks.push(src.slice(anchor.start, node.start) + leaf + src.slice(node.end, anchor.end));
    }
    if (kid(node, 'nvCxnSpPr', 'cNvCxnSpPr')?.children.length) warn('図形につながる線は、動かした図形に自動ではついていきません。');
  }
  // 順序の変更だけのときも書き直す
  if (root && !changed) changed = chunks.join('') !== root.children.map((c) => src.slice(c.start, c.end)).join('');
  if (!changed || (!root && !chunks.length)) return;
  if (root) {
    const others = root.children.filter((c) => !/Anchor$|AlternateContent/.test(c.local)).map((c) => src.slice(c.start, c.end));
    const open = src.slice(root.start, root.innerStart).replace(/\s*\/>$/, '>');
    files[path] = enc.encode(`${src.slice(0, root.start)}${open}${chunks.join('')}${others.join('')}</${root.name}>`);
  } else addDrawing(wb, base, files, chunks.join(''));
}

/** 図形のないシートに、図面の部品を追加する */
function addDrawing(wb, base, files, inner) {
  let n = 1;
  while (files[`xl/drawings/drawing${n}.xml`]) n++;
  const path = `xl/drawings/drawing${n}.xml`;
  files[path] = enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="${NS.xdr}" xmlns:a="${NS.a}">${inner}</xdr:wsDr>`);

  const types = wb.text('[Content_Types].xml');
  const typesRoot = parseXml(types);
  files['[Content_Types].xml'] = enc.encode(applyEdits(types, [appendEdit(types, typesRoot, `<${prefixOf(typesRoot)}Override PartName="/${path}" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`)]));

  const rp = relsPath(base.info.path);
  const rels = files[rp] ? wb.text(rp) : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  const relsRoot = parseXml(rels);
  let k = 1;
  while (relsRoot.children.some((c) => c.attrs.Id === `rIdLayout${k}`)) k++;
  files[rp] = enc.encode(applyEdits(rels, [appendEdit(rels, relsRoot, `<${prefixOf(relsRoot)}Relationship Id="rIdLayout${k}" Type="${REL}/drawing" Target="../drawings/drawing${n}.xml"/>`)]));

  // セルの書き換えで位置が変わっているため、読み直してから差し込む
  const sheet = files[base.info.path] === wb.files[base.info.path] ? wb.text(base.info.path) : new TextDecoder().decode(files[base.info.path]);
  const root = parseXml(sheet);
  const after = ['legacyDrawing', 'legacyDrawingHF', 'drawingHF', 'picture', 'oleObjects', 'controls', 'AlternateContent', 'webPublishItems', 'tableParts', 'extLst'];
  const next = root.children.find((c) => after.includes(c.local));
  const at = next ? next.start : root.innerEnd;
  files[base.info.path] = enc.encode(applyEdits(sheet, [{ start: at, end: at, text: `<${prefixOf(root)}drawing xmlns:r="${NS.r}" r:id="rIdLayout${k}"/>` }]));
}
