// シートに置かれた図形・画像（DrawingML）を部品として読む。
// 描けない形・扱えない要素も捨てず、位置を示す部品として残し、notes に書く。
import { kid, kids, descendants, isTrue } from './xml.js';
import { drawingColor } from './workbook.js';
import { EMU, anchorBox, round } from './grid.js';

const SHAPES = {
  rect: 'rect', flowChartProcess: 'rect', roundRect: 'roundRect', flowChartAlternateProcess: 'roundRect',
  ellipse: 'ellipse', flowChartConnector: 'ellipse', triangle: 'triangle', diamond: 'diamond', flowChartDecision: 'diamond',
  line: 'line', straightConnector1: 'line',
};
const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp' };
const FILLS = ['solidFill', 'noFill', 'gradFill', 'pattFill', 'blipFill', 'grpFill'];
const LINE_WIDTHS = [0, 6350, 12700, 19050]; // テーマの線（標準）
const DEFAULT_SIZE = (11 * 96) / 72;

export const fillNode = (spPr) => spPr?.children.find((c) => FILLS.includes(c.local));

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** 図形の本文。段落と改行はどちらも \n にする */
export function shapeText(txBody) {
  return kids(txBody, 'p').map((p) => p.children.map((c) => (c.local === 'br' ? '\n' : c.local === 'r' || c.local === 'fld' ? kid(c, 't')?.text ?? '' : '')).join('')).join('\n');
}

