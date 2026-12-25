// 図面1枚を「描くものの一覧」に変える。画面・SVG・PNG・印刷・Word・Excel は、すべてこの一覧から描く。
// 寸法は mm。ref は画面でのつかみ先、group は Word/Excel でひとまとめにする単位。
import { canvasOf, photosAt } from './model.js';

const PIN = '#1d4ed8';
const FONT_RATIO = 0.62;

/** 文字列の幅の見積もり（全角=1、半角=0.56）。環境のフォントに左右されないよう、測らずに決める。 */
export function textWidth(s, size) {
  let n = 0;
  for (const ch of s) n += /[\u0020-\u007e\uff61-\uff9f]/.test(ch) ? 0.56 : 1;
  return n * size;
}

const rad = (a) => (a * Math.PI) / 180;
export const vec = (a) => ({ x: Math.sin(rad(a)), y: -Math.cos(rad(a)) });

/** 同じ位置の写真番号をまとめて書く（3枚以上の連番は 3〜6） */
export function joinNumbers(nos) {
  const out = [];
  for (let i = 0; i < nos.length;) {
    let j = i;
    while (/^\d+$/.test(nos[j]) && nos[j + 1] === String(Number(nos[j]) + 1)) j++;
    if (j - i >= 2) out.push(`${nos[i]}〜${nos[j]}`);
    else for (let k = i; k <= j; k++) out.push(nos[k] || '？');
    i = j + 1;
  }
  return out.join('・');
}

const boxAt = (x, y, w, h) => ({ x: x - w / 2, y: y - h / 2, w, h });
const overlap = (a, b, m = 0) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + m)
  * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + m);
/** 線分が箱の中を通る長さのおおよそ（点を打って数える） */
function crossing(seg, b) {
  const len = Math.hypot(seg.x2 - seg.x1, seg.y2 - seg.y1);
  const n = Math.max(2, Math.ceil(len));
  let hit = 0;
  for (let i = 0; i <= n; i++) {
    const x = seg.x1 + ((seg.x2 - seg.x1) * i) / n;
    const y = seg.y1 + ((seg.y2 - seg.y1) * i) / n;
    if (x > b.x && x < b.x + b.w && y > b.y && y < b.y + b.h) hit++;
  }
  return hit;
}

/**
 * 撮影位置の番号札の置き場所を決める。重ならなければ撮影位置の真上に置き、
 * 近くの札や矢印と重なるときは、少し離して引き出し線でつなぐ。手で動かした札はそのままにする。
 */
export function layoutPins(project, sheet) {
  const { w: cw, h: ch } = canvasOf(sheet);
  const size = project.pinSize;
  const pins = project.pins.filter((q) => q.sheetId === sheet.id).map((pin) => {
    const photos = photosAt(project, pin.id);
    const text = joinNumbers(photos.map((f) => f.no));
    const fs = size * FONT_RATIO;
    const w = Math.max(size, textWidth(text, fs) + size * 0.6);
    const dirs = new Map();
    for (const f of photos) {
      const key = Math.round(f.angle);
      if (!dirs.has(key)) dirs.set(key, { angle: f.angle, len: f.len, photos: [] });
      const d = dirs.get(key);
      d.photos.push(f);
      d.len = Math.max(d.len, f.len);
    }
    return { pin, photos, text, fs, w, h: size, dirs: [...dirs.values()] };
  });
  const segs = pins.flatMap((q) => q.dirs.map((d) => {
    const v = vec(d.angle);
    return { q, x1: q.pin.x, y1: q.pin.y, x2: q.pin.x + v.x * d.len, y2: q.pin.y + v.y * d.len };
  }));
  // 図面に書いた文字・注記・凡例も、なるべく隠さない
  const texts = sheet.shapes.filter((s) => s.text && (s.type === 'text' || s.type === 'damage'))
    .map((s) => (s.type === 'text' ? { x: s.x, y: s.y, ...textBox(s.text, s.size) } : damageNote(s)));
  if (sheet.legend.visible) texts.push(legendBox(project, sheet));
  const placed = [];
  pins.forEach((q, i) => {
    const { x, y, label } = q.pin;
    if (label) {
      q.box = boxAt(x + label.dx, y + label.dy, q.w, q.h);
      // 手で離した札も、図面の中に収める（撮影位置そのものが外にあるときは、そのままにして知らせる）
      if (within({ x, y, w: 0, h: 0 }, { w: cw, h: ch })) {
        q.box.x = Math.min(Math.max(q.box.x, 0), cw - q.w);
        q.box.y = Math.min(Math.max(q.box.y, 0), ch - q.h);
      }
    } else {
      const later = pins.slice(i + 1).filter((o) => !o.pin.label).map((o) => boxAt(o.pin.x, o.pin.y, o.w, o.h));
      const dots = pins.filter((o) => o !== q).map((o) => boxAt(o.pin.x, o.pin.y, 2.4, 2.4));
      const cost = (b, own) => {
        let c = 0;
        for (const o of [...placed, ...later, ...dots]) c += overlap(b, o, 0.6) * 20;
        for (const o of texts) c += overlap(b, o, 0.3) * 6;
        for (const s of segs) if (own || s.q !== q) c += crossing(s, b) * 4;
        c += (Math.max(0, -b.x) + Math.max(0, -b.y) + Math.max(0, b.x + b.w - cw) + Math.max(0, b.y + b.h - ch)) * 40;
        return c;
      };
      let best = { box: boxAt(x, y, q.w, q.h) };
      best.cost = cost(best.box, false);
      if (best.cost > 0) {
        best.cost += 1;
        for (const r of [1.2, 1.7, 2.3, 3]) {
          for (let k = 0; k < 16; k++) {
            const v = vec(k * 22.5);
            const b = boxAt(x + v.x * (r * size + (q.w - size) / 2), y + v.y * r * size, q.w, q.h);
            const c = cost(b, true) + r * 2;
            if (c < best.cost) best = { box: b, cost: c };
          }
        }
      }
      q.box = best.box;
    }
    q.cx = q.box.x + q.box.w / 2;
    q.cy = q.box.y + q.box.h / 2;
    q.away = Math.hypot(q.cx - x, q.cy - y) > 0.6;
    placed.push(q.box);
    q.dirs.forEach((d) => fitDirection(q, d, { w: cw, h: ch }));
  });
  return pins;
}

