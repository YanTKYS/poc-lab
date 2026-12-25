// 画面の組み立て：部品の一覧、設定欄、ファイルの読み書き、出力
import { Editor } from './editor.js';
import { loadBackground } from './background.js';
import { buildPng, buildSvg, graySrc, smallestTextMm, svgText } from './export.js';
import {
  ARROW_STYLES, CAP_POS, CENTER_STYLES, CERTAINTY, COLORS, INK, LINE_STYLES, PAGES, PART_ARROWS, PHASES, SIGNAL_STATES,
  frameRect, isIdentified, makeLegend, makePart, makeText, nameOf, nextLabel, pageSize, parseFile, serialize, usedLabels,
} from './model.js';
import { PARTS } from './parts.js';
import { blankDims, outside, renderObjects, renderPage } from './render.js';
import { arrowLine, dist, el, label as svgLabel } from './svg.js';
import { SAMPLES, TEMPLATES } from './templates.js';

const $ = (id) => document.getElementById(id);
const h = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children.filter((c) => c !== null && c !== undefined));
  return e;
};
const ed = new Editor($('canvas'), TEMPLATES.blank.build('landscape'));

function status(text, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', error);
}
// 失敗を画面で知らせる
const guard = (fn) => async (...a) => {
  try { await fn(...a); } catch (e) {
    console.warn(e);
    status(e instanceof Error && /[ぁ-ん]/.test(e.message) ? e.message : '処理できませんでした。ファイルが壊れているか、大きすぎる可能性があります。', true);
  }
};

// ---- 部品の一覧 ----

const icon = (w, hh, ...c) => el('svg', { viewBox: `${-w / 2} ${-hh / 2} ${w} ${hh}`, 'aria-hidden': 'true' }, ...c);
const same = (x) => x;
function partIcon(kind) {
  const o = makePart(kind, 0, 0, { rot: isIdentified({ type: 'part', kind }) && kind !== 'pedestrian' ? 90 : 0 });
  if (kind === 'stalls') Object.assign(o, { count: 4, w: 400 });
  const [w, hh] = o.rot ? [o.h, o.w] : [o.w, o.h];
  return icon(w * 1.15, hh * 1.25, el('g', { transform: `rotate(${o.rot})` }, ...PARTS[kind].draw(o, same)));
}
const roadIcon = () => icon(100, 70, el('path', { d: 'M-50 0H50', stroke: '#222222', 'stroke-width': 46 }), el('path', { d: 'M-50 0H50', stroke: '#ececec', 'stroke-width': 40 }), el('path', { d: 'M-46 0H50', stroke: '#555555', 'stroke-width': 4, 'stroke-dasharray': '14 9' }));
const tools = [
  ['road', '道路', roadIcon()],
  ['line', '区画線・停止線', icon(100, 70, el('path', { d: 'M-45 0H45', stroke: '#222222', 'stroke-width': 7, 'stroke-dasharray': '20 12' }))],
  ['arrow', '矢印', icon(100, 70, ...arrowLine([[-42, 14], [40, -14]], { stroke: '#222222', width: 7, size: 28 }))],
  ['dim', '寸法・距離', icon(100, 70, el('path', { d: 'M-42 -16V16M42 -16V16M-42 0H42', stroke: '#222222', 'stroke-width': 5, fill: 'none' }), svgLabel('m', 0, -18, 26))],
];
const stamps = {
  text: ['注記', () => icon(100, 70, el('rect', { x: -40, y: -26, width: 80, height: 40, fill: '#ffffff', stroke: '#222222', 'stroke-width': 4 }), svgLabel('注記', 0, -6, 28)), (x, y) => makeText(x, y, '注記')],
  legend: ['凡例', () => icon(100, 70, el('rect', { x: -38, y: -30, width: 76, height: 60, fill: '#ffffff', stroke: '#222222', 'stroke-width': 4 }), el('path', { d: 'M-28 -14h14M-28 0h14M-28 14h14M-6 -14h34M-6 0h34M-6 14h34', stroke: '#222222', 'stroke-width': 5 })), (x, y) => makeLegend(x, y)],
};