export function readDrawing(wb, path, axes, notes) {
  const root = wb.tree(path);
  const rels = new Map(wb.rels(path).map((r) => [r.id, r]));
  const objects = [];
  const images = {};
  const count = {};
  const tally = (key) => { count[key] = (count[key] ?? 0) + 1; };

  const point = (node) => {
    const v = (name) => Number(kid(node, name)?.text ?? 0);
    const px = (axis, index, off) => axis.start(index) + Math.min(Math.max(off / EMU, 0), axis.size(index));
    return { x: px(axes.x, v('col'), v('colOff')), y: px(axes.y, v('row'), v('rowOff')) };
  };
  const anchorRect = (anchor) => {
    const [from, to, ext, pos] = ['from', 'to', 'ext', 'pos'].map((n) => kid(anchor, n));
    const a = pos ? { x: Number(pos.attrs.x) / EMU, y: Number(pos.attrs.y) / EMU } : point(from);
    if (to) {
      const b = point(to);
      return { ...a, w: Math.max(0, b.x - a.x), h: Math.max(0, b.y - a.y) };
    }
    return { ...a, w: Number(ext?.attrs.cx ?? 0) / EMU, h: Number(ext?.attrs.cy ?? 0) / EMU };
  };

  const locked = (box, what, src, extra = {}) => {
    tally(`locked:${what}`);
    return { shape: 'locked', ...box, rot: 0, text: what, fill: null, stroke: '#8a8a8a', sw: 1, size: 12, color: '#555555', align: 'center', valign: 'middle', locked: true, src, ...extra };
  };

  const readImage = (node) => {
    const blip = [...descendants(node, 'blip')][0];
    const embed = Object.entries(blip?.attrs ?? {}).find(([n]) => /:embed$/.test(n))?.[1];
    const rel = rels.get(embed);
    const ext = rel?.path?.split('.').pop().toLowerCase();
    if (!rel || rel.external || !wb.files[rel.path]) return { problem: '外部参照の画像' };
    if (!IMAGE_TYPES[ext]) return { problem: `画像（${ext.toUpperCase()}形式）` };
    images[rel.path] ??= `data:${IMAGE_TYPES[ext]};base64,${toBase64(wb.files[rel.path])}`;
    return { img: rel.path };
  };

  // sp / cxnSp / pic を1つ読む。box は回転前の矩形
  const readLeaf = (node, box, rot, src) => {
    const nv = node.children.find((c) => /^nv/.test(c.local));
    const c = kid(nv, 'cNvPr')?.attrs ?? {};
    const base = { ...box, rot: round(((rot % 360) + 360) % 360), title: c.name ?? '', src };
    if (isTrue(c.hidden)) return { ...locked(box, '非表示の図形', src), hidden: true };
    const spPr = kid(node, 'spPr');
    if (node.local === 'pic') {
      const { img, problem } = readImage(node);
      if (problem) return locked(box, problem, src);
      if (Object.values(kid(node, 'blipFill', 'srcRect')?.attrs ?? {}).some((v) => Number(v))) tally('crop');
      return { ...base, shape: 'image', img, text: '', fill: null, stroke: null, sw: 1, size: DEFAULT_SIZE, color: '#000000', align: 'center', valign: 'middle' };
    }
    const prst = kid(spPr, 'prstGeom')?.attrs.prst ?? (node.local === 'cxnSp' ? 'line' : null);
    const shape = SHAPES[prst];
    if (!shape) tally('approx');
    const style = kid(node, 'style');
    const styleColor = (name) => (Number(kid(style, name)?.attrs.idx ?? 0) > 0 ? drawingColor(kid(style, name), wb.theme) : null);

    const f = fillNode(spPr);
    let fill = null;
    if (!f) fill = shape === 'line' ? null : styleColor('fillRef');
    else if (f.local === 'solidFill') fill = drawingColor(f, wb.theme);
    else if (f.local === 'gradFill') { fill = drawingColor(kid(f, 'gsLst', 'gs'), wb.theme); tally('fill'); }
    else if (f.local === 'pattFill') { fill = drawingColor(kid(f, 'bgClr'), wb.theme); tally('fill'); }
    else if (f.local !== 'noFill') tally('fill');

    const ln = kid(spPr, 'ln');
    const idx = Number(kid(style, 'lnRef')?.attrs.idx ?? 0);
    const stroke = kid(ln, 'noFill') ? null : drawingColor(kid(ln, 'solidFill'), wb.theme) ?? styleColor('lnRef');
    if (kid(ln, 'headEnd')?.attrs.type || kid(ln, 'tailEnd')?.attrs.type) tally('arrow');

    const body = kid(node, 'txBody');
    const attrs = kid(body, 'bodyPr')?.attrs ?? {};
    const vert = attrs.vert ?? 'horz';
    const vertical = vert === 'eaVert' || vert.startsWith('wordArtVert');
    const text = shapeText(body);
    if (text && vert !== 'horz' && !vertical) tally('vert');
    const runs = body ? [...descendants(body, 'rPr')] : [];
    const p = kids(body, 'p').find((q) => q.children.some((n) => n.local === 'r')) ?? kid(body, 'p');
    const fontColor = kid(style, 'fontRef') ? drawingColor(kid(style, 'fontRef'), wb.theme) : null;
    const xfrm = kid(spPr, 'xfrm')?.attrs ?? {};
    return {
      ...base, shape: shape ?? 'rect', approx: shape ? undefined : prst ?? '自由図形',
      flip: shape === 'line' && isTrue(xfrm.flipH) !== isTrue(xfrm.flipV),
      text, fill, stroke, sw: round(Number(ln?.attrs.w ?? LINE_WIDTHS[idx] ?? 9525) / EMU) || 1,
      size: runs[0]?.attrs.sz ? (Number(runs[0].attrs.sz) / 100 * 96) / 72 : DEFAULT_SIZE,
      bold: isTrue(runs[0]?.attrs.b), color: drawingColor(kid(runs[0], 'solidFill'), wb.theme) ?? fontColor ?? wb.theme.dk1,
      align: { ctr: 'center', r: 'right', dist: 'center' }[kid(p, 'pPr')?.attrs.algn] ?? 'left',
      valign: { ctr: 'middle', b: 'bottom' }[attrs.anchor] ?? 'top', vertical, wrap: attrs.wrap !== 'none',
    };
  };

  const xfrmBox = (a) => {
    const [off, ext] = [kid(a, 'off')?.attrs ?? {}, kid(a, 'ext')?.attrs ?? {}];
    return { x: Number(off.x ?? 0), y: Number(off.y ?? 0), w: Number(ext.cx ?? 0), h: Number(ext.cy ?? 0) };
  };
  const PARTS = ['sp', 'cxnSp', 'pic', 'grpSp', 'graphicFrame', 'contentPart', 'AlternateContent'];

  // place: グループ内の座標（EMU）の矩形を、シート上の矩形（px）と回転にする
  const readGroup = (node, place, key, group) => {
    const parts = node.children.filter((c) => PARTS.includes(c.local));
    parts.forEach((child, i) => {
      const src = { type: 'drawing', key: `${key}/${i}` };
      const xfrm = child.local === 'grpSp' ? kid(child, 'grpSpPr', 'xfrm') : kid(child, 'spPr', 'xfrm') ?? kid(child, 'xfrm');
      const { box, rot } = place(xfrmBox(xfrm), Number(xfrm?.attrs.rot ?? 0) / 60000);
      if (child.local === 'grpSp') readGroup(child, groupPlacer(child, box, rot), `${key}/${i}`, group);
      else if (['sp', 'cxnSp', 'pic'].includes(child.local)) objects.push({ ...readLeaf(child, box, rot, src), group });
      else objects.push({ ...locked(box, 'グループ内の未対応の要素', src), group });
    });
  };
  const groupPlacer = (node, outer, outerRot) => {
    const xfrm = kid(node, 'grpSpPr', 'xfrm');
    const inner = xfrmBox(xfrm);
    const [ch, chExt] = [kid(xfrm, 'chOff')?.attrs ?? inner, kid(xfrm, 'chExt')?.attrs ?? { cx: inner.w, cy: inner.h }];
    const [sx, sy] = [outer.w / (Number(chExt.cx) || 1), outer.h / (Number(chExt.cy) || 1)];
    const [cx, cy] = [outer.x + outer.w / 2, outer.y + outer.h / 2];
    const t = (outerRot * Math.PI) / 180;
    return (b, rot) => {
      const [w, h] = [b.w * sx, b.h * sy];
      const [dx, dy] = [outer.x + (b.x - Number(ch.x)) * sx + w / 2 - cx, outer.y + (b.y - Number(ch.y)) * sy + h / 2 - cy];
      return { box: { x: cx + dx * Math.cos(t) - dy * Math.sin(t) - w / 2, y: cy + dx * Math.sin(t) + dy * Math.cos(t) - h / 2, w, h }, rot: rot + outerRot };
    };
  };

  root.children.forEach((anchor, i) => {
    const src = { type: 'drawing', key: String(i) };
    if (anchor.local === 'AlternateContent') {
      const inner = [...descendants(anchor, 'twoCellAnchor'), ...descendants(anchor, 'oneCellAnchor')][0];
      objects.push(locked(inner ? anchorRect(inner) : { x: 0, y: 0, w: 80, h: 24 }, '新しい形式の図', src));
      return;
    }
    if (!/Anchor$/.test(anchor.local)) return;
    const rect = anchorRect(anchor);
    const node = anchor.children.find((c) => PARTS.includes(c.local));
    if (!node) { objects.push(locked(rect, '空の図', src)); return; }
    if (node.local === 'AlternateContent' || node.local === 'contentPart') { objects.push(locked(rect, '新しい形式の図', src)); return; }
    if (node.local === 'graphicFrame') {
      const uri = [...descendants(node, 'graphicData')][0]?.attrs.uri ?? '';
      objects.push(locked(rect, /chart/.test(uri) ? 'グラフ' : /diagram/.test(uri) ? 'SmartArt' : '埋め込みの図', src));
      return;
    }
    const xfrm = node.local === 'grpSp' ? kid(node, 'grpSpPr', 'xfrm') : kid(node, 'spPr', 'xfrm');
    const rot = Number(xfrm?.attrs.rot ?? 0) / 60000;
    const box = anchorBox({ ...rect, rot }); // 幅と高さの入れ替えは、2回行うと元に戻る
    if (node.local === 'grpSp') {
      const first = objects.length;
      readGroup(node, groupPlacer(node, box, rot), String(i), `g${i}`);
      // グループを解除すると中身が失われたり、位置や色が変わったりするものは、グループごと動かせないようにする
      const inner = [node, ...descendants(node, 'grpSp')];
      const flipped = inner.some((g) => { const a = kid(g, 'grpSpPr', 'xfrm')?.attrs ?? {}; return isTrue(a.flipH) || isTrue(a.flipV); });
      const members = objects.slice(first);
      if (flipped) tally('groupFlip');
      if (flipped || members.some((o) => o.locked) || [...descendants(node, 'grpFill')].length) {
        tally('pinned');
        for (const o of members) o.pinned = true;
      }
    }
    else objects.push(readLeaf(node, box, rot, src));
  });
  for (const o of objects) for (const k of ['x', 'y', 'w', 'h']) o[k] = round(o[k]);

  const say = (key, text) => { if (count[key]) notes.push(text(count[key])); };
  for (const key of Object.keys(count).filter((k) => k.startsWith('locked:') && k !== 'locked:非表示の図形')) {
    notes.push(`${key.slice(7)} ${count[key]} 個は、位置だけを点線で示します。動かせませんが、元のブックに反映する出力では残ります。`);
  }
  say('locked:非表示の図形', (n) => `非表示の図形 ${n} 個は表示していません（元のブックには残ります）。`);
  say('approx', (n) => `形を再現できない図形 ${n} 個は、四角で代用表示しています。元のブックに反映する出力では、元の形のまま動きます。`);
  say('fill', (n) => `グラデーション・模様・画像で塗った図形 ${n} 個は、単色または塗りなしで表示しています。`);
  say('arrow', (n) => `矢印の付いた線 ${n} 本は、矢印なしで表示しています。`);
  say('vert', (n) => `横倒しの文字の図形 ${n} 個は、普通の横書きで表示しています。`);
  say('crop', (n) => `トリミングした画像 ${n} 個は、トリミング前の全体を縮めて表示しています。`);
  say('pinned', (n) => `グループ ${n} 個は、扱えない要素や設定を含むため、グループごと動かせません。元のブックに反映する出力では、そのまま残ります。`);
  say('groupFlip', (n) => `反転したグループ ${n} 個は、反転を再現していません。`);
  return { objects, images };
}
