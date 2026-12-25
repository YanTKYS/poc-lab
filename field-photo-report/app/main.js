// 画面の組み立てと、取り込み・保存・出力の流れ。入力内容はメモリの中だけに置く。
import * as M from '../src/model.js';
import { edgeNotes, layoutSheet } from '../src/layout.js';
import { svgFile } from '../src/svg.js';
import { buildDocx } from '../src/docx.js';
import { buildXlsx } from '../src/xlsx.js';
import { diagramTitle } from '../src/ledger.js';
import { buildWorkFile, imageType, parseWorkFile } from '../src/project-file.js';
import { dataUri, importBackground, importPhoto, outputImage, rasterize, release, restoreImage } from './images.js';
import { openPdf, pdfPageToPng } from './pdf.js';
import { download, pack, safeName, unpack } from './files.js';
import { buildPrint } from './print.js';
import { createEditor } from './editor.js';

const $ = (id) => document.getElementById(id);
const store = { project: M.newProject(), images: new Map(), sheetId: null, sel: null, mode: { type: 'select' }, dirty: false, moveItems: true };
store.sheetId = store.project.sheets[0].id;
const history = { undo: [], redo: [], before: null };
let busy = false;

function el(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k.includes('-')) e.setAttribute(k, v);
    else e[k] = v;
  }
  e.append(...children);
  return e;
}
function say(text, error = false) {
  $('message').textContent = text;
  $('message').classList.toggle('error', error);
}
const sheet = () => M.findSheet(store.project, store.sheetId);

// ---- 変更と、元に戻す ----
const begin = () => { history.before = JSON.stringify(store.project); };
function edit(fn) { fn(store.project); editor.render(); }
function commit() {
  if (history.before === null) return;
  if (history.before !== JSON.stringify(store.project)) {
    history.undo.push(history.before);
    if (history.undo.length > 100) history.undo.shift();
    history.redo = [];
    store.dirty = true;
  }
  history.before = null;
  render();
}
function change(fn) { begin(); fn(store.project); commit(); }
function travel(from, to) {
  if (!from.length || editor.dragging()) return;
  to.push(JSON.stringify(store.project));
  store.project = JSON.parse(from.pop());
  store.dirty = true;
  if (!sheet()) store.sheetId = store.project.sheets[0].id;
  store.mode = { type: 'select' };
  render();
}
const undo = () => travel(history.undo, history.redo);
const redo = () => travel(history.redo, history.undo);

// ---- 選択 ----
function select(sel, from) {
  store.sel = sel;
  render();
  if (sel?.type === 'pin' && from === 'diagram') cards.get(sel.photoId)?.root.scrollIntoView({ block: 'nearest' });
  if (sel?.type === 'shape' && from === 'new') { const t = $('props').querySelector('textarea'); t?.focus(); t?.select(); }
}
function selectPhoto(id) {
  const f = M.findPhoto(store.project, id);
  if (store.selPhoto === id && store.sel?.photoId === (f.pinId ? id : undefined)) return;
  store.selPhoto = id;
  if (f.pinId) {
    const pin = M.findPin(store.project, f.pinId);
    if (store.mode.type !== 'place' && pin.sheetId !== store.sheetId) showSheet(pin.sheetId);
    store.sel = { type: 'pin', id: f.pinId, photoId: id };
    render();
    if (pin.sheetId === store.sheetId) editor.reveal(pin);
  } else { store.sel = null; render(); }
}
function showSheet(id) {
  store.sheetId = id;
  store.sel = null;
  store.moveItems = true;
  render();
  editor.fitView();
}

// ---- 撮影位置の指定 ----
function setMode(mode) { store.mode = mode; render(); }
function startPlacing(photoId, chain) {
  store.sel = null;
  store.selPhoto = photoId;
  setMode({ type: 'place', photoId, chain });
  cards.get(photoId)?.root.scrollIntoView({ block: 'nearest' });
}
function nextUnplaced(after) {
  const list = store.project.photos;
  const i = list.findIndex((f) => f.id === after);
  return [...list.slice(i + 1), ...list.slice(0, i + 1)].find((f) => !f.pinId && f.id !== after);
}
function placed(photoId) {
  const next = store.mode.chain && nextUnplaced(photoId);
  if (next) return startPlacing(next.id, true);
  const f = M.findPhoto(store.project, photoId);
  store.mode = { type: 'select' };
  store.selPhoto = photoId;
  select({ type: 'pin', id: f.pinId, photoId });
  return undefined;
}