function place(make, at) {
  let [x, y] = at ?? ed.visibleCenter();
  if (!at) while (ed.doc.objects.some((o) => 'x' in o && o.x === x && o.y === y)) { x += 50; y += 50; }
  const [o] = ed.add([make(x, y)]);
  status(`「${o.type === 'part' ? PARTS[o.kind].name : { text: '注記', legend: '凡例' }[o.type]}」を置きました。ドラッグで移動、青い丸で回転します。`);
  ed.svg.focus({ preventScroll: true });
}
const partMaker = (kind) => (x, y) => makePart(kind, x, y, PARTS[kind].identified ? { label: nextLabel(ed.doc), color: { A: '#bcd7f5', B: '#f6b26b' }[nextLabel(ed.doc)] ?? '#ffffff' } : {});

// クリックで表示中の中央に、ドラッグでその位置に置く
function stampButton(name, svg, make) {
  const b = h('button', { type: 'button', title: `${name}（クリックで中央に、ドラッグで好きな位置に置く）` }, svg, name);
  let from = null;
  let ghost = null;
  let skip = false;
  const stop = () => { ghost?.remove(); from = ghost = null; };
  b.addEventListener('pointerdown', (e) => { if (e.button === 0) { from = [e.clientX, e.clientY]; skip = false; b.setPointerCapture(e.pointerId); } });
  b.addEventListener('pointermove', (e) => {
    if (!from || (!ghost && dist(from, [e.clientX, e.clientY]) < 6)) return;
    if (!ghost) { ghost = svg.cloneNode(true); ghost.setAttribute('class', 'ghost'); document.body.append(ghost); }
    ghost.style.left = `${e.clientX}px`;
    ghost.style.top = `${e.clientY}px`;
  });
  b.addEventListener('pointerup', (e) => {
    if (ghost) {
      skip = true;
      const r = $('canvas').getBoundingClientRect();
      if (e.clientX > r.left && e.clientX < r.right && e.clientY > r.top && e.clientY < r.bottom) place(make, ed.point(e).map((v) => ed.grid(v)));
    }
    stop();
  });
  b.addEventListener('pointercancel', stop);
  b.addEventListener('click', () => { if (!skip) place(make); skip = false; });
  return b;
}
function buildPalette() {
  const group = (title, ...buttons) => $('palette').append(h('h3', { textContent: title }), h('div', { className: 'parts' }, ...buttons));
  const parts = (g) => Object.entries(PARTS).filter(([, p]) => p.group === g).map(([k, p]) => stampButton(p.name, partIcon(k), partMaker(k)));
  const tool = ([k, name, svg]) => {
    const b = h('button', { type: 'button', title: `${name}（図の上をドラッグして描く）` }, svg, name);
    b.dataset.tool = k;
    b.addEventListener('click', () => ed.setTool(ed.tool === k ? null : k));
    return b;
  };
  const stamp = (k) => stampButton(stamps[k][0], stamps[k][1](), stamps[k][2]);
  group('車両・人', ...parts('車両・人'));
  group('矢印・注記', tool(tools[2]), stamp('text'), tool(tools[3]), stamp('legend'));
  group('記号', ...parts('記号'));
  group('標識・設備', ...parts('標識・設備'));
  group('道路', tool(tools[0]), tool(tools[1]), ...parts('道路'));
}

// ---- 設定欄 ----

