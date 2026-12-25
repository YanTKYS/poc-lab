// 画面の状態と操作（選択・ドラッグ・拡大縮小・元に戻す・保存と読込・出力）。
import { emptyDoc, find, linksOf, nodeName, PAPERS, parse, remove, serialize, UserError, VIEWS } from './model.js';
import { arrange, ecomapParts, rearrange } from './layout.js';
import { buildLegend, buildScene, buildSheet } from './scene.js';
import { drawGroups, el, FONT, nodesOf, sheetPng, sheetSvg, svgText } from './render-svg.js';
import { buildPptx } from './export-pptx.js';
import { renderPanel } from './panel.js';
import { SAMPLES } from './samples.js';

const $ = (id) => document.getElementById(id);
const svg = $('svg');
let doc = emptyDoc();
let selected = null;
let dirty = false;
let scene = null;
let camera = { x: 0, y: 0, k: 1 };
const history = { past: [], future: [], key: null };

// ---- 変更と、元に戻す ----
const snapshot = () => JSON.stringify(doc);
/**
 * データを変更する。key が同じ変更（同じ欄への連続入力など）は、1回分の「元に戻す」にまとめる。
 * structure: 人物や関係が増減する変更。配置をし直す。panel: 入力欄を作り直す。
 */
function change(fn, { key = null, structure = false, panel = structure } = {}) {
  const before = snapshot();
  let result;
  try {
    result = fn(doc);
    if (structure) arrange(doc);
  } catch (e) {
    doc = JSON.parse(before);
    if (!(e instanceof UserError)) throw e;
    say(e.message, true);
    render(true);
    return undefined;
  }
  if (snapshot() !== before) {
    if (!key || key !== history.key) { history.past.push(before); if (history.past.length > 200) history.past.shift(); }
    history.future = [];
    history.key = key;
    dirty = true;
  }
  say('');
  render(panel);
  if (structure && !allVisible()) fit();
  return result;
}
function travel(from, to, message) {
  if (!from.length) return;
  to.push(snapshot());
  const { view, paper } = doc;
  doc = { ...JSON.parse(from.pop()), view, paper }; // 見ている図と用紙は変えない
  history.key = null;
  dirty = true;
  say(message);
  render(true);
}
const undo = () => travel(history.past, history.future, '元に戻しました。');
const redo = () => travel(history.future, history.past, 'やり直しました。');

function load(next, message) {
  doc = next;
  selected = null;
  dirty = false;
  Object.assign(history, { past: [], future: [], key: null });
  render(true);
  fit();
  say(message);
}
const mayDiscard = () => !dirty || confirm('保存していない変更は失われます。続けますか？');

function say(text, error = false) {
  $('status').classList.toggle('error', error);
  $('status').dataset.message = text;
  showStatus();
}
function showStatus() {
  const hidden = scene?.hidden.length ? `この図に出ていないもの: ${scene.hidden.join('、')}（同居世帯にも支援関係にも入っていないため）` : '';
  $('omitted').textContent = (scene?.warnings || []).join('\n');
  $('omitted').hidden = !scene?.warnings.length;
  $('status').textContent = [$('status').dataset.message, hidden].filter(Boolean).join('　') || 'クリックで選択、ドラッグで移動。何もない所のドラッグで図全体を動かせます。';
}

