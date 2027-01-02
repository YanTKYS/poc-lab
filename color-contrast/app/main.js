// 画面：画像の読み込み、5つの見え方の表示（位置と倍率は共通）、色を取る2点、コントラスト比。
// 元の大きさで持つのは読み込んだ画像1枚だけ。見え方の変換は、画面に見えている範囲の画素にだけ行う。
import { contrast, parseHex, ratioText, simulate, simulateColor, toHex, VIEWS } from '../src/color.js';
import { checkSize, ImageError, inspect } from '../src/image-info.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), Math.max(lo, hi));
const ZOOMS = [0.05, 0.1, 0.25, 0.5, 1, 2, 4, 8, 16, 32];
const LOUPE = 11; // 拡大枠に映す画素数（1辺）
const DEFAULTS = { a: '#1B1F24', b: '#FFFFFF' };

let image = null; // 読み込んだ画像 { bitmap, name, width, height }
let job = 0; // 読み込みの通し番号。古い読み込みの結果を捨てるために使う
let view = { x: 0, y: 0, zoom: 1, fit: true }; // 左上に映る元画像の位置と、画像の1画素を画面の何px（CSS）で映すか
// 2色。rgb が null なら入力が誤り。at は画像から取った位置（直接入力した色では null）
const points = Object.fromEntries(Object.entries(DEFAULTS).map(([k, hex]) => [k, { rgb: parseHex(hex), at: null }]));
const matte = () => $('matte').value;

// ---- 画像の読み込み ----

function clear() {
  image?.bitmap.close();
  image = null;
  for (const k of ['a', 'b']) if (points[k].at) points[k] = { rgb: parseHex(DEFAULTS[k]), at: null };
  document.querySelector('[name="next"][value="a"]').checked = true;
}

let decoding = Promise.resolve(); // 直前の展開。終わるまで次を始めない
/**
 * 画像を1枚ずつ展開する。大きな画像を続けて選んでも、展開中の画像がメモリに重ならない。
 * 待っている間に別の画像が選ばれたら、展開せずに（展開中だったら、すぐ解放して）null を返す。
 */
function decode(source, type, mine) {
  const turn = decoding.then(async () => {
    if (mine !== job) return null;
    let bitmap;
    try {
      bitmap = await createImageBitmap(source.slice(0, source.size, type)); // 種類は中身から決めたものを渡す
    } catch {
      throw new ImageError('画像を開けません。ファイルが壊れているか、このブラウザが対応していない形式です。');
    }
    if (mine !== job) { bitmap.close(); return null; }
    try { checkSize(bitmap.width, bitmap.height); } catch (e) { bitmap.close(); throw e; }
    return bitmap;
  });
  decoding = turn.catch(() => {});
  return turn;
}

async function open(blob, name) {
  const mine = ++job;
  clear(); // 前の画像と、そこから取った色は先に消す。失敗しても前の結果が残らない
  $('error').textContent = '';
  $('status').textContent = `${name} を読み込んでいます…`;
  update();
  try {
    const source = await blob;
    const info = await inspect(source);
    if (mine !== job) return;
    const bitmap = await decode(source, info.type, mine);
    if (!bitmap) return;
    if (mine !== job) { bitmap.close(); return; }
    image = { bitmap, name, width: bitmap.width, height: bitmap.height };
    view.fit = true;
    $('status').textContent = `${name}（${image.width.toLocaleString()}×${image.height.toLocaleString()}画素）を開きました。`;
  } catch (e) {
    if (mine !== job) return;
    $('status').textContent = '画像は開いていません。';
    $('error').textContent = `${name}：${e instanceof ImageError ? e.message : '読み込めませんでした。'}`;
  }
  update();
}

function openFiles(files) {
  const file = files?.[0];
  if (file) open(file, file.name || '貼り付けた画像');
  return Boolean(file);
}
function openSample() {
  const s = $('sample');
  open(fetch(`samples/${s.value}`).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.blob(); }), `見本「${s.selectedOptions[0].textContent}」`);
}

