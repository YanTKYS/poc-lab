// 新規作成のテンプレートと、架空のサンプル
import { frameRect, makeArrow, makeDim, makeLegend, makeLine, makePart, makeRoad, makeText, newDoc } from './model.js';
import { legendLayout } from './render.js';

const OUT = 80; // 道路を枠の外まで延ばす長さ

function base(orientation, build) {
  const doc = { ...newDoc(), orientation };
  const f = frameRect(doc);
  const cx = Math.round((f.x + f.w / 2) / 25) * 25;
  const cy = Math.round((f.y + f.h / 2) / 25) * 25;
  doc.objects = build({ ...f, cx, cy, l: f.x - OUT, r: f.x + f.w + OUT, t: f.y - OUT, b: f.y + f.h + OUT });
  number(doc);
  return doc;
}
const number = (doc) => doc.objects.forEach((o, i) => { o.id = i + 1; });
const north = (f) => makePart('north', f.x + f.w - 100, f.y + 120);
const cross = (f, extra) => [
  makeRoad([[f.l, f.cy], [f.r, f.cy]], { sidewalk: 60, ...extra }),
  makeRoad([[f.cx, f.t], [f.cx, f.b]], { sidewalk: 60, ...extra }),
];

// 左側通行。停止線は進行方向の左の車線に引く
export const TEMPLATES = {
  straight: { name: '直線道路', build: (o) => base(o, (f) => [makeRoad([[f.l, f.cy], [f.r, f.cy]], { sidewalk: 60 }), north(f)]) },
  tee: {
    name: 'T字路', build: (o) => base(o, (f) => [
      makeRoad([[f.l, f.cy - 200], [f.r, f.cy - 200]], { sidewalk: 60 }), makeRoad([[f.cx, f.cy - 200], [f.cx, f.b]], { sidewalk: 60 }),
      makeLine([[f.cx - 155, f.cy + 45], [f.cx - 5, f.cy + 45]], { style: 'stop' }), north(f),
    ]),
  },
  cross: {
    name: '十字路', build: (o) => base(o, (f) => [
      ...cross(f), makeLine([[f.cx - 155, f.cy + 245], [f.cx - 5, f.cy + 245]], { style: 'stop' }), makeLine([[f.cx + 5, f.cy - 245], [f.cx + 155, f.cy - 245]], { style: 'stop' }), north(f),
    ]),
  },
  crosswalk: {
    name: '十字路（横断歩道）', build: (o) => base(o, (f) => [
      ...cross(f),
      ...[[0, -285, 0], [0, 285, 0], [-285, 0, 90], [285, 0, 90]].map(([x, y, rot]) => makePart('crosswalk', f.cx + x, f.cy + y, { rot, w: 310 })),
      makeLine([[f.cx - 155, f.cy + 370], [f.cx - 5, f.cy + 370]], { style: 'stop' }), makeLine([[f.cx + 5, f.cy - 370], [f.cx + 155, f.cy - 370]], { style: 'stop' }),
      makeLine([[f.cx - 370, f.cy - 155], [f.cx - 370, f.cy - 5]], { style: 'stop' }), makeLine([[f.cx + 370, f.cy + 5], [f.cx + 370, f.cy + 155]], { style: 'stop' }),
      north(f),
    ]),
  },
  parking: {
    name: '駐車場', build: (o) => base(o, (f) => {
      const count = Math.floor((f.w - 300) / 120);
      const stalls = (y, rot) => makePart('stalls', f.cx, y, { w: count * 120, h: 240, count, rot });
      return [makeRoad([[f.l, f.cy], [f.r, f.cy]], { width: 400, center: 'none' }), stalls(f.cy - 326, 0), stalls(f.cy + 326, 180), north(f)];
    }),
  },
  blank: { name: '白紙', build: (o) => base(o, () => []) },
};

