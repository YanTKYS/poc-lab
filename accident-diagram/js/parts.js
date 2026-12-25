// 部品の定義。図形はすべて自作。中心を原点とし、車両などは上向き（向き0度）で描く。
// draw(o, c)：c は色の変換（白黒表示用）。戻り値はSVG要素の配列。
// identified: 識別子と事故前後の区別を持つ / ground: 道路と一緒に固定する / stretch: 縦横を別々に変えられる
import { arrowLine, el, emWidth, label, tint, toPath } from './svg.js';

export const PHASE_STROKE = {
  none: { 'stroke-width': 5 },
  before: { 'stroke-width': 6, 'stroke-dasharray': '22 12' },
  at: { 'stroke-width': 10 },
  after: { 'stroke-width': 7, 'stroke-dasharray': '7 8' },
};
const INK = '#222222';

// 事故前・事故後の位置は薄く塗り、線の種類と合わせて区別する
const body = (o, c) => ({ fill: c(o.phase === 'before' || o.phase === 'after' ? tint(o.color, 0.6) : o.color), stroke: INK, ...PHASE_STROKE[o.phase] });
const thin = { fill: 'none', stroke: INK, 'stroke-width': 4 };
const glass = (c) => ({ fill: c('#ffffff'), stroke: INK, 'stroke-width': 3 });

// 上から見た自動車。前面のガラスを大きく、前照灯を付けて、前後を見分けられるようにする
function car(o, c, { hood = 0.24, rear = 0.12, round = 0.28 } = {}) {
  const { w, h } = o;
  const [l, t] = [-w / 2, -h / 2];
  const y1 = t + h * hood;
  const y2 = h / 2 - h * rear;
  return [
    el('path', { d: `M${l} ${y1}l${-w * 0.1} ${h * 0.05}M${-l} ${y1}l${w * 0.1} ${h * 0.05}`, ...thin, 'stroke-width': 7 }),
    el('rect', { x: l, y: t, width: w, height: h, rx: w * round, ry: w * round, ...body(o, c) }),
    el('path', { d: `M${l * 0.8} ${y1}Q0 ${y1 - h * 0.06} ${-l * 0.8} ${y1}L${-l * 0.66} ${y1 + h * 0.12}H${l * 0.66}Z`, ...glass(c) }),
    el('path', { d: `M${l * 0.66} ${y2 - h * 0.07}H${-l * 0.66}L${-l * 0.76} ${y2}H${l * 0.76}Z`, ...glass(c) }),
    ...[-1, 1].map((s) => el('ellipse', { cx: s * w * 0.31, cy: t + h * 0.035, rx: w * 0.1, ry: h * 0.018, ...glass(c) })),
  ];
}
function truck(o, c) {
  const { w, h } = o;
  const cab = h * 0.24;
  const t = -h / 2;
  return [
    el('path', { d: `M${-w / 2} ${t + cab * 0.35}h${-w * 0.12}M${w / 2} ${t + cab * 0.35}h${w * 0.12}`, ...thin, 'stroke-width': 7 }),
    el('rect', { x: -w * 0.46, y: t, width: w * 0.92, height: cab, rx: w * 0.12, ...body(o, c) }),
    el('rect', { x: -w * 0.36, y: t + cab * 0.2, width: w * 0.72, height: cab * 0.3, ...glass(c) }),
    el('rect', { x: -w / 2, y: t + cab + h * 0.02, width: w, height: h - cab - h * 0.02, ...body(o, c) }),
  ];
}
function bus(o, c) {
  const { w, h } = o;
  return [
    el('rect', { x: -w / 2, y: -h / 2, width: w, height: h, rx: w * 0.12, ...body(o, c) }),
    el('rect', { x: -w * 0.4, y: -h / 2 + h * 0.03, width: w * 0.8, height: h * 0.07, ...glass(c) }),
    ...[-1, 1].map((s) => el('path', { d: `M${s * w * 0.36} ${-h * 0.34}V${h * 0.42}`, ...thin, 'stroke-dasharray': `${h * 0.07} ${h * 0.025}` })),
  ];
}
// 二輪車は細くて線の種類が見えないので、車体を囲む輪郭で事故前後を区別する
function twoWheeler(o, c, motor) {
  const { w, h } = o;
  const r = w * (motor ? 0.15 : 0.08);
  return [
    el('rect', { x: -w / 2, y: -h / 2, width: w, height: h, rx: w * 0.4, ...body(o, c) }),
    ...[-1, 1].map((s) => el('rect', { x: -r, y: s * h * 0.29 - h * 0.15, width: r * 2, height: h * 0.3, rx: r, fill: c('#666666'), stroke: INK, 'stroke-width': 3 })),
    el('path', { d: `M${-w * 0.36} ${-h * 0.16}Q${-w * 0.2} ${-h * 0.27} 0 ${-h * 0.27}Q${w * 0.2} ${-h * 0.27} ${w * 0.36} ${-h * 0.16}`, ...thin, 'stroke-width': 7 }),
  ];
}
function pedestrian(o, c) {
  const { w, h } = o;
  return [
    el('ellipse', { cx: 0, cy: 0, rx: w / 2, ry: h * 0.3, ...body(o, c) }),
    el('path', { d: `M${-w * 0.14} ${-h * 0.36}L0 ${-h * 0.52}L${w * 0.14} ${-h * 0.36}Z`, fill: INK }),
  ];
}
// 45度の斜線。patternを使わず線で描く
function hatch(w, h, step) {
  let d = '';
  for (let k = -h + step; k < w; k += step) {
    const x0 = Math.max(0, k);
    const x1 = Math.min(w, k + h);
    if (x1 > x0) d += `M${x0 - w / 2} ${h / 2 - (x0 - k)}L${x1 - w / 2} ${h / 2 - (x1 - k)}`;
  }
  return el('path', { d, ...thin, 'stroke-width': 2.5 });
}
const box = (o, fill, extra = {}) => el('rect', { x: -o.w / 2, y: -o.h / 2, width: o.w, height: o.h, fill, stroke: INK, 'stroke-width': 4, ...extra });
// 枠に収まる大きさで、向きにかかわらず正立させた文字
const upright = (o, s, max, opt) => el('g', { transform: `rotate(${-o.rot})` }, label(s, 0, 0, Math.min(max, (Math.max(o.w, o.h) * 0.9) / Math.max(1, emWidth(s))), opt));