// ---- 5つの見え方 ----

const panes = VIEWS.map(({ key, name, note }) => {
  const canvas = el('canvas', { role: 'img', ariaLabel: `${name}の表示` });
  const marks = Object.fromEntries(['a', 'b'].map((k) => [k, el('span', { className: 'mark', hidden: true })]));
  for (const [k, m] of Object.entries(marks)) m.dataset.name = k.toUpperCase();
  const box = el('div', { className: 'view', tabIndex: 0, role: 'group', ariaLabel: `${name}。矢印キーで移動、＋と−で拡大・縮小` }, canvas, marks.a, marks.b);
  const figure = el('figure', {}, el('figcaption', {}, el('b', { textContent: name }), note), box);
  figure.dataset.view = key;
  $('mode').append(el('option', { value: key, textContent: `${name}だけを大きく` }));
  $('colors').before(figure);
  return { key, canvas, box, figure, marks, ctx: canvas.getContext('2d', { willReadFrequently: true }) };
});
const base = el('canvas').getContext('2d', { willReadFrequently: true }); // 見えている範囲の、変換前の画素
const shown = () => panes.filter((p) => !p.figure.hidden);

/** 見えている範囲の大きさ（CSSのpx） */
const size = () => { const { box } = shown()[0]; return { w: box.clientWidth, h: box.clientHeight }; };
const fitZoom = ({ w, h }) => Math.min(1, w / image.width, h / image.height);

/** 画像が枠より小さければ中央に置き、大きければ端を越えないようにする */
function settle() {
  const { w, h } = size();
  if (view.fit) view.zoom = fitZoom({ w, h });
  const [vw, vh] = [w / view.zoom, h / view.zoom];
  view.x = image.width <= vw ? (image.width - vw) / 2 : clamp(view.x, 0, image.width - vw);
  view.y = image.height <= vh ? (image.height - vh) / 2 : clamp(view.y, 0, image.height - vh);
}

function draw() {
  for (const id of ['fit', 'actual', 'in', 'out']) $(id).disabled = !image;
  for (const b of document.querySelectorAll('[data-pan]')) b.disabled = !image;
  $('small').hidden = !image;
  $('zoom').textContent = '';
  const list = shown();
  if (!image) {
    for (const p of list) { p.canvas.width = p.canvas.height = 1; p.marks.a.hidden = p.marks.b.hidden = true; }
    return;
  }
  settle();
  const { w, h } = size();
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const [pw, ph] = [Math.max(1, Math.round(w * ratio)), Math.max(1, Math.round(h * ratio))];
  const [kx, ky] = [(view.zoom * pw) / w, (view.zoom * ph) / h];
  const c = base.canvas;
  if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; }
  base.setTransform(1, 0, 0, 1, 0, 0);
  base.fillStyle = '#e3e7ec';
  base.fillRect(0, 0, pw, ph);
  // 見えている範囲だけを描く。拡大時は元の画素をそのまま大きくし、色を混ぜない
  const [x0, y0] = [Math.max(0, Math.floor(view.x)), Math.max(0, Math.floor(view.y))];
  const [x1, y1] = [Math.min(image.width, Math.ceil(view.x + w / view.zoom)), Math.min(image.height, Math.ceil(view.y + h / view.zoom))];
  const at = [(x0 - view.x) * kx, (y0 - view.y) * ky, (x1 - x0) * kx, (y1 - y0) * ky];
  base.fillStyle = matte();
  base.fillRect(...at);
  base.imageSmoothingEnabled = kx < 1;
  base.imageSmoothingQuality = 'medium';
  base.drawImage(image.bitmap, x0, y0, x1 - x0, y1 - y0, ...at);
  const src = base.getImageData(0, 0, pw, ph);
  const out = base.createImageData(pw, ph);
  for (const p of list) {
    if (p.canvas.width !== pw || p.canvas.height !== ph) { p.canvas.width = pw; p.canvas.height = ph; }
    p.ctx.putImageData(p.key === 'o' ? src : (simulate(p.key, src.data, out.data), out), 0, 0);
    for (const k of ['a', 'b']) {
      const pos = points[k].at;
      const [mx, my] = pos ? [(pos.x + 0.5 - view.x) * view.zoom, (pos.y + 0.5 - view.y) * view.zoom] : [-1, -1];
      p.marks[k].hidden = !pos || mx < 0 || my < 0 || mx > w || my > h;
      p.marks[k].style.transform = `translate(${mx}px, ${my}px)`;
    }
  }
  $('zoom').textContent = `${Math.round(view.zoom * 1000) / 10}%`;
  $('small').hidden = view.zoom >= 1;
}
let waiting = false;
function redraw() {
  if (waiting) return;
  waiting = true;
  requestAnimationFrame(() => { waiting = false; draw(); });
}

