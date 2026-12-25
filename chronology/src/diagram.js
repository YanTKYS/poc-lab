// 対応経過図の配置。列（スイムレーン）と時間の2方向で計算し、縦向き・横向きに置き換える。
// 出力は図形の一覧を持つページで、画面・印刷・PNG・SVG・PPTX が同じものを使う（単位は 1/96 インチ）。
import { display, label } from './model.js';
import { AXIS_NAME } from './query.js';
import { OUT_OF_SCOPE } from './report.js';
import { clip, head, LINE, textWidth, wrap } from './text.js';
import { formatClock, formatDate, formatSpan, formatTime, minutes, shortDate } from './time.js';

export const PAPERS = { 'A4-portrait': [794, 1123], 'A4-landscape': [1123, 794], 'A3-portrait': [1123, 1587], 'A3-landscape': [1587, 1123] };
const COLORS = ['#1f6fb2', '#c2571a', '#2e7d4f', '#7a4fb0', '#a8323e', '#00727a', '#8a6d00', '#5b6470'];
const INK = '#1b1f24';
const MUTED = '#4a5360';
const GAP = 7; // 札と札の間
const GUTTER = 18; // 列と列の間（関連線の通り道）
const GAP_LIMIT = 180; // これより長い空白（分）は、実時間比例でも縮める
const GAP_SIZE = 46;

export const caseColor = (project, id) => COLORS[Math.max(0, project.cases.findIndex((c) => c.id === id)) % COLORS.length];

/** 1件の記録の札に書く文 */
function cardParas(project, e, view, linkText) {
  const { rec: r } = e;
  const { text, size } = view.diagram;
  const small = Math.max(8, size - 1);
  const paras = [];
  const v = r[view.axis];
  const flags = [r.importance === 'high' && `【${project.settings.importance.high}】`, r.verify === 'no' && `【${project.settings.verify.no}】`, e.cancelled && '【取消】', e.corrected && '【訂正あり】'].filter(Boolean).join('');
  paras.push({ text: `${v.t ? formatClock(v) : '時刻不明'} ${e.id}${flags}`, size: small, bold: true, color: r.importance === 'high' ? '#a01c1c' : MUTED });
  if (!v.d || !v.t) paras.push({ text: v.x ? `原文：${v.x}` : `${AXIS_NAME[view.axis]}日時が不明`, size: small, color: MUTED });
  const strike = e.cancelled;
  let cut = false;
  if (r.title) paras.push({ text: r.title, size, bold: true, color: INK, strike });
  const long = [r.body, r.action && `${label(project, 'action')}：${r.action}`].filter(Boolean);
  if (text === 'full') for (const t of long) paras.push({ text: t, size, color: INK, strike });
  else if (long.length) {
    if (text === 'title' && r.title) cut = true;
    else {
      const h = head(long.join('　').replace(/\n+/g, ' '), text === 'title' ? 40 : Number(text));
      cut = h.cut;
      paras.push({ text: h.text, size, color: INK, strike });
    }
  }
  if (view.before) {
    for (const rev of e.revs) {
      const items = Object.entries(rev.changes).map(([k, c]) => `${label(project, k)}「${display(project, k, c.from) || '（空欄）'}」`);
      const t = rev.type === 'cancel' ? `取消 ${rev.id}${rev.reason ? `：${rev.reason}` : ''}` : `訂正前 ${rev.id}：${items.join('、')}`;
      const h = text === 'full' ? { text: t, cut: false } : head(t, 60);
      cut ||= h.cut;
      paras.push({ text: h.text, size: small, color: '#7a3b00' });
    }
  }
  const foot = [
    view.diagram.lane !== 'source' && (r.source || r.to) && `${r.source || '－'}→${r.to || '－'}`,
    view.diagram.lane !== 'dept' && r.dept,
    view.diagram.lane !== 'caseId' && r.caseId && display(project, 'caseId', r.caseId),
    view.diagram.lane !== 'status' && r.status && `［${r.status}］`,
  ].filter(Boolean).join('　');
  if (foot) paras.push({ text: foot, size: small, color: MUTED });
  if (linkText) paras.push({ text: linkText, size: small, color: MUTED });
  return { paras, cut };
}
// row: 元の文の何行目か。PPTX で、折り返しと元の改行を区別するために持つ
const layLines = (paras, w) => paras.flatMap((p, i) => p.text.split('\n').flatMap((t, row) => wrap(t, p.size, w).map((text) => ({ ...p, text, p: i, row }))));
const linesHeight = (lines) => lines.reduce((a, l) => a + l.size * LINE, 0);
const PAD = 6;

