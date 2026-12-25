// 自動配置と、家族関係線の経路の計算。座標の単位は px（96dpi）で、人物・機関の位置は記号の中心。
import { byBirth, byId, parentIds } from './model.js';
import { boundsOf, clip, crosses, overlaps, pad, textWidth, wrap, wrapEven, LINE } from './geometry.js';

export const R = 22; // 人物の記号の半径
const SEP = 150; // 横に並ぶ人物の間隔
const LABEL_W = 96;
const DROP = 36; // 記号の下端から婚姻線まで
const STEM = 24; // きょうだいの横線から子の記号まで

/** 人物の記号に添える文字（年齢は記号の中に書く）。 */
export function personLines(doc, p) {
  const out = [];
  const add = (text, fs, bold = false) => { for (const line of wrap(text, fs, LABEL_W)) out.push({ text: line, fs, bold }); };
  if (doc.show.name) add(p.name, 12, true);
  if (p.gender === 'unborn') add('妊娠中', 10.5);
  if (doc.show.birth) add(p.birth, 10.5);
  if (p.deceased) add(p.death, 10.5);
  if (doc.show.note) add(p.note, 10.5);
  return out;
}
/** 添える文字の範囲。ジェノグラムは家族線を避けて右に、エコマップは下に置く。 */
export function personLabelBox(doc, p, at, below, shift = { x: 0, y: 0 }) {
  const lines = personLines(doc, p);
  const h = lines.reduce((s, l) => s + l.fs * LINE, 0);
  const w = Math.max(0, ...lines.map((l) => textWidth(l.text, l.fs)));
  const box = below ? { x: at.x - w / 2, y: at.y + R + 6, w, h } : { x: at.x + R + 7, y: at.y - R, w, h };
  return { ...box, x: box.x + shift.x, y: box.y + shift.y, lines };
}
export function personRect(doc, p, at, below, shift) {
  const symbol = { x: at.x - R, y: at.y - R, w: R * 2, h: R * 2 };
  const label = personLabelBox(doc, p, at, below, shift);
  return label.lines.length ? boundsOf([symbol, label]) : symbol;
}

/** 関係機関の楕円の大きさと文字。 */
export function orgShape(o) {
  const name = wrapEven(o.name.trim() || '（名前なし）', 13, 122);
  const contact = wrapEven(o.contact, 10.5, 122);
  const lines = [...name.map((text) => ({ text, fs: 13, bold: true })), ...contact.map((text) => ({ text, fs: 10.5, bold: false }))];
  const w = Math.max(...lines.map((l) => textWidth(l.text, l.fs)));
  const h = lines.reduce((s, l) => s + l.fs * LINE, 0);
  return { lines, w: Math.max(116, w * 1.28 + 16), h: Math.max(58, h * 1.42 + 14) };
}

// ---- 家族関係線 ----
const partnersOf = (doc, id) => doc.unions.filter((u) => u.a === id || u.b === id).length;

/** 重なる区間を別の段に分ける。items: {y, x1, x2} の並び順に、空いている最小の段を割り当てる。 */
function assignLevels(items) {
  const done = [];
  for (const it of items) {
    it.level = 0;
    while (done.some((d) => d.level === it.level && Math.abs(d.y - it.y) < 70 && it.x1 <= d.x2 + 4 && d.x1 <= it.x2 + 4)) it.level++;
    done.push(it);
  }
}

/**
 * 婚姻線と親子線の経路。夫婦はそれぞれの記号からいったん下に降ろして結び、子はその線から下げる。
 * unions: [{u, x1, x2, y1, y2, bar, dropX, segment}]、children: [{c, points, source}]
 */