/** 枠の中の位置（cx, cy）に映っている所を動かさずに倍率を変える */
function zoomTo(zoom, cx = size().w / 2, cy = size().h / 2) {
  if (!image) return;
  const [px, py] = [view.x + cx / view.zoom, view.y + cy / view.zoom];
  view = { zoom, x: px - cx / zoom, y: py - cy / zoom, fit: false };
  redraw();
}
function zoomBy(step, cx, cy) {
  if (!image) return;
  const next = step > 0 ? ZOOMS.find((z) => z > view.zoom * 1.001) : ZOOMS.findLast((z) => z < view.zoom * 0.999);
  if (next) zoomTo(next, cx, cy);
}
function pan(dx, dy) { // CSSのpx
  if (!image) return;
  view.x += dx / view.zoom; view.y += dy / view.zoom; view.fit = false;
  redraw();
}

for (const { box } of panes) {
  let start = null;
  box.addEventListener('pointerdown', (e) => {
    if (!image || e.button !== 0) return;
    start = { x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false };
    box.setPointerCapture(e.pointerId);
  });
  box.addEventListener('pointermove', (e) => {
    if (!start) return;
    if (!start.moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 5) return;
    start.moved = true;
    box.classList.add('moving');
    pan(start.lastX - e.clientX, start.lastY - e.clientY);
    start.lastX = e.clientX; start.lastY = e.clientY;
  });
  const end = (e) => {
    const s = start;
    start = null;
    box.classList.remove('moving');
    if (!s || s.moved || !image || e.type === 'pointercancel') return;
    const r = box.getBoundingClientRect();
    const x = Math.floor(view.x + (e.clientX - r.left - box.clientLeft) / view.zoom);
    const y = Math.floor(view.y + (e.clientY - r.top - box.clientTop) / view.zoom);
    if (x < 0 || y < 0 || x >= image.width || y >= image.height) return;
    const k = document.querySelector('[name="next"]:checked').value;
    pick(k, x, y);
    document.querySelector(`[name="next"][value="${k === 'a' ? 'b' : 'a'}"]`).checked = true;
  };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
  box.addEventListener('wheel', (e) => {
    if (!image || !e.ctrlKey) return; // ふつうのホイールは、ページの移動のまま
    e.preventDefault();
    const r = box.getBoundingClientRect();
    zoomBy(-e.deltaY, e.clientX - r.left - box.clientLeft, e.clientY - r.top - box.clientTop);
  }, { passive: false });
  box.addEventListener('keydown', (e) => {
    const move = { ArrowLeft: [-60, 0], ArrowRight: [60, 0], ArrowUp: [0, -60], ArrowDown: [0, 60] }[e.key];
    if (!image || e.ctrlKey || e.altKey || e.metaKey) return;
    if (move) pan(...move);
    else if (e.key === '+' || e.key === ';' || e.key === '=') zoomBy(1);
    else if (e.key === '-') zoomBy(-1);
    else return;
    e.preventDefault();
  });
}

