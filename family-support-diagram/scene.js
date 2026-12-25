// データと位置から、描く図形の一覧（シーン）を作る。画面・SVG・PNG・印刷・PPTXはすべてこの一覧から描く。
//
// グループ: { id, kind, title, items, hit? }  hit は細い線を選びやすくするための折れ線
// 図形: { t:'line', pts, sw, dash?, color?, closed?, head?, tail?, glue?, tick? }
//       { t:'shape', shape, x, y, w, h, sw, fill, dash?, text?, fs?, color?, anchor? }
//       { t:'text', x, y, lines, fs, align, bold?, color?, halo?, cover?, label? }  halo は白い縁、cover は白い下地
import { ageOf, byId, CHILD_TYPES, LINK_TYPES, nodeName, parentIds, personName, UNION_STATUS, UNION_TYPES } from './model.js';
import { boundsOf, clip, enclosure, hitLoops, LINE, overlaps, pad, textWidth, wrap, wrapEven } from './geometry.js';
import { ecomapParts, familyLines, householdEllipse, orgShape, personLabelBox, personRect, R } from './layout.js';

export const INK = '#1b1f24';
export const LINK = '#0b4a8f'; // 支援関係の線（家族の線と見分ける。白黒印刷でも線種で区別できる）
const HOME = '#3d6b4f'; // 同居の囲み
const DASH = { weak: [5, 4], partner: [6, 4], home: [9, 5], foster: [4, 3] };

const line = (pts, o = {}) => ({ t: 'line', pts, sw: 1.6, ...o });
const xy = (...v) => { const out = []; for (let i = 0; i < v.length; i += 2) out.push({ x: v[i], y: v[i + 1] }); return out; };

// ---- 人物の記号 ----
function symbol(doc, p, x, y, r = R) {
  const age = doc.show.age ? ageOf(doc, p) : '';
  const fs = r * (age.length > 3 ? 0.42 : 0.62);
  if (p.gender === 'unborn') return [{ t: 'shape', shape: 'triangle', x: x - r * 0.6, y: y - r, w: r * 1.2, h: r * 1.1, sw: 1.6, fill: '#ffffff', anchor: true }];
  const shape = { male: 'rect', female: 'ellipse', unknown: doc.marks.unknown === 'round' ? 'round' : 'triangle' }[p.gender];
  const filled = p.deceased && doc.marks.deceased === 'fill';
  const box = (k) => (shape === 'triangle'
    ? { x: x - r * k, y: y - r + (1 - k) * r * 1.35, w: r * 2 * k, h: r * 2 * k }
    : { x: x - r * k, y: y - r * k, w: r * 2 * k, h: r * 2 * k });
  const out = [{ t: 'shape', shape, ...box(1), sw: 1.6, fill: filled ? INK : '#ffffff', anchor: true }];
  const text = { text: age, fs: shape === 'triangle' ? fs * 0.8 : fs, color: filled ? '#ffffff' : INK };
  if (p.focus) out.push({ t: 'shape', shape, ...box(shape === 'triangle' ? 0.7 : 0.78), sw: 1.6, fill: 'none', color: filled ? '#ffffff' : INK, ...text, stroke: filled ? '#ffffff' : INK });
  else Object.assign(out[0], text);
  if (p.deceased && !filled) {
    // 年齢があるときは、数字に重ならないよう×印の中央を空ける
    const o = shape === 'ellipse' ? r * Math.SQRT1_2 : r;
    const i = age ? r * 0.52 : 0;
    if (shape === 'triangle') out.push(line(xy(x - r, y - r, x + r, y + r)), line(xy(x + r, y - r, x - r, y + r)));
    else if (age) for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) out.push(line(xy(x + sx * o, y + sy * o, x + sx * i, y + sy * i)));
    else out.push(line(xy(x - o, y - o, x + o, y + o)), line(xy(x + o, y - o, x - o, y + o)));
  }
  return out;
}

const stack = (box, align) => {
  let y = box.y;
  const x = align === 'middle' ? box.x + box.w / 2 : box.x;
  return box.lines.map((l) => { const t = { t: 'text', x, y, lines: [l.text], fs: l.fs, bold: l.bold, align, label: true, halo: true }; y += l.fs * LINE; return t; });
};