function sample(template, build, extra) {
  const doc = TEMPLATES[template].build('landscape');
  const f = frameRect(doc);
  doc.objects.push(...build({ ...f, cx: Math.round((f.x + f.w / 2) / 25) * 25, cy: Math.round((f.y + f.h / 2) / 25) * 25 }));
  Object.assign(doc, extra);
  number(doc);
  // 凡例は枠の左下に収める
  const legend = doc.objects.find((o) => o.type === 'legend');
  Object.assign(legend, { x: f.x + 40, y: f.y + f.h - legendLayout(doc, legend).h - 40 });
  return doc;
}

// すべて架空の事故。実在の場所・車両・人物とは関係しない
export const SAMPLES = {
  cross: {
    name: '交差点での出会い頭', build: () => sample('cross', ({ cx, cy }) => [
      makePart('stopsign', cx - 290, cy + 300),
      makePart('car', cx - 900, cy - 80, { rot: 90, label: 'A', color: '#bcd7f5', phase: 'before', arrow: 'straight' }),
      makePart('kei', cx - 80, cy + 620, { label: 'B', color: '#f6b26b', phase: 'before', arrow: 'straight' }),
      makePart('car', cx - 195, cy - 80, { rot: 90, label: 'A', color: '#bcd7f5', phase: 'at', capPos: 'up' }),
      makePart('kei', cx - 62, cy + 5, { label: 'B', color: '#f6b26b', phase: 'at' }),
      makePart('car', cx + 260, cy - 130, { rot: 65, label: 'A', color: '#bcd7f5', phase: 'after', capPos: 'up' }),
      makePart('kei', cx + 90, cy - 380, { rot: 35, label: 'B', color: '#f6b26b', phase: 'after', certainty: 'estimated' }),
      makePart('impact', cx - 98, cy - 62, { capPos: 'up', caption: '' }),
      makeText(cx - 700, cy - 560, '衝突地点\n交差点中央の西寄り', { leader: [cx - 110, cy - 105] }),
      makeText(cx + 420, cy + 330, 'B車は一時停止後に進入\n（B車運転者の説明による）'),
      makeLegend(0, 0),
    ], { title: '事故状況見取図（架空の交差点）', names: [{ label: 'A', text: '公用車（乗用車）' }, { label: 'B', text: '相手車（軽自動車）' }] }),
  },
  parking: {
    name: '駐車場での後退時接触', build: () => sample('parking', ({ y, cx, cy }) => {
      const s = (i) => cx - 1140 + i * 120; // 左から i 番目（0〜19）の駐車枠の中央
      return [
        makePart('car', s(12), cy + 325, { rot: 180, label: 'A', color: '#bcd7f5', phase: 'before', arrow: 'back', arrowLen: 80, capPos: 'down' }),
        makePart('car', s(12) - 20, cy + 42, { rot: 195, label: 'A', color: '#bcd7f5', phase: 'at' }),
        makePart('car', s(4), cy - 105, { rot: 90, label: 'B', color: '#f6b26b', phase: 'before', arrow: 'straight' }),
        makePart('car', s(12) - 60, cy - 105, { rot: 90, label: 'B', color: '#f6b26b', phase: 'at', capPos: 'up' }),
        makePart('car', s(13), cy + 325, { rot: 180, label: 'C', color: '#b8b8b8' }),
        makePart('car', s(7), cy - 325, { label: 'D', color: '#b8b8b8' }),
        makePart('impact', s(12) + 2, cy - 58, { caption: '', w: 80, h: 80 }),
        makePart('obstacle', s(2), cy - 325, { w: 110, h: 110, label: '資材' }),
        makePart('cone', s(1) + 40, cy - 170), makePart('cone', s(3) - 40, cy - 170),
        makePart('building', cx - 500, y + 130, { w: 900, h: 150, label: '架空庁舎' }),
        makeText(s(14), cy - 630, '衝突地点\nA車の後部とB車の右側面', { leader: [s(12) + 20, cy - 85] }),
        makeDim([[s(18), cy - 200], [s(18), cy + 200]], { text: '通路幅 7.0m' }),
        makeLegend(0, 0, { cols: 2 }),
      ];
    }, { title: '事故状況見取図（架空の駐車場）', names: [{ label: 'A', text: '公用車（乗用車）' }, { label: 'B', text: '来庁者の車（乗用車）' }, { label: 'C', text: '駐車中の車' }, { label: 'D', text: '駐車中の車' }] }),
  },
  straight: {
    name: '直線道路での追突', build: () => sample('straight', ({ x, w, cx, cy }) => [
      makeLine([[x + 100, cy + 235], [x + w - 100, cy + 235]], { style: 'guard' }),
      makePart('signal', cx + 1050, cy - 290, { state: 'red', capPos: 'up' }),
      makeLine([[cx + 950, cy - 155], [cx + 950, cy - 5]], { style: 'stop' }),
      makePart('truck', cx - 950, cy - 80, { rot: 90, label: 'A', color: '#bcd7f5', phase: 'before', arrow: 'straight' }),
      makePart('truck', cx + 100, cy - 80, { rot: 90, label: 'A', color: '#bcd7f5', phase: 'at' }),
      makePart('car', cx + 355, cy - 80, { rot: 90, label: 'B', color: '#f6b26b', phase: 'at', capPos: 'up' }),
      makePart('car', cx + 720, cy - 80, { rot: 90, label: 'B', color: '#f6b26b', phase: 'after', certainty: 'estimated' }),
      makePart('impact', cx + 255, cy - 80, { caption: '', w: 80, h: 80 }),
      makePart('pedestrian', cx - 300, cy - 190, { rot: 270, label: 'C', w: 70, h: 70, capPos: 'up', caption: '目撃者' }),
      makeText(cx - 50, cy - 560, '衝突地点\nB車は赤信号で停止中', { leader: [cx + 250, cy - 115] }),
      makeArrow([[cx + 420, cy + 115], [cx + 720, cy + 115]], { style: 'dash', text: '押し出された方向', certainty: 'estimated' }),
      makeDim([[cx - 500, cy - 160], [cx - 500, cy + 160]], { text: '車道幅 6.0m' }),
      makeLegend(0, 0, { cols: 2 }),
    ], { title: '事故状況見取図（架空の直線道路）', names: [{ label: 'A', text: '公用車（トラック）' }, { label: 'B', text: '相手車（乗用車）' }, { label: 'C', text: '目撃者' }] }),
  },
  // 背景は samples/plan.png（自作の架空の平面図）。読み込みは main.js で行う
  plan: {
    name: '背景の平面図を使った例', background: 'samples/plan.png', build: () => sample('blank', ({ x, y, w, h, cx }) => [
      makePart('kei', x + w * 0.355, y + h * 0.5, { rot: 90, label: 'A', color: '#bcd7f5', phase: 'before', arrow: 'straight', arrowLen: 260 }),
      makePart('kei', x + w * 0.52, y + h * 0.5, { rot: 90, label: 'A', color: '#bcd7f5', phase: 'at', capPos: 'up' }),
      makePart('bicycle', x + w * 0.565, y + h * 0.68, { label: 'B', color: '#f6b26b', phase: 'before', arrow: 'straight', arrowLen: 130 }),
      makePart('bicycle', x + w * 0.565, y + h * 0.52, { label: 'B', color: '#f6b26b', phase: 'at' }),
      makePart('impact', x + w * 0.55, y + h * 0.49, { caption: '', w: 70, h: 70 }),
      makePart('north', x + w - 100, y + 120),
      makeText(cx + 420, y + h * 0.28, '衝突地点', { leader: [x + w * 0.556, y + h * 0.478] }),
      makeLegend(0, 0),
    ], { title: '事故状況見取図（架空の施設構内）', names: [{ label: 'A', text: '公用車（軽自動車）' }, { label: 'B', text: '自転車' }] }),
  },
};