// ---- 2色 ----

const fields = Object.fromEntries(['a', 'b'].map((k) => {
  const name = k.toUpperCase();
  const f = {
    loupe: el('canvas', { className: 'loupe', width: LOUPE * 9, height: LOUPE * 9, role: 'img' }),
    hex: el('input', { type: 'text', spellcheck: false, autocomplete: 'off', maxLength: 9, ariaLabel: `${name}の色（HEX）` }),
    picker: el('input', { type: 'color', ariaLabel: `${name}の色を一覧から選ぶ` }),
    x: el('input', { type: 'number', min: 0, step: 1, ariaLabel: `${name}の横の位置` }),
    y: el('input', { type: 'number', min: 0, step: 1, ariaLabel: `${name}の縦の位置` }),
    text: el('p'),
  };
  document.querySelector(`[data-point="${k}"]`).append(f.loupe, el('div', { className: 'field' },
    el('p', {}, 'HEX ', f.hex, ' ', f.picker), f.text, el('p', {}, '位置 横 ', f.x, ' 縦 ', f.y)));
  const direct = (value) => { points[k] = { rgb: parseHex(value), at: null }; update(f.hex); };
  f.hex.addEventListener('input', () => direct(f.hex.value));
  f.hex.addEventListener('change', () => update());
  f.picker.addEventListener('input', () => { direct(f.picker.value); update(); });
  for (const input of [f.x, f.y]) input.addEventListener('change', () => {
    if (!image) return;
    const [x, y] = [[f.x, image.width], [f.y, image.height]].map(([i, n]) => clamp(Math.trunc(Number(i.value)) || 0, 0, n - 1));
    pick(k, x, y);
  });
  return [k, f];
}));