export function familyLines(doc, pos) {
  const people = doc.people.filter((p) => pos[p.id]);
  const kids = new Map();
  for (const c of doc.parentage) {
    if (!pos[c.child] || !parentIds(doc, c).every((p) => pos[p])) continue;
    const key = c.union || c.parent;
    if (!kids.has(key)) kids.set(key, []);
    kids.get(key).push(c);
  }
  const mean = (cs) => cs.reduce((s, c) => s + pos[c.child].x, 0) / cs.length;

  const unions = doc.unions.filter((u) => pos[u.a] && pos[u.b]).map((u) => {
    const [l, r] = pos[u.a].x <= pos[u.b].x ? [u.a, u.b] : [u.b, u.a];
    return { u, l, r, x1: pos[l].x, x2: pos[r].x, y1: pos[l].y + R, y2: pos[r].y + R, y: Math.max(pos[l].y, pos[r].y) + R };
  });
  // 幅の広い（外側の）婚姻線を上の段にすると、前の配偶者との子の線が、内側の婚姻線と交わらない
  assignLevels([...unions].sort((a, b) => (b.x2 - b.x1) - (a.x2 - a.x1)));
  const sources = new Map();
  for (const v of unions) {
    v.bar = v.y + DROP + v.level * 20;
    const cs = kids.get(v.u.id) || [];
    const between = people.filter((p) => Math.abs(pos[p.id].y + R - v.y) < 70 && pos[p.id].x > v.x1 + 1 && pos[p.id].x < v.x2 - 1).map((p) => pos[p.id].x).sort((a, b) => a - b);
    const stops = [v.x1, ...between, v.x2];
    const nl = partnersOf(doc, v.l);
    const nr = partnersOf(doc, v.r);
    let i = nl <= nr ? 0 : stops.length - 2;
    if (nl === nr && cs.length) i = Math.max(0, Math.min(stops.length - 2, stops.findIndex((x) => x > mean(cs)) - 1));
    v.segment = [stops[i], stops[i + 1]];
    const mid = (stops[i] + stops[i + 1]) / 2;
    const slack = Math.max(0, (stops[i + 1] - stops[i]) / 2 - 16);
    v.dropX = cs.length ? Math.max(mid - slack, Math.min(mid + slack, mean(cs))) : mid;
    sources.set(v.u.id, { x: v.dropX, y: v.bar });
  }
  for (const [key, cs] of kids) if (key[0] === 'p') sources.set(key, { x: pos[key].x + (partnersOf(doc, key) ? 11 : 0), y: pos[key].y + R, cs });

  // 実親・養親など、親子関係が複数ある子は、記号への入り口を左右に分ける
  const entry = (c) => {
    const all = doc.parentage.filter((x) => x.child === c.child && kids.get(x.union || x.parent)?.includes(x));
    return pos[c.child].x + (all.indexOf(c) - (all.length - 1) / 2) * 14;
  };
  const groups = [...kids].map(([key, cs]) => {
    const from = sources.get(key);
    const xs = cs.map(entry);
    return { cs, from, xs, y: Math.min(...cs.map((c) => pos[c.child].y)) - R, x1: Math.min(from.x, ...xs), x2: Math.max(from.x, ...xs) };
  });
  assignLevels([...groups].sort((a, b) => (a.x2 - a.x1) - (b.x2 - b.x1)));
  const children = [];
  for (const g of groups) {
    const bar = g.y - STEM - g.level * 14;
    g.cs.forEach((c, i) => {
      const top = pos[c.child].y - R;
      const points = Math.abs(g.xs[i] - g.from.x) < 0.5
        ? [{ x: g.from.x, y: g.from.y }, { x: g.xs[i], y: top }]
        : [{ x: g.from.x, y: g.from.y }, { x: g.from.x, y: bar }, { x: g.xs[i], y: bar }, { x: g.xs[i], y: top }];
      children.push({ c, points });
    });
  }
  const maxLevel = (items, y) => Math.max(0, ...items.filter((v) => Math.abs(v.y - y) < 70).map((v) => v.level));
  return { unions, children, unionLevels: (y) => maxLevel(unions, y + R), childLevels: (y) => maxLevel(groups, y - R) };
}

// ---- ジェノグラムの自動配置 ----
/** 順序を保ち、間隔 SEP 以上を守りながら、希望位置に最も近い位置を求める（重み付き単調回帰）。 */
function spread(wish, weight, gaps) {
  let offset = 0;
  const blocks = [];
  wish.forEach((x, i) => {
    if (i) offset += gaps[i - 1];
    let b = { sum: (x - offset) * weight[i], w: weight[i], n: 1 };
    while (blocks.length && blocks.at(-1).sum / blocks.at(-1).w > b.sum / b.w) {
      const a = blocks.pop();
      b = { sum: a.sum + b.sum, w: a.w + b.w, n: a.n + b.n };
    }
    blocks.push(b);
  });
  const out = [];
  offset = 0;
  for (const b of blocks) for (let k = 0; k < b.n; k++) { const i = out.length; if (i) offset += gaps[i - 1]; out.push(b.sum / b.w + offset); }
  return out;
}