const EDGE = 0.4;
const within = (b, c) => b.x >= -EDGE && b.y >= -EDGE && b.x + b.w <= c.w + EDGE && b.y + b.h <= c.h + EDGE;

/**
 * 矢印の先（と、方向ごとの番号）が図面からはみ出すときは、向きを変えずに矢印を短くする。
 * 最短まで縮めても収まらないものは、そのまま描き、edgeNotes で知らせる。
 */
function fitDirection(q, d, c) {
  const v = vec(d.angle);
  const s = q.away ? 1 : edge(q, v);
  const nos = joinNumbers(d.photos.map((f) => f.no));
  const fs = q.fs * 0.8;
  const w = textWidth(nos, fs) + 1;
  const at = (e) => {
    const tip = { x: q.pin.x + v.x * e, y: q.pin.y + v.y * e };
    const no = q.dirs.length > 1 ? boxAt(q.pin.x + v.x * (e + 1.2 + w / 2), q.pin.y + v.y * (e + 1 + fs / 2), w, fs * 1.3) : null;
    return { tip, no, ok: within({ ...tip, w: 0, h: 0 }, c) && (!no || within(no, c)) };
  };
  const min = s + 4;
  let e = Math.max(d.len, min);
  while (e > min && !at(e).ok) e = Math.max(min, e - 0.5);
  Object.assign(d, { v, s, nos, fs, end: at(e) });
}

/** 札（角の丸い箱）の中心から、向き v の縁までの距離 */
function edge(q, v) {
  const r = q.h / 2;
  const c = q.w / 2 - r;
  const vx = Math.abs(v.x);
  const vy = Math.abs(v.y);
  if (vy > 0 && (r / vy) * vx <= c) return r / vy;
  return vx * c + Math.sqrt(Math.max(0, r * r - c * c * vy * vy));
}

function pinPrims(q) {
  const { pin } = q;
  const ref = { type: 'pin', id: pin.id, photoIds: q.photos.map((f) => f.id) };
  const group = { id: pin.id, name: `撮影位置 写真${q.text}` };
  const out = [];
  if (q.away) {
    const d = Math.hypot(q.cx - pin.x, q.cy - pin.y);
    const v = { x: (q.cx - pin.x) / d, y: (q.cy - pin.y) / d };
    const e = Math.max(0, d - edge(q, v));
    out.push({ k: 'line', x1: pin.x, y1: pin.y, x2: pin.x + v.x * e, y2: pin.y + v.y * e, stroke: PIN, width: 0.3, dash: true, halo: true, ref, group, name: `引出線 写真${q.text}` });
  }
  for (const { v, s, end, nos, fs, photos } of q.dirs) {
    const own = { ...ref, photoId: photos[0].id, photoIds: photos.map((f) => f.id) };
    out.push({ k: 'line', x1: pin.x + v.x * s, y1: pin.y + v.y * s, x2: end.tip.x, y2: end.tip.y, stroke: PIN, width: 0.7, arrow: true, halo: true, ref: own, group, name: `撮影方向 写真${nos}` });
    if (end.no) out.push({ k: 'text', ...end.no, lines: [nos], size: fs, color: PIN, bold: true, align: 'center', halo: true, ref: own, group, name: `方向の番号 ${nos}` });
  }
  if (q.away) out.push({ k: 'ellipse', x: pin.x - 1, y: pin.y - 1, w: 2, h: 2, fill: PIN, stroke: '#ffffff', width: 0.3, ref: { ...ref, part: 'dot' }, group, name: `位置 写真${q.text}` });
  out.push({ k: 'badge', ...q.box, fill: '#ffffff', stroke: PIN, width: 0.6, lines: [q.text], size: q.fs, color: PIN, bold: true, ref: { ...ref, part: q.away ? 'label' : 'dot' }, group, name: `番号 写真${q.text}` });
  return out;
}

