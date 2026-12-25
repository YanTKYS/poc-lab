// 図を「枠・文字・線」の並びに組み立てる。画面・印刷・PNG・SVG・PPTX はすべてここの結果を描く。
import { CATEGORIES, COUPLE_STATUS, FIELDS, PARENT_KIND, categories, couplesOf, nameOf, parentsOf, person, sharedParents } from './model.js';
import { autoLayout, fromMC, toMC } from './layout.js';
import { routeAll } from './routing.js';
import { LINE, textWidth, wrap } from './text.js';

const PAD = 8;
export const BODY = 12; // 枠の中の文字の大きさ（100%のとき 9pt）
const COLORS = {
  root: '#ffe9b8', spouse: '#fbe3ea', former: '#f1eaed', partner: '#f1eaed', ascendant: '#dfeafb', descendant: '#e0f2e1', sibling: '#ece6f7', other: '#f2f2f2', unconfirmed: '#ffffff',
};
export const MM = 96 / 25.4;

function stateText(f, v) {
  if (v.state === 'known') return v.text;
  if (v.state === 'unconfirmed') return v.text ? `${v.text}（未確認）` : '未確認';
  if (v.state === 'unknown') return v.text ? `不明（${v.text}）` : '不明';
  if (v.state === 'none') return '記載なし';
  return '';
}

// 枠に出す文字。非表示にした項目は、ここで落とす（出力ファイルにも残らない）
export function personParas(doc, p, cat) {
  const show = (k) => doc.show[k] && !p.hidden.includes(k);
  const out = [];
  const head = cat === 'root' ? ['被相続人', show('role') && p.role].filter(Boolean).join('・') : show('role') && p.role ? `${p.role}${cat === 'unconfirmed' ? `［${CATEGORIES[cat]}］` : ''}` : `［${CATEGORIES[cat]}］`;
  out.push({ text: head, size: 11, color: '#444444' });
  out.push({ text: nameOf(p), size: 15, bold: true });
  for (const f of FIELDS) {
    if (!show(f.key)) continue;
    const t = stateText(f, p[f.key]);
    const label = cat === 'root' && !f.date ? `最後の${f.label}` : f.label;
    if (t) out.push({ text: `${label} ${t}`, size: BODY });
    else if (doc.show.blank) out.push({ text: `${label} （未入力）`, size: BODY, color: '#666666' });
  }
  // 実親以外の親子関係は、線の種類だけに頼らず文字でも示す
  for (const l of parentsOf(doc, p.id)) {
    const n = nameOf(person(doc, l.parent));
    const note = l.note ? `（${l.note}）` : '';
    if (l.kind === 'adoptive') out.push({ text: `養親 ${n}${note}`, size: BODY });
    else if (l.kind === 'unconfirmed') out.push({ text: `親子関係未確認 ${n}${note}`, size: BODY });
    else if (l.note) out.push({ text: `実親 ${n}${note}`, size: BODY });
  }
  for (const s of doc.siblingLinks) if (s.note && s.b === p.id) out.push({ text: `${nameOf(person(doc, s.a))}のきょうだい（${s.note}）`, size: BODY });
  if (show('legal') && p.legal) out.push({ text: `〔職員確認〕${p.legal}`, size: BODY });
  if (show('note') && p.note) out.push({ text: `※${p.note}`, size: BODY });
  return out;
}

const height = (paras) => paras.reduce((h, p) => h + p.lines.length * p.size * LINE, 0);