/** 婚姻等でつながる人物を横一列に並べる。古い関係を左、新しい関係を右に置く。 */
function partnerRow(doc, group) {
  const links = (id) => doc.unions.filter((u) => u.a === id || u.b === id).map((u) => (u.a === id ? u.b : u.a));
  const seen = new Set();
  const block = (id, side) => {
    seen.add(id);
    const next = links(id).filter((p) => !seen.has(p));
    next.forEach((p) => seen.add(p));
    if (side === 'left') return [...next.flatMap((p) => block(p, 'left')), id];
    if (side === 'right') return [id, ...next.flatMap((p) => block(p, 'right'))];
    if (next.length === 1) {
      const female = byId(doc.people, id).gender === 'female';
      const swap = female ? byId(doc.people, next[0]).gender !== 'female' : byId(doc.people, next[0]).gender === 'male' && byId(doc.people, id).gender !== 'male';
      return swap ? [...block(next[0], 'left'), id] : [id, ...block(next[0], 'right')];
    }
    const last = next.pop();
    return [...next.flatMap((p) => block(p, 'left')), id, ...(last ? block(last, 'right') : [])];
  };
  const root = [...group].sort((a, b) => links(b).length - links(a).length || group.indexOf(a) - group.indexOf(b))[0];
  return block(root, '');
}