export function textBox(text, size) {
  const lines = (text || ' ').split('\n');
  return { lines, w: Math.max(...lines.map((l) => textWidth(l, size)), size) + 1, h: lines.length * size * 1.3 };
}

function shapePrims(s) {
  const ref = { type: 'shape', id: s.id };
  const line = { stroke: s.color, width: s.width, dash: s.dash, ref };
  if (s.type === 'line') return [{ k: 'line', x1: s.x, y1: s.y, x2: s.x + s.w, y2: s.y + s.h, ...line, arrow: s.arrow, name: '線' }];
  if (s.type === 'text') {
    const b = textBox(s.text, s.size);
    return [{ k: 'text', x: s.x, y: s.y, ...b, size: s.size, color: s.color, align: 'left', ref, name: '文字' }];
  }
  const box = { x: Math.min(s.x, s.x + s.w), y: Math.min(s.y, s.y + s.h), w: Math.abs(s.w), h: Math.abs(s.h) };
  if (s.type === 'rect' || s.type === 'ellipse') {
    const size = 3.5;
    return [{ k: s.type, ...box, ...line, fill: s.fill ? '#ffffff' : null, lines: s.text ? s.text.split('\n') : null, size, color: s.color, name: s.type === 'rect' ? '四角' : '円' }];
  }
  // 損傷箇所：破線の囲みと注記。注記を離したら引き出し線でつなぐ
  const group = { id: s.id, name: `損傷箇所 ${s.text.split('\n')[0]}`.trim() };
  const out = [{ k: 'ellipse', ...box, ...line, fill: null, halo: true, group, name: '損傷箇所の囲み' }];
  if (s.text) {
    const size = 3.5;
    const b = textBox(s.text, size);
    const cx = box.x + box.w / 2;
    const n = damageNote(s);
    if (s.nx !== null) {
      const cy = box.y + box.h / 2;
      const tx = n.x + b.w / 2;
      const ty = n.y + b.h / 2;
      const a = Math.atan2((ty - cy) / (box.h || 1), (tx - cx) / (box.w || 1));
      const sx = cx + (Math.cos(a) * box.w) / 2;
      const sy = cy + (Math.sin(a) * box.h) / 2;
      const ex = Math.min(Math.max(sx, n.x), n.x + b.w);
      const ey = Math.min(Math.max(sy, n.y), n.y + b.h);
      out.push({ k: 'line', x1: sx, y1: sy, x2: ex, y2: ey, stroke: s.color, width: 0.3, ref, group, name: '注記の引出線' });
    }
    out.push({ k: 'text', x: n.x, y: n.y, ...b, size, color: s.color, bold: true, align: 'center', halo: true, ref: { ...ref, part: 'note' }, group, name: '注記' });
  }
  return out;
}

/** 損傷箇所の注記の左上。動かしていなければ囲みの真下。 */
export function damageNote(s) {
  const b = textBox(s.text, 3.5);
  const x = Math.min(s.x, s.x + s.w);
  const y = Math.min(s.y, s.y + s.h);
  if (s.nx !== null) return { x: x + s.nx, y: y + s.ny, ...b };
  return { x: x + Math.abs(s.w) / 2 - b.w / 2, y: y + Math.abs(s.h) + 0.8, ...b };
}

function northPrims(n) {
  const ref = { type: 'north' };
  const group = { id: 'north', name: '方位' };
  const v = vec(n.angle);
  return [
    { k: 'line', x1: n.x - v.x * 7, y1: n.y - v.y * 7, x2: n.x + v.x * 7, y2: n.y + v.y * 7, stroke: '#111827', width: 0.6, arrow: true, halo: true, ref, group, name: '方位の矢印' },
    { k: 'text', x: n.x + v.x * 10 - 2.5, y: n.y + v.y * 10 - 2.6, w: 5, h: 5.2, lines: ['N'], size: 4, color: '#111827', bold: true, align: 'center', halo: true, ref, group, name: '方位の文字' },
  ];
}