const field = (name, input) => h('label', { className: 'field' }, name, input);
function choice(name, table, value, on) {
  const s = h('select', {}, ...Object.entries(table).map(([v, t]) => h('option', { value: v, textContent: t })));
  s.value = value;
  s.addEventListener('change', () => on(s.value));
  return field(name, s);
}
function text(name, value, on, props = {}) {
  const i = h('input', { type: 'text', value, autocomplete: 'off', ...props });
  i.addEventListener('input', () => on(i.value));
  return field(name, i);
}
function number(name, value, min, max, on, step = 1) {
  const i = h('input', { type: 'number', value: Math.round(value * 100) / 100, min, max, step });
  i.addEventListener('input', () => { if (i.value !== '' && i.validity.valid) on(Number(i.value)); });
  // 範囲外や空欄のまま離れたら、反映されている値に戻す
  i.addEventListener('change', () => { if (i.value === '' || !i.validity.valid) { status(`${name}は ${min}〜${max} で入れてください。`, true); panel(); } });
  return field(name, i);
}
function check(name, value, on) {
  const i = h('input', { type: 'checkbox', checked: value });
  i.addEventListener('change', () => on(i.checked));
  return h('label', { className: 'check' }, i, ` ${name}`);
}
const button = (name, on, props = {}) => {
  const b = h('button', { type: 'button', textContent: name, ...props });
  b.addEventListener('click', on);
  return b;
};
const bar = (...b) => h('div', { className: 'bar' }, ...b);
function swatches(name, list, value, on) {
  const box = h('span', { className: 'swatches' });
  for (const [hex, t] of list) {
    const b = button('', () => { on(hex); for (const x of box.children) x.classList.toggle('on', x === b); }, { title: t, ariaLabel: `${name}：${t}`, className: hex === value ? 'on' : '' });
    b.style.background = hex;
    box.append(b);
  }
  return h('div', { className: 'bar' }, `${name} `, box);
}

// 同じ車両を、進行方向の手前（事故前）または先（事故後）に写す
function addPhase(o, phase) {
  const a = ((o.rot - 90) * Math.PI) / 180;
  const d = (phase === 'after' ? 1 : -1) * o.h * 1.4;
  const copy = { ...o, phase, x: ed.grid(o.x + Math.cos(a) * d), y: ed.grid(o.y + Math.sin(a) * d) };
  ed.add([copy]);
  status(`${o.label ? `${o.label}の` : ''}「${PHASES[phase]}」を仮の位置に置きました。確認した位置へ動かしてください。`);
}