function layoutTree(doc, ids) {
  // 1. 婚姻等でつながる人物を1組にまとめ、世代を決める
  const groupOf = new Map();
  const groups = [];
  for (const id of ids) {
    if (groupOf.has(id)) continue;
    const members = [id];
    for (let i = 0; i < members.length; i++) for (const u of doc.unions) {
      const other = u.a === members[i] ? u.b : u.b === members[i] ? u.a : null;
      if (other && !members.includes(other)) members.push(other);
    }
    const g = { members, gen: 0 };
    groups.push(g);
    members.forEach((m) => groupOf.set(m, g));
  }
  const links = doc.parentage.filter((c) => ids.includes(c.child));
  const edges = links.flatMap((c) => parentIds(doc, c).map((p) => [groupOf.get(p), groupOf.get(c.child)])).filter(([a, b]) => a !== b);
  for (let i = 0; i < groups.length; i++) for (const [a, b] of edges) b.gen = Math.min(groups.length, Math.max(b.gen, a.gen + 1));
  for (let i = 0; i < groups.length; i++) for (const g of groups) {
    const below = edges.filter(([a]) => a === g).map(([, b]) => b.gen);
    if (below.length) g.gen = Math.max(g.gen, Math.min(...below) - 1);
  }
  const gens = [...new Set(groups.map((g) => g.gen))].sort((a, b) => a - b);
  const start = gens.map((gen) => groups.filter((g) => g.gen === gen).map((g) => partnerRow(doc, g.members)));

  // 2. 各世代の並び順。きょうだいの出生順を最優先し、次に線の交差、線の長さを減らす
  const families = new Map();
  for (const c of links) { const k = c.union || c.parent; if (!families.has(k)) families.set(k, []); families.get(k).push(c); }
  const familyList = [...families.values()].map((cs) => ({ parents: parentIds(doc, cs[0]), kids: byBirth(doc, cs.map((c) => c.child)) }));
  const cost = (rows) => {
    const at = new Map();
    rows.forEach((row, r) => { const n = row.flat(); n.forEach((id, i) => at.set(id, { r, x: i - (n.length - 1) / 2 })); });
    let sum = 0;
    const segs = [];
    for (const f of familyList) {
      const px = f.parents.reduce((s, p) => s + at.get(p).x, 0) / f.parents.length;
      const r = at.get(f.parents[0]).r;
      f.kids.forEach((k, i) => {
        if (i && at.get(f.kids[i - 1]).x > at.get(k).x) sum += 25;
        sum += Math.abs(at.get(k).x - px) * 0.2;
        segs.push([r, px, at.get(k).r, at.get(k).x]);
      });
    }
    for (let i = 0; i < segs.length; i++) for (let j = 0; j < i; j++) {
      const [a, b] = [segs[i], segs[j]];
      if (a[0] === b[0] && (a[1] - b[1]) * (a[3] - b[3]) < -1e-9) sum += 10;
    }
    return sum;
  };
  const improve = (rows) => {
    let best = cost(rows);
    for (let again = true; again;) {
      again = false;
      for (const row of rows) for (let i = 0; i < row.length; i++) for (let j = 0; j < row.length; j++) {
        if (i === j) continue;
        const [v] = row.splice(i, 1);
        row.splice(j, 0, v);
        const c = cost(rows);
        if (c < best - 1e-6) { best = c; again = true; } else { row.splice(j, 1); row.splice(i, 0, v); }
      }
    }
    return { rows, best };
  };
  const tries = [start, start.map((r) => [...r].reverse()), start.map((r) => [...r.filter((_, i) => i % 2), ...r.filter((_, i) => i % 2 === 0)])];
  const { rows } = tries.map((t) => improve(t.map((r) => [...r]))).reduce((a, b) => (b.best < a.best - 1e-6 ? b : a));

  // 3. 横位置。子を親の真下に、夫婦を隣り合わせに寄せることを繰り返す
  const flat = rows.map((r) => r.flat());
  const x = new Map();
  flat.forEach((r) => r.forEach((id, i) => x.set(id, (i - (r.length - 1) / 2) * SEP)));
  const pos = () => Object.fromEntries(flat.flatMap((r, i) => r.map((id) => [id, { x: x.get(id), y: i * 1000 }])));
  const settle = (r, down) => {
    const wish = new Map(flat[r].map((id) => [id, []]));
    const want = (id, to, w) => { if (wish.has(id)) wish.get(id).push([to, w]); };
    const lines = familyLines(doc, pos());
    const dropOf = (f) => (f.parents.length === 1 ? x.get(f.parents[0]) : (() => { const s = lines.unions.find((v) => f.parents.includes(v.u.a) && f.parents.includes(v.u.b)).segment; return (s[0] + s[1]) / 2; })());
    for (const f of familyList) {
      const shift = f.kids.reduce((s, k) => s + x.get(k), 0) / f.kids.length - dropOf(f);
      if (down) for (const k of f.kids) want(k, x.get(k) - shift, 2);
      else for (const p of f.parents) want(p, x.get(p) + shift, 2);
    }
    for (const u of doc.unions) if (wish.has(u.a) && wish.has(u.b)) {
      const [l, rr] = x.get(u.a) < x.get(u.b) ? [u.a, u.b] : [u.b, u.a];
      const n = flat[r].indexOf(rr) - flat[r].indexOf(l);
      want(l, x.get(rr) - SEP * n, 1);
      want(rr, x.get(l) + SEP * n, 1);
    }
    const target = flat[r].map((id) => { const w = wish.get(id); return w.length ? w.reduce((s, v) => s + v[0] * v[1], 0) / w.reduce((s, v) => s + v[1], 0) : x.get(id); });
    const weight = flat[r].map((id) => (wish.get(id).length ? 1 : 0.05));
    spread(target, weight, flat[r].slice(1).map(() => SEP)).forEach((v, i) => x.set(flat[r][i], v));
  };
  for (let k = 0; k < 60; k++) {
    for (let r = 1; r < flat.length; r++) settle(r, true);
    for (let r = flat.length - 2; r >= 0; r--) settle(r, false);
  }

  // 4. 縦位置。線の段数と、添える文字の行数に合わせて世代の間隔を決める
  const out = pos();
  const lines = familyLines(doc, out);
  let y = 0;
  const ys = flat.map((r, i) => {
    const here = y;
    const text = Math.max(...r.map((id) => personLabelBox(doc, byId(doc.people, id), { x: 0, y: 0 }, false).h));
    y += Math.max(R * 2 + DROP + 26 + STEM + lines.unionLevels(i * 1000) * 20 + lines.childLevels((i + 1) * 1000) * 14, text + 40);
    return here;
  });
  flat.forEach((r, i) => r.forEach((id) => { out[id] = { x: Math.round(x.get(id)), y: ys[i] }; }));
  return out;
}

