// 関係線の経路。人物の枠の位置だけから毎回計算するので、枠を動かせば線が追従する。
// 座標は (m, c)。m は世代の方向、c は同じ世代の並びの方向。線はすべて縦か横。
import { nameOf, person, sharedParents } from './model.js';

const EPS = 0.5;
const RANK = 7; // 回り込む線どうしの間隔

// 親（夫婦等、または1人）ごとに子をまとめる
export function families(doc) {
  const out = new Map();
  for (const p of doc.persons) {
    const links = doc.parentLinks.filter((l) => l.child === p.id);
    const used = new Set();
    const put = (key, parents, couple, own) => {
      if (!out.has(key)) out.set(key, { key, parents, couple, children: [] });
      out.get(key).children.push({ id: p.id, kind: own[0].kind, links: own.map((l) => l.id) });
      own.forEach((l) => used.add(l.id));
    };
    for (const l of links) {
      if (used.has(l.id)) continue;
      const mate = links.find((k) => k !== l && !used.has(k.id) && k.kind === l.kind
        && doc.couples.some((c) => (c.a === l.parent && c.b === k.parent) || (c.b === l.parent && c.a === k.parent)));
      if (mate) {
        const c = doc.couples.find((x) => (x.a === l.parent && x.b === mate.parent) || (x.b === l.parent && x.a === mate.parent));
        put(c.id, [c.a, c.b], c, [l, mate]);
      } else put(`1:${l.parent}`, [l.parent], null, [l]);
    }
  }
  return [...out.values()];
}

const end = (b) => b.m + b.ml;
const cEnd = (b) => b.c + b.cl;
const mid = (b) => b.c + b.cl / 2;

// 夫婦等の線。間に別の枠がなければ直線、あれば枠の手前側を回り込む。子への線の出発点 (start) も返す
// rank は、回り込む線が並ぶときの外側への順番。isPair は2人が夫婦等かどうかを答える
function coupleLine(a, b, others, rank, isPair) {
  const [p, q] = a.c <= b.c ? [a, b] : [b, a];
  const lo = Math.max(p.m, q.m);
  const hi = Math.min(end(p), end(q));
  if (q.c - cEnd(p) >= 6) {
    const c = (cEnd(p) + q.c) / 2;
    if (hi - lo >= 24) {
      const m = Math.max(lo + 10, hi - 26);
      const hit = others.some((o) => o.m < hi && end(o) > lo && o.c < q.c && cEnd(o) > cEnd(p));
      if (!hit) return { path: [[m, cEnd(p)], [m, q.c]], start: [m, c], label: { m, from: cEnd(p), to: q.c } };
    }
    // 遠い相手の手前の空きから子へ下ろす
    const between = others.filter((o) => o.m < Math.max(end(p), end(q)) && end(o) > lo - 12 && cEnd(o) <= q.c + EPS && o.c >= cEnd(p) - EPS);
    const row = [p, ...between.sort((x, y) => x.c - y.c), q];
    // 隣り合う夫婦等の間は、その2人の線が使うので避ける
    const i = row.length > 2 && isPair(row.at(-2).id, q.id) && !isPair(p.id, row[1].id) ? 1 : row.length - 1;
    const [from, to] = [cEnd(row[i - 1]), row[i].c];
    const m = Math.min(...row.map((o) => o.m)) - 14 - rank * RANK;
    const cp = Math.max(mid(p) + 5, cEnd(p) - 10 - rank * 8);
    const cq = Math.min(mid(q) - 5, q.c + 10 + rank * 8);
    return { path: [[p.m, cp], [m, cp], [m, cq], [q.m, cq]], start: [m, (from + to) / 2], label: { m: hi - 26, from, to }, far: true };
  }
  // 同じ高さに並べたとき（手動配置）は、枠の間を m 方向に結ぶ
  const [f, s] = a.m <= b.m ? [a, b] : [b, a];
  const c = (Math.max(p.c, q.c) + Math.min(cEnd(p), cEnd(q))) / 2;
  const m = (end(f) + s.m) / 2;
  const below = Math.max(cEnd(p), cEnd(q)) + 16;
  return { path: [[end(f), c], [Math.max(end(f), s.m), c]], start: [m, c], detour: below, label: { m: m + 30, from: below - 30, to: below } };
}

