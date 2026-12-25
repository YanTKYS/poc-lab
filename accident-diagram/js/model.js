// 図のデータ構造。座標の単位は用紙上の 0.1mm（A4横＝2970×2100）で、部品の実寸は表さない。
// 作業ファイルは必ず sanitizeDoc() を通し、既知の項目・型・範囲だけを取り出して作り直す。
import { PARTS } from './parts.js';

export const FORMAT = 'poc-lab/accident-diagram';
export const VERSION = 1;
export const MM = 10;
export const PAGES = { landscape: [2970, 2100], portrait: [2100, 2970] };
export const PHASES = { none: '指定なし', before: '事故前', at: '事故時', after: '事故後' };
export const CERTAINTY = { none: '指定なし', estimated: '推定', unknown: '不明' };
export const CAP_POS = { auto: '自動', up: '上', down: '下', left: '左', right: '右' };
export const PART_ARROWS = { none: 'なし', straight: '直進', left: '左折', right: '右折', back: '後退' };
export const LINE_STYLES = { dash: '破線（中央線・区画線）', solid: '実線（中央線・区画線）', stop: '停止線', guard: 'ガードレール・柵', wall: '塀・縁石' };
export const ARROW_STYLES = { solid: '実線', dash: '破線', dot: '点線' };
export const CENTER_STYLES = { none: 'なし', dash: '破線', solid: '実線' };
export const SIGNAL_STATES = { none: '表示なし', green: '青', yellow: '黄', red: '赤', blink: '点滅' };
export const COLORS = [
  ['#ffffff', '白'], ['#bcd7f5', '青'], ['#f6b26b', '橙'], ['#b7dfb0', '緑'],
  ['#ffe27a', '黄'], ['#e8a5a5', '赤'], ['#b8b8b8', '灰'],
];
export const INK = [['#222222', '黒'], ['#1455b8', '青'], ['#b3261e', '赤']];

export const pageSize = (doc) => PAGES[doc.orientation];

// 用紙の余白の内側（題・脚注を含む範囲）
export function outerRect(doc) {
  const [w, h] = pageSize(doc);
  const m = doc.margin * MM;
  return { x: m, y: m, w: w - m * 2, h: h - m * 2 };
}
// 図を描く枠
export function frameRect(doc) {
  const r = outerRect(doc);
  const top = doc.title ? 110 : 0;
  const bottom = doc.footnote ? 65 : 0;
  return { x: r.x, y: r.y + top, w: r.w, h: r.h - top - bottom };
}

export function newDoc() {
  return {
    orientation: 'landscape', margin: 10, title: '事故状況見取図', footnote: '略図（縮尺は正確ではありません）',
    border: true, scale: null, names: [], background: null, objects: [],
  };
}

// 背景画像の文字列は大きいので、参照のまま引き継ぐ
export function cloneDoc(doc) {
  const { background, ...rest } = doc;
  return { ...JSON.parse(JSON.stringify(rest)), background: background && { ...background } };
}

// 縮尺は背景の画像と大きさに対して決まる。どちらかが変わったら（追加・削除を含む）、古い縮尺は使えない。
// 位置・向き・濃さの変更は、図の上の長さと実際の長さの比を変えない。
export function sameScaleBase(a, b) {
  if (!a || !b) return a === b;
  const near = (x, y) => Math.abs(x - y) <= Math.abs(y) * 1e-6;
  return a.src === b.src && near(a.w, b.w) && near(a.h, b.h);
}

export const nextId = (doc) => doc.objects.reduce((m, o) => Math.max(m, o.id), 0) + 1;

export function makePart(kind, x, y, extra = {}) {
  const p = PARTS[kind];
  return {
    type: 'part', kind, x, y, w: p.w, h: p.h, rot: 0, label: p.label ?? '', color: p.color ?? '#ffffff',
    phase: 'none', certainty: 'none', caption: '', capPos: 'auto', arrow: 'none', arrowLen: 200, state: 'none', count: p.count ?? 1, ...extra,
  };
}
export const makeRoad = (points, extra = {}) => ({ type: 'road', points, curve: false, width: 320, sidewalk: 0, center: 'dash', ...extra });
export const makeLine = (points, extra = {}) => ({ type: 'line', points, curve: false, style: 'dash', ...extra });
export const makeArrow = (points, extra = {}) => ({ type: 'arrow', points, curve: false, style: 'solid', color: '#222222', text: '', certainty: 'none', ...extra });
export const makeDim = (points, extra = {}) => ({ type: 'dim', points, text: '', ...extra });
export const makeText = (x, y, text, extra = {}) => ({ type: 'text', x, y, text, size: 50, box: true, leader: null, ...extra });
export const makeLegend = (x, y, extra = {}) => ({ type: 'legend', x, y, size: 46, cols: 1, ...extra });

export const isIdentified = (o) => o.type === 'part' && !!PARTS[o.kind].identified;
export const isGround = (o) => o.type === 'road' || o.type === 'line' || (o.type === 'part' && !!PARTS[o.kind].ground);
export const isPath = (o) => 'points' in o;

export function usedLabels(doc) {
  return [...new Set(doc.objects.filter((o) => isIdentified(o) && o.label).map((o) => o.label))].sort((a, b) => a.localeCompare(b, 'ja'));
}
export function nextLabel(doc) {
  const used = usedLabels(doc);
  return [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].find((c) => !used.includes(c)) ?? '';
}
export const nameOf = (doc, label) => doc.names.find((n) => n.label === label)?.text ?? '';

// ---- 作業ファイル ----

export const serialize = (doc) => JSON.stringify({ format: FORMAT, version: VERSION, doc });

