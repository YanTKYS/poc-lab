// 自動配置。世代を m 方向（左→右、または上→下）、同じ世代の並びを c 方向にとる。
// 1. 世代を決める  2. 被相続人から血縁をたどって並び順を決める  3. 親子が近づくよう c 座標を決める
import { couplesOf, parentsOf, childrenOf, partnerIn, person } from './model.js';
import { families, routeAll, siblingGroups } from './routing.js';

export const toMC = (dir, r) => (dir === 'LR' ? { m: r.x, c: r.y, ml: r.w, cl: r.h } : { m: r.y, c: r.x, ml: r.h, cl: r.w });
export const fromMC = (dir, r) => (dir === 'LR' ? { x: r.m, y: r.c, w: r.ml, h: r.cl } : { x: r.c, y: r.m, w: r.cl, h: r.ml });

const siblingLinksOf = (doc, id) => doc.siblingLinks.filter((s) => s.a === id || s.b === id);

export function generations(doc) {
  const gen = new Map();
  const starts = [doc.rootId, ...doc.persons.map((p) => p.id)].filter((id) => person(doc, id));
  for (const start of starts) {
    if (gen.has(start)) continue;
    gen.set(start, 0);
    const queue = [start];
    for (const id of queue) {
      const visit = (n, g) => { if (!gen.has(n)) { gen.set(n, g); queue.push(n); } };
      const g = gen.get(id);
      couplesOf(doc, id).forEach((c) => visit(partnerIn(c, id), g));
      siblingLinksOf(doc, id).forEach((s) => visit(partnerIn(s, id), g));
      parentsOf(doc, id).forEach((l) => visit(l.parent, g - 1));
      childrenOf(doc, id).forEach((l) => visit(l.child, g + 1));
    }
  }
  // 孫を養子にした場合など、親より後の世代になるように下げる。配偶者どうし・きょうだいは同じ世代にそろえる
  for (let i = 0, moved = true; moved && i < doc.persons.length * 2; i++) {
    moved = false;
    const lower = (id, g) => { if (gen.get(id) < g) { gen.set(id, g); moved = true; } };
    doc.parentLinks.forEach((l) => lower(l.child, gen.get(l.parent) + 1));
    if (i < doc.persons.length) [...doc.couples, ...doc.siblingLinks].forEach((c) => { lower(c.a, gen.get(c.b)); lower(c.b, gen.get(c.a)); });
  }
  const min = Math.min(0, ...gen.values());
  for (const [k, v] of gen) gen.set(k, v - min);
  return gen;
}

// 配偶者等でつながる人を1列に並べる。相手が2人以上なら、1人目を本人の前、残りを後ろに置く
function coupleRow(doc, id, gen, seen) {
  const row = [id];
  seen.add(id);
  const spread = (from, side) => {
    const partners = couplesOf(doc, from).map((c) => partnerIn(c, from)).filter((p) => !seen.has(p) && gen.get(p) === gen.get(from));
    partners.forEach((p) => seen.add(p));
    partners.forEach((p, i) => {
      const before = side === 'before' || (side === 'both' && i === 0 && partners.length > 1);
      if (before) row.unshift(p); else row.push(p);
      spread(p, before ? 'before' : 'after');
    });
  };
  spread(id, 'both');
  return row;
}