function objectPanel(o) {
  const set = (key, rebuild) => (v) => { ed.change(() => { o[key] = v; }, `${o.id}:${key}`); if (rebuild) panel(); };
  const mm = (key) => (v) => set(key)(v * 10);
  const curve = () => (o.points.length > 2 ? check('なめらかな曲線にする', o.curve, set('curve')) : h('p', { className: 'note', textContent: '線の途中の小さな丸を引くと、曲がり角を増やせます。' }));
  const points = () => (o.points.length > 2 ? button('曲がり角を1つ減らす', () => { ed.change(() => o.points.splice(o.points.length - 2, 1)); panel(); }) : null);
  if (o.type === 'part') {
    const def = PARTS[o.kind];
    const rot = (d) => button({ 0: '↑', 90: '→', 180: '↓', 270: '←' }[d], () => { set('rot')(d); panel(); }, { ariaLabel: `向き ${d}度` });
    return [
      h('h3', { textContent: def.name }),
      def.identified ? text('識別子', o.label, (v) => { set('label')(v); namesSync(); }, { maxLength: 8, id: 'label' }) : null,
      def.identified && o.label ? text('説明（凡例）', nameOf(ed.doc, o.label), (v) => setName(o.label, v), { maxLength: 40, id: 'name', placeholder: '例：公用車' }) : null,
      def.text ? text(def.text, o.label, set('label'), { maxLength: 40, id: 'label' }) : null,
      def.identified ? choice('時点', PHASES, o.phase, set('phase')) : null,
      def.identified ? bar(button('＋事故前の位置', () => addPhase(o, 'before')), button('＋事故後の位置', () => addPhase(o, 'after'))) : null,
      def.identified ? choice('進行方向', PART_ARROWS, o.arrow, set('arrow', true)) : null,
      def.identified && o.arrow !== 'none' ? number('矢印の長さmm', o.arrowLen / 10, 5, 300, mm('arrowLen')) : null,
      def.state ? choice('信号の表示', SIGNAL_STATES, o.state, set('state')) : null,
      def.counted ? number('枠の数', o.count, 1, 40, set('count')) : null,
      choice('確かさ', CERTAINTY, o.certainty, set('certainty')),
      text('添え書き', o.caption, set('caption'), { maxLength: 60 }),
      choice('文字の位置', CAP_POS, o.capPos, set('capPos')),
      number('向き（度）', o.rot, 0, 359, set('rot')),
      bar(rot(0), rot(90), rot(180), rot(270)),
      number(def.stretch ? '幅mm' : '大きさmm', (def.stretch ? o.w : o.h) / 10, 2, 600, (v) => ed.change(() => {
        if (def.stretch) o.w = v * 10;
        else { o.w *= (v * 10) / o.h; o.h = v * 10; }
      }, `${o.id}:size`), 0.5),
      def.stretch ? number('奥行mm', o.h / 10, 2, 600, mm('h'), 0.5) : null,
      def.identified ? swatches('色', COLORS, o.color, set('color')) : null,
    ];
  }
  if (o.type === 'road') {
    return [h('h3', { textContent: '道路' }), number('車道の幅mm', o.width / 10, 4, 200, mm('width')), number('歩道の幅mm', o.sidewalk / 10, 0, 50, mm('sidewalk')), choice('中央線', CENTER_STYLES, o.center, set('center')), curve(), points(),
      h('p', { className: 'note', textContent: '交差する道路は自動でつながります。幅は用紙の上の寸法です。' })];
  }
  if (o.type === 'line') return [h('h3', { textContent: '区画線・停止線など' }), choice('種類', LINE_STYLES, o.style, set('style')), curve(), points()];
  if (o.type === 'arrow') {
    return [h('h3', { textContent: '矢印' }), text('添え書き', o.text, set('text'), { maxLength: 60 }), choice('線の種類', ARROW_STYLES, o.style, set('style')), choice('確かさ', CERTAINTY, o.certainty, set('certainty')), curve(), points(),
      button('向きを逆にする', () => ed.change(() => o.points.reverse())), swatches('色', INK, o.color, set('color'))];
  }
  if (o.type === 'dim') {
    const len = h('input', { type: 'number', min: 0.1, max: 1000, step: 0.1, placeholder: '例：6.0' });
    return [h('h3', { textContent: '寸法・距離' }), text('表示する文字', o.text, set('text'), { maxLength: 60, placeholder: ed.doc.scale ? '空欄なら縮尺から計算' : '例：6.0m' }),
      h('h3', { textContent: '縮尺の設定（任意）' }), field('実際の長さm', len),
      button('この線を縮尺の基準にする', () => {
        if (!len.value || !len.validity.valid) { status('この線の実際の長さ（m）を入れてください。', true); return; }
        ed.change((d) => { d.scale = dist(...o.points) / Number(len.value); });
        panel();
        status('縮尺を設定しました。文字が空欄の寸法には、図の上の長さから計算した「約○m」を表示します。');
      }),
      h('p', { className: 'note', textContent: '縮尺の合った図面を背景にしたときだけ使ってください。設定しない限り、距離は計算しません。' })];
  }
  if (o.type === 'text') {
    const area = h('textarea', { value: o.text, rows: 4, maxLength: 1000, id: 'label' });
    area.addEventListener('input', () => set('text')(area.value));
    return [h('h3', { textContent: '注記' }), area, number('文字の高さmm', o.size / 10, 3, 20, mm('size'), 0.5), check('枠で囲む', o.box, set('box')),
      check('引出線を付ける', !!o.leader, (v) => { set('leader')(v ? [o.x - 100, o.y + 200] : null); if (v) status('白い丸を、指し示す場所へドラッグしてください。'); })];
  }
  return [h('h3', { textContent: '凡例' }), h('p', { className: 'note', textContent: '図で使っている識別子や記号から自動で作ります。識別子の説明は、下の欄で入れます。' }), number('文字の高さmm', o.size / 10, 3, 10, mm('size'), 0.1), number('列の数', o.cols, 1, 4, set('cols')), ...namesPanel()];
}

function setName(label, v) {
  ed.change((d) => {
    const n = d.names.find((x) => x.label === label);
    if (n) n.text = v;
    else d.names.push({ label, text: v });
  }, `name:${label}`);
}
function namesSync() {
  const i = $('name');
  const o = ed.selected()[0];
  if (i && o) i.value = nameOf(ed.doc, o.label);
}
const namesPanel = () => usedLabels(ed.doc).map((l) => text(l, nameOf(ed.doc, l), (v) => setName(l, v), { maxLength: 40, placeholder: '例：公用車' }));