// ---- 表示 ----
function render(panel = false) {
  if (selected && !find(doc, selected)) selected = null;
  scene = buildScene(doc, doc.view);
  const world = el('g', { id: 'world' }, ...drawGroups(scene.groups));
  if (selected) {
    // 選択中の要素を、同じ形の太い線で縁取る
    for (const g of world.querySelectorAll(`[data-id="${selected}"]`)) {
      const copy = g.cloneNode(true);
      for (const n of copy.querySelectorAll('text, title, [stroke=transparent], rect[fill="#ffffff"]:not([stroke])')) n.remove();
      for (const n of copy.querySelectorAll('*')) { n.setAttribute('stroke', '#f2a33a'); n.setAttribute('fill', 'none'); n.setAttribute('stroke-width', Number(n.getAttribute('stroke-width') || 1) + 6); n.removeAttribute('stroke-dasharray'); }
      copy.removeAttribute('data-id');
      copy.setAttribute('class', 'halo');
      copy.setAttribute('opacity', '.8');
      copy.setAttribute('pointer-events', 'none');
      g.before(copy);
    }
  }
  svg.setAttribute('font-family', FONT);
  svg.replaceChildren(world);
  place();
  const legend = buildLegend(doc, doc.view, Math.max(240, svg.getBoundingClientRect().width - 50));
  $('legend').hidden = !legend.items.length;
  $('legend').lastElementChild.replaceChildren(el('svg', { width: legend.w + 4, height: legend.h + 4, viewBox: `-1 -1 ${legend.w + 4} ${legend.h + 4}`, 'font-family': FONT, role: 'img', 'aria-label': '凡例' }, ...legend.items.flatMap(nodesOf)));
  for (const b of $('views').children) b.setAttribute('aria-pressed', String(b.dataset.view === doc.view));
  $('undo').disabled = !history.past.length;
  $('redo').disabled = !history.future.length;
  $('output').disabled = !scene.groups.length;
  $('arrange').disabled = !scene.groups.length;
  $('empty').hidden = Boolean(scene.groups.length);
  if (panel) renderPanel($('panel'), { doc, selected, change, select, remove: removeSelected, current: () => doc });
  showStatus();
}
function place() {
  $('world')?.setAttribute('transform', `translate(${camera.x} ${camera.y}) scale(${camera.k})`);
  $('zoom').textContent = `${Math.round(camera.k * 100)}%`;
}
function fit() {
  const { width, height } = svg.getBoundingClientRect();
  if (!scene.groups.length || !width) { camera = { x: width / 2, y: height / 2, k: 1 }; place(); return; }
  const b = scene.bounds;
  const foot = $('legend').hidden ? 0 : $('legend').getBoundingClientRect().height + 8; // 凡例の裏に隠れないようにする
  const room = Math.max(120, height - foot);
  const k = Math.min(1.3, (width - 24) / b.w, (room - 16) / b.h);
  camera = { k, x: (width - b.w * k) / 2 - b.x * k, y: (room - b.h * k) / 2 - b.y * k };
  place();
}
function zoom(factor, at) {
  const r = svg.getBoundingClientRect();
  const p = at || { x: r.width / 2, y: r.height / 2 };
  const k = Math.max(0.15, Math.min(4, camera.k * factor));
  camera = { k, x: p.x - ((p.x - camera.x) * k) / camera.k, y: p.y - ((p.y - camera.y) * k) / camera.k };
  place();
}
function allVisible() {
  const { width, height } = svg.getBoundingClientRect();
  const b = scene.bounds;
  return b.x * camera.k + camera.x >= 0 && b.y * camera.k + camera.y >= 0 && (b.x + b.w) * camera.k + camera.x <= width && (b.y + b.h) * camera.k + camera.y <= height;
}
/** 選んだ要素が画面の外なら、図全体を表示する。 */
function reveal() {
  const g = selected && svg.querySelector(`g[data-id="${selected}"]`);
  if (!g) return;
  const [a, b] = [g.getBoundingClientRect(), svg.getBoundingClientRect()];
  if (a.right < b.left + 10 || a.left > b.right - 10 || a.bottom < b.top + 10 || a.top > b.bottom - 10) fit();
}
function select(id, focus = false) {
  selected = id;
  render(true);
  reveal();
  if (focus) $('panel').querySelector('input, select')?.focus();
}
function removeSelected() {
  if (!selected) return;
  const id = selected;
  const name = 'pho'.includes(id[0]) ? nodeName(doc, id) : '選択した関係';
  const lines = linksOf(doc, id).length;
  change((d) => remove(d, id), { structure: true });
  if (find(doc, id)) return; // 削除できない理由は change() が表示している
  say(`${name}${lines ? `と、つながっていた支援関係の線${lines}本` : ''}を削除しました。「元に戻す」で取り消せます。`);
}
function setView(view) {
  doc.view = view;
  dirty = dirty || doc.people.length + doc.orgs.length > 0;
  say('');
  render(true);
  fit();
}

// ---- 図の操作 ----
const layerOf = (id) => (doc.view === 'ecomap' ? 'ecomap' : id[0] === 'o' ? 'combined' : 'family');
const labelLayer = (id) => (doc.view === 'ecomap' ? 'ecomap' : 'lo'.includes(id[0]) ? 'combined' : 'genogram');
/** 選んだ要素と一緒に動かす人物・機関の一覧。 */
function movable(id) {
  if (id[0] === 'p' || id[0] === 'o') return [id];
  if (id[0] !== 'h') return [];
  const members = find(doc, id).members;
  if (doc.view !== 'ecomap') return members;
  const { home } = ecomapParts(doc);
  return members.filter((m) => home.get(m)?.id === id);
}
function moveNodes(ids, start, dx, dy) {
  for (const id of ids) {
    const layer = layerOf(id);
    doc.pos[layer][id] = { x: Math.round(start[id].x + dx), y: Math.round(start[id].y + dy) };
    doc.auto[layer] = false;
  }
}
/** 1つだけ動かすときは、ほかの要素の縦・横の位置にそろえる。 */
function snap(id, p) {
  const layer = layerOf(id);
  const others = Object.entries(doc.pos[layer]).filter(([k]) => k !== id && find(doc, k)).map(([, v]) => v);
  const near = (axis) => others.map((v) => v[axis]).filter((v) => Math.abs(v - p[axis]) < 7).sort((a, b) => Math.abs(a - p[axis]) - Math.abs(b - p[axis]))[0] ?? p[axis];
  return { x: near('x'), y: near('y') };
}

