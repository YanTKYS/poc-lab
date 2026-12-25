// 図のデータからSVG要素を作る。編集画面・画像・印刷で同じ処理を使う。
import { CERTAINTY, PHASES, frameRect, isGround, isIdentified, nameOf, outerRect, pageSize, usedLabels } from './model.js';
import { PARTS, PHASE_STROKE, headingArrow } from './parts.js';
import { arrowLine, dist, distToPath, el, emWidth, gray, head, label, pathLength, pointAt, smooth, toPath } from './svg.js';

const INK = '#222222';
const rad = (d) => (d * Math.PI) / 180;
const DASH = { solid: undefined, dash: '30 16', dot: '8 12' };

// ---- 外接範囲 ----

export function rotatedHalf(o) {
  const [c, s] = [Math.abs(Math.cos(rad(o.rot))), Math.abs(Math.sin(rad(o.rot)))];
  return [(o.w * c + o.h * s) / 2, (o.w * s + o.h * c) / 2];
}

export function textLayout(o) {
  const lines = (o.text || '（注記）').split('\n');
  const lh = o.size * 1.35;
  const pad = o.size * 0.4;
  return { lines, lh, pad, w: Math.max(...lines.map(emWidth)) * o.size + pad * 2, h: lines.length * lh + pad * 1.4 };
}

export function legendLayout(doc, o) {
  const used = (f) => doc.objects.some(f);
  const rows = usedLabels(doc).map((l) => ({ sym: 'id', id: l, text: nameOf(doc, l) || PARTS[doc.objects.find((x) => isIdentified(x) && x.label === l).kind].name }));
  for (const p of ['before', 'at', 'after']) if (used((x) => isIdentified(x) && x.phase === p)) rows.push({ sym: 'phase', phase: p, text: `${PHASES[p]}の位置` });
  if (used((x) => x.type === 'arrow' || (isIdentified(x) && x.arrow !== 'none'))) rows.push({ sym: 'arrow', text: '進行方向・動き' });
  if (used((x) => x.kind === 'impact')) rows.push({ sym: 'impact', text: '衝突地点' });
  if (used((x) => x.certainty === 'estimated')) rows.push({ sym: 'word', word: '推定', text: '確認できず、推定で描いた' });
  if (used((x) => x.certainty === 'unknown')) rows.push({ sym: 'word', word: '不明', text: '位置・動きが分からない' });
  if (!rows.length) rows.push({ sym: 'word', word: '凡例', text: '車両などを置くと表示されます' });
  const lh = o.size * 1.6;
  const symW = o.size * Math.max(2.4, ...rows.map((r) => (r.sym === 'id' ? emWidth(r.id) + 0.8 : 0)));
  // 上から下、左の列から右の列の順に並べる
  const per = Math.ceil(rows.length / o.cols);
  const colW = symW + o.size * (1.4 + Math.max(...rows.map((r) => emWidth(r.text))));
  return { rows, lh, symW, per, colW, w: colW * Math.ceil(rows.length / per), h: per * lh + o.size * 0.7 };
}

export const curvePoints = (o) => smooth(o.points, o.curve);