// 縮尺の状態。背景の大きさを入力している途中でも更新するので、設定欄のこの部分だけを作り直す
const SCALE_MESSAGE = {
  dropped: '背景が変わったので、縮尺を解除しました。距離を計算するには、寸法の線で縮尺を設定し直してください。',
  restored: '縮尺の設定が戻りました。',
  none: '縮尺が未設定に戻りました。距離は計算しません。',
};
function scaleState() {
  if (ed.doc.scale) return [bar('縮尺：設定あり', button('縮尺を取り消す', () => ed.change((x) => { x.scale = null; })))];
  const n = blankDims(ed.doc).length;
  return n ? [h('p', { className: 'warn', textContent: `距離が表示されない寸法が ${n} 本あります。文字を入れるか、縮尺を設定してください。` })] : [];
}

function documentPanel() {
  const d = ed.doc;
  const set = (key) => (v) => ed.change((x) => { x[key] = v; }, `doc:${key}`);
  const b = d.background;
  const setBg = (key, rebuild) => (v) => { ed.change((x) => { x.background[key] = v; }, `bg:${key}`); if (rebuild) panel(); };
  const labels = namesPanel();
  return [
    h('h3', { textContent: '図の設定' }),
    text('題', d.title, set('title'), { maxLength: 60, id: 'title' }),
    text('脚注', d.footnote, set('footnote'), { maxLength: 100 }),
    choice('用紙', { landscape: 'A4 横', portrait: 'A4 縦' }, d.orientation, (v) => {
      // 図の中心を保ったまま用紙の向きを変える
      ed.change((x) => {
        const [w0, h0] = pageSize(x);
        x.orientation = v;
        const [w1, h1] = pageSize(x);
        const [dx, dy] = [(w1 - w0) / 2, (h1 - h0) / 2];
        for (const o of x.objects) {
          if (o.points) o.points = o.points.map((p) => [p[0] + dx, p[1] + dy]);
          else { o.x += dx; o.y += dy; if (o.leader) o.leader = [o.leader[0] + dx, o.leader[1] + dy]; }
        }
        if (x.background) { x.background.x += dx; x.background.y += dy; }
      });
      ed.fit();
      const n = outside(ed.doc).length;
      status(n ? `用紙の向きを変えました。枠からはみ出した部品が ${n} 個あります。` : '用紙の向きを変えました。', n > 0);
    }),
    number('余白mm', d.margin, 5, 30, set('margin')),
    check('枠線を付ける', d.border, set('border')),
    h('div', { id: 'scale' }, ...scaleState()),
    h('h3', { textContent: '背景（地図・図面・写真）' }),
    ...(b ? [
      field('濃さ', (() => {
        const r = h('input', { type: 'range', min: 5, max: 100, value: b.opacity * 100 });
        r.addEventListener('input', () => setBg('opacity')(Number(r.value) / 100));
        return r;
      })()),
      check('位置を固定する', b.locked, (v) => { setBg('locked', true)(v); status(v ? '背景を固定しました。' : '背景をドラッグで動かせます。角の丸で大きさ、青い丸で向きを変えます。'); }),
      b.locked ? null : number('向き（度）', b.rot, 0, 359, setBg('rot')),
      b.locked ? null : number('横幅mm', b.w / 10, 2, 2000, (v) => ed.change((x) => { x.background.h *= (v * 10) / x.background.w; x.background.w = v * 10; }, 'bg:w')),
      bar(b.locked ? null : button('枠に合わせる', () => { ed.change((x) => fitBackground(x)); panel(); }), button('差し替え', () => $('file-bg').click()), button('背景を消す', () => { ed.change((x) => { x.background = null; }); panel(); })),
    ] : [button('画像・PDFを取り込む', () => $('file-bg').click())]),
    h('p', { className: 'note', textContent: 'PNG・JPEG・PDF（1ページ）。写真の撮影位置などの付帯情報は取り除きます。写り込んだ人や車両番号は残ります。地図などは利用条件を確認してください。' }),
    ...(labels.length ? [h('h3', { textContent: '識別子の説明（凡例用）' }), ...labels] : []),
  ];
}