export const PARTS = {
  car: { name: '乗用車', group: '車両・人', w: 84, h: 190, identified: true, draw: (o, c) => car(o, c) },
  kei: { name: '軽自動車', group: '車両・人', w: 74, h: 150, identified: true, draw: (o, c) => car(o, c, { hood: 0.17, rear: 0.06, round: 0.18 }) },
  truck: { name: 'トラック', group: '車両・人', w: 104, h: 300, identified: true, draw: truck },
  bus: { name: 'バス', group: '車両・人', w: 108, h: 400, identified: true, draw: bus },
  motorcycle: { name: 'バイク', group: '車両・人', w: 80, h: 150, identified: true, draw: (o, c) => twoWheeler(o, c, true) },
  bicycle: { name: '自転車', group: '車両・人', w: 72, h: 140, identified: true, draw: (o, c) => twoWheeler(o, c, false) },
  pedestrian: { name: '歩行者', group: '車両・人', w: 84, h: 84, identified: true, draw: pedestrian },

  impact: {
    name: '衝突地点', group: '記号', w: 90, h: 90, caption: '衝突地点', draw: (o, c) => {
      const pts = Array.from({ length: 16 }, (_, i) => {
        const r = i % 2 ? 0.27 : 0.5;
        const a = (i / 16) * Math.PI * 2 - Math.PI / 2;
        return [Math.cos(a) * r * o.w, Math.sin(a) * r * o.h];
      });
      const [x, y] = [o.w * 0.15, o.h * 0.15];
      return [
        el('path', { d: `${toPath(pts)}Z`, fill: c('#ffe27a'), stroke: INK, 'stroke-width': 5, 'stroke-linejoin': 'round' }),
        el('path', { d: `M${-x} ${-y}L${x} ${y}M${x} ${-y}L${-x} ${y}`, ...thin, 'stroke-width': 9 }),
      ];
    },
  },
  north: {
    name: '方位', group: '記号', w: 104, h: 170, draw: (o) => {
      const { w, h } = o;
      return [
        el('path', { d: `M0 ${h / 2}V${-h * 0.2}`, ...thin, 'stroke-width': 7 }),
        el('path', { d: `M0 ${-h / 2}L${w * 0.28} ${-h * 0.08}H0Z`, fill: '#ffffff', stroke: INK, 'stroke-width': 4 }),
        el('path', { d: `M0 ${-h / 2}L${-w * 0.28} ${-h * 0.08}H0Z`, fill: INK, stroke: INK, 'stroke-width': 4 }),
        el('g', { transform: `translate(0 ${h * 0.2}) rotate(${-o.rot})` }, el('circle', { r: w * 0.3, fill: '#ffffff', stroke: INK, 'stroke-width': 3 }), label('北', 0, 0, w * 0.42, { weight: 'bold' })),
      ];
    },
  },

  signal: {
    name: '信号機', group: '標識・設備', w: 130, h: 48, state: true, draw: (o, c) => {
      const lamps = [['green', '#2e9e5b'], ['yellow', '#f2c230'], ['red', '#d43a2f']];
      return [
        box(o, c('#dddddd'), { rx: o.h / 2 }),
        ...lamps.map(([k, col], i) => el('circle', { cx: (i - 1) * o.w * 0.29, cy: 0, r: o.h * 0.34, fill: o.state === k ? c(col) : '#ffffff', stroke: INK, 'stroke-width': o.state === k ? 7 : 3 })),
      ];
    },
  },
  stopsign: {
    name: '一時停止', group: '標識・設備', w: 100, h: 88, draw: (o, c) => [
      el('path', { d: `M${-o.w / 2} ${-o.h / 2}H${o.w / 2}L0 ${o.h / 2}Z`, fill: c('#c62828'), stroke: INK, 'stroke-width': 4, 'stroke-linejoin': 'round' }),
      label('止まれ', 0, -o.h * 0.24, o.w * 0.21, { fill: '#ffffff', weight: 'bold', picture: true }),
    ],
  },
  sign: {
    name: '標識（文字）', group: '標識・設備', w: 90, h: 90, label: '40', text: '標識の文字', draw: (o, c) => [
      el('ellipse', { rx: o.w / 2 - 6, ry: o.h / 2 - 6, fill: '#ffffff', stroke: c('#c62828'), 'stroke-width': 12 }),
      el('ellipse', { rx: o.w / 2, ry: o.h / 2, ...thin, 'stroke-width': 3 }),
      upright({ ...o, w: o.w * 0.75, h: o.h * 0.75 }, o.label, o.w * 0.44, { weight: 'bold' }),
    ],
  },
  pole: {
    name: '電柱・ポール', group: '標識・設備', w: 44, h: 44, draw: (o, c) => [
      el('ellipse', { rx: o.w / 2, ry: o.h / 2, fill: c('#d0d0d0'), stroke: INK, 'stroke-width': 5 }),
      el('path', { d: `M${-o.w * 0.35} ${-o.h * 0.35}L${o.w * 0.35} ${o.h * 0.35}M${o.w * 0.35} ${-o.h * 0.35}L${-o.w * 0.35} ${o.h * 0.35}`, ...thin }),
    ],
  },
  cone: {
    name: 'カラーコーン', group: '標識・設備', w: 50, h: 56, draw: (o, c) => [
      el('path', { d: `M0 ${-o.h / 2}L${o.w * 0.3} ${o.h * 0.35}H${-o.w * 0.3}Z`, fill: c('#f08a4b'), stroke: INK, 'stroke-width': 4, 'stroke-linejoin': 'round' }),
      el('path', { d: `M${-o.w / 2} ${o.h * 0.42}H${o.w / 2}`, ...thin, 'stroke-width': 8 }),
    ],
  },
  obstacle: {
    name: '障害物', group: '標識・設備', w: 130, h: 80, label: '障害物', text: '名称', stretch: true, draw: (o, c) => [
      box(o, c('#eeeeee')), hatch(o.w, o.h, 22), upright(o, o.label, 44, { halo: true }),
    ],
  },
  tree: {
    name: '樹木・植込み', group: '標識・設備', w: 100, h: 100, stretch: true, draw: (o, c) => [
      el('ellipse', { rx: o.w / 2, ry: o.h / 2, fill: c('#cfe6c8'), stroke: INK, 'stroke-width': 4, 'stroke-dasharray': '14 7' }),
      el('circle', { r: 6, fill: INK }),
    ],
  },

  crosswalk: {
    name: '横断歩道', group: '道路', w: 320, h: 90, ground: true, stretch: true, draw: (o) => {
      const count = Math.max(2, Math.round(o.w / 32));
      const s = o.w / (count * 2 - 1);
      return [
        el('rect', { x: -o.w / 2, y: -o.h / 2, width: o.w, height: o.h, fill: '#ececec' }),
        ...Array.from({ length: count }, (_, i) => el('rect', { x: -o.w / 2 + i * s * 2, y: -o.h / 2, width: s, height: o.h, fill: '#ffffff', stroke: INK, 'stroke-width': 2.5 })),
      ];
    },
  },
  stalls: {
    name: '駐車枠', group: '道路', w: 880, h: 230, count: 8, ground: true, stretch: true, counted: true, draw: (o) => {
      const s = o.w / o.count;
      let d = `M${-o.w / 2} ${-o.h / 2}H${o.w / 2}`;
      for (let i = 0; i <= o.count; i++) d += `M${-o.w / 2 + i * s} ${-o.h / 2}V${o.h / 2}`;
      return [el('rect', { x: -o.w / 2, y: -o.h / 2, width: o.w, height: o.h, fill: '#f6f6f6' }), el('path', { d, ...thin, 'stroke-width': 5 })];
    },
  },
  sidewalk: {
    name: '歩道', group: '道路', w: 600, h: 90, label: '歩道', text: '名称', ground: true, stretch: true, draw: (o) => [box(o, '#ffffff', { 'stroke-width': 3 }), upright(o, o.label, 44)],
  },
  building: {
    name: '建物・敷地', group: '道路', w: 420, h: 240, label: '建物', text: '名称', ground: true, stretch: true, draw: (o) => [box(o, '#f3f3f3'), upright(o, o.label, 48)],
  },
};

// 車両に付ける進行方向の矢印（車両と一緒に動く）
export function headingArrow(o) {
  const L = o.arrowLen;
  const f = -o.h / 2 - 12;
  const turn = (s) => Array.from({ length: 13 }, (_, i) => {
    const a = (i / 12) * (Math.PI / 2);
    const r = L * 0.55;
    return [s * r * (1 - Math.cos(a)), f - L * 0.45 - r * Math.sin(a)];
  });
  const pts = {
    straight: [[0, f], [0, f - L]],
    back: [[0, -f], [0, -f + L]],
    left: [[0, f], ...turn(-1)],
    right: [[0, f], ...turn(1)],
  }[o.arrow];
  return arrowLine(pts, { stroke: INK });
}