export function bounds(doc, o) {
  if (o.type === 'part') {
    const [hx, hy] = rotatedHalf(o);
    return { x: o.x - hx, y: o.y - hy, w: hx * 2, h: hy * 2 };
  }
  if (o.type === 'text' || o.type === 'legend') {
    const { w, h } = o.type === 'text' ? textLayout(o) : legendLayout(doc, o);
    return { x: o.x, y: o.y, w, h };
  }
  const pts = curvePoints(o);
  const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

// ---- 道路 ----

// 交差点と横断歩道の中には中央線を引かない。重なる区間を除いて、線を分ける
function centerLine(road, others, crosswalks) {
  const pts = curvePoints(road);
  const len = pathLength(pts);
  const near = others.map((r) => ({ pts: curvePoints(r), d: r.width / 2 + 25 }));
  near.push(...crosswalks.map((o) => ({ pts: [[o.x, o.y], [o.x, o.y]], d: o.h / 2 + 50 })));
  const runs = [];
  let run = null;
  for (let d = 0; ; d = Math.min(len, d + 8)) {
    const { p } = pointAt(pts, d);
    if (near.some((r) => distToPath(p, r.pts) < r.d)) run = null;
    else if (run) run.push(p);
    else runs.push(run = [p]);
    if (d >= len) break;
  }
  return runs.filter((r) => pathLength(r) > 40).map(toPath).join('');
}

// 全道路の縁をまとめて描いてから路面を重ねるので、交差する道路は自然につながる
function renderRoads(roads, crosswalks, c) {
  if (!roads.length) return [];
  const pass = (width, stroke) => roads.map((r) => (width(r) ? el('path', { d: toPath(curvePoints(r)), fill: 'none', stroke, 'stroke-width': width(r), 'stroke-linejoin': 'round' }) : null));
  const centers = roads.filter((r) => r.center !== 'none').map((r) => el('path', {
    d: centerLine(r, roads.filter((x) => x !== r), crosswalks), fill: 'none', stroke: '#555555', 'stroke-width': 6, 'stroke-dasharray': r.center === 'dash' ? '40 30' : undefined,
  }));
  return [
    ...pass((r) => r.sidewalk && r.width + r.sidewalk * 2 + 10, '#777777'),
    ...pass((r) => r.sidewalk && r.width + r.sidewalk * 2, '#ffffff'),
    ...pass((r) => r.width + 12, INK),
    ...pass((r) => r.width, c('#ececec')),
    ...centers.filter((e) => e.getAttribute('d')),
  ].filter(Boolean);
}

function renderLine(o) {
  const pts = curvePoints(o);
  const d = toPath(pts);
  const path = (w, extra) => el('path', { d, fill: 'none', stroke: INK, 'stroke-width': w, 'stroke-linejoin': 'round', ...extra });
  if (o.style === 'dash') return [path(6, { 'stroke-dasharray': '40 30' })];
  if (o.style === 'stop') return [path(15)];
  if (o.style === 'wall') return [path(20), path(12, { stroke: '#ffffff' }), path(12, { 'stroke-dasharray': '6 22' })];
  if (o.style === 'guard') {
    const len = pathLength(pts);
    const count = Math.max(1, Math.round(len / 70));
    return [path(5), ...Array.from({ length: count + 1 }, (_, i) => {
      const [cx, cy] = pointAt(pts, (len * i) / count).p;
      return el('circle', { cx, cy, r: 9, fill: '#ffffff', stroke: INK, 'stroke-width': 4 });
    })];
  }
  return [path(6)];
}

// ---- 部品 ----

function captionOf(o) {
  const phase = o.phase === 'none' || !isIdentified(o) ? '' : PHASES[o.phase];
  const sure = o.certainty === 'none' ? '' : CERTAINTY[o.certainty];
  const state = o.kind === 'signal' && o.state !== 'none' ? { green: '青', yellow: '黄', red: '赤', blink: '点滅' }[o.state] : '';
  return [[phase, state, o.caption].filter(Boolean).join(' '), sure && `（${sure}）`].join('');
}

function renderPart(o, c) {
  const def = PARTS[o.kind];
  const g = [el('g', { transform: `translate(${Math.round(o.x * 100) / 100} ${Math.round(o.y * 100) / 100}) rotate(${o.rot})` }, ...def.draw(o, c), ...(def.identified && o.arrow !== 'none' ? headingArrow(o) : []))];
  if (def.identified && o.label) {
    const size = Math.max(40, Math.min(o.w, o.h) * 0.56);
    const hw = Math.max(size * 0.62, (emWidth(o.label) * size) / 2 + size * 0.2);
    // 車体の後ろ寄りに置き、前後が分かるガラスを隠さない
    const off = o.kind === 'pedestrian' ? 0 : o.h * 0.08;
    const [x, y] = [o.x - Math.sin(rad(o.rot)) * off, o.y + Math.cos(rad(o.rot)) * off];
    g.push(el('rect', { x: x - hw, y: y - size * 0.62, width: hw * 2, height: size * 1.24, rx: size * 0.62, fill: '#ffffff', stroke: INK, 'stroke-width': 3 }), label(o.label, x, y, size, { weight: 'bold' }));
  }
  const cap = captionOf(o);
  if (cap) {
    const size = 44;
    const [hx, hy] = rotatedHalf(o);
    const vertical = Math.abs(Math.cos(rad(o.rot))) > 0.7;
    const pos = o.capPos !== 'auto' ? o.capPos : def.identified && vertical ? 'right' : 'down';
    const [x, y, anchor] = {
      down: [o.x, o.y + hy + size * 0.8, 'middle'], up: [o.x, o.y - hy - size * 0.8, 'middle'],
      right: [o.x + hx + size * 0.45, o.y, 'start'], left: [o.x - hx - size * 0.45, o.y, 'end'],
    }[pos];
    g.push(label(cap, x, y, size, { anchor, halo: true }));
  }
  return g;
}

function renderArrow(o, c) {
  const pts = curvePoints(o);
  const g = arrowLine(pts, { stroke: c(o.color), dash: DASH[o.style] });
  const text = `${o.text}${o.certainty === 'none' ? '' : `（${CERTAINTY[o.certainty]}）`}`;
  if (text) g.push(besideLine(pts, text, 44, c(o.color)));
  return g;
}
// 線の中ほどの、上側または右側に文字を添える
function besideLine(pts, text, size, fill) {
  const { p, dir } = pointAt(pts, pathLength(pts) / 2);
  let [nx, ny] = [Math.sin(dir), -Math.cos(dir)];
  if (ny > 0.3 || (Math.abs(ny) <= 0.3 && nx < 0)) [nx, ny] = [-nx, -ny];
  const anchor = Math.abs(nx) < 0.5 ? 'middle' : nx > 0 ? 'start' : 'end';
  return label(text, p[0] + nx * size * 0.8, p[1] + ny * size * 0.8, size, { anchor, fill, halo: true });
}

export function dimText(doc, o) {
  if (o.text) return o.text;
  // 縮尺は利用者が設定したときだけ使う
  return doc.scale ? `約${(dist(...o.points) / doc.scale).toFixed(1)}m` : '';
}
// 縮尺がなく、文字も入っていないため、距離が表示されない寸法
export const blankDims = (doc) => doc.objects.filter((o) => o.type === 'dim' && !dimText(doc, o));

function renderDim(doc, o) {
  const [a, b] = o.points;
  const dir = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const s = Math.min(30, dist(a, b) * 0.4);
  const tick = ([x, y]) => `M${x - Math.sin(dir) * 22} ${y + Math.cos(dir) * 22}L${x + Math.sin(dir) * 22} ${y - Math.cos(dir) * 22}`;
  const g = [el('path', { d: `${toPath([a, b])}${tick(a)}${tick(b)}`, fill: 'none', stroke: INK, 'stroke-width': 4 }), head(b, dir, s, INK), head(a, dir + Math.PI, s, INK)];
  const text = dimText(doc, o);
  if (text) g.push(besideLine(o.points, text, 44, INK));
  return g;
}

function renderText(o) {
  const { lines, lh, pad, w, h } = textLayout(o);
  const g = [];
  if (o.leader) {
    const [lx, ly] = o.leader;
    const from = [Math.min(o.x + w, Math.max(o.x, lx)), Math.min(o.y + h, Math.max(o.y, ly))];
    g.push(el('path', { d: toPath([from, o.leader]), fill: 'none', stroke: INK, 'stroke-width': 4 }), el('circle', { cx: lx, cy: ly, r: 8, fill: INK }));
  }
  if (o.box) g.push(el('rect', { x: o.x, y: o.y, width: w, height: h, rx: 8, fill: '#ffffff', stroke: INK, 'stroke-width': 3 }));
  lines.forEach((l, i) => g.push(label(l, o.x + pad, o.y + pad * 0.7 + lh * (i + 0.5), o.size, { anchor: 'start', halo: !o.box })));
  return g;
}

function renderLegend(doc, o, c) {
  const { rows, lh, symW, per, colW, w, h } = legendLayout(doc, o);
  const s = o.size;
  const g = [el('rect', { x: o.x, y: o.y, width: w, height: h, fill: '#ffffff', stroke: INK, 'stroke-width': 3 })];
  rows.forEach((r, i) => {
    const x0 = o.x + colW * Math.floor(i / per);
    const y = o.y + s * 0.35 + lh * ((i % per) + 0.5);
    const cx = x0 + s * 0.4 + symW / 2;
    if (r.sym === 'id') {
      const hw = Math.max(s * 0.62, (emWidth(r.id) * s) / 2 + s * 0.2);
      g.push(el('rect', { x: cx - hw, y: y - s * 0.62, width: hw * 2, height: s * 1.24, rx: s * 0.62, fill: '#ffffff', stroke: INK, 'stroke-width': 3 }), label(r.id, cx, y, s * 0.9, { weight: 'bold' }));
    } else if (r.sym === 'phase') g.push(el('rect', { x: cx - s, y: y - s * 0.45, width: s * 2, height: s * 0.9, rx: s * 0.2, fill: '#ffffff', stroke: INK, ...PHASE_STROKE[r.phase] }));
    else if (r.sym === 'arrow') g.push(...arrowLine([[cx - s, y], [cx + s, y]], { stroke: INK, width: 8, size: 34 }));
    else if (r.sym === 'impact') g.push(el('g', { transform: `translate(${cx} ${y})` }, ...PARTS.impact.draw({ w: s * 1.3, h: s * 1.3 }, c)));
    else g.push(label(r.word, cx, y, s * 0.9, { weight: 'bold' }));
    g.push(label(r.text, x0 + symW + s * 0.8, y, s, { anchor: 'start' }));
  });
  return g;
}

function renderObject(doc, o, c) {
  if (o.type === 'part') return renderPart(o, c);
  if (o.type === 'line') return renderLine(o);
  if (o.type === 'arrow') return renderArrow(o, c);
  if (o.type === 'dim') return renderDim(doc, o);
  if (o.type === 'text') return renderText(o);
  return renderLegend(doc, o, c);
}

// 描画順：道路 → 道路まわりの部品 → そのほか。この区分の中では並び順
export function drawOrder(doc) {
  const rest = doc.objects.filter((o) => o.type !== 'road');
  return [...rest.filter(isGround), ...rest.filter((o) => !isGround(o))];
}

export function renderBackground(b, src = b.src) {
  return el('image', {
    x: b.x - b.w / 2, y: b.y - b.h / 2, width: b.w, height: b.h, href: src, opacity: b.opacity, preserveAspectRatio: 'none',
    transform: b.rot ? `rotate(${b.rot} ${b.x} ${b.y})` : undefined,
  });
}

// 編集画面では ids を付けると、要素から部品を特定できる（つかみやすいように、細い線には透明の太い線を重ねる）
export function renderObjects(doc, { mono = false, ids = false } = {}) {
  const c = mono ? gray : (x) => x;
  const roads = doc.objects.filter((o) => o.type === 'road');
  const out = [el('g', {}, ...renderRoads(roads, doc.objects.filter((o) => o.kind === 'crosswalk'), c))];
  const hit = (o, width) => el('path', { d: toPath(curvePoints(o)), fill: 'none', stroke: 'transparent', 'stroke-width': width });
  if (ids) for (const r of roads) out.push(el('g', { 'data-id': r.id }, hit(r, r.width)));
  for (const o of drawOrder(doc)) {
    const g = el('g', ids ? { 'data-id': o.id } : {}, ...renderObject(doc, o, c));
    if (ids && 'points' in o) g.append(hit(o, 44));
    out.push(g);
  }
  return out;
}

// 枠の外を白く覆う部分と、題・枠線・脚注
export function renderPage(doc, matteOpacity = 1) {
  const [pw, ph] = pageSize(doc);
  const f = frameRect(doc);
  const r = outerRect(doc);
  return [
    el('path', { d: `M0 0H${pw}V${ph}H0ZM${f.x} ${f.y}V${f.y + f.h}H${f.x + f.w}V${f.y}Z`, fill: '#ffffff', 'fill-opacity': matteOpacity, 'fill-rule': 'evenodd' }),
    doc.border ? el('rect', { x: f.x + 2, y: f.y + 2, width: f.w - 4, height: f.h - 4, fill: 'none', stroke: INK, 'stroke-width': 4 }) : null,
    doc.title ? label(doc.title, r.x + r.w / 2, r.y + 48, Math.min(72, (r.w * 0.96) / emWidth(doc.title)), { weight: 'bold' }) : null,
    doc.footnote ? label(doc.footnote, r.x + r.w - 5, r.y + r.h - 28, Math.min(40, (r.w * 0.96) / emWidth(doc.footnote)), { anchor: 'end' }) : null,
  ].filter(Boolean);
}

// 枠からはみ出していて、出力で欠ける部品（道路は枠で切れるのが普通なので除く）
export function outside(doc) {
  const f = frameRect(doc);
  return doc.objects.filter((o) => {
    if (isGround(o)) return false;
    const b = bounds(doc, o);
    return b.x < f.x || b.y < f.y || b.x + b.w > f.x + f.w || b.y + b.h > f.y + f.h;
  });
}