// 世代ごとの並び順。戻り値は [世代][まとまり][人物]
export function orderRows(doc, gen) {
  const index = new Map(doc.persons.map((p, i) => [p.id, i]));
  const seen = new Set();
  const join = (...blocks) => {
    const out = new Map();
    for (const b of blocks) for (const [g, units] of b) out.set(g, [...(out.get(g) ?? []), ...units]);
    return out;
  };
  const byIndex = (a, b) => index.get(a) - index.get(b);
  const hasParents = (id) => parentsOf(doc, id).length > 0;

  // 夫婦等のまとまりの子を、線が交わらない順（夫婦の並び順→登録順）で返す
  const kidsOf = (row) => {
    const at = new Map(row.map((id, i) => [id, i]));
    const kids = new Map();
    for (const id of row) for (const l of childrenOf(doc, id)) kids.set(l.child, [...(kids.get(l.child) ?? []), at.get(id)]);
    const mid = (k) => kids.get(k).reduce((s, v) => s + v, 0) / kids.get(k).length;
    return [...kids.keys()].sort((a, b) => mid(a) - mid(b) || byIndex(a, b));
  };

  const expand = (id) => {
    const row = coupleRow(doc, id, gen, seen);
    let block = new Map([[gen.get(id), [row]]]);
    for (const kid of kidsOf(row)) if (!seen.has(kid)) block = join(block, expand(kid));
    return climb(row, block);
  };

  // まとまりの各人から親へたどり、親のほかの子（きょうだい）を前後に並べる
  const climb = (row, start) => {
    let block = start;
    const linked = row.filter(hasParents);
    for (const id of row) {
      const side = linked.length < 2 ? 'both' : id === linked[0] ? 'before' : 'after';
      const put = (add, before) => { block = before ? join(add, block) : join(block, add); };
      const sibs = [];
      let parentRow = null;
      const up = parentsOf(doc, id).map((l) => l.parent).filter((p) => !seen.has(p));
      if (up.length) {
        parentRow = coupleRow(doc, up[0], gen, seen);
        put(new Map([[gen.get(up[0]), [parentRow]]]), side === 'before');
        const kids = kidsOf(parentRow);
        const at = kids.indexOf(id);
        kids.forEach((k, i) => sibs.push([k, i < at]));
      }
      siblingLinksOf(doc, id).map((s) => partnerIn(s, id)).forEach((k) => sibs.push([k, byIndex(k, id) < 0]));
      const isBefore = ([, older]) => (side === 'both' ? older : side === 'before');
      // 前に置く側は、近い順に外へ積む
      for (const s of sibs.filter(isBefore).reverse()) if (!seen.has(s[0])) put(expand(s[0]), true);
      for (const s of sibs.filter((x) => !isBefore(x))) if (!seen.has(s[0])) put(expand(s[0]), false);
      if (parentRow) block = climb(parentRow, block);
      // 実親と養親がいるときなど、残りの親は後ろに置く
      while (parentsOf(doc, id).some((l) => !seen.has(l.parent))) {
        const rest = parentsOf(doc, id).find((l) => !seen.has(l.parent)).parent;
        put(expand(rest), side === 'before');
      }
    }
    return block;
  };

  let all = new Map();
  for (const id of [doc.rootId, ...doc.persons.map((p) => p.id)]) {
    if (person(doc, id) && !seen.has(id)) all = join(all, expand(id));
  }
  return [...all.keys()].sort((a, b) => a - b).map((g) => all.get(g));
}

// 並び順と間隔を守りながら、各まとまりを望ましい位置に最も近づける（重み付き単調回帰）
function settle(units, desired, weight) {
  const shift = [0];
  for (let i = 1; i < units.length; i++) shift[i] = shift[i - 1] + units[i - 1].len + units[i].gap;
  const pools = [];
  units.forEach((u, i) => {
    let p = { sum: (desired[i] - shift[i]) * weight[i], w: weight[i], n: 1 };
    while (pools.length && pools.at(-1).sum / pools.at(-1).w > p.sum / p.w) {
      const q = pools.pop();
      p = { sum: p.sum + q.sum, w: p.w + q.w, n: p.n + q.n };
    }
    pools.push(p);
  });
  let i = 0;
  for (const p of pools) for (let k = 0; k < p.n; k++, i++) units[i].c = p.sum / p.w + shift[i];
}

