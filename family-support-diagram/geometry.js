// 文字の折返しと、図形の計算（交差、重なり、同居の囲み）。

export const LINE = 1.3; // 行の高さ（文字の大きさに対する比）
const NARROW = /[\u0020-\u007e\uff61-\uff9f]/;
export const textWidth = (s, fs) => [...s].reduce((w, c) => w + (NARROW.test(c) ? 0.58 : 1), 0) * fs;

/** 指定幅で折り返す。改行はそのまま残し、句読点・閉じ括弧は行頭に置かない。 */
export function wrap(text, fs, width) {
  const lines = [];
  for (const row of String(text).split(/\r?\n/)) {
    let line = '';
    for (const c of row.trim()) {
      if (line && textWidth(line + c, fs) > width && !/[、。，．・）」』)\]ーぁぃぅぇぉっゃゅょァィゥェォッャュョ]/.test(c)) { lines.push(line); line = c.trim(); } else line += c;
    }
    if (line) lines.push(line);
  }
  return lines;
}

/** 1文字だけの行ができないよう、行の長さをそろえて折り返す。 */
export function wrapEven(text, fs, width) {
  const lines = wrap(text, fs, width);
  if (lines.length < 2) return lines;
  const even = wrap(text, fs, Math.max(...lines.map((s) => textWidth(s, fs)), 0) * 0.5 + textWidth(lines.join(''), fs) / lines.length * 0.5 + fs * 0.5);
  return even.length === lines.length ? even : lines;
}

export const pad = (r, d) => ({ x: r.x - d, y: r.y - d, w: r.w + d * 2, h: r.h + d * 2 });
export const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export function boundsOf(rects) {
  if (!rects.length) return { x: 0, y: 0, w: 0, h: 0 };
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

/** 線分 a→b が矩形を通る範囲 [入る, 出る]（0〜1）。通らなければ null。 */
export function clip(a, b, r) {
  let t0 = 0;
  let t1 = 1;
  for (const [p, d, lo, hi] of [[a.x, b.x - a.x, r.x, r.x + r.w], [a.y, b.y - a.y, r.y, r.y + r.h]]) {
    if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) return null; continue; }
    const s = [(lo - p) / d, (hi - p) / d].sort((m, n) => m - n);
    t0 = Math.max(t0, s[0]);
    t1 = Math.min(t1, s[1]);
  }
  return t0 < t1 ? [t0, t1] : null;
}
const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
export const crosses = (a, b, c, d) => cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;

/** 線分 a→b が折れ線の輪と交わる位置（0〜1）のうち、最も手前。なければ null。 */
export function hitLoops(a, b, loops) {
  let best = null;
  for (const pts of loops) {
    for (let i = 0; i < pts.length; i++) {
      const c = pts[i];
      const d = pts[(i + 1) % pts.length];
      const den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x);
      if (Math.abs(den) < 1e-9) continue;
      const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den;
      const s = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / den;
      if (t >= 0 && t <= 1 && s >= 0 && s <= 1 && (best === null || t < best)) best = t;
    }
  }
  return best;
}

/** 角を丸めた輪にする（点を足して近似）。 */
function roundLoop(pts, radius) {
  const out = [];
  pts.forEach((p, i) => {
    const a = pts[(i + pts.length - 1) % pts.length];
    const b = pts[(i + 1) % pts.length];
    const la = Math.hypot(a.x - p.x, a.y - p.y);
    const lb = Math.hypot(b.x - p.x, b.y - p.y);
    const r = Math.min(radius, la / 2, lb / 2);
    const s = { x: p.x + ((a.x - p.x) * r) / la, y: p.y + ((a.y - p.y) * r) / la };
    const e = { x: p.x + ((b.x - p.x) * r) / lb, y: p.y + ((b.y - p.y) * r) / lb };
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const u = 1 - t;
      out.push({ x: u * u * s.x + 2 * u * t * p.x + t * t * e.x, y: u * u * s.y + 2 * u * t * p.y + t * t * e.y });
    }
  });
  return out;
}

/**
 * 同居の囲み。members の矩形をすべて含み、others の矩形は含まない輪郭を返す。
 * 離れている人どうしは、ほかの人を避ける通路でつなぐ。
 */