function measure(doc) {
  const cats = categories(doc);
  const w = doc.layout.boxWidth;
  const content = new Map();
  const sizes = new Map();
  for (const p of doc.persons) {
    const paras = personParas(doc, p, cats[p.id]).map((x) => ({ ...x, lines: wrap(x.text, x.size, w - PAD * 2) }));
    content.set(p.id, { paras, cat: cats[p.id] });
    sizes.set(p.id, { w, h: Math.ceil(height(paras) + PAD * 2) });
  }
  const labels = new Map();
  const coupleGap = new Map();
  for (const c of doc.couples) {
    const text = [c.status === 'married' ? '' : COUPLE_STATUS[c.status], c.note].filter(Boolean).join(' ');
    const room = doc.layout.dir === 'LR' ? w - 40 : Math.min(130, Math.max(66, textWidth(text, 11)));
    const lines = text ? wrap(text, 11, room) : [];
    const lw = Math.max(0, ...lines.map((l) => textWidth(l, 11)));
    labels.set(c.id, { lines, w: lw, h: lines.length * 11 * LINE });
    coupleGap.set(c.id, doc.layout.dir === 'LR' ? Math.max(40, lines.length * 11 * LINE + 14) : Math.max(56, lw + 14));
  }
  return { content, sizes, labels, coupleGap };
}

export function computeAutoLayout(doc) {
  const { sizes, coupleGap } = measure(doc);
  return autoLayout(doc, sizes, coupleGap);
}

export function buildDiagram(doc) {
  const { dir } = doc.layout;
  const { content, sizes, labels: texts } = measure(doc);
  const boxes = new Map();
  const items = [];
  for (const p of doc.persons) {
    const rect = { ...(doc.layout.pos[p.id] ?? { x: 0, y: 0 }), ...sizes.get(p.id) };
    boxes.set(p.id, toMC(dir, rect));
    const { paras, cat } = content.get(p.id);
    items.push({ t: 'box', id: p.id, ...rect, paras, cat, name: nameOf(p), fill: doc.show.category ? COLORS[cat] : '#ffffff', stroke: cat === 'root' ? 2.5 : 1 });
  }
  const { rels, labels } = routeAll(doc, boxes);
  const lines = rels.map((r) => ({
    ...r,
    segs: r.segs.map((s) => {
      const a = fromMC(dir, { m: s.m1, c: s.c1, ml: 0, cl: 0 });
      const b = fromMC(dir, { m: s.m2, c: s.c2, ml: 0, cl: 0 });
      return { x1: Math.min(a.x, b.x), y1: Math.min(a.y, b.y), x2: Math.max(a.x, b.x), y2: Math.max(a.y, b.y), dash: s.dash };
    }),
  }));
  for (const l of labels) {
    const t = texts.get(l.id);
    if (!t.lines.length) continue;
    const c = (l.from + l.to) / 2;
    const at = dir === 'LR' ? { x: l.m - 8 - t.w, y: c - t.h / 2 } : { x: c - t.w / 2, y: l.m - 6 - t.h };
    items.push({ t: 'label', id: l.id, ...at, w: t.w, h: t.h, lines: t.lines, size: 11, align: dir === 'LR' ? 'right' : 'left' });
  }
  const xs = [...items.flatMap((i) => [i.x, i.x + i.w]), ...lines.flatMap((r) => r.segs.flatMap((s) => [s.x1, s.x2]))];
  const ys = [...items.flatMap((i) => [i.y, i.y + i.h]), ...lines.flatMap((r) => r.segs.flatMap((s) => [s.y1, s.y2]))];
  const bounds = items.length ? { x: Math.min(...xs) - 4, y: Math.min(...ys) - 4, x2: Math.max(...xs) + 4, y2: Math.max(...ys) + 4 } : { x: 0, y: 0, x2: 200, y2: 100 };
  return { items, lines, bounds, overlaps: overlapping(items) };
}

export function overlapping(items) {
  const out = [];
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    const [a, b] = [items[i], items[j]];
    if (a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1) out.push([a, b]);
  }
  return out;
}

// ---- 凡例・見出しなど ---------------------------------------------------

const DISCLAIMER = '職員が確認した内容を整理するための図です。相続人・相続分を判定したものではなく、公的な証明にもなりません。';