const segs = (path) => path.slice(1).map((p, i) => ({ m1: path[i][0], c1: path[i][1], m2: p[0], c2: p[1] }))
  .filter((s) => Math.abs(s.m1 - s.m2) > EPS || Math.abs(s.c1 - s.c2) > EPS);

// 縦横の折れ線を、d だけ離れた平行な2本にする
function doubled(path, d) {
  const dirs = path.slice(1).map((p, i) => [Math.sign(p[0] - path[i][0]), Math.sign(p[1] - path[i][1])]);
  const shifted = (k) => path.map((p, i) => {
    const a = dirs[Math.max(0, i - 1)];
    const b = dirs[Math.min(dirs.length - 1, i)];
    const n = [[-a[1], a[0]], [-b[1], b[0]]];
    const dm = n[0][0] || n[1][0];
    const dc = n[0][1] || n[1][1];
    return [p[0] + dm * k, p[1] + dc * k];
  });
  return [shifted(d), shifted(-d)];
}

const DASH = { birth: null, adoptive: [7, 4], unconfirmed: [2, 4] };

// 重なる幹線を別々の位置に割り当て、線の重なりと交差が少ない順を選ぶ
function assignLanes(buses) {
  const lanes = new Map();
  const left = [...buses];
  while (left.length) {
    const group = [left.shift()];
    for (const g of group) {
      for (let i = left.length - 1; i >= 0; i--) {
        const b = left[i];
        if (Math.abs(b.base - g.base) < 60 && b.lo < g.hi + 8 && b.hi > g.lo - 8) group.push(...left.splice(i, 1));
      }
    }
    // lane が大きいほど親に近い。親側の足 (up) と子側の足 (down) の位置で評価する
    const cost = (order) => {
      let sum = 0;
      for (let i = 0; i < order.length; i++) for (let j = i + 1; j < order.length; j++) {
        const [kid, par] = [order[i], order[j]]; // kid の幹線が子側、par の幹線が親側
        for (const u of kid.up) if (u > par.lo && u < par.hi) sum += 1;
        for (const d of par.down) {
          if (kid.up.some((u) => Math.abs(d - u) < 6)) sum += 100; // 足どうしが一直線に重なる
          if (d > kid.lo && d < kid.hi) sum += 1;
        }
      }
      return sum;
    };
    let best = group;
    let bestCost = cost(group);
    for (let improved = true; improved && bestCost > 0;) {
      improved = false;
      for (let i = 0; i < best.length; i++) for (let j = 0; j < best.length; j++) {
        if (i === j) continue;
        const next = [...best];
        next.splice(j, 0, ...next.splice(i, 1));
        const c = cost(next);
        if (c < bestCost) { best = next; bestCost = c; improved = true; }
      }
    }
    best.forEach((b, i) => lanes.set(b.key, { lane: i, of: best.length }));
  }
  return lanes;
}