const spot = el('canvas', { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
/** 元の大きさの画像から1画素を読む。透明な所は、指定した背景に重ねた色になる */
function pixel(x, y) {
  spot.fillStyle = matte();
  spot.fillRect(0, 0, 1, 1);
  spot.imageSmoothingEnabled = false;
  spot.drawImage(image.bitmap, x, y, 1, 1, 0, 0, 1, 1);
  return [...spot.getImageData(0, 0, 1, 1).data.slice(0, 3)];
}
function pick(k, x, y) { points[k] = { rgb: pixel(x, y), at: { x, y } }; update(); }

function drawLoupe(canvas, { rgb, at }) {
  const ctx = canvas.getContext('2d');
  const [n, s] = [LOUPE, canvas.width / LOUPE];
  ctx.fillStyle = '#e3e7ec';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!at) { // 直接指定した色は、全面に塗る
    if (rgb) { ctx.fillStyle = toHex(rgb); ctx.fillRect(0, 0, canvas.width, canvas.height); }
    return;
  }
  const half = (n - 1) / 2;
  const [x0, y0, x1, y1] = [Math.max(0, at.x - half), Math.max(0, at.y - half), Math.min(image.width, at.x + half + 1), Math.min(image.height, at.y + half + 1)];
  const box = [(x0 - at.x + half) * s, (y0 - at.y + half) * s, (x1 - x0) * s, (y1 - y0) * s];
  ctx.fillStyle = matte();
  ctx.fillRect(...box);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(image.bitmap, x0, y0, x1 - x0, y1 - y0, ...box);
  for (const [color, grow] of [['#000', 1.5], ['#fff', 0]]) { ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.strokeRect(half * s - grow, half * s - grow, s + grow * 2, s + grow * 2); }
}

const LEVELS = [['通常の文字', 4.5], ['大きな文字', 3], ['図形・部品', 3]];
const pairs = VIEWS.map(({ key, name }) => {
  const [a, b] = [el('i'), el('i')];
  $('pairs').append(el('li', {}, el('span', {}, a, b), name));
  return { key, a, b };
});

/** 画面全体を、いまの状態に合わせる。typing には入力中の欄を渡す（書き換えない） */
function update(typing) {
  for (const [k, f] of Object.entries(fields)) {
    const { rgb, at } = points[k];
    drawLoupe(f.loupe, points[k]);
    f.loupe.ariaLabel = at ? `${k.toUpperCase()}の周りの${LOUPE}×${LOUPE}画素。中央の枠が選んだ画素` : `${k.toUpperCase()}の色`;
    if (rgb && typing !== f.hex) f.hex.value = toHex(rgb);
    f.hex.ariaInvalid = String(!rgb);
    if (rgb) f.picker.value = toHex(rgb).toLowerCase();
    f.text.textContent = rgb ? `RGB ${rgb.join(', ')}（${at ? '画像の色' : '直接指定'}）` : '#1B1F24 のように、0〜9とA〜Fの6けたで入力してください。';
    f.text.className = rgb ? '' : 'error';
    for (const [input, key, max] of [[f.x, 'x', 'width'], [f.y, 'y', 'height']]) { input.value = at ? at[key] : ''; input.disabled = !image; input.max = image ? image[max] - 1 : ''; }
  }
  const [a, b] = [points.a.rgb, points.b.rgb];
  const ok = a && b;
  const r = ok ? contrast(a, b) : 0;
  $('ratio').replaceChildren(...(ok ? ['コントラスト比 ', el('b', { textContent: `${ratioText(r)} : 1` })] : ['色の指定を直すと、コントラスト比を表示します。']));
  $('levels').tBodies[0].replaceChildren(...LEVELS.map(([name, min]) => el('tr', {}, el('th', { scope: 'row', textContent: name }), el('td', { textContent: `${min}以上` }), el('td', { textContent: !ok ? '—' : r >= min ? '目安以上' : '目安に届かない' }))));
  $('preview').hidden = $('looks').hidden = !ok; // 入力が誤りの間は、前の色の見本を残さない
  if (ok) {
    $('preview').style.color = toHex(a);
    $('preview').style.background = toHex(b);
    for (const p of pairs) { p.a.style.background = toHex(simulateColor(p.key, a)); p.b.style.background = toHex(simulateColor(p.key, b)); }
  }
  redraw();
}

// ---- 操作 ----

$('file').addEventListener('change', (e) => { openFiles(e.target.files); e.target.value = ''; });
$('open-sample').addEventListener('click', openSample);
$('matte').addEventListener('input', () => {
  for (const k of ['a', 'b']) if (points[k].at) points[k].rgb = pixel(points[k].at.x, points[k].at.y);
  update();
});
$('mode').addEventListener('change', () => {
  const mode = $('mode').value;
  $('panes').classList.toggle('single', mode !== 'all');
  for (const p of panes) p.figure.hidden = mode !== 'all' && p.key !== mode;
  redraw();
});
$('fit').addEventListener('click', () => { view.fit = true; redraw(); });
$('actual').addEventListener('click', () => zoomTo(1));
$('in').addEventListener('click', () => zoomBy(1));
$('out').addEventListener('click', () => zoomBy(-1));
for (const b of document.querySelectorAll('[data-pan]')) b.addEventListener('click', () => { const [x, y] = b.dataset.pan.split(',').map(Number); pan(x * size().w / 2, y * size().h / 2); });
$('swap').addEventListener('click', () => { [points.a, points.b] = [points.b, points.a]; update(); });

const hasFile = (e) => e.dataTransfer?.types.includes('Files');
document.addEventListener('dragover', (e) => { if (hasFile(e)) { e.preventDefault(); $('drop').classList.add('over'); } });
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('drop').classList.remove('over'); });
document.addEventListener('drop', (e) => { if (hasFile(e)) { e.preventDefault(); $('drop').classList.remove('over'); openFiles(e.dataTransfer.files); } });
document.addEventListener('paste', (e) => { if (openFiles(e.clipboardData?.files)) e.preventDefault(); });
new ResizeObserver(redraw).observe($('panes'));

document.body.dataset.ready = 'true';
openSample();
