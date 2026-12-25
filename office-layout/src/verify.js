// 出力したブックをもう一度読み込み、部品の位置・大きさ・回転・文字・色が画面と同じかを照合する。
import { openWorkbook } from './workbook.js';
import { importSheet } from './import.js';
import { kid, descendants } from './xml.js';
import { parseRange } from './grid.js';
import { partFromRange } from './cells.js';

export function verifyExport(doc, { bytes, places, sheetName }, zip) {
  const wb = openWorkbook(bytes, zip);
  const base = importSheet(wb, sheetName ?? doc.source.sheetName);
  const byId = new Map();
  if (base.drawingPath) {
    // 図形の番号（cNvPr id）で突き合わせる。同じ番号が2つあるときは、読み込んだ順に使う
    const PARTS = ['sp', 'cxnSp', 'pic', 'grpSp', 'graphicFrame', 'contentPart', 'AlternateContent'];
    const root = wb.tree(base.drawingPath);
    for (const o of base.objects) {
      const [i, ...rest] = o.src.key.split('/').map(Number);
      const node = rest.reduce((n, k) => n.children.filter((c) => PARTS.includes(c.local))[k], root.children[i].children.find((c) => PARTS.includes(c.local)) ?? root.children[i]);
      const id = Number(kid(node.children.find((c) => /^nv/.test(c.local)), 'cNvPr')?.attrs.id ?? [...descendants(node, 'cNvPr')][0]?.attrs.id);
      byId.set(id, [...(byId.get(id) ?? []), o]);
    }
  }
  const problems = [];
  let checked = 0;
  for (const o of doc.objects) {
    const place = places.get(o.id);
    if (!place) continue;
    checked++;
    const got = place.type === 'cells' ? partFromRange(base.sheet, parseRange(place.ref)) : byId.get(place.id)?.shift();
    const wrong = !got ? '見つからない'
      : ['x', 'y', 'w', 'h'].some((k) => Math.abs(got[k] - o[k]) > 1) ? '位置か大きさ'
        : Math.abs(((got.rot - o.rot + 540) % 360) - 180) > 0.1 ? '回転'
          : got.text !== o.text ? '文字' : o.shape !== 'image' && got.fill !== o.fill ? '色' : null;
    if (wrong) problems.push({ id: o.id, name: (o.text || o.title || '名称なし').split('\n')[0], wrong });
  }
  return { checked, problems };
}