export function enclosure(members, others) {
  const S = 8;
  const box = pad(boundsOf([...members, ...others]), 100);
  const W = Math.ceil(box.w / S);
  const H = Math.ceil(box.h / S);
  const make = () => new Uint8Array(W * H);
  const paint = (grid, r) => {
    const x1 = Math.max(0, Math.floor((r.x - box.x) / S));
    const y1 = Math.max(0, Math.floor((r.y - box.y) / S));
    const x2 = Math.min(W, Math.ceil((r.x + r.w - box.x) / S));
    const y2 = Math.min(H, Math.ceil((r.y + r.h - box.y) / S));
    for (let y = y1; y < y2; y++) grid.fill(1, y * W + x1, y * W + x2);
  };
  const inside = make();
  const blocked = make();
  for (const r of others) paint(blocked, pad(r, 4));
  const cells = members.map((r) => { const g = make(); paint(g, pad(r, 10)); return g; });
  const keep = make(); // 記号と文字そのものは必ず囲む
  for (const r of members) paint(keep, r);
  for (let i = 0; i < W * H; i++) if (keep[i]) blocked[i] = 0;

  const near = (i) => { const x = i % W; return [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W < W * H ? i + W : -1].filter((j) => j >= 0); };
  const add = (g) => { for (let i = 0; i < g.length; i++) if (g[i]) inside[i] = 1; };
  add(cells[0]);
  const rest = new Set(cells.slice(1));
  const reach = (avoid) => {
    const from = new Int32Array(W * H).fill(-2);
    let queue = [];
    for (let i = 0; i < W * H; i++) if (inside[i] && !(avoid && blocked[i])) { from[i] = -1; queue.push(i); }
    while (queue.length) {
      const next = [];
      for (const i of queue) {
        for (const g of rest) if (g[i] && !(avoid && blocked[i])) return { g, from, i };
        for (const j of near(i)) if (from[j] === -2 && !(avoid && blocked[j])) { from[j] = i; next.push(j); }
      }
      queue = next;
    }
    return null;
  };
  while (rest.size) {
    const hit = reach(true) || reach(false);
    for (let i = hit.i; i >= 0; i = hit.from[i]) {
      const x = i % W;
      const y = (i - x) / W;
      blocked[i] = 0;
      for (let v = Math.max(0, y - 1); v <= Math.min(H - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(W - 1, x + 1); u++) if (!blocked[v * W + u]) inside[v * W + u] = 1;
    }
    add(hit.g);
    rest.delete(hit.g);
  }
  // 近い人どうしの隙間を埋め、輪郭を縦横の線にそろえる（四角く膨らませてから、同じだけ縮める）
  const spread = (src, value, n) => {
    const pass = (g, step, count, lineStep, lines) => {
      const o = g.slice();
      for (let k = 0; k < lines; k++) for (let i = 0, last = -Infinity; i < count; i++) {
        if (g[k * lineStep + i * step] === value) { for (let j = Math.max(last + 1, i - n); j <= Math.min(count - 1, i + n); j++) o[k * lineStep + j * step] = value; last = Math.min(count - 1, i + n); }
      }
      return o;
    };
    return pass(pass(src, 1, W, W, H), W, H, 1, W);
  };
  const closed = spread(spread(inside, 1, 8), 0, 8);
  for (let i = 0; i < W * H; i++) inside[i] = (inside[i] || closed[i]) && !blocked[i] ? 1 : 0;

  // 輪郭をたどる（内側を右に見て進む辺をつなぐ）
  const at = (x, y) => x >= 0 && y >= 0 && x < W && y < H && inside[y * W + x];
  const edges = new Map();
  const edge = (x1, y1, x2, y2) => { const k = `${x1},${y1}`; if (!edges.has(k)) edges.set(k, []); edges.get(k).push([x2, y2]); };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (at(x, y)) {
    if (!at(x, y - 1)) edge(x, y, x + 1, y);
    if (!at(x + 1, y)) edge(x + 1, y, x + 1, y + 1);
    if (!at(x, y + 1)) edge(x + 1, y + 1, x, y + 1);
    if (!at(x - 1, y)) edge(x, y + 1, x, y);
  }
  const loops = [];
  for (const [start, outs] of edges) {
    while (outs.length) {
      const pts = [];
      let p = start.split(',').map(Number);
      let dir = null;
      do {
        const list = edges.get(p.join(','));
        // 角で2本出るときは右折を選び、斜めに接するマスを別の輪にする
        let i = 0;
        if (list.length > 1 && dir) i = Math.max(0, list.findIndex(([x, y]) => x - p[0] === -dir[1] && y - p[1] === dir[0]));
        const [n] = list.splice(i, 1);
        const d = [n[0] - p[0], n[1] - p[1]];
        if (!dir || d[0] !== dir[0] || d[1] !== dir[1]) pts.push({ x: box.x + p[0] * S, y: box.y + p[1] * S });
        dir = d;
        p = n;
      } while (p.join(',') !== start);
      const [a, b, z] = [pts[0], pts[1], pts.at(-1)];
      if ((a.x === b.x && a.x === z.x) || (a.y === b.y && a.y === z.y)) pts.shift();
      const area = Math.abs(pts.reduce((s, q, i) => s + q.x * pts[(i + 1) % pts.length].y - q.y * pts[(i + 1) % pts.length].x, 0)) / 2;
      if (area > 400) loops.push(roundLoop(pts, 14));
    }
  }
  return loops;
}