// boxes: 人物id → {m, c, ml, cl}
export function routeAll(doc, boxes) {
  const rels = [];
  const labels = [];
  const all = [...boxes].map(([id, b]) => ({ id, ...b }));
  const without = (...ids) => all.filter((o) => !ids.includes(o.id));
  const n = (id) => nameOf(person(doc, id));
  const start = new Map();

  const isPair = (a, b) => doc.couples.some((c) => (c.a === a && c.b === b) || (c.a === b && c.b === a));
  const at = (id) => ({ id, ...boxes.get(id) });
  const span = (c) => Math.abs(mid(boxes.get(c.a)) - mid(boxes.get(c.b)));
  let far = [];
  for (const c of [...doc.couples].sort((x, y) => span(x) - span(y))) {
    const [a, b] = [at(c.a), at(c.b)];
    const range = { m: Math.min(a.m, b.m), lo: Math.min(a.c, b.c), hi: Math.max(cEnd(a), cEnd(b)) };
    const near = far.filter((r) => Math.abs(r.m - range.m) < 60 && r.lo < range.hi && r.hi > range.lo).map((r) => r.rank);
    const rank = near.length ? Math.max(...near) + 1 : 0;
    const line = coupleLine(a, b, without(c.a, c.b), rank, isPair);
    if (line.far) far = [...far, { ...range, rank }];
    start.set(c.id, line);
    const dash = { divorced: [7, 4], unconfirmed: [2, 4] }[c.status] ?? null;
    const paths = c.status === 'married' || c.status === 'divorced' ? doubled(line.path, 2) : [line.path];
    rels.push({ id: c.id, type: c.status, name: `${n(c.a)} ― ${n(c.b)}`, ends: [c.a, c.b], segs: paths.flatMap(segs).map((s) => ({ ...s, dash })) });
    labels.push({ id: c.id, ...line.label });
  }

  const extra = Math.max(0, ...far.map((r) => r.rank)) * RANK; // 回り込む線の分だけ、子への幹線を離す

  // 1人の子に2組以上の親（実親と養親など）から線が入るときは、入口をずらす
  const fams = families(doc).map((f) => {
    if (f.couple) return { ...f, from: start.get(f.couple.id).start, detour: start.get(f.couple.id).detour };
    const b = boxes.get(f.parents[0]);
    return { ...f, from: [end(b), mid(b)] };
  });
  const sibs = siblingGroups(doc);
  const entries = new Map();
  for (const f of fams) for (const k of f.children) entries.set(k.id, [...(entries.get(k.id) ?? []), { key: f.key, c: f.from[1] }]);
  for (const g of sibs) for (const id of g.ids) entries.set(id, [...(entries.get(id) ?? []), { key: g.key, c: mid(boxes.get(id)) }]);
  const entry = (id, key) => {
    const list = [...entries.get(id)].sort((x, y) => x.c - y.c);
    const step = Math.min(16, boxes.get(id).cl / (list.length + 1));
    return mid(boxes.get(id)) + (list.findIndex((e) => e.key === key) - (list.length - 1) / 2) * step;
  };

  // 夫婦等の間から出る線が、別の家族の子への線と一直線に並ぶときは、出発点を少しずらす
  const base = (f) => Math.min(...f.children.map((k) => boxes.get(k.id).m));
  for (const f of fams) {
    if (!f.couple || f.detour) continue;
    const stubs = fams.filter((g) => g !== f && Math.abs(base(g) - base(f)) < 60).flatMap((g) => g.children.map((k) => entry(k.id, g.key)));
    const c = [0, 6, -6, 10, -10].map((d) => f.from[1] + d).find((v) => stubs.every((x) => Math.abs(x - v) >= 5));
    if (c !== undefined) f.from = [f.from[0], c];
  }

  const buses = [];
  for (const f of fams) {
    const down = f.children.map((k) => entry(k.id, f.key));
    const up = [f.detour ?? f.from[1]];
    buses.push({ key: f.key, base: base(f), up, down, lo: Math.min(...up, ...down), hi: Math.max(...up, ...down) });
  }
  for (const g of sibs) {
    const down = g.ids.map((id) => entry(id, g.key));
    buses.push({ key: g.key, base: Math.min(...g.ids.map((id) => boxes.get(id).m)), up: [], down, lo: Math.min(...down), hi: Math.max(...down) });
  }
  const lanes = assignLanes(buses);
  const busAt = new Map(buses.map((b) => [b.key, b.base - 24 - extra - lanes.get(b.key).lane * 10]));

  const taken = []; // 枠を避けて通した線の位置
  const blocked = (m1, m2, c, skip) => all.some((o) => !skip.includes(o.id) && o.m < Math.max(m1, m2) - EPS && end(o) > Math.min(m1, m2) + EPS && o.c < c + 5 && cEnd(o) > c - 5);
  // (mA,cA) から m 方向に進み、(mB,cB) へ着く折れ線。途中に枠があれば空いている所を通す
  const reach = (mA, cA, mB, cB, skip) => {
    if (!blocked(mA, mB, cB, skip)) return [[mA, cA], [mA, cB], [mB, cB]];
    const near = mB - 14;
    const free = (c) => !blocked(mA, near, c, skip) && !taken.some((t) => Math.abs(t.c - c) < 7 && t.m1 < near && t.m2 > mA);
    const options = all.flatMap((o) => [0, 1, 2, 3].flatMap((k) => [o.c - 8 - k * 8, cEnd(o) + 8 + k * 8])).filter(free);
    if (!options.length) return [[mA, cA], [mA, cB], [mB, cB]];
    const cost = (c) => Math.abs(c - cA) + Math.abs(c - cB);
    const c = options.reduce((best, x) => (cost(x) < cost(best) ? x : best));
    taken.push({ c, m1: mA, m2: near });
    return [[mA, cA], [mA, c], [near, c], [near, cB], [mB, cB]];
  };

  for (const f of fams) {
    const bus = busAt.get(f.key);
    const kinds = new Set(f.children.map((k) => k.kind));
    const trunk = kinds.size === 1 ? DASH[[...kinds][0]] : null;
    const list = [];
    const push = (path, dash) => list.push(...segs(path).map((s) => ({ ...s, dash })));
    let [m0, c0] = f.from;
    if (f.detour) { push([[m0, c0], [m0, f.detour]], trunk); c0 = f.detour; } else if (f.couple) m0 += 2;
    const goal = f.children.length === 1 ? entry(f.children[0].id, f.key) : c0;
    let at = c0; // 幹線に着いたときの位置
    if (blocked(m0, bus, c0, f.parents)) {
      const first = m0 + Math.max(0, ...f.parents.map((id) => end(boxes.get(id)) - m0)) + 14;
      const path = reach(first, c0, bus, goal, f.parents);
      push([[m0, c0], ...path], trunk);
      at = goal;
    } else push([[m0, c0], [bus, c0]], trunk);
    // 端数のずれで小さな段差ができないよう、ほぼ一直線なら親側の位置に合わせる
    const near = f.children.map((k) => ({ ...k, m: boxes.get(k.id).m, c: entry(k.id, f.key) })).map((k) => (Math.abs(k.c - at) < 2 ? { ...k, c: at } : k));
    const straight = near.filter((k) => !blocked(bus, k.m, k.c, [k.id]));
    const cs = [at, ...straight.map((k) => k.c)];
    push([[bus, Math.min(...cs)], [bus, Math.max(...cs)]], trunk);
    for (const k of near) {
      if (straight.includes(k)) push([[bus, k.c], [k.m, k.c]], DASH[k.kind]);
      else push(reach(bus, at, k.m, k.c, [k.id]), DASH[k.kind]);
    }
    rels.push({ id: f.key, type: 'child', kinds: [...kinds], name: `${f.parents.map(n).join('・')} → ${f.children.map((k) => n(k.id)).join('、')}`, ends: [...f.parents, ...f.children.map((k) => k.id)], segs: list });
  }
  for (const g of sibs) {
    const bus = busAt.get(g.key);
    const cs = g.ids.map((id) => entry(id, g.key));
    const list = segs([[bus, Math.min(...cs)], [bus, Math.max(...cs)]]);
    g.ids.forEach((id, i) => list.push(...segs([[bus, cs[i]], [boxes.get(id).m, cs[i]]])));
    rels.push({ id: g.key, type: 'sibling', name: `きょうだい ${g.ids.map(n).join('、')}`, ends: g.ids, segs: list.map((s) => ({ ...s, dash: [10, 3, 2, 3] })) });
  }
  // 世代の先頭位置ごとの、幹線の最大本数（自動配置が間隔を決めるのに使う）
  const laneCount = new Map();
  for (const b of buses) laneCount.set(b.base, Math.max(laneCount.get(b.base) ?? 1, lanes.get(b.key).of));
  return { rels: bridge(rels.map((r) => ({ ...r, segs: merge(r.segs) }))), labels, lanes: laneCount, extra };
}