let drag = null;
svg.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  svg.setPointerCapture(e.pointerId);
  const g = e.target.closest('g[data-id]');
  const id = g?.dataset.id || null;
  const label = Boolean(id) && e.target.closest('[data-label]') !== null;
  drag = { id, label, x: e.clientX, y: e.clientY, camera: { ...camera }, moved: false };
  if (id) {
    drag.ids = label ? [] : movable(id);
    drag.start = Object.fromEntries(drag.ids.map((v) => [v, { ...doc.pos[layerOf(v)][v] }]));
    drag.shift = { ...(doc.labels[labelLayer(id)][id] || { x: 0, y: 0 }) };
  }
});
svg.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y];
  if (!drag.moved && Math.hypot(dx, dy) < 4) return;
  if (!drag.moved) { drag.moved = true; drag.key = `drag${Date.now()}`; svg.classList.add('dragging'); }
  const [wx, wy] = [dx / camera.k, dy / camera.k];
  if (drag.id && drag.label) {
    change((d) => { d.labels[labelLayer(drag.id)][drag.id] = { x: Math.round(drag.shift.x + wx), y: Math.round(drag.shift.y + wy) }; }, { key: drag.key });
  } else if (drag.ids?.length) {
    change(() => {
      if (drag.ids.length > 1) { moveNodes(drag.ids, drag.start, wx, wy); return; }
      const [id] = drag.ids;
      const p = snap(id, { x: drag.start[id].x + wx, y: drag.start[id].y + wy });
      moveNodes([id], { [id]: p }, 0, 0);
    }, { key: drag.key });
  } else {
    camera = { ...drag.camera, x: drag.camera.x + dx, y: drag.camera.y + dy };
    place();
  }
});
const endDrag = () => {
  if (!drag) return;
  const { moved, id } = drag;
  drag = null;
  svg.classList.remove('dragging');
  if (!moved) select(id);
  else if (id && id !== selected) select(id);
};
svg.addEventListener('pointerup', endDrag);
svg.addEventListener('pointercancel', endDrag);
svg.addEventListener('wheel', (e) => {
  e.preventDefault();
  const r = svg.getBoundingClientRect();
  if (e.ctrlKey || !e.shiftKey) zoom(Math.exp(-Math.sign(e.deltaY) * Math.min(120, Math.abs(e.deltaY)) * 0.0015), { x: e.clientX - r.left, y: e.clientY - r.top });
  else { camera.x -= e.deltaY || e.deltaX; place(); }
}, { passive: false });
svg.addEventListener('keydown', (e) => {
  const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (step && selected && movable(selected).length) {
    e.preventDefault();
    const n = e.shiftKey ? 1 : 10;
    const ids = movable(selected).filter((v) => doc.pos[layerOf(v)][v]);
    change(() => moveNodes(ids, Object.fromEntries(ids.map((v) => [v, doc.pos[layerOf(v)][v]])), step[0] * n, step[1] * n), { key: `arrow${selected}` });
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) { e.preventDefault(); removeSelected(); } else if (e.key === 'Escape') select(null);
});
document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || $('dialog').open) return;
  const k = e.key.toLowerCase();
  if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); } else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redo(); } else if (k === 's') { e.preventDefault(); save(); }
});