function legendEntries(doc, lines) {
  const out = [];
  const has = (f) => lines.some(f);
  const line = (text, dash, twin = false) => out.push({ text, dash, twin });
  if (has((r) => r.type === 'married')) line('婚姻', null, true);
  if (has((r) => r.type === 'divorced')) line('離婚', [7, 4], true);
  if (has((r) => r.type === 'partner')) line('婚姻以外', null);
  if (has((r) => r.type === 'child' && r.kinds.includes('birth'))) line('実親子', null);
  if (has((r) => r.type === 'child' && r.kinds.includes('adoptive'))) line(PARENT_KIND.adoptive, [7, 4]);
  if (has((r) => r.type === 'unconfirmed' || (r.type === 'child' && r.kinds.includes('unconfirmed')))) line('関係未確認', [2, 4]);
  if (has((r) => r.type === 'sibling')) line('きょうだい（親は未登録）', [10, 3, 2, 3]);
  if (doc.show.category) {
    const used = new Set(Object.values(categories(doc)));
    for (const k of Object.keys(CATEGORIES)) if (used.has(k)) out.push({ text: CATEGORIES[k], fill: COLORS[k] });
  }
  return out;
}

// 図の上下に付ける見出し・注記・凡例。幅 w に合わせて折り返し、必要な高さを返す
function frame(doc, diagram, w) {
  const text = (lines, x, y, size, o = {}) => ({ t: 'text', x, y, w: Math.max(1, ...lines.map((l) => textWidth(l, size))), h: lines.length * size * LINE, lines, size, ...o });
  const head = [];
  const meta = [doc.date && `作成日 ${doc.date}`, doc.author && `作成 ${doc.author}`].filter(Boolean).join('　');
  const title = wrap(doc.title || '相続関係説明図', 18, w);
  head.push(text(title, 0, 0, 18, { bold: true, name: '表題' }));
  let headH = title.length * 18 * LINE;
  if (meta) {
    const beside = title.length === 1 && textWidth(title[0], 18) + textWidth(meta, 11) + 30 < w;
    const lines = wrap(meta, 11, w);
    head.push(text(lines, beside ? w - textWidth(meta, 11) : 0, beside ? 8 : headH, 11, { name: '作成情報' }));
    if (!beside) headH += lines.length * 11 * LINE;
  }
  const foot = [];
  let y = 6;
  if (doc.note) {
    const rows = doc.note.split('\n');
    const lines = wrap(rows.length > 10 ? rows.join(' ／ ') : doc.note, 11, w);
    foot.push(text(lines, 0, y, 11, { name: '図の注記' }));
    y += lines.length * 11 * LINE + 6;
  }
  let x = 0;
  for (const e of legendEntries(doc, diagram.lines)) {
    const need = 28 + textWidth(e.text, 10) + 14;
    if (x && x + need > w) { x = 0; y += 16; }
    if (e.fill) foot.push({ t: 'box', x, y: y + 1, w: 22, h: 11, paras: [], fill: e.fill, stroke: 0.75, name: `凡例 ${e.text}` });
    else {
      const ys = e.twin ? [y + 5, y + 9] : [y + 7];
      foot.push({ t: 'lines', name: `凡例 ${e.text}`, segs: ys.map((v) => ({ x1: x, y1: v, x2: x + 22, y2: v, dash: e.dash })) });
    }
    foot.push(text([e.text], x + 27, y, 10, { name: '凡例' }));
    x += need;
  }
  if (x) y += 18;
  const d = wrap(DISCLAIMER, 10, w);
  foot.push(text(d, 0, y, 10, { color: '#444444', name: '注意書き' }));
  y += d.length * 10 * LINE;
  return { head, headH: headH + 10, foot, footH: y };
}

const moveBy = (o, dx, dy) => (o.t === 'lines'
  ? { ...o, segs: o.segs.map((s) => ({ ...s, x1: s.x1 + dx, x2: s.x2 + dx, y1: s.y1 + dy, y2: s.y2 + dy })) }
  : { ...o, x: o.x + dx, y: o.y + dy });

const scaleBy = (o, k) => {
  if (o.t === 'lines') return { ...o, k, segs: o.segs.map((s) => ({ x1: s.x1 * k, y1: s.y1 * k, x2: s.x2 * k, y2: s.y2 * k, dash: s.dash?.map((d) => d * k) ?? null })) };
  return { ...o, k, x: o.x * k, y: o.y * k, w: o.w * k, h: o.h * k, size: o.size && o.size * k, stroke: o.stroke && o.stroke * k, paras: o.paras?.map((p) => ({ ...p, size: p.size * k })) };
};