export function legendBox(project, sheet) {
  const g = sheet.legend;
  const rows = [];
  if (project.pins.some((q) => q.sheetId === sheet.id)) rows.push({ mark: 'pin', text: '撮影位置と方向（数字は写真番号）' });
  if (sheet.shapes.some((s) => s.type === 'damage')) rows.push({ mark: 'damage', text: '損傷箇所' });
  for (const t of g.extra.split('\n')) if (t.trim()) rows.push({ mark: null, text: t });
  const size = 3.2;
  const lh = 5.6;
  const w = Math.max(24, ...rows.map((r) => (r.mark ? 16 : 3) + textWidth(r.text, size) + 3));
  return { x: g.x, y: g.y, w, h: rows.length * lh + 7.5, rows, size, lh };
}

function legendPrims(project, sheet) {
  const b = legendBox(project, sheet);
  if (!b.rows.length) return [];
  const ref = { type: 'legend' };
  const group = { id: 'legend', name: '凡例' };
  const out = [
    { k: 'rect', x: b.x, y: b.y, w: b.w, h: b.h, stroke: '#6b7280', width: 0.25, fill: '#ffffff', ref, group, name: '凡例の枠' },
    { k: 'text', x: b.x + 2, y: b.y + 1.2, w: 16, h: 4.6, lines: ['凡例'], size: 3.4, color: '#111827', bold: true, align: 'left', ref, group, name: '凡例の見出し' },
  ];
  b.rows.forEach((r, i) => {
    const y = b.y + 6.2 + i * b.lh;
    const cy = y + b.lh / 2 - 0.4;
    if (r.mark === 'pin') {
      out.push({ k: 'badge', x: b.x + 2, y: cy - 2.3, w: 4.6, h: 4.6, fill: '#ffffff', stroke: PIN, width: 0.4, lines: ['1'], size: 2.8, color: PIN, bold: true, ref, group, name: '凡例の番号' });
      out.push({ k: 'line', x1: b.x + 6.8, y1: cy, x2: b.x + 13, y2: cy, stroke: PIN, width: 0.6, arrow: true, ref, group, name: '凡例の矢印' });
    } else if (r.mark === 'damage') {
      out.push({ k: 'ellipse', x: b.x + 3, y: cy - 1.8, w: 9, h: 3.6, stroke: '#c62828', width: 0.5, dash: true, fill: null, ref, group, name: '凡例の損傷箇所' });
    }
    out.push({ k: 'text', x: b.x + (r.mark ? 15 : 2), y: cy - 2.1, w: textWidth(r.text, b.size) + 2, h: 4.2, lines: [r.text], size: b.size, color: '#111827', align: 'left', ref, group, name: '凡例の説明' });
  });
  return out;
}

export function layoutSheet(project, sheet) {
  const { w, h } = canvasOf(sheet);
  const out = [];
  const b = sheet.background;
  if (b) out.push({ k: 'image', x: b.x, y: b.y, w: b.w, h: b.h, imageId: b.imageId, opacity: b.opacity, ref: { type: 'background' }, name: '背景の図面' });
  for (const s of sheet.shapes) out.push(...shapePrims(s));
  if (sheet.north.visible) out.push(...northPrims(sheet.north));
  if (sheet.legend.visible) out.push(...legendPrims(project, sheet));
  for (const q of layoutPins(project, sheet)) out.push(...pinPrims(q));
  out.push({ k: 'rect', x: 0.15, y: 0.15, w: w - 0.3, h: h - 0.3, stroke: '#6b7280', width: 0.3, fill: null, frame: true, name: '図面の枠' });
  return { w, h, prims: out };
}

/** 図面の端で欠ける（用紙の外に出ている）ものを、図面ごとに知らせる文にする */
export function edgeNotes(project) {
  const notes = [];
  for (const sheet of project.sheets) {
    const { w, h, prims } = layoutSheet(project, sheet);
    const photos = new Set();
    const others = new Map();
    for (const p of prims) {
      if (!p.ref || p.k === 'image') continue;
      const b = p.k === 'line' ? { x: Math.min(p.x1, p.x2), y: Math.min(p.y1, p.y2), w: Math.abs(p.x2 - p.x1), h: Math.abs(p.y2 - p.y1) } : p;
      if (within(b, { w, h })) continue;
      if (p.ref.type === 'pin') p.ref.photoIds.forEach((id) => photos.add(id));
      else others.set(p.ref.id ?? p.ref.type, p.group?.name ?? (p.lines ? `${p.name}「${p.lines[0]}」` : p.name));
    }
    const nos = project.photos.filter((f) => photos.has(f.id)).map((f) => f.no || '―');
    if (nos.length) notes.push(`「${sheet.name}」の端で、撮影位置・方向の矢印・番号が欠けます（写真番号 ${nos.join('、')}）。位置か向きを直してください`);
    if (others.size) notes.push(`「${sheet.name}」の端で欠けるものがあります（${[...others.values()].join('、')}）`);
  }
  return notes;
}