// ---- 保存・読込 ----
const stamp = () => { const d = new Date(); const p = (v) => String(v).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`; };
function download(data, type, name) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function save() {
  // ファイル名には、表題や氏名を入れない
  download(serialize(doc), 'application/json', `家族支援関係図_${stamp()}.json`);
  dirty = false;
  say('編集用のファイルを保存しました。個人情報が含まれることがあるため、保管場所に注意してください。');
}
$('file').addEventListener('change', async () => {
  const [file] = $('file').files;
  $('file').value = '';
  if (!file) return;
  try {
    if (file.size > 5_000_000) throw new UserError('ファイルが大きすぎます（5MBまで）。');
    const next = parse(await file.text());
    arrangeMissing(next);
    load(next, 'ファイルを開きました。');
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    say(e.message, true);
  }
});
/** 保存された位置はそのまま使い、位置のない要素だけを補う。 */
function arrangeMissing(d) {
  const auto = { ...d.auto };
  d.auto = { family: false, ecomap: false, combined: false };
  arrange(d);
  d.auto = auto;
}

// ---- 出力 ----
const outName = (ext) => `${VIEWS[doc.view]}_${stamp()}.${ext}`;
const sheet = () => buildSheet(doc, doc.view);
function refreshOutput() {
  const s = sheet();
  $('dialog-title').textContent = `印刷・出力（${VIEWS[doc.view]}）`;
  $('preview').replaceChildren(sheetSvg(s));
  const notes = [];
  if (s.minPt !== null) notes.push(`図の中の最も小さい文字は約${s.minPt.toFixed(1)}ptです。${s.minPt < 7 ? '印刷すると読みにくい大きさです。用紙の向きや大きさを変えるか、注記を減らしてください。' : ''}`);
  if (s.hidden.length) notes.push(`この図に出ていないもの: ${s.hidden.join('、')}`);
  notes.push('印刷画面で送信先を「PDFに保存」にすると、PDFになります。出力したファイルにも個人情報が含まれることがあります。');
  $('advice').textContent = notes.join('\n');
  $('warning').textContent = s.warnings.join('\n');
  $('warning').hidden = !s.warnings.length;
}
function print() {
  const s = sheet();
  let style = $('page-size');
  if (!style) { style = document.createElement('style'); style.id = 'page-size'; document.head.append(style); }
  style.textContent = `@page { size: ${s.mm[0]}mm ${s.mm[1]}mm; margin: 0; }`;
  const out = sheetSvg(s);
  // 端数で2ページ目ができないよう、わずかに小さくする
  out.setAttribute('height', `${s.mm[1] - 0.5}mm`);
  $('print-root').replaceChildren(out);
  window.print();
}
window.addEventListener('afterprint', () => $('print-root').replaceChildren());

$('output').onclick = () => { refreshOutput(); $('dialog').showModal(); };
$('close').onclick = () => $('dialog').close();
$('paper').onchange = () => { doc.paper = $('paper').value; dirty = true; refreshOutput(); };
$('print').onclick = print;
$('png').onclick = async () => { const name = outName('png'); download(await sheetPng(sheet()), 'image/png', name); };
$('svg-out').onclick = () => download(svgText(sheetSvg(sheet())), 'image/svg+xml', outName('svg'));
$('pptx').onclick = () => download(buildPptx(sheet()), 'application/vnd.openxmlformats-officedocument.presentationml.presentation', outName('pptx'));

// ---- 起動 ----
for (const [v, label] of Object.entries(VIEWS)) { const b = document.createElement('button'); b.type = 'button'; b.dataset.view = v; b.textContent = label; b.onclick = () => setView(v); $('views').append(b); }
for (const [v, label] of Object.entries(PAPERS)) $('paper').append(new Option(label, v));
for (const [v, s] of Object.entries(SAMPLES)) $('sample').append(new Option(s.label, v));
$('output').addEventListener('click', () => { $('paper').value = doc.paper; });
$('sample').onchange = () => { const s = SAMPLES[$('sample').value]; $('sample').value = ''; if (s && mayDiscard()) load(s.make(), '架空のサンプルを開きました。'); };
$('new').onclick = () => { if (mayDiscard()) load(blank(), '新しい図を作ります。'); };
$('open').onclick = () => { if (mayDiscard()) $('file').click(); };
$('save').onclick = save;
$('undo').onclick = undo;
$('redo').onclick = redo;
$('fit').onclick = fit;
$('zoom-in').onclick = () => zoom(1.2);
$('zoom-out').onclick = () => zoom(1 / 1.2);
$('arrange').onclick = () => { change((d) => rearrange(d, d.view)); fit(); say('並べ直しました。「元に戻す」で前の配置に戻せます。'); };
window.addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });
let size = '';
new ResizeObserver(() => { const r = svg.getBoundingClientRect(); const s = `${r.width}x${r.height}`; if (s !== size) { size = s; fit(); } }).observe(svg);

function blank() {
  const d = emptyDoc();
  const t = new Date();
  d.date = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  return d;
}
const lead = document.createElement('p');
lead.textContent = '左の「人物を追加」から始めるか、上の「架空のサンプルを開く」で例を確認できます。';
$('empty').append(lead);
doc = blank();
render(true);
document.body.dataset.ready = 'true';