// 親が未登録のきょうだい
export function siblingGroups(doc) {
  const groups = [];
  for (const s of doc.siblingLinks) {
    if (sharedParents(doc, s.a, s.b).length) continue;
    const hit = groups.filter((g) => g.ids.includes(s.a) || g.ids.includes(s.b));
    const ids = [...new Set([...hit.flatMap((g) => g.ids), s.a, s.b])];
    for (const g of hit) groups.splice(groups.indexOf(g), 1);
    groups.push({ key: `s:${s.id}`, ids });
  }
  return groups;
}

const vertical = (s) => Math.abs(s.m1 - s.m2) < EPS; // m が一定（c 方向に伸びる）

// 一直線に続く同じ種類の線を1本にまとめる
function merge(list) {
  const out = [];
  for (const s of list) {
    const v = vertical(s);
    const key = v ? 'm1' : 'c1';
    const [p, q] = v ? ['c1', 'c2'] : ['m1', 'm2'];
    const next = { ...s, [p]: Math.min(s[p], s[q]), [q]: Math.max(s[p], s[q]) };
    for (let i = out.length - 1; i >= 0; i--) {
      const o = out[i];
      if (vertical(o) !== v || String(o.dash) !== String(s.dash) || Math.abs(o[key] - s[key]) > 0.01) continue;
      if (o[p] > next[q] + EPS || o[q] < next[p] - EPS) continue;
      next[p] = Math.min(o[p], next[p]);
      next[q] = Math.max(o[q], next[q]);
      out.splice(i, 1);
    }
    out.push(next);
  }
  return out;
}