/** 札を、時間方向の長さ main を持つ部品にする。1ページに入らない長文は分ける。 */
function makeItems(card, lane, thick, limit, vertical) {
  const pieces = [];
  let main;
  let lines;
  if (vertical) {
    lines = layLines(card.paras, thick - PAD * 2 - 4);
    main = linesHeight(lines) + PAD * 2;
    if (main <= limit) pieces.push({ lines, main });
    else {
      let part = [];
      for (const l of lines) {
        if (part.length && linesHeight([...part, l]) + PAD * 2 > limit) { pieces.push({ lines: part, main: linesHeight(part) + PAD * 2 }); part = []; }
        part.push(l);
      }
      if (part.length) pieces.push({ lines: part, main: linesHeight(part) + PAD * 2 });
    }
  } else {
    const room = thick - PAD * 2;
    for (main = 130; ; main = Math.min(main + 24, limit)) {
      lines = layLines(card.paras, main - PAD * 2 - 4);
      if (linesHeight(lines) <= room || main >= limit) break;
    }
    let part = [];
    for (const l of lines) {
      if (part.length && linesHeight([...part, l]) > room) { pieces.push({ lines: part, main }); part = []; }
      part.push(l);
    }
    if (part.length) pieces.push({ lines: part, main });
  }
  return pieces.map((q, i) => ({ ...q, lane, card, part: pieces.length > 1 ? [i + 1, pieces.length] : null }));
}

/**
 * 図を作る。page が null なら画面用（1枚の長い図、幅は width）。
 * 戻り値 { pages: [{ w, h, objects, ids }], lanes, cut: 本文を省いた記録の一覧 }
 */