// sizes: 人物id → {w,h}、coupleGap: 関係id → 夫婦等の間隔（c 方向）
export function autoLayout(doc, sizes, coupleGap) {
  if (!doc.persons.length) return {};
  const { dir } = doc.layout;
  const gen = generations(doc);
  const size = (id) => toMC(dir, { x: 0, y: 0, ...sizes.get(id) });
  const place = new Map(); // 人物id → {unit, offset}
  const rows = orderRows(doc, gen).map((row) => row.map((ids) => {
    const unit = { ids, c: 0, gap: 0 };
    let at = 0;
    ids.forEach((id, i) => {
      if (i) {
        const gaps = couplesOf(doc, id).filter((c) => ids.indexOf(partnerIn(c, id)) < i).map((c) => coupleGap.get(c.id));
        // 隣どうしではない夫婦等（ids[i-1] が後ろ側の相手を待っている場合を含む）の線と文字の分も空ける
        const next = couplesOf(doc, ids[i - 1]).filter((c) => ids.indexOf(partnerIn(c, ids[i - 1])) >= i).map((c) => coupleGap.get(c.id));
        at += Math.max(40, ...gaps, ...next);
      }
      place.set(id, { unit, offset: at });
      at += size(id).cl;
    });
    unit.len = at;
    return unit;
  }));
  const sameFamily = (a, b) => a.ids.some((x) => b.ids.some((y) => parentsOf(doc, x).some((l) => parentsOf(doc, y).some((k) => k.parent === l.parent))));
  const near = dir === 'LR' ? 18 : 24;
  for (const row of rows) {
    row.forEach((u, i) => { if (i) u.gap = sameFamily(row[i - 1], u) ? near : near + 20; });
    settle(row, row.map(() => 0), row.map(() => 1));
  }

  const center = (id) => { const p = place.get(id); return p.unit.c + p.offset + size(id).cl / 2; };
  const offset = (id) => place.get(id).offset + size(id).cl / 2;
  const groups = families(doc).map((f) => ({
    parents: f.parents, kids: f.children.map((k) => k.id),
    anchor: () => {
      const [a, b] = f.parents.map((id) => ({ c: place.get(id).unit.c + place.get(id).offset, l: size(id).cl })).sort((x, y) => x.c - y.c);
      return b ? (a.c + a.l + b.c) / 2 : a.c + a.l / 2;
    },
  }));
  const pull = new Map(rows.flat().map((u) => [u, []]));
  for (const g of groups) {
    const unit = place.get(g.parents[0]).unit;
    pull.get(unit).push({ w: 1, at: () => unit.c + g.kids.reduce((s, k) => s + center(k), 0) / g.kids.length - g.anchor() });
    for (const k of g.kids) pull.get(place.get(k).unit).push({ w: 1 / g.kids.length, at: () => g.anchor() - offset(k) });
  }
  for (const g of siblingGroups(doc)) {
    for (const k of g.ids) pull.get(place.get(k).unit).push({ w: 0.2, at: () => g.ids.reduce((s, x) => s + center(x), 0) / g.ids.length - offset(k) });
  }
  const sweep = (row) => {
    const w = row.map((u) => pull.get(u).reduce((s, p) => s + p.w, 0));
    const d = row.map((u, i) => (w[i] ? pull.get(u).reduce((s, p) => s + p.w * p.at(), 0) / w[i] : u.c));
    settle(row, d, w.map((x) => x || 0.05));
  };
  for (let i = 0; i < 80; i++) {
    rows.forEach(sweep);
    [...rows].reverse().forEach(sweep);
  }

  // 世代の間隔は、そこを通る線の本数に合わせて広げる
  const boxes = new Map();
  const widest = rows.map((row) => Math.max(...row.flatMap((u) => u.ids.map((id) => size(id).ml))));
  const assign = (gaps) => {
    let m = 0;
    rows.forEach((row, g) => {
      for (const u of row) for (const id of u.ids) boxes.set(id, { m, c: Math.round(center(id) - size(id).cl / 2), ml: size(id).ml, cl: size(id).cl });
      m += widest[g] + gaps[g];
    });
  };
  assign(rows.map(() => 56));
  const { lanes, extra } = routeAll(doc, boxes);
  const gapOf = rows.map((_, g) => {
    const next = rows[g + 1]?.[0]?.ids[0];
    return 56 + extra + 10 * Math.max(0, (lanes.get(next ? boxes.get(next).m : NaN) ?? 1) - 1);
  });
  assign(gapOf);
  const minC = Math.min(...[...boxes.values()].map((b) => b.c));
  const pos = {};
  for (const [id, b] of boxes) { const r = fromMC(dir, { ...b, c: b.c - minC }); pos[id] = { x: Math.round(r.x), y: Math.round(r.y) }; }
  return pos;
}