// 別の関係の線と交わる所は、片方を切って、つながっていないことが分かるようにする
function bridge(rels) {
  const flat = rels.flatMap((r) => r.segs.map((s) => ({ r, s })));
  const cuts = new Map();
  const isCouple = (r) => r.type !== 'child' && r.type !== 'sibling';
  for (const { r: rv, s: v } of flat) {
    if (!vertical(v)) continue;
    const [vlo, vhi] = [Math.min(v.c1, v.c2), Math.max(v.c1, v.c2)];
    for (const { r: rh, s: h } of flat) {
      if (rh === rv || vertical(h)) continue;
      const [hlo, hhi] = [Math.min(h.m1, h.m2), Math.max(h.m1, h.m2)];
      if (!(v.m1 > hlo + 3 && v.m1 < hhi - 3 && h.c1 > vlo + 3 && h.c1 < vhi - 3)) continue;
      const cutV = isCouple(rh) && !isCouple(rv);
      const [s, at] = cutV ? [v, h.c1] : [h, v.m1];
      cuts.set(s, [...(cuts.get(s) ?? []), at]);
    }
  }
  const split = (s) => {
    const at = cuts.get(s);
    if (!at) return [s];
    const v = vertical(s);
    const [lo, hi] = v ? [Math.min(s.c1, s.c2), Math.max(s.c1, s.c2)] : [Math.min(s.m1, s.m2), Math.max(s.m1, s.m2)];
    const parts = [];
    let from = lo;
    for (const x of at.sort((a, b) => a - b)) { if (x - 4 > from) parts.push([from, x - 4]); from = Math.max(from, x + 4); }
    if (hi > from) parts.push([from, hi]);
    return parts.map(([p, q]) => (v ? { ...s, c1: p, c2: q } : { ...s, m1: p, m2: q }));
  };
  return rels.map((r) => ({ ...r, segs: r.segs.flatMap(split) }));
}