const editor = createEditor($('canvas'), store, { begin, edit, commit, select: (s, from) => { store.selPhoto = s?.type === 'pin' ? s.photoId : null; select(s, from); }, placed, setMode });

// ---- 写真一覧 ----
const cards = new Map();
function makeCard(id) {
  const get = () => M.findPhoto(store.project, id);
  const text = (key, max) => ({ maxLength: max, onchange: (e) => change(() => { get()[key] = M.cleanText(e.target.value, max); }) });
  const c = { };
  c.img = el('img', { alt: '' });
  c.thumb = el('button', { class: 'thumb', title: 'この写真を選ぶ', onclick: () => selectPhoto(id) }, c.img);
  c.badge = el('span', { class: 'badge' });
  c.no = el('input', { class: 'no', 'aria-label': '番号', maxLength: 20, onchange: (e) => {
    const v = e.target.value;
    let r;
    change((p) => { r = M.setNumber(p, id, v); });
    if (r === null) { say('自動採番のときは、番号に数字を入れてください（その番号の位置へ並べ替えます）', true); c.no.value = get().no; } else if (store.project.autoNumber) c.root.scrollIntoView({ block: 'nearest' });
  } });
  c.date = el('input', { class: 'date', type: 'date', max: '9999-12-31', 'aria-label': '撮影日', onchange: (e) => change(() => { get().date = M.validDate(e.target.value); }) });
  c.place = el('input', { ...text('place', 200), 'aria-label': '場所' });
  c.place.setAttribute('list', 'places');
  c.desc = el('textarea', { ...text('desc', 2000), 'aria-label': '説明' });
  c.note = el('input', { ...text('note', 2000), 'aria-label': '備考' });
  const move = (d) => () => change((p) => M.movePhoto(p, id, p.photos.findIndex((f) => f.id === id) + d));
  c.up = el('button', { onclick: move(-1), 'aria-label': '前へ' }, '↑');
  c.down = el('button', { onclick: move(1), 'aria-label': '後ろへ' }, '↓');
  c.place1 = el('button', { onclick: () => startPlacing(id, false) });
  c.unplace = el('button', { onclick: () => change((p) => M.unplacePhoto(p, id)) }, '位置を外す');
  c.del = el('button', { class: 'del', onclick: () => { change((p) => M.removePhoto(p, id)); say('写真を台帳から外しました（「元に戻す」で戻せます）'); } }, '削除');
  c.root = el('li', { class: 'card', onfocusin: (e) => { if (e.target !== c.place1 && e.target !== c.del) selectPhoto(id); } },
    el('div', { class: 'left' }, c.thumb, c.badge),
    el('div', { class: 'fields' }, el('span', {}, '番号'), el('div', {}, c.no, el('span', {}, '撮影日'), c.date), el('span', {}, '場所'), c.place, el('span', {}, '説明'), c.desc, el('span', {}, '備考'), c.note),
    el('div', { class: 'actions' }, c.place1, c.unplace, c.up, c.down, c.del));
  return c;
}
const put = (input, v) => { if (input.value !== v) input.value = v; };

function renderPhotos() {
  const { project } = store;
  const ol = $('photos');
  for (const [id, c] of cards) if (!M.findPhoto(project, id)) { c.root.remove(); cards.delete(id); }
  project.photos.forEach((f, i) => {
    let c = cards.get(f.id);
    if (!c) { c = makeCard(f.id); cards.set(f.id, c); }
    if (ol.children[i] !== c.root) {
      const active = c.root.contains(document.activeElement) ? document.activeElement : null;
      ol.insertBefore(c.root, ol.children[i] ?? null);
      active?.focus({ preventScroll: true });
    }
    const img = store.images.get(f.imageId);
    if (c.img.getAttribute('src') !== img.thumb) c.img.src = img.thumb;
    c.img.alt = `写真${f.no}`;
    c.root.title = f.fileName;
    put(c.no, f.no); put(c.date, f.date); put(c.place, f.place); put(c.desc, f.desc); put(c.note, f.note);
    const pin = f.pinId && M.findPin(project, f.pinId);
    c.badge.textContent = pin ? `位置：${M.findSheet(project, pin.sheetId).name}` : '位置が未配置';
    c.root.classList.toggle('unplaced', !pin);
    c.root.classList.toggle('selected', store.selPhoto === f.id);
    c.place1.textContent = pin ? '位置を指定し直す' : '撮影位置を指定';
    c.unplace.hidden = !pin;
    c.up.disabled = i === 0;
    c.down.disabled = i === project.photos.length - 1;
  });
  const n = project.photos.length;
  const un = M.unplaced(project).length;
  $('photo-count').replaceChildren(`${n}枚`, ...(un ? ['（', el('b', {}, `未配置 ${un}枚`), '）'] : n ? ['（すべて配置済み）'] : []));
  $('place-all').disabled = !un;
  $('sort-date').disabled = n < 2;
  $('empty').hidden = n > 0;
  ol.classList.toggle('empty', n === 0);
  $('places').replaceChildren(...[...new Set(project.photos.map((f) => f.place).filter(Boolean))].map((v) => el('option', { value: v })));
}