const relName = (r) => `${{ child: r.kinds?.map((k) => PARENT_KIND[k]).join('・'), sibling: '' }[r.type] ?? COUPLE_STATUS[r.type]} ${r.name}`.trim();
const asLines = (r, seg) => ({ t: 'lines', id: r.id, name: relName(r), segs: seg });
const asText = (i) => (i.t === 'label' ? { ...i, t: 'text', name: '関係の注記' } : i);

// 1枚の画像（PNG・SVG）用。紙の大きさに分けず、全体を等倍で出す
export function buildSheet(doc) {
  const d = buildDiagram(doc);
  const b = d.bounds;
  const w = Math.max(b.x2 - b.x, 560);
  const f = frame(doc, d, w);
  const M = 24;
  const h = f.headH + (b.y2 - b.y) + f.footH;
  const objects = [
    ...f.head.map((o) => moveBy(o, M, M)),
    ...d.lines.map((r) => moveBy(asLines(r, r.segs), M - b.x, M + f.headH - b.y)),
    ...d.items.map((i) => moveBy(asText(i), M - b.x, M + f.headH - b.y)),
    ...f.foot.map((o) => moveBy(o, M, M + f.headH + b.y2 - b.y)),
  ];
  return { w: w + M * 2, h: h + M * 2, objects };
}

// ---- ページ割り ---------------------------------------------------------

const PAPER = { A4: [210, 297], A3: [297, 420] };
const MARGIN = 10 * MM;
const PAGE_NO = 16;

// 1方向の区切り。区切りにかかる枠は、次のページの先頭から改めて全体を入れる（どの枠も必ずどこかのページで欠けずに出る）
function breaks(items, from, to, len) {
  const out = [from];
  while (out.at(-1) + len < to - 0.5 && out.length < 60) {
    const s = out.at(-1);
    const e = s + len;
    const cut = items.filter(([a, b]) => a < e && b > e && a > s + 1).map(([a]) => a - 4);
    out.push(Math.max(s + 1, Math.min(e, ...cut)));
  }
  return out;
}

function paginate(doc, d, landscape, wanted) {
  const [pw, ph] = PAPER[doc.page.paper].map((v) => v * MM);
  const W = landscape ? ph : pw;
  const H = landscape ? pw : ph;
  const inner = { w: W - MARGIN * 2, h: H - MARGIN * 2 - PAGE_NO };
  const f = frame(doc, d, inner.w);
  const area = { w: inner.w, h: Math.max(inner.h * 0.3, inner.h - f.headH - f.footH) };
  const b = d.bounds;
  const [bw, bh] = [b.x2 - b.x, b.y2 - b.y];
  const biggest = { w: Math.max(1, ...d.items.map((i) => i.w)) + 10, h: Math.max(1, ...d.items.map((i) => i.h)) + 10 };
  const limit = Math.min(area.w / biggest.w, area.h / biggest.h); // 1つの枠がページからはみ出さない倍率
  const fit = Math.min(area.w / bw, area.h / bh);
  let scale = wanted;
  if (wanted === 'auto') {
    const min = doc.page.minPt / (BODY * 0.75);
    scale = fit >= min ? Math.min(1, fit) : min;
  }
  scale = Math.min(scale, limit);
  const len = { w: area.w / scale, h: area.h / scale };
  const xs = breaks(d.items.map((i) => [i.x, i.x + i.w]), b.x, b.x2, len.w);
  const ys = breaks(d.items.map((i) => [i.y, i.y + i.h]), b.y, b.y2, len.h);
  return { W, H, inner, f, area, scale, len, xs, ys, landscape };
}

const clip = (segs, r) => segs.flatMap((s) => {
  const c = { ...s, x1: Math.max(s.x1, r.x), x2: Math.min(s.x2, r.x2), y1: Math.max(s.y1, r.y), y2: Math.min(s.y2, r.y2) };
  return c.x1 <= c.x2 && c.y1 <= c.y2 ? [c] : [];
});

