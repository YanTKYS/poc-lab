// ブックの1シートを、配置図のデータ（doc）にする。
import { kid, kids } from './xml.js';
import { axesOf, overlaps, parseRange, rangeToRef } from './grid.js';
import { findRegions, partFromRange, readCells } from './cells.js';
import { readDrawing } from './drawing.js';

export function importSheet(wb, sheetName) {
  const info = wb.sheets.find((s) => s.name === sheetName);
  if (!info?.readable) throw new Error('このシートは読み取れません（グラフシートなど）。');
  const root = wb.tree(info.path);
  if (root.local !== 'worksheet') throw new Error('このシートは読み取れません。');
  const notes = [];
  const read = readCells(wb, root, notes);
  const { sheet, formulas } = read;
  const rels = wb.rels(info.path);

  // テーブル・ピボットテーブルのセルを動かすとブックが壊れるおそれがあるため、部品にしない
  const excluded = rels.filter((r) => ['table', 'pivotTable'].includes(r.type) && wb.files[r.path])
    .map((r) => parseRange(wb.tree(r.path).attrs.ref ?? kid(wb.tree(r.path), 'location')?.attrs.ref)).filter(Boolean);
  excluded.push(...read.farMerges); // 途中までしか読んでいない結合セルも、動かすと壊れるため除く
  const { regions, skipped } = findRegions(read, excluded);
  sheet.regions = regions;

  const drawing = rels.find((r) => r.type === 'drawing' && wb.files[r.path]);
  const { objects, images } = drawing ? readDrawing(wb, drawing.path, axesOf(sheet), notes) : { objects: [], images: {} };

  if (skipped.shape) notes.push(`L字など四角でない範囲 ${skipped.shape} か所は、背景に残しています。「セル範囲を部品にする」で、四角に分けて部品にできます。`);
  if (skipped.formula) notes.push(`数式を含む範囲 ${skipped.formula} か所は、部品にせず背景に残しています。`);
  if (skipped.table) notes.push('テーブル・ピボットテーブルや、読み取り範囲を超える結合セルの中は、部品にせず背景に残しています。');
  if (formulas.size) notes.push('このシートには数式があります。部品を動かしても、数式が参照するセルは変わりません。');
  const has = (local) => kids(root, local).length > 0;
  if (has('conditionalFormatting')) notes.push('条件付き書式は表示に反映していません。セルを動かしても、設定の範囲は変わりません。');
  if (has('dataValidations')) notes.push('入力規則（リストなど）は、セルを動かしても元の番地に残ります。');
  if (rels.some((r) => /comments|threadedComment/i.test(r.type))) notes.push('コメント（メモ）は表示していません。セルを動かしても、元の番地に残ります。');
  if (kids(root, 'controls').length || kids(root, 'oleObjects').length || [...root.children].some((c) => c.local === 'AlternateContent')) notes.push('フォームのボタンや埋め込みオブジェクトは表示していません（元のブックには残ります）。');
  if (has('picture')) notes.push('シートの背景画像は表示していません。');
  if (wb.hasExternal) notes.push('ほかのブックへの参照があります。参照先は開かず、保存されている値だけを表示しています。');

  const area = read.size.rows * read.size.cols;
  const candidates = regions.map((g) => ({
    ref: rangeToRef(g), range: g,
    // 文字がなく、シートの半分以上を占める範囲は、部屋や床とみなして最初は外しておく
    on: !((g.r2 - g.r1 + 1) * (g.c2 - g.c1 + 1) > area / 2 && !sheet.cells.some((c) => c.text && overlaps(g, { r1: c.r, c1: c.c, r2: c.r, c2: c.c }))),
  }));
  return { sheet, objects, images, notes, candidates, read, excluded, info, drawingPath: drawing?.path };
}

let serial = 0;
export const newId = () => `o${Date.now().toString(36)}${(serial++).toString(36)}`;

/** 読み取り結果と、部品にする候補（番地の一覧）から、編集する配置図を作る */
export function toDoc(base, refs, source) {
  const parts = refs.map((ref) => ({ id: newId(), ...partFromRange(base.sheet, parseRange(ref)) }));
  const objects = base.objects.map((o) => ({ id: newId(), ...o }));
  // 文字のない大きな図形は、部屋の外枠や図面の下絵とみなして、最初は固定しておく（つかむと範囲選択ができないため）
  const [w, h] = [Math.max(...objects.map((o) => o.x + o.w), 1), Math.max(...objects.map((o) => o.y + o.h), 1)];
  for (const o of objects) if (!o.locked && !o.pinned && !o.text && o.w * o.h > (w * h) / 3) o.fixed = true;
  return {
    title: source ? source.sheetName : '',
    sheet: base.sheet,
    images: base.images,
    // セルの部品は、Excelと同じく図形より下に置く
    objects: [...parts, ...objects],
    taken: [...refs],
    source,
    notes: base.notes,
  };
}

/** 白紙の配置図。1マス20pxの方眼 */
export const blankDoc = () => ({
  title: '新しい配置図',
  sheet: { cols: Array(60).fill(20), rows: Array(40).fill(20), defCol: 20, defRow: 20, cells: [], merges: [], edges: {}, regions: [] },
  images: {}, objects: [], taken: [], source: null, notes: [],
});

/** 範囲を部品にできない理由（できるなら null） */
export function rangeProblem(base, g) {
  for (const key of base.read.formulas) {
    const [r, c] = key.split(',').map(Number);
    if (overlaps(g, { r1: r, c1: c, r2: r, c2: c })) return '数式を含む範囲は部品にできません。';
  }
  return base.excluded.some((e) => overlaps(e, g)) ? 'テーブルや、読み取り範囲を超える結合セルの中は部品にできません。' : null;
}
