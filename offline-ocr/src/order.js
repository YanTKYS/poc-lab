// 読み取った行を、読む順に並べて文章にする。行は { x0, y0, x1, y1, text }。
const mid = (b) => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
const inside = (b, t) => { const [x, y] = mid(b); return x > t.x0 && x < t.x1 && y > t.y0 && y < t.y1; };
const median = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1] ?? 0;
export const isVertical = (b) => b.y1 - b.y0 > (b.x1 - b.x0) * 1.5;

/** 同じ高さに並ぶものを1行にまとめる（横書き） */
function rows(boxes) {
  const out = [];
  for (const b of boxes.slice().sort((p, q) => mid(p)[1] - mid(q)[1])) {
    const r = out.at(-1);
    const [, y] = mid(b);
    if (r && y < r.y1 - (r.y1 - r.y0) * 0.3 && y > r.y0) { r.items.push(b); r.y0 = Math.min(r.y0, b.y0); r.y1 = Math.max(r.y1, b.y1); } else out.push({ y0: b.y0, y1: b.y1, items: [b] });
  }
  return out.map((r) => r.items.sort((p, q) => p.x0 - q.x0));
}
/** 段の切れ目を探して分ける。上下のまとまり → 左右の段 の順に、分けられなくなるまで続ける。 */
function blocks(boxes, unit) {
  if (boxes.length < 2) return [boxes];
  const cut = (lo, hi, need) => {
    const s = boxes.slice().sort((p, q) => p[lo] - q[lo]);
    let end = s[0][hi];
    let best = null;
    for (let i = 1; i < s.length; i++) { const gap = s[i][lo] - end; if (gap > need && (!best || gap > best.gap)) best = { gap, at: (s[i][lo] + end) / 2 }; end = Math.max(end, s[i][hi]); }
    return best;
  };
  const split = (key, at) => [boxes.filter((b) => b[key] < at), boxes.filter((b) => b[key] >= at)].flatMap((g) => blocks(g, unit));
  // 左右の段：広いすき間があり、両側にそれぞれ3行以上あるとき
  const x = cut('x0', 'x1', unit * 1.2);
  if (x) { const [l, r] = [boxes.filter((b) => b.x0 < x.at), boxes.filter((b) => b.x0 >= x.at)]; if (rows(l).length >= 3 && rows(r).length >= 3 && wide(l) && wide(r)) return split('x0', x.at); }
  // 見出しなどが段をまたぐとき：上下に分けると、残りが段に分かれるか
  const ys = boxes.slice().sort((p, q) => p.y0 - q.y0);
  for (let i = 1, end = ys[0].y1; i < ys.length; end = Math.max(end, ys[i].y1), i++) {
    if (ys[i].y0 < end) continue;
    const rest = ys.slice(i);
    if (rest.length > 5 && blocks(rest, unit).length > 1) return [ys.slice(0, i), ...blocks(rest, unit)];
  }
  return [boxes];
}
/** 段らしい幅があるか（番号だけの列などを段と間違えない） */
const wide = (g) => { const w = Math.max(...g.map((b) => b.x1)) - Math.min(...g.map((b) => b.x0)); return median(g.map((b) => b.x1 - b.x0)) > w * 0.45; };

/** 表の中を、罫線で区切った行の順に並べる。同じ行のセルはタブで区切る。 */
function tableText(table, boxes) {
  const cells = new Map();
  for (const b of boxes) {
    const [x, y] = mid(b);
    const above = Math.max(table.y0, ...table.h.filter((r) => r.x0 <= x && r.x1 >= x && r.y1 <= y).map((r) => r.y1));
    const left = Math.max(table.x0, ...table.v.filter((r) => r.y0 <= y && r.y1 >= y && r.x1 <= x).map((r) => r.x1));
    const key = [...cells.keys()].find((c) => Math.abs(c.y - above) < 8 && Math.abs(c.x - left) < 8) ?? { x: left, y: above };
    cells.set(key, [...(cells.get(key) ?? []), b]);
  }
  const lines = [];
  for (const [c, items] of [...cells].sort((p, q) => p[0].y - q[0].y || p[0].x - q[0].x)) {
    const text = rows(items).map((r) => r.map((b) => b.text).join('')).join('');
    if (lines.at(-1) && Math.abs(lines.at(-1).y - c.y) < 8) lines.at(-1).cells.push([c.x, text]); else lines.push({ y: c.y, cells: [[c.x, text]] });
  }
  return lines.map((l) => l.cells.sort((p, q) => p[0] - q[0]).map((x) => x[1]).join('\t')).join('\n');
}
/** ページ全体の文章。表は1つのかたまりとして、本文の間に置く。 */
export function compose(boxes, tables = []) {
  const list = boxes.filter((b) => b.text);
  if (!list.length) return '';
  const area = (v) => list.filter((b) => isVertical(b) === v).reduce((s, b) => s + (b.x1 - b.x0) * (b.y1 - b.y0), 0);
  if (area(true) > area(false)) { // 縦書き：右の行から。同じ列のものは上から
    const unit = median(list.map((b) => b.x1 - b.x0));
    const cols = [];
    for (const b of list.slice().sort((p, q) => mid(q)[0] - mid(p)[0])) { const c = cols.at(-1); if (c && Math.abs(c.x - mid(b)[0]) < unit * 0.5) c.items.push(b); else cols.push({ x: mid(b)[0], items: [b] }); }
    return cols.map((c) => c.items.sort((p, q) => p.y0 - q.y0).map((b) => b.text).join('　')).join('\n');
  }
  const used = new Set();
  const parts = [];
  for (const t of tables) {
    const own = list.filter((b) => !used.has(b) && inside(b, t));
    if (own.length < 2) continue;
    own.forEach((b) => used.add(b));
    parts.push({ x0: t.x0, x1: t.x1, y0: t.y0, y1: t.y1, table: tableText(t, own) });
  }
  const free = [...list.filter((b) => !used.has(b)), ...parts];
  const unit = median(list.map((b) => b.y1 - b.y0));
  return blocks(free, unit).flatMap((g) => rows(g).map((r) => r.map((b) => b.table ?? b.text).join(r.some((b) => b.table) ? '\n' : '　'))).join('\n');
}