export function layoutDiagram(project, view, sel, { page = null, width = 1000, title = '', lines = [] } = {}) {
  const opt = view.diagram;
  const vertical = opt.orient === 'v';
  const real = opt.scale === 'real';
  const { size } = opt;
  const k = size / 11;
  const { rows } = sel; // 新しい順のときは、時間の流れが逆になる
  const laneOf = (e) => display(project, opt.lane, e.rec[opt.lane]) || '';
  const lanes = laneNames(project, view, sel);
  const links = opt.links ? project.links : [];
  const shown = new Set(rows.map((e) => e.id));
  const linkText = (id) => links.filter((l) => l.from === id || l.to === id).map((l) => (l.from === id ? `→${l.to}` : `←${l.from}`) + (!shown.has(l.from === id ? l.to : l.from) ? OUT_OF_SCOPE : l.label ? `（${l.label}）` : '')).join(' ');
  const cut = [];
  const cards = rows.map((e) => {
    const t = linkText(e.id);
    const c = cardParas(project, e, view, t && `関連：${t}`);
    if (c.cut) cut.push(e);
    return { e, ...c, lane: Math.max(0, lanes.indexOf(laneOf(e))) };
  });

  // ---- 大きさ ----
  const M = page ? 34 : 6;
  const [W, H] = page ? PAPERS[page] : [width, 0];
  const headLines = page ? lines.flatMap((l) => wrap(l, 10, W - M * 2)) : [];
  const titleLines = page ? wrap(title, 16, W - M * 2 - 90) : [];
  const legend = ['太い枠＝重要', '破線の枠＝未確認', '灰色で取り消し線＝取消', ...(links.length ? ['矢印＝利用者が指定した関連'] : []), ...(real ? ['時間の間隔は比例（長い空白は縮めて表示）。●＝その時刻の位置'] : ['間隔は等間隔（時間の長さを表さない）']), ...(cut.length ? [`本文を省略した札 ${cut.length}件`] : [])].join('　');
  const legendLines = page ? wrap(legend, 9, W - M * 2) : [];
  const top = page ? M + titleLines.length * 16 * LINE + (headLines.length * 10 + legendLines.length * 9) * LINE + 8 : M;
  const axis = vertical ? Math.round(72 * k) : Math.round(98 * k); // 縦：時刻の列の幅、横：列見出しの幅
  const band = vertical ? Math.round(28 * k) : Math.round(42 * k); // 縦：列見出しの高さ、横：時刻の行の高さ
  const minLane = vertical ? 158 * k : (opt.text === 'full' ? 130 : 96) * k;
  const crossRoom = vertical ? W - M * 2 - axis : (page ? H - top - M - band : lanes.length * Math.max(minLane, 150 * k));
  const perPage = page ? Math.max(1, Math.floor(crossRoom / minLane)) : lanes.length || 1;
  const groups = [];
  const nGroups = Math.max(1, Math.ceil(lanes.length / perPage));
  for (let i = 0; i < nGroups; i++) groups.push([Math.floor((i * lanes.length) / nGroups), Math.floor(((i + 1) * lanes.length) / nGroups)]);
  const m0 = vertical ? top + band : M + axis; // 時間方向の始まり
  const c0 = vertical ? M + axis : top + band; // 列方向の始まり
  const mEnd = page ? (vertical ? H - M - 12 : W - M) : Infinity;
  const limit = page ? mEnd - m0 - GAP * 2 : (vertical ? Infinity : 620 * k);

  const pages = [];
  groups.forEach(([g0, g1], gi) => {
    const n = Math.max(1, g1 - g0);
    const laneSize = page ? crossRoom / n : Math.max(minLane, crossRoom / n);
    const thick = laneSize - GUTTER;
    // ---- 時刻ごとにまとめる ----
    const slots = [];
    for (const c of cards) {
      if (c.lane < g0 || c.lane >= g1) continue;
      const v = c.e.rec[view.axis];
      const at = minutes(v);
      const key = `${v.d}|${v.t}`;
      if (slots.at(-1)?.key !== key) slots.push({ key, v, at, items: [] });
      slots.at(-1).items.push(...makeItems(c, c.lane - g0, thick, limit, vertical));
    }
    if (real) { const un = slots.filter((s) => s.at === null); const ok = slots.filter((s) => s.at !== null); slots.splice(0, slots.length, ...ok, ...un); }

    let cur = null;
    const open = () => { cur = { placed: [], marks: [], gaps: [], ticks: [], days: [], edge: Array(n).fill(m0), g0, g1, gi, laneSize, thick, prev: null }; pages.push(cur); };
    const bottom = () => Math.max(m0, ...cur.edge);
    open();
    const put = (item, main) => { cur.placed.push({ ...item, at: main }); cur.edge[item.lane] = main + item.main + GAP; };
    const flow = (s, mark) => { // 1ページに入らないまとまりを、入るところまで置いて次のページへ続ける
      let left = s.items;
      for (;;) {
        const rest = [];
        const full = new Set();
        for (const it of left) {
          const at = Math.max(cur.edge[it.lane], mark());
          if (!full.has(it.lane) && at + it.main <= mEnd) put(it, at); else { full.add(it.lane); rest.push(it); }
        }
        if (!rest.length) return;
        if (rest.length === left.length && !cur.placed.length) { for (const it of rest) put(it, Math.max(cur.edge[it.lane], mark())); return; }
        left = rest;
        open();
        cur.marks.push({ v: s.v, at: m0 + GAP, cont: true });
        cur.days.push({ d: s.v.d, at: m0, first: true });
        cur.prev = { v: s.v, at: s.at, pos: m0 + GAP };
      }
    };
    const labelMain = vertical ? size * LINE * 2 + 6 : 0;
    const step = vertical ? labelMain : 74 * k;

    for (const s of slots) {
      const place = (fresh) => {
        const prev = fresh ? null : cur.prev;
        let start;
        if (real && s.at !== null && prev?.at != null) {
          const diff = Math.abs(s.at - prev.at);
          if (diff > GAP_LIMIT) {
            start = Math.max(prev.pos + GAP_SIZE, bottom() + GAP_SIZE - GAP);
            return { start, gap: { from: start - GAP_SIZE + 4, to: start - 6, min: diff } };
          }
          return { start: prev.pos + (diff * opt.pxPerHour) / 60 };
        }
        // 等間隔：札の始まりは必ず時刻順に後ろへずらす。別の列なら、前の札が終わるのを待たない
        if (!real && prev && prev.v.d === s.v.d) return { start: Math.max(prev.pos + step, ...s.items.map((it) => cur.edge[it.lane])) };
        start = bottom() + (cur.placed.length ? 0 : GAP);
        if (prev) start = Math.max(start, prev.pos + step) + 4;
        return { start };
      };
      const fits = (start) => {
        const edge = [...cur.edge];
        return start + (vertical ? labelMain : 60) <= mEnd && s.items.every((it) => { const at = Math.max(start, edge[it.lane]); edge[it.lane] = at + it.main + GAP; return at + it.main <= mEnd; });
      };
      let { start, gap } = place(false);
      if (!fits(start) && cur.placed.length) { open(); ({ start, gap } = place(true)); }
      const { prev } = cur;
      if (gap) cur.gaps.push(gap);
      if (!prev || prev.v.d !== s.v.d || (real && (prev.at === null) !== (s.at === null))) {
        // 実時間比例では、日付の境目を0時の位置に引く
        const zero = real && prev?.at != null && s.at !== null && !gap && !view.desc ? prev.pos + ((Math.floor(s.at / 1440) * 1440 - prev.at) * opt.pxPerHour) / 60 : null;
        cur.days.push({ d: s.v.d, at: start, line: zero ?? start - 4, first: !prev });
      }
      cur.marks.push({ v: s.v, at: start });
      if (real && prev?.at != null && s.at !== null && !gap) {
        const [a, b] = [Math.min(prev.at, s.at), Math.max(prev.at, s.at)];
        for (let h = Math.floor(a / 60) + 1; h * 60 < b; h++) cur.ticks.push({ hour: ((h % 24) + 24) % 24, at: prev.pos + (Math.abs(h * 60 - prev.at) * opt.pxPerHour) / 60 });
      }
      cur.prev = { v: s.v, at: s.at, pos: start };
      if (fits(start)) for (const it of s.items) { const at = Math.max(start, cur.edge[it.lane]); put({ ...it, mark: start }, at); } else { const here = cur; flow(s, () => (cur === here ? start : m0 + GAP)); }
    }
  });

  // ---- 図形にする ----
  const box = (cross, crossSize, main, mainSize) => (vertical ? { x: cross, y: main, w: crossSize, h: mainSize } : { x: main, y: cross, w: mainSize, h: crossSize });
  const pt = (cross, main) => (vertical ? [cross, main] : [main, cross]);
  const where = new Map(); // 記録 → 最初に置いた場所
  pages.forEach((p, i) => p.placed.forEach((q) => { if (!where.has(`${p.gi}|${q.card.e.id}`)) where.set(`${p.gi}|${q.card.e.id}`, { page: i, q }); }));
  const out = pages.map((p, pi) => {
    const o = [];
    const n = Math.max(1, p.g1 - p.g0);
    const end = page ? mEnd : Math.max(m0 + 40, ...p.edge) + 4;
    const crossEnd = c0 + n * p.laneSize;
    // 見出し
    if (page) {
      let y = M;
      o.push({ t: 'text', x: M, y, w: W - M * 2 - 90, h: titleLines.length * 16 * LINE, lines: titleLines, size: 16, bold: true, color: INK, name: '題名' });
      const part = pages.length > 1 ? `${pi + 1}／${pages.length}ページ` : '';
      if (part) o.push({ t: 'text', x: W - M - 90, y, w: 90, h: 14, lines: [part], size: 10, color: MUTED, align: 'right', name: 'ページ' });
      if (nGroups > 1) o.push({ t: 'text', x: W - M - 190, y: y + 14, w: 190, h: 14, lines: [`列 ${p.g0 + 1}〜${p.g1}（全${lanes.length}列）`], size: 10, color: MUTED, align: 'right', name: '列の範囲' });
      y += titleLines.length * 16 * LINE;
      o.push({ t: 'text', x: M, y, w: W - M * 2, h: headLines.length * 10 * LINE, lines: headLines, size: 10, color: INK, name: '条件' });
      y += headLines.length * 10 * LINE;
      o.push({ t: 'text', x: M, y, w: W - M * 2, h: legendLines.length * 9 * LINE, lines: legendLines, size: 9, color: MUTED, name: '凡例' });
    }
    // 列
    for (let i = 0; i < n; i++) {
      const c = c0 + i * p.laneSize;
      o.push({ t: 'rect', ...box(c, p.laneSize, m0, end - m0), fill: i % 2 ? '#ffffff' : '#f5f7fa', stroke: '#c6ccd4', sw: 0.8, name: '列' });
      const name = lanes.length ? lanes[p.g0 + i] || `（${label(project, opt.lane)}なし）` : '（記録なし）';
      const hb = vertical ? { x: c, y: top, w: p.laneSize, h: band } : { x: M, y: c, w: axis, h: p.laneSize };
      const hl = vertical ? [clip(name, size, hb.w - 8)] : wrap(name, size, hb.w - 10).slice(0, Math.max(1, Math.floor((hb.h - 6) / (size * LINE))));
      o.push({ t: 'card', ...hb, fill: '#26384d', stroke: '#26384d', sw: 0.8, paras: [{ lines: hl, size, bold: true, color: '#ffffff', align: 'center' }], middle: true, pad: 4, name: `列見出し ${name}`, title: name });
    }
    const corner = vertical ? { x: M, y: top, w: axis, h: band } : { x: M, y: top, w: axis, h: band };
    o.push({ t: 'card', ...corner, fill: '#e6eaf0', stroke: '#c6ccd4', sw: 0.8, paras: [{ lines: [`${AXIS_NAME[view.axis]}日時`], size: Math.max(9, size - 1), bold: true, color: INK, align: 'center' }], middle: true, pad: 4, name: '基準' });
    const axisBox = vertical ? { x: M, y: m0, w: axis, h: end - m0 } : { x: m0, y: top, w: end - m0, h: band };
    o.push({ t: 'rect', ...axisBox, fill: '#ffffff', stroke: '#c6ccd4', sw: 0.8, name: '時間軸' });
    const line = (main, extra, from = vertical ? M : top) => { const [a, b] = [pt(from, main), pt(crossEnd, main)]; o.push({ t: 'path', pts: [a, b], ...extra }); };
    // 実時間の目盛りと、縮めた空白
    for (const t of p.ticks) {
      line(t.at, { color: '#d5dae1', sw: 0.8, name: '目盛り' });
      const b = vertical ? { x: M + 2, y: t.at - 11, w: axis - 6, h: 12, align: 'right' } : { x: t.at + 2, y: top + band - 13, w: 40, h: 12 };
      if (!p.marks.some((m) => Math.abs(m.at - t.at) < (vertical ? 13 : 34))) o.push({ t: 'text', ...b, lines: [`${t.hour}:00`], size: 8, color: '#77808c', name: '目盛り' });
    }
    for (const g of p.gaps) {
      const text = `${formatSpan(g.min)} 記録なし（縮めて表示）`;
      if (vertical) o.push({ t: 'card', x: M + 1, y: g.from, w: crossEnd - M - 2, h: g.to - g.from, fill: '#eceff3', stroke: '#8d96a3', sw: 0.8, dash: true, paras: [{ lines: [`〜 ${text} 〜`], size, color: MUTED, align: 'center' }], middle: true, pad: 2, name: '縮めた空白' });
      else {
        const s = 9;
        o.push({ t: 'card', x: g.from, y: top + 1, w: g.to - g.from, h: crossEnd - top - 2, fill: '#eceff3', stroke: '#8d96a3', sw: 0.8, dash: true, paras: [{ lines: wrap(text, s, g.to - g.from - 4), size: s, color: MUTED, align: 'center' }], middle: true, pad: 2, name: '縮めた空白' });
      }
    }
    // 日付の境目
    for (const d of p.days) if (!d.first) line(d.line, { color: '#26384d', sw: 2, name: '日付の境目' }, c0);
    let lastLabel = -Infinity;
    for (const m of p.marks) {
      const day = p.days.find((d) => Math.abs(d.at - m.at) < 0.01 || (m.cont && d.at === m0));
      const clock = m.v.t ? formatClock(m.v) : '時刻不明';
      const dl = day ? (m.v.d ? `${shortDate(m.v.d)}（${formatDate(m.v.d).at(-2)}）` : '日付不明') : '';
      const need = vertical ? size * LINE * (dl ? 2 : 1) : Math.max(textWidth(clock, size), textWidth(dl, size)) + 6;
      if (real && !dl && m.at < lastLabel) continue; // 時刻が詰まるときは札の中の時刻で読む
      lastLabel = m.at + need;
      if (vertical) {
        const ls = [...(dl ? [dl] : []), clock + (m.cont ? ' 続き' : '')];
        o.push({ t: 'text', x: M + 3, y: m.at + (dl ? 0 : PAD - 2), w: axis - 6, h: ls.length * size * LINE, lines: ls, size, bold: true, color: dl ? '#0b4a8f' : INK, name: '時刻' });
      } else {
        if (dl) o.push({ t: 'text', x: m.at, y: top + 2, w: need, h: size * LINE, lines: [dl], size, bold: true, color: '#0b4a8f', name: '日付' });
        o.push({ t: 'text', x: m.at, y: top + 2 + size * LINE, w: need, h: size * LINE, lines: [clock + (m.cont ? ' 続き' : '')], size, bold: true, color: INK, name: '時刻' });
      }
    }
    // 札
    const boxes = new Map();
    const cardObjects = [];
    for (const q of p.placed) {
      const { e } = q.card;
      const r = e.rec;
      const cross = c0 + q.lane * p.laneSize + GUTTER / 2;
      const b = box(cross, p.thick, q.at, q.main);
      if (!boxes.has(e.id)) boxes.set(e.id, { q, b, cross });
      if (real && q.mark !== undefined && minutes(r[view.axis]) !== null && (!q.part || q.part[0] === 1)) {
        const c = cross - 5;
        if (q.at - q.mark > 1) o.push({ t: 'path', pts: [pt(c, q.mark), pt(c, q.at + 6), pt(cross, q.at + 6)], color: '#6b7683', sw: 0.8, name: '時刻の位置' });
        const [x, y] = pt(c, q.mark);
        o.push({ t: 'dot', x: x - 2.5, y: y - 2.5, w: 5, h: 5, fill: '#26384d', name: '時刻の位置' });
      }
      const paras = [];
      for (const l of q.lines) {
        const last = paras.at(-1);
        if (last?.p !== l.p) paras.push({ ...l, lines: [l.text], src: [l.text], align: 'left' });
        else {
          last.lines.push(l.text);
          if (last.row === l.row) last.src[last.src.length - 1] += l.text; else last.src.push(l.text);
          last.row = l.row;
        }
      }
      cardObjects.push({
        t: 'card', ...b, id: e.id, pad: PAD, stripe: r.caseId ? caseColor(project, r.caseId) : null,
        fill: e.cancelled ? '#e9ebee' : r.importance === 'high' ? '#fff3f1' : '#ffffff',
        stroke: e.cancelled ? '#8d96a3' : r.importance === 'high' ? '#b3261e' : '#44505e', sw: r.importance === 'high' ? 2.4 : 1, dash: r.verify === 'no',
        paras, name: `${e.id}${q.part ? `（${q.part.join('／')}）` : ''}`, more: q.part && `${q.part.join('／')}`,
        title: `${formatTime(r[view.axis])} ${e.id} ${r.title || r.body.slice(0, 40)}`,
      });
    }
    // 関連線：列の間と、時刻の行の間を通す
    const track = new Map();
    const lane = (g) => { const i = track.get(g) ?? 0; track.set(g, i + 1); return ((i % 4) - 1.5) * 3; };
    for (const l of links) {
      const [a, b] = [boxes.get(l.from), boxes.get(l.to)];
      if (!a || !b) continue;
      const mid = (q) => q.at + Math.min(q.main / 2, 16);
      const right = (z) => c0 + (z.q.lane + 1) * p.laneSize;
      const leftOf = (z) => c0 + z.q.lane * p.laneSize;
      const [ma, mb] = [mid(a.q), mid(b.q) + 5];
      let route;
      if (a.q.lane === b.q.lane || a.q.lane === b.q.lane + 1) {
        const near = a.q.lane === b.q.lane;
        const c = (near ? right(a) : leftOf(a)) + lane(near ? a.q.lane + 1 : a.q.lane);
        route = [[near ? a.cross + p.thick : a.cross, ma], [c, ma], [c, mb], [b.cross + p.thick, mb]];
      } else if (b.q.lane === a.q.lane + 1) {
        const c = right(a) + lane(a.q.lane + 1);
        route = [[a.cross + p.thick, ma], [c, ma], [c, mb], [b.cross, mb]];
      } else {
        const fwd = b.q.lane > a.q.lane;
        const c1 = (fwd ? right(a) : leftOf(a)) + lane(fwd ? a.q.lane + 1 : a.q.lane);
        const c2 = (fwd ? leftOf(b) : right(b)) + lane(fwd ? b.q.lane : b.q.lane + 1);
        const via = (b.q.mark ?? b.q.at) - GAP / 2;
        route = [[fwd ? a.cross + p.thick : a.cross, ma], [c1, ma], [c1, via], [c2, via], [c2, mb], [fwd ? b.cross : b.cross + p.thick, mb]];
      }
      o.push({ t: 'path', pts: route.map(([c, m]) => pt(c, m)), color: '#5a2ca0', sw: 1.5, arrow: true, name: `関連 ${l.from}→${l.to}${l.label ? `（${l.label}）` : ''}` });
    }
    o.push(...cardObjects);
    const w = page ? W : (vertical ? crossEnd + M : end + M);
    const h = page ? H : (vertical ? end + M : crossEnd + M);
    return { w, h, objects: o, ids: p.placed.map((q) => q.card.e.id), axisY: vertical ? top + band : 0 };
  });
  if (page && cut.length && opt.appendix) out.push(...appendix(project, view, cut, { W, H, M, title, first: out.length }));
  return { pages: out, lanes, cut };
}