/** 全人物の自動配置。つながりのない家族は、右に並べる。 */
export function layoutFamily(doc) {
  const out = {};
  const seen = new Set();
  let right = 0;
  for (const p of doc.people) {
    if (seen.has(p.id)) continue;
    const ids = [p.id];
    seen.add(p.id);
    const join = (v) => { if (!seen.has(v)) { seen.add(v); ids.push(v); } };
    for (let i = 0; i < ids.length; i++) {
      for (const u of doc.unions) if (u.a === ids[i] || u.b === ids[i]) { join(u.a); join(u.b); }
      for (const c of doc.parentage) { const ps = parentIds(doc, c); if (c.child === ids[i]) ps.forEach(join); else if (ps.includes(ids[i])) join(c.child); }
    }
    // 登録順にそろえ、たどった順序に配置が左右されないようにする
    const tree = layoutTree(doc, doc.people.map((v) => v.id).filter((id) => ids.includes(id)));
    const left = Math.min(...Object.values(tree).map((v) => v.x));
    for (const [id, v] of Object.entries(tree)) out[id] = { x: v.x - left + right, y: v.y };
    right = Math.max(...Object.values(out).map((v) => v.x)) + SEP + 40;
  }
  return out;
}

/** 位置のない人物だけを、すでに位置のある身内の近くに置く。ほかの人物は動かさない。 */
function placeMissingPeople(doc) {
  const pos = doc.pos.family;
  const ideal = layoutFamily(doc);
  const kin = (id) => [
    ...doc.parentage.filter((c) => c.child === id).flatMap((c) => doc.parentage.filter((x) => (x.union || x.parent) === (c.union || c.parent) && x.child !== id).map((x) => x.child)),
    ...doc.unions.flatMap((u) => (u.a === id ? [u.b] : u.b === id ? [u.a] : [])),
    ...doc.parentage.flatMap((c) => (c.child === id ? parentIds(doc, c) : parentIds(doc, c).includes(id) ? [c.child] : [])),
  ];
  for (let missing = doc.people.filter((p) => !pos[p.id]); missing.length;) {
    const p = missing.find((v) => kin(v.id).some((k) => pos[k])) || missing[0];
    const placed = Object.entries(pos);
    const near = kin(p.id).find((k) => pos[k]);
    const at = near
      ? { x: Math.round(pos[near].x + ideal[p.id].x - ideal[near].x), y: Math.round(pos[near].y + ideal[p.id].y - ideal[near].y) }
      : { x: placed.length ? Math.max(...placed.map(([, v]) => v.x)) + SEP + 40 : 0, y: placed.length ? Math.min(...placed.map(([, v]) => v.y)) : 0 };
    const free = (x) => placed.every(([, v]) => Math.abs(v.x - x) >= SEP - 10 || Math.abs(v.y - at.y) >= 90);
    for (let k = 0; ; k++) {
      const x = [at.x + k * 30, at.x - k * 30].find(free);
      if (x !== undefined) { pos[p.id] = { x, y: at.y }; break; }
    }
    missing = missing.filter((v) => v !== p);
  }
}

// ---- エコマップ・組合せの自動配置 ----
/** 中心に置く世帯。対象者のいる世帯を優先する。 */
export function mainHousehold(doc) {
  const focus = doc.people.filter((p) => p.focus).map((p) => p.id);
  return doc.households.find((h) => h.members.some((m) => focus.includes(m))) || doc.households.find((h) => h.members.length);
}
/** エコマップに出す要素。人物は、図に出る世帯の構成員、関係線のある人、対象者。 */
export function ecomapParts(doc) {
  const main = mainHousehold(doc);
  const linked = new Set(doc.links.flatMap((l) => [l.from, l.to]));
  const households = doc.households.filter((h) => h.members.length && (h === main || linked.has(h.id)));
  const home = new Map(); // 人物 → 描く世帯（複数に属する人は最初の世帯）
  for (const h of [...households].sort((a, b) => (b === main) - (a === main))) for (const m of h.members) if (!home.has(m)) home.set(m, h);
  const people = doc.people.filter((p) => home.has(p.id) || linked.has(p.id) || p.focus || (!main && doc.people.length === 1));
  return { main, households, home, people, orgs: doc.orgs };
}

/** 世帯の円。構成員の記号と文字をすべて含む楕円にする。 */
export function householdEllipse(doc, members, pos, labels) {
  const rects = members.map((id) => pad(personRect(doc, byId(doc.people, id), pos[id], true, labels[id]), 8));
  const b = boundsOf(rects);
  const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const [rx, ry] = [b.w / 2, b.h / 2];
  const k = Math.max(...rects.flatMap((r) => [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]]).map(([x, y]) => Math.hypot((x - c.x) / rx, (y - c.y) / ry)));
  return { x: c.x - rx * k - 4, y: c.y - ry * k - 18, w: rx * k * 2 + 8, h: ry * k * 2 + 24 };
}