// ---- 選んだものの設定 ----
const number = (label, value, min, max, step, set) => el('label', {}, label, el('input', { type: 'number', min, max, step, value, onchange: (e) => { const v = Number(e.target.value); if (e.target.value !== '' && Number.isFinite(v)) change(() => set(Math.min(max, Math.max(min, v)))); else render(); } }));
const check = (label, checked, set) => el('label', {}, el('input', { type: 'checkbox', checked, onchange: (e) => change(() => set(e.target.checked)) }), label);
const button = (label, onclick, props = {}) => el('button', { onclick, ...props }, label);

function propItems() {
  const { project, sel } = store;
  const s = sheet();
  if (sel?.type === 'pin') {
    const pin = M.findPin(project, sel.id);
    const f = pin && M.findPhoto(project, sel.photoId);
    if (!f) return [];
    const others = M.photosAt(project, pin.id);
    return [
      el('b', {}, `写真${f.no}の撮影位置`),
      ...(others.length > 1 ? others.map((o) => button(o.no || '？', () => { store.selPhoto = o.id; select({ ...sel, photoId: o.id }, 'diagram'); }, { 'aria-pressed': String(o.id === f.id) })) : []),
      number('向き(°)', Math.round(f.angle), 0, 360, 1, (v) => M.setDirection(f, v)),
      number('矢印の長さ(mm)', Math.round(f.len), 8, 150, 1, (v) => M.setDirection(f, undefined, v)),
      check('番号を離して置く', pin.label !== null, (v) => { pin.label = v ? { dx: 10, dy: -8 } : null; }),
      button('位置を外す', () => change((p) => M.unplacePhoto(p, f.id))),
    ];
  }
  if (sel?.type === 'shape') {
    const o = s.shapes.find((h) => h.id === sel.id);
    if (!o) return [];
    const move = (to) => change(() => { s.shapes = s.shapes.filter((h) => h !== o); if (to) s.shapes.push(o); else s.shapes.unshift(o); });
    return [
      ...M.COLORS.map((c, i) => button('', () => change(() => { o.color = c; }), { class: 'swatch', 'aria-label': ['赤', '青', '緑', '灰', '茶'][i], 'aria-pressed': String(o.color === c), 'data-color': c })),
      ...(o.type === 'line' ? [] : [el('label', {}, o.type === 'damage' ? '注記' : '文字', el('textarea', { value: o.text, maxLength: 500, onchange: (e) => change(() => { o.text = M.cleanText(e.target.value, 500); }) }))]),
      ...(o.type === 'text' ? [number('大きさ(mm)', o.size, 2, 20, 0.5, (v) => { o.size = v; })] : [number('太さ(mm)', o.width, 0.1, 5, 0.1, (v) => { o.width = v; }), check('破線', o.dash, (v) => { o.dash = v; })]),
      ...(o.type === 'line' ? [check('矢印', o.arrow, (v) => { o.arrow = v; })] : []),
      ...(o.type === 'rect' || o.type === 'ellipse' ? [check('白で塗る', o.fill, (v) => { o.fill = v; })] : []),
      button('前面へ', () => move(true)), button('背面へ', () => move(false)),
      button('削除', removeSelected),
    ];
  }
  if (sel?.type === 'legend') return [el('b', {}, '凡例'), el('label', {}, '追加の説明（1行に1つ）', el('textarea', { value: s.legend.extra, maxLength: 500, onchange: (e) => change(() => { s.legend.extra = M.cleanText(e.target.value, 500); }) }))];
  if (sel?.type === 'north') return [el('b', {}, '方位'), number('北の向き(°)', Math.round(s.north.angle), 0, 360, 1, (v) => { s.north.angle = v % 360; })];
  const items = [el('label', {}, '図面の名前', el('input', { value: s.name, maxLength: 60, size: 12, onchange: (e) => change(() => { s.name = M.cleanText(e.target.value, 60).trim() || s.name; }) }))];
  if (store.project.sheets.length > 1) items.push(button('この図面を削除', () => { change((p) => { M.removeSheet(p, s.id); store.sheetId = p.sheets[0].id; }); say('図面を削除しました（「元に戻す」で戻せます）'); }));
  const b = s.background;
  if (b) {
    items.push(
      check('背景を固定', b.locked, (v) => { b.locked = v; store.sel = v ? null : { type: 'background' }; }),
      number('背景の大きさ(%)', Math.round(M.backgroundRate(s) * 100), 10, 1000, 5, (v) => M.placeBackground(project, s, M.scaledBackground(s, v / 100), store.moveItems)),
      number('背景の濃さ(%)', Math.round(b.opacity * 100), 10, 100, 10, (v) => { b.opacity = v / 100; }),
      button('背景を外す', () => { if (confirmBackground('外す')) { change(() => { s.background = null; }); recheck('背景を外しました'); } }),
    );
    // 背景だけを動かすのは、位置合わせをやり直すときだけ。図面を開き直すたびに「一緒に動かす」へ戻す
    if (itemsText()) items.push(el('label', { title: '外すと、番号や図形を用紙に残したまま、背景だけを動かします' }, el('input', { type: 'checkbox', checked: store.moveItems, onchange: (e) => { store.moveItems = e.target.checked; render(); } }), '番号・図形も背景と一緒に動かす'));
    if (!b.locked) items.push(el('span', { class: 'hint' }, 'ドラッグで背景の位置、角の丸で大きさを変えられます'));
  } else items.push(el('span', { class: 'hint' }, '図面がなくても、線・四角・文字で見取図を描けます'));
  return items;
}