function panel() {
  const sel = ed.selected();
  const common = sel.length ? [bar(
    button('複製', () => ed.duplicate()), button('削除', () => ed.remove()), button('最前面', () => ed.order(true)), button('最背面', () => ed.order(false)),
  )] : [];
  const main = sel.length === 1 ? objectPanel(sel[0]) : sel.length ? [h('h3', { textContent: `${sel.length} 個を選択中` })] : documentPanel();
  $('panel').replaceChildren(...[...main, ...common].filter(Boolean));
}
function buttons() {
  $('undo').disabled = !ed.undoStack.length;
  $('redo').disabled = !ed.redoStack.length;
}

// ---- 背景 ----

function fitBackground(doc) {
  const f = frameRect(doc);
  const b = doc.background;
  const k = Math.min(f.w / b.w, f.h / b.h);
  Object.assign(b, { x: f.x + f.w / 2, y: f.y + f.h / 2, w: b.w * k, h: b.h * k, rot: 0 });
}
const askPage = async (count) => {
  for (;;) {
    const v = prompt(`使うページを入れてください（1〜${count}）`, '1');
    if (v === null) return null;
    const n = Number(v);
    if (Number.isInteger(n) && n >= 1 && n <= count) return n;
  }
};
function setBackground(doc, img) {
  doc.background = { src: img.src, x: 0, y: 0, w: img.width, h: img.height, rot: 0, opacity: 0.7, locked: true };
  fitBackground(doc);
}
const importBackground = guard(async (file) => {
  status('背景を読み込んでいます…');
  const img = await loadBackground(file, askPage);
  if (!img) { status('取り込みをやめました。'); return; }
  if ($('start').open) {
    if (!canDiscard()) { status(''); return; }
    ed.load(TEMPLATES.blank.build(orientation()));
    $('start').close();
  }
  const { scale } = ed.doc;
  ed.change((d) => setBackground(d, img));
  ed.select([]);
  status(`背景を取り込みました。${scale && !ed.doc.scale ? '縮尺は解除したので、設定し直してください。' : '動かすときは、右の「位置を固定する」を外してください。'}`);
});
async function refreshMono() {
  ed.mono = $('mono').checked;
  const src = ed.doc.background?.src;
  ed.monoSrc = ed.mono && src ? await graySrc(src) : null;
  ed.draw();
}
let monoFor = null;
function watchBackground() {
  if (!ed.mono || monoFor === ed.doc.background?.src) return;
  monoFor = ed.doc.background?.src;
  guard(refreshMono)();
}

// ---- ファイル ----