export function buildPages(doc) {
  const d = buildDiagram(doc);
  const wanted = doc.page.scale === 'auto' ? 'auto' : doc.page.scale / 100;
  const count = (p) => p.xs.length * p.ys.length;
  const tall = d.bounds.y2 - d.bounds.y > d.bounds.x2 - d.bounds.x;
  const sides = { portrait: [false], landscape: [true], auto: [!tall, tall] }[doc.page.orientation];
  const tries = sides.map((l) => {
    const first = paginate(doc, d, l, wanted);
    if (wanted !== 'auto' || count(first) === 1) return first;
    // 枚数が増えない範囲で、文字をできるだけ大きくする
    for (let s = 1; s > first.scale + 0.01; s -= 0.02) {
      const larger = paginate(doc, d, l, s);
      if (count(larger) <= count(first)) return larger;
    }
    return first;
  });
  const p = tries.reduce((best, x) => (count(x) < count(best) || (count(x) === count(best) && x.scale > best.scale + 0.005) ? x : best));
  const inside = (i, r) => i.x >= r.x - 0.5 && i.y >= r.y - 0.5 && i.x + i.w <= r.x2 + 0.5 && i.y + i.h <= r.y2 + 0.5;
  let regions = p.ys.flatMap((y) => p.xs.map((x) => ({ x, y, x2: x + p.len.w, y2: y + p.len.h })));
  const useful = regions.filter((r) => d.items.some((i) => inside(i, r)) || d.lines.some((l) => clip(l.segs, r).length));
  if (useful.length) regions = useful;
  const home = new Map();
  regions.forEach((r, n) => d.items.forEach((i) => { if (!home.has(i) && inside(i, r)) home.set(i, n + 1); }));
  const { scale } = p;
  const pages = regions.map((r, n) => {
    const objects = p.f.head.map((o) => moveBy(o, MARGIN, MARGIN));
    const place = (o) => moveBy(scaleBy(moveBy(o, -r.x, -r.y), scale), MARGIN, MARGIN + p.f.headH);
    for (const l of d.lines) { const s = clip(l.segs, r); if (s.length) objects.push(place(asLines(l, s))); }
    for (const i of d.items) {
      if (inside(i, r)) { objects.push(place(asText(i))); continue; }
      if (i.t !== 'box') continue;
      // このページに全体が入らない枠は、内容を途中で切らず、どのページにあるかだけを示す
      const g = { x: Math.max(i.x, r.x), y: Math.max(i.y, r.y), x2: Math.min(i.x + i.w, r.x2), y2: Math.min(i.y + i.h, r.y2) };
      if (g.x2 - g.x < 2 || g.y2 - g.y < 2) continue;
      const roomy = g.x2 - g.x > 50 && g.y2 - g.y > 24;
      objects.push(place({ t: 'box', x: g.x, y: g.y, w: g.x2 - g.x, h: g.y2 - g.y, fill: '#ffffff', stroke: 0.75, dash: true, name: '別ページの人物',
        paras: roomy ? [{ size: 11, color: '#666666', lines: [`${home.get(i)}枚目`] }] : [] }));
    }
    objects.push(...p.f.foot.map((o) => moveBy(o, MARGIN, p.H - MARGIN - PAGE_NO - p.f.footH)));
    const no = `${n + 1} / ${regions.length}`;
    objects.push({ t: 'text', x: p.W / 2 - textWidth(no, 10) / 2, y: p.H - MARGIN - 13, w: textWidth(no, 10), h: 10 * LINE, lines: [no], size: 10, name: 'ページ番号' });
    return { w: p.W, h: p.H, objects };
  });
  return { pages, paper: doc.page.paper, landscape: p.landscape, scale, bodyPt: BODY * 0.75 * scale, placed: home.size, total: d.items.length };
}

// ---- 配置の更新 ---------------------------------------------------------