/** 世帯内の並び。上の世代から順に、1段4人まで。 */
function gridMembers(doc, members, center) {
  const tree = layoutFamily(doc);
  const rows = [];
  for (const y of [...new Set(members.map((m) => tree[m].y))].sort((a, b) => a - b)) {
    const row = members.filter((m) => tree[m].y === y).sort((a, b) => tree[a].x - tree[b].x);
    for (let i = 0; i < row.length; i += 4) rows.push(row.slice(i, i + 4));
  }
  const heights = rows.map((r) => Math.max(...r.map((m) => personRect(doc, byId(doc.people, m), { x: 0, y: 0 }, true).h)) + 22);
  const out = {};
  let y = center.y - heights.reduce((a, b) => a + b, 0) / 2 + R;
  rows.forEach((r, i) => {
    r.forEach((m, k) => { out[m] = { x: Math.round(center.x + (k - (r.length - 1) / 2) * 112), y: Math.round(y) }; });
    y += heights[i];
  });
  return out;
}

/** 要素を候補位置に割り当てる。線の長さ・交差と、要素や人物の上を線が通ることを減らす。 */
function assignSlots(items, slots, links, fixed, obstacles) {
  const slotOf = items.map((_, i) => Math.floor((i * slots.length) / items.length));
  const index = new Map(items.map((v, i) => [v.id, i]));
  const slot = (id) => index.has(id) && slots[slotOf[index.get(id)]];
  const where = (id, other) => slot(id) || fixed(id, slot(other) || { x: 0, y: 0 });
  const used = links.filter((l) => (index.has(l.from) || index.has(l.to)) && where(l.from, l.to) && where(l.to, l.from));
  const cost = () => {
    const segs = used.map((l) => [where(l.from, l.to), where(l.to, l.from), l]);
    let sum = 0;
    segs.forEach(([a, b, l], i) => {
      sum += Math.hypot(a.x - b.x, a.y - b.y);
      for (let j = 0; j < i; j++) if (crosses(a, b, segs[j][0], segs[j][1])) sum += 400;
      items.forEach((v, k) => { if (v.id !== l.from && v.id !== l.to) { const s = slots[slotOf[k]]; if (clip(a, b, { x: s.x - v.w / 2, y: s.y - v.h / 2, w: v.w, h: v.h })) sum += 500; } });
      for (const o of obstacles) if (o.id !== l.from && o.id !== l.to && !o.home?.includes(l.from) && !o.home?.includes(l.to) && clip(a, b, o.rect)) sum += 300;
    });
    return sum;
  };
  let best = cost();
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < items.length; i++) for (let s = 0; s < slots.length; s++) {
      if (slotOf[i] === s) continue;
      const old = slotOf[i];
      const j = slotOf.indexOf(s);
      slotOf[i] = s;
      if (j >= 0) slotOf[j] = old;
      const c = cost();
      if (c < best - 0.5) { best = c; again = true; } else { slotOf[i] = old; if (j >= 0) slotOf[j] = s; }
    }
  }
  return Object.fromEntries(items.map((v, i) => [v.id, { x: Math.round(slots[slotOf[i]].x), y: Math.round(slots[slotOf[i]].y) }]));
}

const kindOrder = ['relative', 'school', 'medical', 'welfare', 'government', 'community', 'other'];
const orgItems = (doc) => [...doc.orgs].sort((a, b) => kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind)).map((o) => ({ id: o.id, ...orgShape(o) }));