const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
};
function save(blob, ext) {
  const url = URL.createObjectURL(blob);
  h('a', { href: url, download: `事故状況見取図_${stamp()}.${ext}` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
const canDiscard = () => !ed.dirty || confirm('保存していない変更があります。破棄して進みますか。');
function saveWork() {
  save(new Blob([serialize(ed.doc)], { type: 'application/json' }), 'json');
  ed.dirty = false;
  status('作業ファイルをダウンロードしました。背景の写真や注記も含まれるので、取り扱いに注意してください。');
}
const openWork = guard(async (file) => {
  if (file.size > 100 * 1024 * 1024) throw new Error('作業ファイルが大きすぎます（上限100MB）。');
  const { doc, skipped } = parseFile(await file.text());
  if (doc.background) {
    const img = new Image();
    img.src = doc.background.src;
    try { await img.decode(); } catch { throw new Error('作業ファイルの背景画像が壊れています。'); }
  }
  if (!canDiscard()) return;
  ed.load(doc);
  $('start').close();
  status(skipped ? `作業ファイルを開きました。読めない項目が ${skipped} 個あり、除きました。` : '作業ファイルを開きました。', skipped > 0);
});

function openStart() {
  if (!$('start').open) $('start').showModal();
}
const orientation = () => document.querySelector('input[name=orientation]:checked').value;
function drawTemplates() {
  $('templates').replaceChildren(...Object.values(TEMPLATES).map((t) => {
    const doc = t.build(orientation());
    const [w, hh] = PAGES[orientation()];
    const thumb = el('svg', { viewBox: `0 0 ${w} ${hh}`, 'aria-hidden': 'true' }, el('rect', { width: w, height: hh, fill: '#ffffff' }), ...renderObjects(doc), ...renderPage({ ...doc, title: '', footnote: '' }));
    return h('button', { type: 'button', onclick: () => {
      if (!canDiscard()) return;
      ed.load(t.build(orientation()));
      $('start').close();
      status('左の部品をクリックするか、図の上へドラッグして置いてください。');
    } }, thumb, t.name);
  }));
  $('samples').replaceChildren(...Object.values(SAMPLES).map((s) => button(s.name, guard(async () => {
    if (!canDiscard()) return;
    const doc = s.build();
    if (s.background) {
      const res = await fetch(s.background);
      if (!res.ok) throw new Error('見本の背景を読めません。');
      setBackground(doc, await loadBackground(await res.blob()));
    }
    ed.load(doc);
    $('start').close();
    status(`見本「${s.name}」を開きました（架空の内容です）。`);
  }))));
}

// ---- 出力 ----

const exportOptions = () => ({
  range: document.querySelector('input[name=range]:checked').value, mono: $('export-mono').checked,
  widthMm: $('width').validity.valid && $('width').value ? Number($('width').value) : 150, dpi: Number($('dpi').value),
});
let current = { url: null, png: null, no: 0 };
const refreshExport = guard(async () => {
  const no = ++current.no;
  for (const id of ['png', 'copy']) $(id).disabled = true;
  const opt = exportOptions();
  const png = await buildPng(ed.doc, opt);
  const svg = await buildSvg(ed.doc, opt);
  if (no !== current.no) return;
  if (current.url) URL.revokeObjectURL(current.url);
  current = { url: URL.createObjectURL(png), png, no };
  $('preview').src = current.url;
  for (const id of ['png', 'copy']) $(id).disabled = false;
  const mm = smallestTextMm(svg, ed.doc, opt);
  const out = outside(ed.doc);
  const blank = blankDims(ed.doc).length;
  const warn = [];
  if (mm !== null && mm < 2) warn.push(`文字が小さすぎる可能性があります。幅を広げるか、文字を大きくしてください。`);
  if (out.length) warn.push(`枠からはみ出して、欠ける部品が ${out.length} 個あります。`);
  if (blank) warn.push(`距離が表示されない寸法が ${blank} 本あります。文字を入れるか、縮尺を設定してください。`);
  $('checks').classList.toggle('warn', warn.length > 0);
  $('checks').textContent = [mm === null ? null : `いちばん小さい文字：約${mm.toFixed(1)}mm（約${(mm / 0.3528).toFixed(0)}pt）`, ...warn].filter(Boolean).join('\n');
});

const printDoc = guard(async () => {
  const doc = ed.doc;
  const [w, hh] = pageSize(doc).map((v) => v / 10);
  const svg = await buildSvg(doc, { range: 'page', mono: $('export-mono').checked });
  // 用紙からあふれて2ページにならないよう、わずかに小さくする
  svg.setAttribute('width', `${w}mm`);
  svg.setAttribute('height', `${hh - 0.3}mm`);
  $('paper').replaceChildren(h('style', { textContent: `@page { size: A4 ${doc.orientation}; margin: 0; }` }), svg);
  const img = svg.querySelector('image');
  if (img) {
    const i = new Image();
    i.src = img.getAttribute('href');
    await i.decode();
  }
  await new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); });
  window.print();
});

// ---- 結び付け ----