// 人物の追加・削除や文字の変更の後に位置を整える。
// 手で動かした図では、既にある枠はできるだけ動かさない
// before は変更前の図。もともと重なっていた枠（利用者が置いた位置）は動かさない
export function updatePositions(doc, { structure = false, resize = false, before = null } = {}) {
  const { layout } = doc;
  const ids = new Set(doc.persons.map((p) => p.id));
  for (const id of Object.keys(layout.pos)) if (!ids.has(id)) delete layout.pos[id];
  const missing = doc.persons.filter((p) => !layout.pos[p.id]);
  if (!layout.manual) {
    if (structure || missing.length || (resize && buildDiagram(doc).overlaps.length)) layout.pos = computeAutoLayout(doc);
    return;
  }
  if (missing.length) {
    const auto = computeAutoLayout(doc);
    for (const p of missing) {
      const rel = nearest(doc, p.id).find((id) => layout.pos[id]);
      const base = rel ? { x: layout.pos[rel].x - auto[rel].x, y: layout.pos[rel].y - auto[rel].y } : { x: 0, y: 0 };
      layout.pos[p.id] = { x: Math.round(auto[p.id].x + base.x), y: Math.round(auto[p.id].y + base.y) };
      dodge(doc, p.id);
    }
  }
  if (resize) spread(doc, before ? new Set(touching(rects(before))) : undefined);
}

function nearest(doc, id) {
  const near = [
    ...parentsOf(doc, id).flatMap((l) => doc.persons.filter((p) => p.id !== id && sharedParents(doc, p.id, id).includes(l.parent)).map((p) => p.id)),
    ...couplesOf(doc, id).map((c) => (c.a === id ? c.b : c.a)),
    ...doc.siblingLinks.filter((s) => s.a === id || s.b === id).map((s) => (s.a === id ? s.b : s.a)),
    ...doc.parentLinks.filter((l) => l.parent === id || l.child === id).map((l) => (l.parent === id ? l.child : l.parent)),
  ];
  return [...near, ...doc.persons.map((p) => p.id)].filter((x) => x !== id);
}

const rects = (doc) => {
  const { sizes } = measure(doc);
  return doc.persons.filter((p) => doc.layout.pos[p.id]).map((p) => ({ id: p.id, ...toMC(doc.layout.dir, { ...doc.layout.pos[p.id], ...sizes.get(p.id) }) }));
};
const hit = (a, b, gap) => a.m < b.m + b.ml && b.m < a.m + a.ml && a.c < b.c + b.cl + gap && b.c < a.c + a.cl + gap;
const store = (doc, r) => { const { x, y } = fromMC(doc.layout.dir, r); doc.layout.pos[r.id] = { x: Math.round(x), y: Math.round(y) }; };

// 新しい枠を、空いている一番近い位置へずらす
function dodge(doc, id) {
  const all = rects(doc);
  const me = all.find((r) => r.id === id);
  const others = all.filter((r) => r !== me);
  const ok = (c) => !others.some((o) => hit({ ...me, c }, o, 16));
  if (ok(me.c)) return;
  const options = others.flatMap((o) => [o.c + o.cl + 18, o.c - me.cl - 18]).filter(ok).sort((a, b) => Math.abs(a - me.c) - Math.abs(b - me.c));
  if (options.length) { me.c = options[0]; store(doc, me); }
}

const pairKey = (a, b) => [a.id, b.id].sort().join();
const touching = (all) => all.flatMap((a, i) => all.slice(i + 1).filter((b) => hit(a, b, 0)).map((b) => pairKey(a, b)));

// 文字が増えて重なった枠だけを、並び順を保って後ろへずらす。keep の組は重なったままにする
export function spread(doc, keep = new Set()) {
  const all = rects(doc).sort((a, b) => a.c - b.c);
  all.forEach((r, i) => {
    for (let again = true; again;) {
      again = false;
      for (const o of all.slice(0, i)) if (!keep.has(pairKey(r, o)) && hit(r, o, 0)) { r.c = o.c + o.cl + 14; again = true; }
    }
    store(doc, r);
  });
}

// 枠の幅を変える。手で動かした図では、並びを保ったまま横の間隔を合わせる
export function setBoxWidth(doc, width) {
  const { layout } = doc;
  const k = (width + 56) / (layout.boxWidth + 56);
  layout.boxWidth = width;
  if (layout.manual) for (const p of Object.values(layout.pos)) p.x = Math.round(p.x * k);
}