const LIMIT = { objects: 2000, points: 200, coord: 20000 };
// XMLに使えない制御文字は、SVG出力が壊れるので取り除く
const cleanText = (s) => s.replace(/\r\n?/g, '\n').replace(/[^\t\n\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '');
const str = (v, max, def = '') => (typeof v === 'string' ? cleanText(v).slice(0, max) : def);
const line = (v, max, def) => str(v, max, def).replace(/[\n\t]/g, ' ');
const num = (v, min, max, def) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def);
const pick = (v, table, def) => (typeof v === 'string' && Object.hasOwn(table, v) ? v : def);
const color = (v, def) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : def);
const coord = (v) => num(v, -LIMIT.coord, LIMIT.coord, 0);
const isPoint = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const angle = (v) => ((num(v, -36000, 36000, 0) % 360) + 360) % 360;

function sanitizeObject(o) {
  if (!o || typeof o !== 'object') return null;
  if (o.type === 'part') {
    if (typeof o.kind !== 'string' || !Object.hasOwn(PARTS, o.kind)) return null;
    const d = makePart(o.kind, 0, 0);
    return {
      type: 'part', kind: o.kind, x: coord(o.x), y: coord(o.y), w: num(o.w, 10, 6000, d.w), h: num(o.h, 10, 6000, d.h), rot: angle(o.rot),
      label: line(o.label, 40), color: color(o.color, d.color), phase: pick(o.phase, PHASES, 'none'), certainty: pick(o.certainty, CERTAINTY, 'none'),
      caption: line(o.caption, 60), capPos: pick(o.capPos, CAP_POS, 'auto'), arrow: pick(o.arrow, PART_ARROWS, 'none'),
      arrowLen: num(o.arrowLen, 50, 3000, d.arrowLen), state: pick(o.state, SIGNAL_STATES, 'none'), count: Math.round(num(o.count, 1, 40, d.count)),
    };
  }
  if (['road', 'line', 'arrow', 'dim'].includes(o.type)) {
    if (!Array.isArray(o.points) || o.points.length < 2 || o.points.length > LIMIT.points || !o.points.every(isPoint)) return null;
    const points = o.points.slice(0, o.type === 'dim' ? 2 : undefined).map(([x, y]) => [coord(x), coord(y)]);
    const curve = o.curve === true;
    if (o.type === 'road') return makeRoad(points, { curve, width: num(o.width, 40, 2000, 320), sidewalk: num(o.sidewalk, 0, 500, 0), center: pick(o.center, CENTER_STYLES, 'none') });
    if (o.type === 'line') return makeLine(points, { curve, style: pick(o.style, LINE_STYLES, 'solid') });
    if (o.type === 'arrow') return makeArrow(points, { curve, style: pick(o.style, ARROW_STYLES, 'solid'), color: color(o.color, '#222222'), text: line(o.text, 60), certainty: pick(o.certainty, CERTAINTY, 'none') });
    return makeDim(points, { text: line(o.text, 60) });
  }
  if (o.type === 'text') return makeText(coord(o.x), coord(o.y), str(o.text, 1000), { size: num(o.size, 20, 300, 50), box: o.box !== false, leader: isPoint(o.leader) ? o.leader.map(coord) : null });
  if (o.type === 'legend') return makeLegend(coord(o.x), coord(o.y), { size: num(o.size, 20, 150, 46), cols: Math.round(num(o.cols, 1, 4, 1)) });
  return null;
}

function sanitizeBackground(b) {
  if (!b || typeof b !== 'object') return null;
  // 埋め込みの PNG / JPEG だけを受け付ける（外部URL・SVG・HTMLは不可）
  if (typeof b.src !== 'string' || !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(b.src)) return null;
  return {
    src: b.src, x: coord(b.x), y: coord(b.y), w: num(b.w, 20, 20000, 1000), h: num(b.h, 20, 20000, 1000), rot: angle(b.rot),
    opacity: num(b.opacity, 0.05, 1, 1), locked: b.locked !== false,
  };
}

// 作業ファイルの文字列 → { doc, skipped }。読めないときは例外を投げる
export function parseFile(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { throw new Error('作業ファイルとして読めません（JSONの形式ではありません）。'); }
  if (raw?.format !== FORMAT || !raw.doc || typeof raw.doc !== 'object') throw new Error('このツールの作業ファイルではありません。');
  if (raw.version !== VERSION) throw new Error(`対応していない版の作業ファイルです（版: ${line(String(raw.version), 10)}）。`);
  const d = raw.doc;
  const base = newDoc();
  if (!Array.isArray(d.objects)) throw new Error('作業ファイルに部品の一覧がありません。');
  if (d.objects.length > LIMIT.objects) throw new Error(`部品が多すぎます（上限 ${LIMIT.objects} 個）。`);
  const background = sanitizeBackground(d.background);
  const objects = d.objects.map(sanitizeObject).filter(Boolean);
  objects.forEach((o, i) => { o.id = i + 1; });
  const doc = {
    orientation: pick(d.orientation, PAGES, base.orientation), margin: num(d.margin, 5, 30, base.margin),
    title: line(d.title, 60), footnote: line(d.footnote, 100), border: d.border !== false,
    // 背景を読めずに除いたときは、それに合わせた縮尺も使わない
    scale: d.background && !background ? null : num(d.scale, 0.1, 5000, null),
    names: (Array.isArray(d.names) ? d.names : []).slice(0, 100).filter((n) => n && typeof n === 'object').map((n) => ({ label: line(n.label, 40), text: line(n.text, 40) })),
    background, objects,
  };
  return { doc, skipped: d.objects.length - objects.length + (d.background && !background ? 1 : 0) };
}