/** 表示中の図面に置いてあるもの。なければ空文字。 */
function itemsText() {
  const { pins, shapes } = M.sheetItems(store.project, sheet());
  const ids = new Set(pins.map((q) => q.id));
  const nos = store.project.photos.filter((f) => ids.has(f.pinId)).map((f) => f.no || '―');
  return [nos.length && `撮影位置（写真番号 ${nos.join('、')}）`, shapes.length && `図形 ${shapes.length}個`].filter(Boolean).join('と、');
}
/** 別の図面に替えると正しい位置を決められないため、続けるかどうかを確かめる */
function confirmBackground(verb) {
  const t = itemsText();
  return !t || window.confirm(`「${sheet().name}」には、${t}があります。\n背景を${verb}と、これらは用紙の同じ場所に残り、図面上の正しい位置とは合わなくなることがあります。\n${verb}場合は、あとで位置を1つずつ確認してください。続けますか？`);
}
const recheck = (done) => { const t = itemsText(); say(t ? `${done}。${t}の位置が合っているか確認してください` : done, Boolean(t)); };

function removeSelected() {
  const { sel } = store;
  if (sel?.type === 'shape') change(() => { const s = sheet(); s.shapes = s.shapes.filter((h) => h.id !== sel.id); });
  else if (sel?.type === 'pin') change((p) => M.unplacePhoto(p, sel.photoId));
  store.sel = null;
  render();
}