function layoutEcomap(doc) {
  const { main, households, home, people } = ecomapParts(doc);
  const center = { x: 0, y: 0 };
  const inner = main ? main.members.filter((m) => home.get(m) === main) : people.filter((p) => p.focus).map((p) => p.id);
  if (!inner.length && people.length) inner.push(people[0].id);
  const pos = inner.length ? gridMembers(doc, inner, center) : {};
  const around = [];
  const groups = new Map();
  for (const h of households) if (h !== main) {
    const members = h.members.filter((m) => home.get(m) === h);
    if (!members.length) continue;
    const e = householdEllipse(doc, members, gridMembers(doc, members, center), {});
    groups.set(h.id, members);
    around.push({ id: h.id, w: e.w, h: e.h });
  }
  for (const p of people) if (!home.has(p.id) && !inner.includes(p.id)) { const r = personRect(doc, p, center, true); around.push({ id: p.id, w: Math.max(r.w, 80), h: r.h }); }
  around.push(...orgItems(doc));
  if (!around.length) return pos;
  const core = inner.length ? householdEllipse(doc, inner, pos, {}) : { x: -40, y: -40, w: 80, h: 80 };
  const n = around.length;
  const size = { w: Math.max(...around.map((v) => v.w)), h: Math.max(...around.map((v) => v.h)) };
  const wide = doc.paper === 'a4p' ? 0.85 : 1.35;
  const ring = (n * (size.w + 34)) / (2 * Math.PI);
  const ry = Math.max(core.h / 2 + size.h / 2 + 90, ring / wide);
  const rx = Math.max(core.w / 2 + size.w / 2 + 100, ry * wide);
  // 楕円の周に沿って等間隔に並べる
  const arc = [];
  let total = 0;
  for (let i = 0; i <= 720; i++) {
    const t = -Math.PI / 2 + (i * Math.PI) / 360;
    const p = { x: rx * Math.cos(t), y: ry * Math.sin(t) };
    if (i) total += Math.hypot(p.x - arc[i - 1].x, p.y - arc[i - 1].y);
    arc.push({ ...p, s: total });
  }
  const slots = around.map((_, i) => arc.find((p) => p.s >= (total * i) / n));
  const memberOf = (id) => [...groups].find(([, ms]) => ms.includes(id))?.[0];
  const links = doc.links.map((l) => ({ from: memberOf(l.from) || l.from, to: memberOf(l.to) || l.to })).filter((l) => l.from !== l.to);
  const placed = assignSlots(around, slots, links, (id) => pos[id] || (id === main?.id ? center : null), []);
  for (const [id, at] of Object.entries(placed)) if (groups.has(id)) Object.assign(pos, gridMembers(doc, groups.get(id), at)); else pos[id] = at;
  return pos;
}

const familyRects = (doc) => doc.people.filter((p) => doc.pos.family[p.id]).map((p) => ({ id: p.id, rect: personRect(doc, p, doc.pos.family[p.id], false, doc.labels.genogram[p.id]) }));
const householdCenter = (doc, h) => { const b = boundsOf(h.members.map((m) => ({ ...doc.pos.family[m], w: 0, h: 0 }))); return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; };

function layoutAround(doc) {
  const items = orgItems(doc);
  if (!items.length) return {};
  const rects = familyRects(doc);
  const w = Math.max(...items.map((v) => v.w));
  const h = Math.max(...items.map((v) => v.h));
  const b = boundsOf(rects.length ? rects.map((r) => r.rect) : [{ x: 0, y: 0, w: 0, h: 0 }]);
  // 家族の外周に候補を並べる。足りなければ外周を広げる
  let slots;
  for (let grow = 0; ; grow += 40) {
    const r = { x: b.x - w / 2 - 120 - grow, y: b.y - h / 2 - 70 - grow, w: b.w + w + 240 + grow * 2, h: b.h + h + 150 + grow * 2 };
    const nx = Math.max(1, Math.floor(r.w / (w + 24)));
    const ny = Math.max(1, Math.floor(r.h / (h + 30)));
    slots = [
      ...Array.from({ length: nx }, (_, i) => ({ x: r.x + (r.w * i) / nx, y: r.y })), ...Array.from({ length: ny }, (_, i) => ({ x: r.x + r.w, y: r.y + (r.h * i) / ny })),
      ...Array.from({ length: nx }, (_, i) => ({ x: r.x + r.w - (r.w * i) / nx, y: r.y + r.h })), ...Array.from({ length: ny }, (_, i) => ({ x: r.x, y: r.y + r.h - (r.h * i) / ny })),
    ];
    if (slots.length >= items.length) break;
  }
  // 世帯への線は、相手に最も近い構成員へ向かう。その世帯の構成員は障害物とみなさない
  const at = (id, from) => {
    const hh = byId(doc.households, id);
    if (!hh) return doc.pos.family[id];
    return hh.members.map((m) => doc.pos.family[m]).sort((p, q) => Math.hypot(p.x - from.x, p.y - from.y) - Math.hypot(q.x - from.x, q.y - from.y))[0];
  };
  return assignSlots(items, slots, doc.links, at, rects.map((o) => ({ ...o, home: doc.households.filter((v) => v.members.includes(o.id)).map((v) => v.id) })));
}