function personGroup(doc, p, at, below, shift) {
  return { id: p.id, kind: 'person', title: personName(doc, p.id), items: [...symbol(doc, p, at.x, at.y), ...stack(personLabelBox(doc, p, at, below, shift), below ? 'middle' : 'start')] };
}
function orgGroup(doc, o, at) {
  const s = orgShape(o);
  const h = s.lines.reduce((v, l) => v + l.fs * LINE, 0);
  const box = { x: at.x, y: at.y - h / 2, w: 0, lines: s.lines };
  return { id: o.id, kind: 'org', title: nodeName(doc, o.id), items: [{ t: 'shape', shape: 'ellipse', x: at.x - s.w / 2, y: at.y - s.h / 2, w: s.w, h: s.h, sw: 1.4, fill: '#ffffff', anchor: true }, ...stack(box, 'middle').map((t) => ({ ...t, label: false, halo: false }))] };
}

// ---- 家族の線 ----
function slash(x, y, n) {
  return Array.from({ length: n }, (_, i) => { const c = x + (i - (n - 1) / 2) * 7; return line(xy(c - 5, y + 9, c + 5, y - 9)); });
}
function familyGroups(doc, pos, labels) {
  const g = familyLines(doc, pos);
  const out = [];
  for (const v of g.unions) {
    const pts = xy(v.x1, v.y1, v.x1, v.bar, v.x2, v.bar, v.x2, v.y2);
    const items = [line(pts, { dash: v.u.type === 'partner' ? DASH.partner : undefined })];
    const [s0, s1] = v.segment;
    const mark = v.dropX - s0 >= s1 - v.dropX ? (s0 + v.dropX) / 2 : (s1 + v.dropX) / 2;
    if (v.u.status !== 'current') items.push(...slash(mark, v.bar, v.u.status === 'divorced' ? 2 : 1));
    const lines = wrap(v.u.note, 10.5, Math.max(80, s1 - s0 - 24));
    const d = labels[v.u.id] || { x: 0, y: 0 };
    if (lines.length) items.push({ t: 'text', x: (s0 + s1) / 2 + d.x, y: v.bar - (v.u.status === 'current' ? 5 : 11) - lines.length * 10.5 * LINE + d.y, lines, fs: 10.5, align: 'middle', halo: true, label: true });
    out.push({ id: v.u.id, kind: 'union', title: `${personName(doc, v.u.a)}と${personName(doc, v.u.b)}（${UNION_TYPES[v.u.type]}・${UNION_STATUS[v.u.status]}）`, items, hit: pts });
  }
  for (const { c, points } of g.children) {
    const shifted = (d) => points.map((p, i) => (i >= points.length - 2 ? { x: p.x + d, y: p.y } : p));
    const items = c.type === 'birth' ? [line(points)] : c.type === 'foster' ? [line(points, { dash: DASH.foster })]
      : [line(shifted(-2.5)), line(shifted(2.5).slice(-2), { dash: DASH.foster })];
    out.push({ id: c.id, kind: 'child', title: `${parentIds(doc, c).map((p) => personName(doc, p)).join('・')}の子 ${personName(doc, c.child)}（${CHILD_TYPES[c.type]}）`, items, hit: points });
  }
  return out;
}

