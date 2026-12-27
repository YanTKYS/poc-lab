// 画像の前処理。画像は { w, h, data: 濃淡（0=黒〜255=白）の Uint8Array }。画面にもライブラリにも依存しない。
export const make = (w, h, fill = 255) => ({ w, h, data: new Uint8Array(w * h).fill(fill) });

/** 透明な部分は白として、濃淡にする */
export function toGray({ width: w, height: h, data }) {
  const out = make(w, h);
  for (let i = 0, j = 0; j < out.data.length; i += 4, j++) {
    const a = data[i + 3] / 255;
    out.data[j] = (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) * a + 255 * (1 - a);
  }
  return out;
}
/** 大きさを変える。縮めるときは平均、広げるときは直線で補間する。 */
export function resize(src, w, h) {
  if (w === src.w && h === src.h) return src;
  const axis = (from, to) => Array.from({ length: to }, (_, i) => {
    const r = from / to;
    if (r <= 1) { const c = Math.min(from - 1, Math.max(0, (i + 0.5) * r - 0.5)); const a = Math.floor(c); return [[a, 1 - (c - a)], [Math.min(from - 1, a + 1), c - a]]; }
    const [s, e] = [i * r, (i + 1) * r];
    const ws = [];
    for (let k = Math.floor(s); k < e && k < from; k++) ws.push([k, (Math.min(e, k + 1) - Math.max(s, k)) / r]);
    return ws;
  });
  const [ax, ay] = [axis(src.w, w), axis(src.h, h)];
  const mid = new Float32Array(w * src.h);
  for (let y = 0; y < src.h; y++) for (let x = 0; x < w; x++) { let v = 0; for (const [k, m] of ax[x]) v += src.data[y * src.w + k] * m; mid[y * w + x] = v; }
  const out = make(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 0; for (const [k, m] of ay[y]) v += mid[k * w + x] * m; out.data[y * w + x] = v + 0.5; }
  return out;
}
export function crop(src, x0, y0, x1, y1) {
  [x0, y0, x1, y1] = [Math.max(0, Math.floor(x0)), Math.max(0, Math.floor(y0)), Math.min(src.w, Math.ceil(x1)), Math.min(src.h, Math.ceil(y1))];
  const out = make(Math.max(1, x1 - x0), Math.max(1, y1 - y0));
  for (let y = 0; y < y1 - y0; y++) out.data.set(src.data.subarray((y0 + y) * src.w + x0, (y0 + y) * src.w + x1), y * out.w);
  return out;
}
/** 左へ90度回す（縦書きの行を横に寝かせる） */
export function rotateLeft(src) {
  const out = make(src.h, src.w);
  for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) out.data[y * out.w + x] = src.data[x * src.w + (src.w - 1 - y)];
  return out;
}
/** 中心のまわりに回す（度、時計回り）。はみ出した所は白。 */
export function rotate(src, degree) {
  if (!degree) return src;
  const t = (degree * Math.PI) / 180;
  const [c, s] = [Math.cos(t), Math.sin(t)];
  const [cx, cy] = [(src.w - 1) / 2, (src.h - 1) / 2];
  const out = make(src.w, src.h);
  for (let y = 0; y < src.h; y++) {
    for (let x = 0; x < src.w; x++) {
      const [dx, dy] = [x - cx, y - cy];
      const [u, v] = [c * dx + s * dy + cx, -s * dx + c * dy + cy];
      const [a, b] = [Math.floor(u), Math.floor(v)];
      if (a < 0 || b < 0 || a >= src.w - 1 || b >= src.h - 1) continue;
      const [p, q] = [u - a, v - b];
      const i = b * src.w + a;
      out.data[y * src.w + x] = (src.data[i] * (1 - p) + src.data[i + 1] * p) * (1 - q) + (src.data[i + src.w] * (1 - p) + src.data[i + src.w + 1] * p) * q + 0.5;
    }
  }
  return out;
}
/** 地の明るさのむらをならし、印字の濃さをそろえる（かすれたコピーや影のため） */
export function flatten(src) {
  const step = Math.max(16, Math.round(Math.max(src.w, src.h) / 60));
  const [gw, gh] = [Math.ceil(src.w / step), Math.ceil(src.h / step)];
  const grid = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const hist = new Uint32Array(256);
      let n = 0;
      for (let y = gy * step; y < Math.min(src.h, (gy + 1) * step); y += 2) for (let x = gx * step; x < Math.min(src.w, (gx + 1) * step); x += 2) { hist[src.data[y * src.w + x]] += 1; n += 1; }
      let k = 255;
      for (let sum = hist[255]; sum < n * 0.3 && k > 0;) { k -= 1; sum += hist[k]; }
      grid[gy * gw + gx] = Math.max(k, 60);
    }
  }
  const out = make(src.w, src.h);
  const hist = new Uint32Array(256);
  for (let y = 0; y < src.h; y++) {
    const fy = Math.min(gh - 1, Math.max(0, y / step - 0.5)); const y0 = Math.floor(fy); const y1 = Math.min(gh - 1, y0 + 1);
    for (let x = 0; x < src.w; x++) {
      const fx = Math.min(gw - 1, Math.max(0, x / step - 0.5)); const x0 = Math.floor(fx); const x1 = Math.min(gw - 1, x0 + 1);
      const [p, q] = [fx - x0, fy - y0];
      const g = (grid[y0 * gw + x0] * (1 - p) + grid[y0 * gw + x1] * p) * (1 - q) + (grid[y1 * gw + x0] * (1 - p) + grid[y1 * gw + x1] * p) * q;
      const v = Math.min(255, (src.data[y * src.w + x] * 250) / g);
      out.data[y * src.w + x] = v;
      hist[out.data[y * src.w + x]] += 1;
    }
  }
  let low = 0;
  for (let sum = 0; low < 200; low++) { sum += hist[low]; if (sum > src.w * src.h * 0.004) break; }
  if (low > 40) for (let i = 0; i < out.data.length; i++) out.data[i] = Math.max(0, Math.min(255, ((out.data[i] - low + 20) * 255) / (255 - low + 20)));
  return out;
}
/** 黒とみなす境目（大津の方法） */
export function threshold({ data }) {
  const hist = new Float64Array(256);
  for (const v of data) hist[v] += 1;
  let [sum, sb, wb, best, at] = [0, 0, 0, 0, 128];
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  for (let i = 0; i < 256; i++) {
    wb += hist[i];
    if (!wb || wb === data.length) continue;
    sb += i * hist[i];
    const m = sb / wb - (sum - sb) / (data.length - wb);
    const v = wb * (data.length - wb) * m * m;
    if (v > best) { best = v; at = i; }
  }
  return at + 1;
}
/** 傾き（度、時計回りが正）を ±10度の範囲で調べる。行・列に黒がそろう角度を探す。 */
export function skewOf(src) {
  const k = 900 / Math.max(src.w, src.h);
  const s = k < 1 ? resize(src, Math.round(src.w * k), Math.round(src.h * k)) : src;
  const t = Math.min(threshold(s) + 20, 235);
  const xs = []; const ys = [];
  for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) if (s.data[y * s.w + x] < t) { xs.push(x - s.w / 2); ys.push(y - s.h / 2); }
  if (xs.length < 200) return 0;
  const size = Math.ceil(Math.hypot(s.w, s.h)) + 4;
  const value = (deg) => {
    const [c, n] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
    const row = new Float32Array(size); const col = new Float32Array(size);
    for (let i = 0; i < xs.length; i++) { row[Math.round(ys[i] * c - xs[i] * n + size / 2)] += 1; col[Math.round(xs[i] * c + ys[i] * n + size / 2)] += 1; }
    let [r, l] = [0, 0];
    for (let i = 1; i < size; i++) { r += (row[i] - row[i - 1]) ** 2; l += (col[i] - col[i - 1]) ** 2; }
    return Math.max(r, l);
  };
  const search = (from, to, step) => { let best = [-1, 0]; for (let a = from; a <= to + 1e-9; a += step) { const v = value(a); if (v > best[0]) best = [v, a]; } return best[1]; };
  const rough = search(-10, 10, 0.5);
  const fine = search(rough - 0.5, rough + 0.5, 0.1);
  return Math.abs(fine) < 0.15 ? 0 : Math.round(fine * 10) / 10;
}
/** 罫線を探す。{ h: [{x0,x1,y0,y1}], v: [...] }（元の画像の座標） */
export function findRules(src) {
  const k = Math.max(1, Math.round(Math.max(src.w, src.h) / 1700));
  const [w, h] = [Math.floor(src.w / k), Math.floor(src.h / k)];
  const t = Math.min(200, threshold(src) + 15);
  const dark = new Uint8Array(w * h);
  for (let y = 0; y < h * k; y++) for (let x = 0; x < w * k; x++) if (src.data[y * src.w + x] < t) dark[Math.floor(y / k) * w + Math.floor(x / k)] = 1;
  const min = Math.round(Math.max(w, h) * 0.022);
  const scan = (along, across, get) => {
    const open = []; const done = [];
    for (let a = 0; a < across; a++) {
      let start = -1; let gap = 0;
      const runs = [];
      for (let i = 0; i <= along; i++) {
        if (i < along && get(i, a)) { if (start < 0) start = i; gap = 0; } else if (start >= 0) { gap += 1; if (gap > 2 || i === along) { if (i - gap - start + 1 >= min) runs.push([start, i - gap + 1]); start = -1; gap = 0; } }
      }
      for (const [s, e] of runs) {
        const o = open.find((q) => q.last >= a - 2 && s < q.e + 3 && e > q.s - 3);
        if (o) { o.s = Math.min(o.s, s); o.e = Math.max(o.e, e); o.last = a; } else open.push({ s, e, first: a, last: a });
      }
      for (let i = open.length - 1; i >= 0; i--) if (open[i].last < a - 2) done.push(...open.splice(i, 1));
    }
    // 太すぎるものは罫線ではなく、塗りつぶしや図とみなす
    return [...done, ...open].filter((q) => q.last - q.first < min / 3 && (q.e - q.s) > (q.last - q.first + 1) * 6);
  };
  return {
    h: scan(w, h, (x, y) => dark[y * w + x]).map((q) => ({ x0: q.s * k, x1: q.e * k, y0: q.first * k, y1: (q.last + 1) * k })),
    v: scan(h, w, (y, x) => dark[y * w + x]).map((q) => ({ x0: q.first * k, x1: (q.last + 1) * k, y0: q.s * k, y1: q.e * k })),
  };
}
/** 罫線を白く塗る（文字として読まれるのを防ぐ） */
export function eraseRules(src, rules) {
  const out = { ...src, data: src.data.slice() };
  const m = Math.max(1, Math.round(src.w / 1200));
  for (const r of [...rules.h, ...rules.v]) for (let y = Math.max(0, r.y0 - m); y < Math.min(src.h, r.y1 + m); y++) out.data.fill(255, y * src.w + Math.max(0, r.x0 - m), y * src.w + Math.min(src.w, r.x1 + m));
  return out;
}
/** 縦横の罫線がつながったまとまりを、表とみなす */
export function findTables(rules, slack = 12) {
  const all = [...rules.h.map((r) => ({ ...r, dir: 'h' })), ...rules.v.map((r) => ({ ...r, dir: 'v' }))];
  const seen = new Set();
  const tables = [];
  for (const start of all) {
    if (seen.has(start)) continue;
    const group = [start];
    seen.add(start);
    for (let i = 0; i < group.length; i++) for (const r of all) if (!seen.has(r) && r.x0 - slack < group[i].x1 && r.x1 + slack > group[i].x0 && r.y0 - slack < group[i].y1 && r.y1 + slack > group[i].y0) { seen.add(r); group.push(r); }
    const [h, v] = ['h', 'v'].map((d) => group.filter((r) => r.dir === d));
    if (h.length < 2 || v.length < 2) continue;
    tables.push({ x0: Math.min(...group.map((r) => r.x0)), y0: Math.min(...group.map((r) => r.y0)), x1: Math.max(...group.map((r) => r.x1)), y1: Math.max(...group.map((r) => r.y1)), h, v });
  }
  return tables;
}
/** 1ページ分の前処理。level: 'none' | 'deskew' | 'full' */
export function prepare(gray, level = 'full') {
  let image = gray;
  if (level === 'full') image = flatten(image);
  const skew = level === 'none' ? 0 : skewOf(image);
  image = rotate(image, -skew);
  const rules = findRules(image);
  return { image, skew, rules, tables: findTables(rules, Math.round(image.w / 200)) };
}