// ---- 全体の描画 ----
function render() {
  const { project, mode } = store;
  const s = sheet();
  if (store.sel?.type === 'pin' && M.findPhoto(project, store.sel.photoId)?.pinId !== store.sel.id) store.sel = null;
  if (store.sel?.type === 'shape' && !s.shapes.some((h) => h.id === store.sel.id)) store.sel = null;
  if (mode.type === 'place' && !M.findPhoto(project, mode.photoId)) store.mode = { type: 'select' };
  editor.render();
  renderPhotos();
  for (const k of ['title', 'site', 'date', 'author']) put($(`info-${k}`), project.info[k]);
  $('tabs').replaceChildren(...project.sheets.map((t) => el('button', { role: 'tab', 'aria-selected': String(t.id === s.id), onclick: () => showSheet(t.id) }, t.name)));
  $('orient').value = s.orient;
  $('north').checked = s.north.visible;
  $('legend').checked = s.legend.visible;
  $('pin-size').value = String(project.pinSize);
  $('auto-number').checked = project.autoNumber;
  put($('start-number'), String(project.startNumber));
  $('start-number').disabled = !project.autoNumber;
  $('load-bg').textContent = s.background ? '図面・地図を差し替える' : '図面・地図を取り込む';
  const tool = mode.type === 'draw' ? (mode.arrow ? 'arrow' : mode.shape) : mode.type;
  document.querySelectorAll('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === tool)));
  if (!$('props').contains(document.activeElement) || !['TEXTAREA', 'INPUT'].includes(document.activeElement.tagName)) $('props').replaceChildren(...propItems());
  else { const keep = document.activeElement; const i = [...$('props').querySelectorAll('input,textarea')].indexOf(keep); $('props').replaceChildren(...propItems()); $('props').querySelectorAll('input,textarea')[i]?.focus(); }
  $('props').querySelectorAll('[data-color]').forEach((b) => { b.style.background = b.dataset.color; });
  const placing = store.mode.type === 'place';
  $('placing').hidden = !placing;
  $('props').hidden = placing;
  if (placing) {
    const f = M.findPhoto(project, mode.photoId);
    const next = mode.chain && nextUnplaced(f.id);
    $('placing').replaceChildren(
      el('img', { src: store.images.get(f.imageId).thumb, alt: '' }),
      el('p', {}, el('b', {}, `写真${f.no}：`), '撮影した位置を押し、そのまま撮影した方向へドラッグして離します。既にある番号の上で押すと、同じ位置にまとめます。'),
      ...(next ? [button('この写真をとばす', () => startPlacing(next.id, true))] : []), button('やめる', () => setMode({ type: 'select' })),
    );
  }
  $('undo').disabled = !history.undo.length;
  $('redo').disabled = !history.redo.length;
  $('dirty').classList.toggle('clean', !store.dirty);
}

// ---- 取り込み ----
/** 時間のかかる処理。途中で別の操作が始まらないようにする。 */
async function task(label, fn) {
  if (busy) return undefined;
  busy = true;
  document.body.inert = true;
  document.body.setAttribute('aria-busy', 'true');
  say(label);
  await new Promise((r) => { setTimeout(r, 0); });
  try { return await fn(); } catch (e) { say(e.message || '処理できませんでした', true); return undefined; } finally {
    busy = false;
    document.body.inert = false;
    document.body.removeAttribute('aria-busy');
  }
}

const addPhotos = (files) => task('写真を読み込んでいます…', async () => {
  const added = [];
  const failed = [];
  const readDate = $('read-date').checked;
  const room = M.LIMITS.photos - store.project.photos.length;
  // 高解像度の写真を一度に展開しないよう、1枚ずつ処理する
  for (const [i, file] of files.entries()) {
    say(`写真を読み込んでいます… ${i + 1} / ${files.length}`);
    if (added.length >= room) { failed.push(`${file.name}：1つの台帳に登録できるのは ${M.LIMITS.photos} 枚までです`); continue; }
    try {
      const { image, date } = await importPhoto(file, readDate);
      const id = M.newId('i');
      store.images.set(id, image);
      added.push(M.newPhoto(id, file.name.slice(0, M.LIMITS.short), date));
    } catch (e) { failed.push(`${file.name}：${e.message}`); }
  }
  if (added.length) change((p) => { p.photos.push(...added); M.renumber(p); });
  say([`${added.length}枚の写真を登録しました`, ...failed.map((t) => `登録できませんでした ${t}`)].join('\n'), failed.length > 0);
});

const pdfDialog = $('pdf-dialog');
function askPage(total) {
  $('pdf-total').textContent = `／ 全${total}ページ`;
  $('pdf-page').max = total;
  $('pdf-page').value = 1;
  document.body.inert = false;
  pdfDialog.returnValue = '';
  pdfDialog.showModal();
  return new Promise((r) => { pdfDialog.addEventListener('close', () => { document.body.inert = true; r(pdfDialog.returnValue === 'ok' ? Math.min(total, Math.max(1, Math.round(Number($('pdf-page').value)) || 1)) : 0); }, { once: true }); });
}
$('pdf-ok').onclick = () => pdfDialog.close('ok');
$('pdf-cancel').onclick = () => pdfDialog.close('');

const loadBackground = (file) => task('図面を読み込んでいます…', async () => {
  if (sheet().background && !confirmBackground('差し替える')) { say('図面の差し替えをやめました'); return; }
  let blob = file;
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  if (!imageType(head)) {
    if (!String.fromCharCode(...head).includes('%PDF-')) throw new Error('図面に使えるのは JPEG・PNG・PDF です');
    const doc = await openPdf(new Uint8Array(await file.arrayBuffer()));
    try {
      const page = doc.numPages > 1 ? await askPage(doc.numPages) : 1;
      if (!page) { say('図面の取り込みをやめました'); return; }
      blob = await pdfPageToPng(doc, page);
    } finally { doc.loadingTask.destroy(); }
  }
  const image = await importBackground(blob);
  const id = M.newId('i');
  store.images.set(id, image);
  const s = sheet();
  change((p) => {
    // 何も置いていなければ、図面の縦横に用紙を合わせる
    if (!s.background && !s.shapes.length && !p.pins.some((q) => q.sheetId === s.id)) M.setOrient(p, s, image.w >= image.h ? 'landscape' : 'portrait');
    M.fitBackground(s, id, image.w, image.h);
  });
  editor.fitView();
  if (itemsText()) recheck('図面を取り込みました');
  else say('図面を取り込みました。背景は固定してあります（動かすときは「背景を固定」を外します）');
});

// ---- 作業ファイル ----
const canDiscard = () => !store.dirty || window.confirm('保存していない変更があります。破棄して続けますか？');
function replaceAll(project, images) {
  for (const img of store.images.values()) release(img);
  cards.forEach((c) => c.root.remove());
  cards.clear();
  Object.assign(store, { project, images, sheetId: project.sheets[0].id, sel: null, selPhoto: null, mode: { type: 'select' }, dirty: false, moveItems: true });
  Object.assign(history, { undo: [], redo: [], before: null });
  render();
  editor.fitView();
}
async function openBytes(bytes) {
  const { project, images } = parseWorkFile(unpack(bytes));
  const used = M.usedImages(project);
  const map = new Map();
  try {
    for (const id of used) {
      say(`画像を確認しています… ${map.size + 1} / ${used.size}`);
      map.set(id, await restoreImage(images.get(id)));
    }
  } catch (e) {
    map.forEach(release);
    throw e;
  }
  replaceAll(project, map);
}
const openWork = (file) => task('作業ファイルを読み込んでいます…', async () => {
  await openBytes(new Uint8Array(await file.arrayBuffer()));
  say(`「${file.name}」を開きました`);
});
const stamp = () => { const d = new Date(); const z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}`; };
const baseName = () => safeName(store.project.info.title) || '現場写真';
const kb = (n) => (n > 1e6 ? `${(n / 1048576).toFixed(1)}MB` : `${Math.ceil(n / 1024)}KB`);

const saveWork = () => task('作業ファイルを作っています…', async () => {
  const bytes = pack(buildWorkFile(store.project, store.images));
  const name = `${baseName()}_作業_${stamp()}.zip`;
  download(bytes, name, 'application/zip');
  store.dirty = false;
  render();
  say(`作業ファイル「${name}」（${kb(bytes.length)}）を保存しました。写真も入っています。`);
});

// ---- 出力 ----
const layouts = () => store.project.sheets.map((s) => ({ sheet: s, layout: layoutSheet(store.project, s) }));

async function sheetSvg({ sheet: s, layout }) {
  const id = s.background?.imageId;
  const uri = id && dataUri(await outputImage(store.images.get(id), 'high', false));
  return svgFile(layout, () => uri, [store.project.info.title, diagramTitle(store.project, s)].filter(Boolean).join(' '));
}

async function outputSet() {
  const { project } = store;
  const { target, quality, diagram } = project.output;
  const ls = target === 'ledger' ? [] : layouts();
  const images = new Map();
  if (target !== 'diagram') {
    for (const [i, f] of project.photos.entries()) {
      result(`写真を変換しています… ${i + 1} / ${project.photos.length}`);
      if (!images.has(f.imageId)) images.set(f.imageId, await outputImage(store.images.get(f.imageId), quality, true));
    }
  }
  const fallback = new Map();
  for (const l of ls) {
    result('図面を変換しています…');
    const b = l.sheet.background;
    if (b && diagram === 'shapes') images.set(b.imageId, await outputImage(store.images.get(b.imageId), 'high', false));
    fallback.set(l.sheet.id, await rasterize(await sheetSvg(l), l.layout.w, l.layout.h, 8));
  }
  return { project, layouts: ls, images, fallback };
}
function result(text, error = false) {
  $('out-result').textContent = text;
  $('out-result').classList.toggle('error', error);
}
async function output(fn) {
  await task('出力しています…', async () => {
    try { await fn(); say(''); } catch (e) { result(e.message, true); say(''); }
  });
}
const needPhotos = () => { if (store.project.output.target === 'ledger' && !store.project.photos.length) throw new Error('写真が登録されていないため、写真台帳を作れません'); };
const saved = (name, bytes, extra = []) => result([`「${name}」（${kb(bytes.length)}）を保存しました`, ...extra].join('\n'));
const OOXML = 'application/vnd.openxmlformats-officedocument.';

$('out-docx').onclick = () => output(async () => {
  needPhotos();
  const bytes = pack(ordered(buildDocx(await outputSet())));
  const name = `${baseName()}_写真台帳.docx`;
  download(bytes, name, `${OOXML}wordprocessingml.document`);
  saved(name, bytes);
});
$('out-xlsx').onclick = () => output(async () => {
  needPhotos();
  const { files, warnings } = buildXlsx(await outputSet());
  const bytes = pack(ordered(files));
  const name = `${baseName()}_写真台帳.xlsx`;
  download(bytes, name, `${OOXML}spreadsheetml.sheet`);
  saved(name, bytes, warnings);
});
/** Office の慣例どおり、内容の一覧を ZIP の先頭に置く */
const ordered = (f) => ({ '[Content_Types].xml': f['[Content_Types].xml'], '_rels/.rels': f['_rels/.rels'], ...f });
$('out-print').onclick = () => output(async () => {
  needPhotos();
  await buildPrint($('print'), store.project, layouts(), store.images);
  result('印刷画面で、PDF保存やプリンターを選べます。用紙はA4、倍率は100%（既定）、「背景のグラフィック」はどちらでも構いません。');
  $('output-dialog').close();
  document.body.inert = false;
  window.print();
});
const current = () => layouts().find((l) => l.sheet.id === store.sheetId);
$('out-svg').onclick = () => output(async () => {
  const bytes = new TextEncoder().encode(await sheetSvg(current()));
  const name = `${baseName()}_${safeName(sheet().name)}.svg`;
  download(bytes, name, 'image/svg+xml');
  saved(name, bytes);
});
$('out-png').onclick = () => output(async () => {
  const l = current();
  const { bytes } = await rasterize(await sheetSvg(l), l.layout.w, l.layout.h, 12);
  const name = `${baseName()}_${safeName(sheet().name)}.png`;
  download(bytes, name, 'image/png');
  saved(name, bytes);
});

function showReview() {
  const o = store.project.output;
  $('o-target').value = o.target; $('o-per').value = o.perPage; $('o-quality').value = o.quality; $('o-diagram').value = o.diagram;
  $('review').replaceChildren(...[...M.reviewNotes(store.project), ...(o.target === 'ledger' ? [] : edgeNotes(store.project))].map((t) => el('li', {}, t)));
}
for (const [id, key] of [['o-target', 'target'], ['o-per', 'perPage'], ['o-quality', 'quality'], ['o-diagram', 'diagram']]) {
  $(id).onchange = (e) => { change((p) => { p.output[key] = key === 'perPage' ? Number(e.target.value) : e.target.value; }); showReview(); result(''); };
}

// ---- ボタンなど ----
$('output').onclick = () => { showReview(); result(''); $('output-dialog').showModal(); };
$('out-close').onclick = () => $('output-dialog').close();
$('undo').onclick = undo;
$('redo').onclick = redo;
$('new').onclick = () => { if (canDiscard()) { replaceAll(M.newProject(), new Map()); say('新しく始めます'); } };
$('open').onclick = () => { if (canDiscard()) $('file-work').click(); };
$('save').onclick = saveWork;
$('sample').onchange = async (e) => {
  const v = e.target.value;
  e.target.value = '';
  if (!v || !canDiscard()) return;
  await task('見本を読み込んでいます…', async () => {
    const res = await fetch(`samples/${v}.zip`);
    if (!res.ok) throw new Error('見本を読み込めませんでした');
    await openBytes(new Uint8Array(await res.arrayBuffer()));
    say('見本を開きました（写真・場所はすべて架空です）');
  });
};
$('add-photos').onclick = () => $('file-photos').click();
$('load-bg').onclick = () => $('file-bg').click();
for (const [id, fn] of [['file-photos', addPhotos], ['file-bg', ([f]) => loadBackground(f)], ['file-work', ([f]) => openWork(f)]]) {
  $(id).onchange = (e) => { const files = [...e.target.files]; e.target.value = ''; if (files.length) fn(files); };
}
for (const [id, fn] of [['photo-pane', (files) => addPhotos(files)], ['canvas-wrap', ([f]) => loadBackground(f)]]) {
  const z = $(id);
  z.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); z.classList.add('dropping'); } });
  z.addEventListener('dragleave', (e) => { if (!z.contains(e.relatedTarget)) z.classList.remove('dropping'); });
  z.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); z.classList.remove('dropping'); const files = [...e.dataTransfer.files]; if (files.length) fn(files); });
}
// 枠の外に落としたファイルで、ページが切り替わって入力が失われるのを防ぐ
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => e.preventDefault());

$('place-all').onclick = () => { const f = M.unplaced(store.project)[0]; if (f) startPlacing(f.id, true); };
$('sort-date').onclick = () => { change((p) => M.sortByDate(p)); say('撮影日の古い順に並べ替えました（日付のない写真は最後）'); };
$('auto-number').onchange = (e) => change((p) => { p.autoNumber = e.target.checked; M.renumber(p); });
$('start-number').onchange = (e) => change((p) => { p.startNumber = Math.min(9999, Math.max(0, Math.round(Number(e.target.value)) || 0)); M.renumber(p); });
for (const k of ['title', 'site', 'author']) $(`info-${k}`).onchange = (e) => change((p) => { p.info[k] = M.cleanText(e.target.value, 200); });
$('info-date').onchange = (e) => change((p) => { p.info.date = M.validDate(e.target.value); });
$('add-sheet').onclick = () => {
  if (store.project.sheets.length >= M.LIMITS.sheets) { say(`図面は ${M.LIMITS.sheets} 枚までです`, true); return; }
  let n = store.project.sheets.length + 1;
  while (store.project.sheets.some((s) => s.name === `図面${n}`)) n += 1;
  const s = M.newSheet(`図面${n}`, sheet().orient);
  change((p) => { p.sheets.push(s); });
  showSheet(s.id);
};
$('orient').onchange = (e) => { change((p) => M.setOrient(p, sheet(), e.target.value)); editor.fitView(); };
$('north').onchange = (e) => { change(() => { sheet().north.visible = e.target.checked; }); select(e.target.checked ? { type: 'north' } : null); };
$('legend').onchange = (e) => { change(() => { sheet().legend.visible = e.target.checked; }); select(e.target.checked ? { type: 'legend' } : null); };
$('pin-size').onchange = (e) => change((p) => { p.pinSize = Number(e.target.value); });
$('zoom-in').onclick = () => editor.zoom(1.3);
$('zoom-out').onclick = () => editor.zoom(1 / 1.3);
$('zoom-fit').onclick = () => editor.fitView();
document.querySelectorAll('[data-tool]').forEach((b) => {
  b.onclick = () => { const t = b.dataset.tool; store.sel = null; setMode(t === 'select' || t === 'pan' ? { type: t } : { type: 'draw', shape: t === 'arrow' ? 'line' : t, arrow: t === 'arrow' }); };
});

window.addEventListener('keydown', (e) => {
  if (busy || document.querySelector('dialog[open]')) return;
  const typing = e.target.matches?.('input:not([type=checkbox]),textarea,select');
  const key = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && key === 's') { e.preventDefault(); document.activeElement?.blur?.(); saveWork(); return; }
  if (typing) return;
  if ((e.ctrlKey || e.metaKey) && key === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); } else if ((e.ctrlKey || e.metaKey) && key === 'y') { e.preventDefault(); redo(); } else if (e.key === 'Escape' && !editor.dragging()) { store.sel = null; setMode({ type: 'select' }); } else if (e.target === $('canvas') || e.target === document.body) {
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); removeSelected(); return; }
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!d || !store.sel || store.sel.type === 'background') return;
    e.preventDefault();
    const k = e.shiftKey ? 5 : 1;
    change((p) => {
      if (store.sel.type === 'pin') { const q = M.findPin(p, store.sel.id); M.movePin(p, q.id, q.x + d[0] * k, q.y + d[1] * k); return; }
      const o = store.sel.type === 'shape' ? sheet().shapes.find((h) => h.id === store.sel.id) : sheet()[store.sel.type];
      o.x += d[0] * k;
      o.y += d[1] * k;
    });
  }
});
window.addEventListener('beforeunload', (e) => { if (store.dirty) e.preventDefault(); });
window.addEventListener('afterprint', () => $('print').replaceChildren());

render();
document.body.dataset.ready = 'true';