/** 位置のない要素だけを、既存の要素と重ならない近くの場所に置く。 */
function placeMissing(pos, items, rectOf, linkedAt, avoid = []) {
  const taken = [...Object.keys(pos).map(rectOf).filter(Boolean), ...avoid];
  for (const v of items) {
    if (pos[v.id]) continue;
    const near = linkedAt(v.id) || (taken.length ? (() => { const b = boundsOf(taken); return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; })() : { x: 0, y: 0 });
    search: for (let r = 0; ; r += 40) for (let k = 0; k < 24; k++) {
      const c = { x: Math.round(near.x + r * 1.2 * Math.cos((k * Math.PI) / 12)), y: Math.round(near.y + r * Math.sin((k * Math.PI) / 12)) };
      const box = { x: c.x - v.w / 2, y: c.y - v.h / 2, w: v.w, h: v.h };
      if (taken.some((t) => overlaps(pad(t, 26), box))) continue;
      pos[v.id] = c;
      taken.push(box);
      break search;
    }
  }
}

/** 人物・関係を追加・削除した後の配置。自動の図は全体を整え、手動の図は新しい要素だけを置く。 */
export function arrange(doc) {
  if (doc.auto.family) doc.pos.family = layoutFamily(doc); else placeMissingPeople(doc);
  if (doc.auto.combined) doc.pos.combined = layoutAround(doc);
  const orgRect = (pos) => (id) => { const o = byId(doc.orgs, id); if (!o || !pos[id]) return null; const s = orgShape(o); return { x: pos[id].x - s.w / 2, y: pos[id].y - s.h / 2, w: s.w, h: s.h }; };
  const partner = (id) => doc.links.flatMap((l) => (l.from === id ? [l.to] : l.to === id ? [l.from] : []));
  if (!doc.auto.combined) {
    const family = familyRects(doc);
    const pos = doc.pos.combined;
    const at = (id) => { const h = byId(doc.households, id); return h ? h.members.length && householdCenter(doc, h) : doc.pos.family[id] || pos[id]; };
    placeMissing(pos, orgItems(doc), (id) => orgRect(pos)(id), (id) => partner(id).map(at).find(Boolean), family.map((f) => f.rect));
  }
  if (doc.auto.ecomap) { doc.pos.ecomap = layoutEcomap(doc); return; }
  const pos = doc.pos.ecomap;
  const { people, home } = ecomapParts(doc);
  const shape = (p) => { const r = personRect(doc, p, { x: 0, y: 0 }, true); return { id: p.id, w: Math.max(r.w, 80), h: r.h }; };
  // 世帯の新しい構成員は、同じ世帯の右端の人の隣（円の中）に置く
  for (const p of people) {
    const mates = home.has(p.id) ? home.get(p.id).members.filter((m) => pos[m] && home.get(m) === home.get(p.id)) : [];
    if (!pos[p.id] && mates.length) { const m = mates.reduce((a, b) => (pos[b].x > pos[a].x ? b : a)); pos[p.id] = { x: pos[m].x + 112, y: pos[m].y }; }
  }
  const rectOf = (id) => orgRect(pos)(id) || (byId(people, id) ? personRect(doc, byId(people, id), pos[id], true) : null);
  const at = (id) => { const h = byId(doc.households, id); if (h) { const m = h.members.find((v) => pos[v]); return m && pos[m]; } return pos[id]; };
  placeMissing(pos, [...people.map(shape), ...orgItems(doc)], rectOf, (id) => partner(id).map(at).find(Boolean));
}

/** 図を自動配置し直す。 */
export function rearrange(doc, view) {
  if (view === 'ecomap') { doc.auto.ecomap = true; doc.labels.ecomap = {}; } else {
    if (view === 'genogram') { doc.auto.family = true; doc.labels.genogram = {}; }
    doc.auto.combined = true;
    doc.labels.combined = {};
  }
  arrange(doc);
}