// ---- 支援関係の線 ----
const mid = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
/** 折れ線の長さと、始点から d の距離にある点・法線を返す関数。 */
function measure(pts) {
  const ends = [0];
  for (let i = 1; i < pts.length; i++) ends.push(ends[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const at = (d) => {
    const i = Math.max(1, Math.min(pts.length - 1, ends.findIndex((e) => e >= d)));
    const [a, b, len] = [pts[i - 1], pts[i], ends[i] - ends[i - 1] || 1];
    return { ...mid(a, b, (d - ends[i - 1]) / len), nx: -(b.y - a.y) / len, ny: (b.x - a.x) / len };
  };
  return { len: ends.at(-1), at };
}
/** a と b を結ぶ、横に膨らんだ曲線（点で近似）。 */
const bow = (a, b, size) => {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const c = { x: (a.x + b.x) / 2 - ((b.y - a.y) / len) * size * 2, y: (a.y + b.y) / 2 + ((b.x - a.x) / len) * size * 2 };
  return Array.from({ length: 25 }, (_, i) => mid(mid(a, c, i / 24), mid(c, b, i / 24), i / 24));
};

function linkItems(doc, l, pts, glue) {
  const style = { color: LINK, head: l.arrow === 'to' || l.arrow === 'both', tail: l.arrow === 'from' || l.arrow === 'both', glue: pts.length === 2 ? glue : undefined };
  if (l.type === 'strong') return [line(pts, { ...style, sw: 4.5 })];
  if (l.type === 'weak') return [line(pts, { ...style, dash: DASH.weak })];
  if (l.type === 'normal') return [line(pts, style)];
  const { len, at } = measure(pts);
  if (doc.marks.conflict === 'ticks') {
    const count = Math.max(2, Math.floor((len - 24) / 9));
    return [line(pts, style), ...Array.from({ length: count }, (_, i) => { const p = at(12 + (i + 0.5) * ((len - 24) / count)); return line(xy(p.x - p.nx * 5.5, p.y - p.ny * 5.5, p.x + p.nx * 5.5, p.y + p.ny * 5.5), { color: LINK, sw: 1.4, tick: true }); })];
  }
  const count = Math.max(2, Math.floor((len - 28) / 7));
  const wave = Array.from({ length: count }, (_, i) => { const p = at(14 + (i + 0.5) * ((len - 28) / count)); const s = i % 2 ? -6 : 6; return { x: p.x + p.nx * s, y: p.y + p.ny * s }; });
  return [line([pts[0], at(14), ...wave, at(len - 14), pts.at(-1)].map(({ x, y }) => ({ x, y })), { ...style, glue: undefined })];
}

/** 中心 c から外の点 to へ向かう線が、要素の外に出る位置。 */
function exit(node, to) {
  const c = node.at;
  if (node.loops) {
    // 囲みの外から内へ向かい、最初に触れる位置
    const t = hitLoops(to, c, node.loops);
    return t === null ? c : mid(to, c, t);
  }
  const d = { x: to.x - c.x, y: to.y - c.y };
  let t = 0;
  for (const e of node.ellipses || []) t = Math.max(t, 1 / (Math.hypot(d.x / (e.w / 2), d.y / (e.h / 2)) || 1));
  for (const r of node.rects || []) { const h = clip(c, to, r); if (h) t = Math.max(t, h[1]); }
  return mid(c, to, Math.min(t, 0.49));
}

/** 同居の囲みへの線は、相手に最も近い構成員へ向けて引く。 */
function facing(a, b) {
  const list = (n) => n.members || [n.at];
  const [p, q] = list(a).flatMap((u) => list(b).map((v) => [u, v])).reduce((m, v) => (Math.hypot(v[0].x - v[1].x, v[0].y - v[1].y) < Math.hypot(m[0].x - m[1].x, m[0].y - m[1].y) ? v : m));
  return [{ ...a, at: p }, { ...b, at: q }];
}

/**
 * 支援関係の線とラベル。curved のとき、人物どうしの線は家族の線と重ならないよう曲線にする。
 */
function linkGroups(doc, nodes, labels, avoid, curved = false) {
  const seen = new Map();
  const total = new Map();
  const key = (l) => [l.from, l.to].sort().join();
  const shown = doc.links.filter((l) => nodes[l.from] && nodes[l.to]);
  for (const l of shown) total.set(key(l), (total.get(key(l)) || 0) + 1);
  const boxes = [];
  return shown.map((l) => {
    const k = key(l);
    const i = seen.get(k) || 0;
    seen.set(k, i + 1);
    const flip = l.from > l.to ? -1 : 1;
    const [na, nb] = facing(nodes[l.from], nodes[l.to]);
    const len = Math.hypot(nb.at.x - na.at.x, nb.at.y - na.at.y) || 1;
    const off = (i - (total.get(k) - 1) / 2) * 16 * flip;
    const n = { x: (-(nb.at.y - na.at.y) / len) * off, y: ((nb.at.x - na.at.x) / len) * off };
    const move = (p) => ({ x: p.x + n.x, y: p.y + n.y });
    let path = [move(exit(na, nb.at)), move(exit(nb, na.at))];
    if (curved && l.from[0] === 'p' && l.to[0] === 'p') {
      // 左右どちらに膨らませるかは、ほかの人物・機関に重なりにくいほうを選ぶ
      const size = Math.max(38, Math.min(90, len * 0.24)) + Math.abs(off);
      const options = [size, -size].map((v) => {
        const side = bow(na.at, nb.at, v);
        const inside = (p, node) => node.ellipses.some((e) => Math.hypot((p.x - node.at.x) / (e.w / 2), (p.y - node.at.y) / (e.h / 2)) < 1);
        const pts = side.filter((p) => !inside(p, na) && !inside(p, nb));
        return { pts, hits: pts.filter((p) => avoid.some((r) => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h)).length };
      });
      const best = options[1].hits < options[0].hits ? options[1] : options[0];
      if (best.pts.length > 3) path = best.pts;
    }
    const items = linkItems(doc, l, path, total.get(k) === 1 ? { from: l.from, to: l.to } : undefined);
    const lines = wrapEven(l.label, 11, 120);
    const d = labels[l.id] || { x: 0, y: 0 };
    if (lines.length) {
      const w = Math.max(...lines.map((s) => textWidth(s, 11)));
      const h = lines.length * 11 * LINE;
      const m = measure(path);
      const boxAt = (t) => { const p = m.at(m.len * t); return { x: p.x - w / 2, y: p.y - h / 2, w, h }; };
      const hits = (r) => [...avoid, ...boxes].filter((o) => overlaps(o, r)).length;
      const r = [0.5, 0.4, 0.6, 0.3, 0.7].map(boxAt).reduce((x, v) => (hits(v) < hits(x) ? v : x));
      boxes.push(r);
      items.push({ t: 'text', x: r.x + w / 2 + d.x, y: r.y + d.y, lines, fs: 11, align: 'middle', color: LINK, cover: true, label: true });
    }
    return { id: l.id, kind: 'link', title: `${nodeName(doc, l.from)}と${nodeName(doc, l.to)}（${LINK_TYPES[l.type]}）${l.label ? ` ${l.label}` : ''}`, items, hit: path };
  });
}

// ---- 図全体 ----
/** 登録されているのに、この図に描けない支援関係と世帯の構成員。黙って欠落させず、利用者に知らせる。 */
function omissions(doc, view, nodes) {
  const out = [];
  for (const l of doc.links) {
    const lost = [l.from, l.to].filter((id) => !nodes[id]).map((id) => byId(doc.households, id));
    if (!lost.length) continue;
    const why = lost.map((h) => (h?.members.length ? `「${nodeName(doc, h.id)}」の構成員が、全員ほかの世帯の円に入っている` : `「${nodeName(doc, h?.id || '')}」に構成員がいない`)).join('、');
    out.push(`「${nodeName(doc, l.from)}」と「${nodeName(doc, l.to)}」の支援関係の線は、${why}ため、この図に描かれていません。構成員を見直すか、人物につなぎ直してください。`);
  }
  if (view === 'ecomap') {
    const { households, home } = ecomapParts(doc);
    for (const h of households) if (nodes[h.id]) for (const m of h.members) if (home.get(m) !== h) {
      out.push(`${personName(doc, m)}は「${nodeName(doc, h.id)}」にも登録されていますが、この図では「${nodeName(doc, home.get(m).id)}」の円だけに描いています。`);
    }
  }
  return out;
}

export function buildScene(doc, view) {
  const groups = [];
  const nodes = {};
  const avoid = [];
  const hidden = [];
  const names = [];
  if (view === 'ecomap') {
    const pos = doc.pos.ecomap;
    const labels = doc.labels.ecomap;
    const { households, home, people, orgs } = ecomapParts(doc);
    for (const h of households) {
      const members = h.members.filter((m) => home.get(m) === h && pos[m]);
      if (!members.length) continue;
      const e = householdEllipse(doc, members, pos, labels);
      const items = [{ t: 'shape', shape: 'ellipse', ...e, sw: 1.6, fill: '#ffffff', stroke: HOME, anchor: true }];
      const name = { t: 'text', x: e.x + e.w / 2, y: e.y + 7, lines: [h.label.trim() || '家族（同居）'], fs: 11, bold: true, align: 'middle', color: HOME, cover: true };
      names.push({ id: h.id, kind: 'household', title: nodeName(doc, h.id), items: [name] });
      avoid.push(itemRect(name));
      groups.push({ id: h.id, kind: 'household', title: nodeName(doc, h.id), items, solid: true });
      nodes[h.id] = { at: { x: e.x + e.w / 2, y: e.y + e.h / 2 }, ellipses: [e] };
    }
    for (const p of people) if (pos[p.id]) {
      nodes[p.id] = personNode(doc, p, pos[p.id], true, labels[p.id]);
      avoid.push(personRect(doc, p, pos[p.id], true, labels[p.id]));
    }
    orgNodes(doc, orgs, pos, nodes, avoid);
    const links = linkGroups(doc, nodes, labels, avoid);
    const lift = (g) => ({ ...g, items: g.items.filter((i) => i.t !== 'text') });
    groups.push(...links.map(lift));
    for (const p of people) if (pos[p.id]) groups.push(personGroup(doc, p, pos[p.id], true, labels[p.id]));
    for (const o of orgs) if (pos[o.id]) groups.push(orgGroup(doc, o, pos[o.id]));
    groups.push(...names, ...linkLabels(links));
    for (const p of doc.people) if (!people.includes(p)) hidden.push(personName(doc, p.id));
    for (const h of doc.households) if (h.members.length && !households.includes(h)) hidden.push(nodeName(doc, h.id));
  } else {
    const pos = doc.pos.family;
    const labels = doc.labels.genogram;
    const people = doc.people.filter((p) => pos[p.id]);
    const rects = new Map(people.map((p) => [p.id, personRect(doc, p, pos[p.id], false, labels[p.id])]));
    doc.households.forEach((h, i) => {
      const members = h.members.filter((m) => rects.has(m));
      if (!members.length) return;
      // 複数の世帯に属する人がいても線が重ならないよう、囲みの大きさを少しずつ変える
      const loops = enclosure(members.map((m) => pad(rects.get(m), (i % 3) * 5)), people.filter((p) => !members.includes(p.id)).map((p) => rects.get(p.id)));
      const items = loops.map((pts) => line(pts, { closed: true, dash: DASH.home, color: HOME, sw: 1.8 }));
      const low = Math.max(...loops.flat().map((p) => p.y));
      const left = Math.min(...loops.flat().filter((p) => p.y > low - 1).map((p) => p.x));
      const d = labels[h.id] || { x: 0, y: 0 };
      if (h.label.trim()) names.push({ id: h.id, kind: 'household', title: nodeName(doc, h.id), items: [{ t: 'text', x: left + d.x, y: low + 4 + d.y, lines: [h.label.trim()], fs: 11, bold: true, align: 'start', color: HOME, cover: true, label: true }] });
      groups.push({ id: h.id, kind: 'household', title: nodeName(doc, h.id), items, hit: loops });
      nodes[h.id] = { members: members.map((m) => pos[m]), loops };
    });
    groups.push(...familyGroups(doc, pos, labels));
    for (const p of people) { nodes[p.id] = personNode(doc, p, pos[p.id], false, labels[p.id]); avoid.push(rects.get(p.id)); }
    names.forEach((g) => avoid.push(itemRect(g.items[0])));
    let links = [];
    if (view === 'combined') {
      orgNodes(doc, doc.orgs, doc.pos.combined, nodes, avoid);
      links = linkGroups(doc, nodes, doc.labels.combined, avoid, true);
      groups.push(...links.map((g) => ({ ...g, items: g.items.filter((i) => i.t !== 'text') })));
    }
    for (const p of people) groups.push(personGroup(doc, p, pos[p.id], false, labels[p.id]));
    if (view === 'combined') for (const o of doc.orgs) if (doc.pos.combined[o.id]) groups.push(orgGroup(doc, o, doc.pos.combined[o.id]));
    groups.push(...names, ...linkLabels(links));
  }
  const bounds = pad(boundsOf(groups.flatMap((g) => g.items.map(itemRect))), 12);
  return { groups, bounds, hidden, warnings: view === 'genogram' ? [] : omissions(doc, view, nodes) };
}
const linkLabels = (links) => links.filter((g) => g.items.some((i) => i.t === 'text')).map((g) => ({ id: g.id, kind: 'link', title: g.title, items: g.items.filter((i) => i.t === 'text') }));

function personNode(doc, p, at, below, shift) {
  const label = personLabelBox(doc, p, at, below, shift);
  return { at, ellipses: [{ w: R * 2 + 10, h: R * 2 + 10 }], rects: label.lines.length ? [pad(label, 3)] : [] };
}
function orgNodes(doc, orgs, pos, nodes, avoid) {
  for (const o of orgs) if (pos[o.id]) {
    const s = orgShape(o);
    nodes[o.id] = { at: pos[o.id], ellipses: [s] };
    avoid.push({ x: pos[o.id].x - s.w / 2, y: pos[o.id].y - s.h / 2, w: s.w, h: s.h });
  }
}

export function itemRect(i) {
  if (i.t === 'shape') return i;
  if (i.t === 'line') return boundsOf(i.pts.map((p) => ({ ...p, w: 0, h: 0 })));
  const w = Math.max(...i.lines.map((s) => textWidth(s, i.fs)));
  return { x: i.align === 'middle' ? i.x - w / 2 : i.x, y: i.y, w, h: i.lines.length * i.fs * LINE };
}

// ---- 凡例 ----
/** 図で使っている記号と線だけの凡例。width で折り返す。 */
export function buildLegend(doc, view, width) {
  const family = view !== 'ecomap';
  const people = family ? doc.people : ecomapParts(doc).people;
  const blank = { ...doc, show: { ...doc.show, age: false } };
  const entries = [];
  const add = (on, label, items, w = 34) => { if (on) entries.push({ label, items, w }); };
  const person = (on, label, v) => add(on, label, symbol(blank, { gender: 'male', age: '', birth: '', deceased: false, focus: false, ...v }, 9, 9, 8.5).map((i) => ({ ...i, sw: 1.2 })), 19);
  const has = (fn) => people.some(fn);
  person(has((p) => p.gender === 'male'), '男性', {});
  person(has((p) => p.gender === 'female'), '女性', { gender: 'female' });
  person(has((p) => p.gender === 'unknown'), '性別不明・未記入', { gender: 'unknown' });
  person(has((p) => p.gender === 'unborn'), '妊娠中', { gender: 'unborn' });
  if (has((p) => p.focus)) add(true, '対象者（二重）', [...symbol(blank, { gender: 'male', focus: true }, 9, 9, 8.5), ...symbol(blank, { gender: 'female', focus: true }, 29, 9, 8.5)].map((i) => ({ ...i, sw: 1.2 })), 39);
  if (has((p) => p.deceased)) add(true, '死亡', [...symbol(blank, { gender: 'male', deceased: true }, 9, 9, 8.5), ...symbol(blank, { gender: 'female', deceased: true }, 29, 9, 8.5)].map((i) => ({ ...i, sw: 1.2 })), 39);
  if (family) {
    const u = (fn) => doc.unions.some(fn);
    const bar = (type, status) => [line(xy(1, 3, 1, 12, 33, 12, 33, 3), { dash: type === 'partner' ? DASH.partner : undefined, sw: 1.4 }), ...slash(17, 12, { current: 0, separated: 1, divorced: 2 }[status]).map((i) => ({ ...i, sw: 1.3 }))];
    add(u((v) => v.type === 'married' && v.status === 'current'), '婚姻', bar('married', 'current'));
    add(u((v) => v.type === 'partner'), '内縁・同棲', bar('partner', 'current'));
    add(u((v) => v.status === 'separated'), '別居', bar('married', 'separated'));
    add(u((v) => v.status === 'divorced'), '離婚・解消', bar('married', 'divorced'));
    const c = (t) => doc.parentage.some((v) => v.type === t);
    add(c('adopted'), '養子', [line(xy(6, 0, 6, 18), { sw: 1.4 }), line(xy(11, 0, 11, 18), { sw: 1.4, dash: DASH.foster })], 17);
    add(c('foster'), '里子', [line(xy(8, 0, 8, 18), { sw: 1.4, dash: DASH.foster })], 17);
    add(doc.households.some((h) => h.members.length), '同居', [line(xy(1, 1, 33, 1, 33, 17, 1, 17), { closed: true, dash: DASH.partner, color: HOME, sw: 1.5 })]);
  } else add(doc.households.some((h) => h.members.length), '同居の家族', [{ t: 'shape', shape: 'ellipse', x: 1, y: 1, w: 32, h: 16, sw: 1.5, fill: 'none', stroke: HOME }]);
  if (view !== 'genogram') {
    add(doc.orgs.length, '関係機関・関係者', [{ t: 'shape', shape: 'ellipse', x: 1, y: 2, w: 32, h: 14, sw: 1.3, fill: 'none' }]);
    for (const [type, label] of Object.entries(LINK_TYPES)) add(doc.links.some((l) => l.type === type), label, linkItems(doc, { type, arrow: 'none' }, xy(0, 9, 46, 9)), 46);
    add(doc.links.some((l) => l.arrow !== 'none'), '働きかけの方向', linkItems(doc, { type: 'normal', arrow: 'to' }, xy(0, 9, 34, 9)));
  }
  const items = [];
  let x = 0;
  let y = 0;
  let right = 0;
  for (const e of entries) {
    const w = e.w + 5 + textWidth(e.label, 11);
    if (x && x + w > width) { x = 0; y += 25; }
    items.push(...e.items.map((i) => shift(i, x, y)), { t: 'text', x: x + e.w + 5, y: y + 2, lines: [e.label], fs: 11, align: 'start' });
    right = Math.max(right, x + w);
    x += w + 20;
  }
  return { items, w: right, h: entries.length ? y + 20 : 0 };
}

/** 図形を拡大縮小して移動する。 */
export function transform(i, s, dx, dy) {
  const p = (v) => ({ x: v.x * s + dx, y: v.y * s + dy });
  const out = { ...i, ...(i.pts ? { pts: i.pts.map(p) } : p(i)) };
  for (const k of ['w', 'h', 'fs']) if (i[k] !== undefined) out[k] = i[k] * s;
  if (i.sw) out.sw = Math.max(0.7, i.sw * s);
  if (i.dash) out.dash = i.dash.map((v) => v * s);
  return out;
}
const shift = (i, dx, dy) => transform(i, 1, dx, dy);

// ---- 出力する用紙 ----
const MM = 96 / 25.4;
const SIZES = { a4l: [297, 210], a4p: [210, 297], a3l: [420, 297] };
/** 表題・図・備考・凡例を1枚の用紙に配置する。minPt は図の中の最小の文字（ポイント）。 */
export function buildSheet(doc, view) {
  const [mmW, mmH] = SIZES[doc.paper];
  const [W, H] = [mmW * MM, mmH * MM];
  const m = 10 * MM;
  const width = W - m * 2;
  const groups = [];
  const put = (id, items) => { if (items.length) groups.push({ id, kind: 'sheet', title: '', items }); };
  let top = m;
  const title = wrap(doc.title, 18, width - 190);
  const date = doc.date.trim() ? `作成日 ${doc.date.trim()}` : '';
  const head = [];
  if (title.length) head.push({ t: 'text', x: m, y: top, lines: title, fs: 18, bold: true, align: 'start' });
  if (date) head.push({ t: 'text', x: W - m - textWidth(date, 12), y: top + 5, lines: [date], fs: 12, align: 'start' });
  put('title', head);
  if (head.length) top += Math.max(title.length * 18 * LINE, 22) + 8;
  const legend = buildLegend(doc, view, width);
  let bottom = H - m;
  if (legend.items.length) { bottom -= legend.h; put('legend', legend.items.map((i) => shift(i, m, bottom))); bottom -= 10; }
  const memo = wrap(doc.memo, 11, width);
  if (memo.length) { bottom -= memo.length * 11 * LINE; put('memo', [{ t: 'text', x: m, y: bottom, lines: memo, fs: 11, align: 'start' }]); bottom -= 10; }
  const scene = buildScene(doc, view);
  const b = scene.bounds;
  const room = Math.max(40, bottom - top);
  const s = Math.min(width / b.w, room / b.h, 1.25);
  const dx = m + (width - b.w * s) / 2 - b.x * s;
  const dy = top + (room - b.h * s) / 2 - b.y * s;
  groups.unshift(...scene.groups.map((g) => ({ ...g, items: g.items.map((i) => transform(i, s, dx, dy)) })));
  const sizes = scene.groups.flatMap((g) => g.items.filter((i) => i.t === 'text').map((i) => i.fs));
  return { w: W, h: H, mm: [mmW, mmH], groups, hidden: scene.hidden, warnings: scene.warnings, scale: s, minPt: sizes.length ? Math.min(...sizes) * s * 0.75 : null, empty: !scene.groups.length };
}