/** 列の名前。設定した順、選択肢の順、出てきた順に並べ、未入力は最後にする。 */
export function laneNames(project, view, sel) {
  const { lane, order } = view.diagram;
  const names = [...new Set(sel.rows.map((e) => display(project, lane, e.rec[lane]) || ''))];
  const known = lane === 'caseId' ? project.cases.map((c) => `${c.id} ${c.name}`) : project.settings.options[lane] ?? [];
  const rank = (n) => { if (order.includes(n)) return order.indexOf(n); if (n === '') return 1e6; return known.includes(n) ? 1000 + known.indexOf(n) : 5000; };
  return names.map((n, i) => ({ n, i })).sort((a, b) => rank(a.n) - rank(b.n) || a.i - b.i).map((x) => x.n);
}

/** 図で本文を省いた記録の全文 */
function appendix(project, view, list, { W, H, M, title }) {
  const pages = [];
  const size = 11;
  let y = 0;
  const open = () => {
    const ls = wrap(`${title}　図で省略した本文（全文）`, 14, W - M * 2);
    pages.push({ w: W, h: H, ids: [], appendix: true, objects: [{ t: 'text', x: M, y: M, w: W - M * 2, h: ls.length * 14 * LINE, lines: ls, size: 14, bold: true, color: INK, name: '題名' }] });
    y = M + ls.length * 14 * LINE + 6;
  };
  open();
  for (const e of list) {
    const r = e.rec;
    const paras = [`${formatTime(r[view.axis]) || '日時不明'}　${e.id}${e.cancelled ? '【取消】' : ''}　${r.title}`, r.body, r.action && `${label(project, 'action')}：${r.action}`,
      ...(view.before ? e.revs.map((v) => `${v.id}${v.type === 'cancel' ? ' 取消' : ' 訂正前'}：${Object.entries(v.changes).map(([key, c]) => `${label(project, key)}「${display(project, key, c.from)}」`).join('、')}${v.reason ? `　理由：${v.reason}` : ''}`) : [])].filter(Boolean);
    const ls = paras.flatMap((t, i) => wrap(t, size, W - M * 2 - 12).map((text) => ({ text, bold: i === 0 })));
    if (y + Math.min(ls.length, 3) * size * LINE > H - M) open();
    pages.at(-1).ids.push(e.id);
    for (const l of ls) {
      if (y + size * LINE > H - M) open();
      o(l, y);
      y += size * LINE;
    }
    y += 6;
  }
  function o(l, at) {
    const { objects } = pages.at(-1);
    const last = objects.at(-1);
    if (last.name === '全文' && last.bold === l.bold && Math.abs(last.y + last.h - at) < 0.01) { last.lines.push(l.text); last.h += size * LINE; } else objects.push({ t: 'text', x: M + (l.bold ? 0 : 12), y: at, w: W - M * 2 - 12, h: size * LINE, lines: [l.text], size, bold: l.bold, color: INK, name: '全文' });
  }
  return pages;
}