const on = (id, fn, type = 'click') => $(id).addEventListener(type, fn);
on('new', openStart);
on('open', () => $('file-json').click());
on('start-open', () => $('file-json').click());
on('start-bg', () => $('file-bg').click());
on('save', saveWork);
on('undo', () => ed.undo());
on('redo', () => ed.redo());
on('zoom-in', () => ed.setZoom(ed.zoom * 1.25));
on('zoom-out', () => ed.setZoom(ed.zoom / 1.25));
on('fit', () => ed.fit());
on('snap', () => { ed.snap = Number($('snap').value); ed.drawGrid(); }, 'change');
on('lock-roads', () => {
  ed.lockRoads = $('lock-roads').checked;
  ed.select(ed.selected().filter((o) => ed.selectable(o)).map((o) => o.id));
}, 'change');
on('mono', guard(refreshMono), 'change');
for (const [id, fn] of [['file-json', openWork], ['file-bg', importBackground]]) {
  on(id, () => {
    const [f] = $(id).files;
    if (f) fn(f);
    $(id).value = '';
  }, 'change');
}
for (const r of document.querySelectorAll('input[name=orientation]')) r.addEventListener('change', drawTemplates);
for (const b of document.querySelectorAll('dialog .close')) b.addEventListener('click', () => b.closest('dialog').close());

on('output', () => {
  $('export-mono').checked = ed.mono;
  $('export').showModal();
  refreshExport();
});
for (const id of ['width', 'dpi', 'export-mono']) on(id, refreshExport, 'change');
for (const r of document.querySelectorAll('input[name=range]')) r.addEventListener('change', refreshExport);
on('png', () => { save(current.png, 'png'); status('PNGをダウンロードしました。'); });
on('svg', guard(async () => { save(new Blob([svgText(await buildSvg(ed.doc, exportOptions()))], { type: 'image/svg+xml' }), 'svg'); status('SVGをダウンロードしました。'); }));
on('print', printDoc);
// 画像のコピーAPIは、HTTPSまたはlocalhostでしか使えない。使えないときは右クリックを案内する
const canCopy = window.isSecureContext && !!navigator.clipboard?.write && 'ClipboardItem' in window;
$('copy').hidden = !canCopy;
on('copy', guard(async () => {
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': current.png })]);
  $('copy').textContent = 'コピーしました';
  setTimeout(() => { $('copy').textContent = '画像をコピー'; }, 2000);
}));

ed.addEventListener('change', () => { buttons(); watchBackground(); $('scale')?.replaceChildren(...scaleState()); });
ed.addEventListener('scale', (e) => status(SCALE_MESSAGE[e.detail]));
ed.addEventListener('select', () => { panel(); buttons(); });
ed.addEventListener('zoom', () => { $('zoom').textContent = `${Math.round(ed.zoom * 100)}%`; });
ed.addEventListener('lock', () => { $('lock-roads').checked = ed.lockRoads; });
ed.addEventListener('hint', (e) => status(e.detail));
ed.addEventListener('editlabel', () => { const i = $('label'); i?.focus(); i?.select(); });
ed.addEventListener('tool', () => {
  for (const b of document.querySelectorAll('[data-tool]')) b.classList.toggle('on', b.dataset.tool === ed.tool);
  if (ed.tool) status('図の上で、始まりから終わりまでドラッグしてください（Shiftで水平・垂直、Escで中止）。');
});

document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey)) return;
  const k = e.key.toLowerCase();
  // ブラウザの印刷では図だけを出せないので、出力の画面へ案内する
  if (k === 'p') { e.preventDefault(); if (!document.querySelector('dialog[open]')) $('output').click(); return; }
  if (document.querySelector('dialog[open]')) return;
  if (k === 's') { e.preventDefault(); saveWork(); return; }
  // 文字の入力中は、入力欄の取り消しを優先する
  if (e.target.matches('input:not([type=checkbox], [type=radio], [type=range]), textarea')) return;
  if (k === 'z' && !e.shiftKey) { e.preventDefault(); ed.undo(); }
  if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); ed.redo(); }
});
// 画面にファイルを落としても、ページが切り替わって作業が消えないようにする
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  const [f] = e.dataTransfer.files;
  if (f) (/\.json$/i.test(f.name) ? openWork : importBackground)(f);
});
window.addEventListener('afterprint', () => $('paper').replaceChildren());
window.addEventListener('beforeunload', (e) => { if (ed.dirty) e.preventDefault(); });

buildPalette();
drawTemplates();
panel();
buttons();
openStart();
document.body.dataset.ready = 'true';
