import {
  BAND_LINES, BASE_PAGE, CENTER, DATE_RECT, DATE_SIZE, INNER_ARCS, LINE, R_INNER, R_OUTER,
} from './geometry.js';
import {
  MAX_ITEMS, MAX_SLOTS, MAX_WIDTH_MM, MIN_TEXT_MM, TOO_SMALL_MM, circulationLayout, defaultItems, drawCirculation, drawTitles, strokeLines,
} from './circulation.js';
import { MAX_COLUMNS, MAX_ROWS, drawNames, nameTableLayout, nameTableLines } from './name-table.js';
import { buildCirculationPdf, buildNameTablePdf, buildStampPdf, buildTextPdf } from './stamp-pdf.js';
import { drawText as drawFreeText, measureWith, textLayout } from './text-stamp.js';

const FONT = '"BIZ UDMincho", "Yu Mincho", "MS Mincho", "Hiragino Mincho ProN", "Noto Serif CJK JP", "Noto Sans CJK JP", serif';
const MASK_SIZE = 1440; // 直径30mmのとき約1150dpi（8の倍数にして行の端数をなくす）
const STATIC_PX_PER_MM = 600 / 25.4;

const $ = (id) => document.getElementById(id);
const form = $('form');
const ring = (R_OUTER + R_INNER) / 2;
const RING_SIZE = 11; // 外周の文字の大きさの上限（円の線との間に約2ptの余白が残る）
const MIN_STRETCH = 0.65;

// 文字は端末のフォントで描く。(cx, cy) に中心を置き、angle だけ回す（canvasの座標、時計回り）。
// stretch を1未満にすると、高さはそのままで幅だけ詰める（長体）
function drawText(ctx, text, cx, cy, size, angle = 0, stretch = 1) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.scale(stretch, 1);
  ctx.font = `bold ${size}px ${FONT}`;
  ctx.textAlign = 'center';
  // 日本語の字面の中央が原点に来るよう、ベースラインを下げる
  ctx.fillText(text, 0, size * 0.36);
  ctx.restore();
}

// 90×90 の座標（canvasなので上が0）に、印影の文字だけを描く
function drawLabels(ctx, department) {
  drawText(ctx, '収', CENTER, CENTER - 17.8, 12.5);
  drawText(ctx, '受', CENTER, CENTER + 17.8, 12.5);
  for (const [c, deg] of [['第', -50], ['号', 50]]) {
    const t = (deg * Math.PI) / 180;
    drawText(ctx, c, CENTER + ring * Math.sin(t), CENTER - ring * Math.cos(t), RING_SIZE, t);
  }
  // 所属名は下側の弧に沿って左から右へ並べる。弧（約130度）に収まらないときは、
  // まず文字の幅を MIN_STRETCH まで詰め、それでも収まらなければ小さくする
  const chars = Array.from(department);
  ctx.font = `bold 100px ${FONT}`;
  const widths = chars.map((c) => ctx.measureText(c).width / 100 + 0.14);
  const total = widths.reduce((s, w) => s + w, 0);
  const fit = (ring * 130 * Math.PI) / 180 / total; // 幅を詰めずに収まる大きさ
  const size = Math.min(RING_SIZE, fit / MIN_STRETCH);
  const stretch = Math.min(1, fit / size);
  let t = (total * size * stretch) / 2 / ring;
  chars.forEach((c, i) => {
    const half = (widths[i] * size * stretch) / 2 / ring;
    t -= half;
    drawText(ctx, c, CENTER - ring * Math.sin(t), CENTER + ring * Math.cos(t), size, t, stretch);
    t -= half;
  });
}

// canvas に描いた部分を1bitにする。幅は8の倍数であること
function toMask(canvas) {
  const { width, height } = canvas;
  const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
  const bits = new Uint8Array((width * height) / 8);
  for (let i = 0; i < width * height; i++) {
    if (data[i * 4 + 3] >= 128) bits[i >> 3] |= 0x80 >> (i & 7);
  }
  return { width, height, bits };
}

function renderMask(department) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = MASK_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.scale(MASK_SIZE / BASE_PAGE, MASK_SIZE / BASE_PAGE);
  drawLabels(ctx, department);
  return toMask(canvas);
}

// 静的なスタンプの文字を、draw で描いて1bit画像にする
function renderStaticMask(layout, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil((layout.widthMm * STATIC_PX_PER_MM) / 8) * 8;
  canvas.height = Math.round(layout.heightMm * STATIC_PX_PER_MM);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.scale(canvas.width / layout.widthMm, canvas.height / layout.heightMm);
  draw(ctx);
  return toMask(canvas);
}

function todayText() {
  const d = new Date();
  return `${d.getFullYear() - 2018}.${d.getMonth() + 1}.${d.getDate()}`;
}

// 表示する印影に合わせて、プレビューの大きさ（canvasの画素数と、画面での最大幅）を変える
function resizePreview(width, height, maxWidth, label) {
  const canvas = $('preview');
  canvas.width = width;
  canvas.height = height;
  canvas.setAttribute('aria-label', label);
  $('paper').style.aspectRatio = `${width} / ${height}`;
  $('paper').style.maxWidth = `${maxWidth}px`;
  return canvas;
}

function drawPreview({ department, color }) {
  const canvas = resizePreview(720, 720, 360, '収受印のプレビュー（本日の日付入り）');
  const ctx = canvas.getContext('2d');
  ctx.scale(canvas.width / BASE_PAGE, canvas.height / BASE_PAGE);
  ctx.strokeStyle = ctx.fillStyle = color;
  ctx.lineWidth = LINE;
  const stroke = (path) => { ctx.beginPath(); path(); ctx.stroke(); };
  stroke(() => ctx.arc(CENTER, CENTER, R_OUTER, 0, 2 * Math.PI));
  for (const [from, to] of INNER_ARCS) stroke(() => ctx.arc(CENTER, CENTER, R_INNER, from, to));
  for (const [x1, y1, x2, y2] of BAND_LINES) stroke(() => { ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); });
  drawLabels(ctx, department);
  ctx.font = `${DATE_SIZE}px Helvetica, Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText(todayText(), CENTER, BASE_PAGE - (DATE_RECT[1] + DATE_RECT[3]) / 2 + DATE_SIZE * 0.36);
}

function drawStaticPreview(layout, color, label, draw) {
  const scale = 1600 / layout.widthMm;
  const canvas = resizePreview(1600, Math.round(layout.heightMm * scale), layout.widthMm * 6, `${label}のプレビュー`);
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  ctx.strokeStyle = ctx.fillStyle = color;
  return draw(ctx);
}

const items = defaultItems();
// 列や行を減らしてから戻したときも入力が残るよう、上限の大きさで持つ（出力するのは表示中の範囲だけ）
const names = Array.from({ length: MAX_ROWS }, () => Array(MAX_COLUMNS).fill(''));

function renderItems() {
  const button = (action, text, label, index, disabled) => {
    const b = document.createElement('button');
    Object.assign(b, { type: 'button', textContent: text, disabled, ariaLabel: `${index + 1}番目の項目を${label}` });
    Object.assign(b.dataset, { action, index });
    return b;
  };
  $('items').replaceChildren(...items.map((item, i) => {
    const li = document.createElement('li');
    const title = document.createElement('input');
    Object.assign(title, { type: 'text', value: item.title, ariaLabel: `${i + 1}番目の役職名` });
    title.dataset.title = i;
    const slots = document.createElement('select');
    slots.ariaLabel = `${i + 1}番目の押印欄の幅`;
    slots.dataset.slots = i;
    for (let n = 1; n <= MAX_SLOTS; n++) slots.add(new Option(`${n}マス分`, n));
    slots.value = item.slots;
    li.append(
      title, slots,
      button('up', '↑', '上へ', i, i === 0),
      button('down', '↓', '下へ', i, i === items.length - 1),
      button('remove', '削除', '削除', i, items.length === 1),
    );
    return li;
  }));
  $('add-item').disabled = items.length >= MAX_ITEMS;
}

function changeItems(action, index) {
  let focus = index;
  if (action === 'add') {
    focus = items.push({ title: '', slots: 1 }) - 1;
  } else if (action === 'remove') {
    items.splice(index, 1);
    focus = Math.min(index, items.length - 1);
  } else {
    focus = index + (action === 'up' ? -1 : 1);
    items.splice(focus, 0, ...items.splice(index, 1));
  }
  renderItems();
  refresh();
  // 一覧を作り直すとフォーカスが失われるため、続けて操作できる位置へ戻す
  const same = $('items').querySelector(`[data-action="${action}"][data-index="${focus}"]:enabled`);
  (same ?? $('items').querySelector(`[data-title="${focus}"]`)).focus();
}

const readSettings = () => ({
  department: $('department').value.trim(),
  diameterMm: Number($('diameter').value),
  color: $('color').value,
  menuLang: $('menu-lang').value,
});

const readCirculation = () => ({
  items: items.map((item) => ({ title: item.title.trim(), slots: item.slots })),
  heightMm: Number($('height').value),
  slotWidthMm: Number($('slot-width').value),
  titleWidthMm: Number($('title-width').value),
  color: $('color').value,
  menuLang: $('menu-lang').value,
});

function refreshReceipt() {
  $('department').setCustomValidity($('department').value.trim() ? '' : '所属名を入力してください');
  const settings = readSettings();
  drawPreview(settings);
  $('size-note').textContent = $('diameter').validity.valid ? `実寸の直径は約${settings.diameterMm}mmです。` : '';
}

// 寸法が正しくない間は、前の設定の印影を残さない
function hasInvalidSize(ids) {
  if (ids.every((id) => $(id).validity.valid)) return false;
  clearPreview('寸法や数を、欄に示した範囲で入力してください。');
  return true;
}

function clearPreview(note) {
  resizePreview(720, 160, 360, 'プレビュー（入力が正しくないため表示できません）');
  $('size-note').textContent = note;
}

const SMALL_TEXT_NOTE = '文字が小さくなっています。印刷して読めるか確認してください。';

function refreshCirculation() {
  $('slot-width').setCustomValidity('');
  const settings = readCirculation();
  const layout = circulationLayout(settings);
  const width = Math.round(layout.widthMm * 10) / 10;
  if (hasInvalidSize(['height', 'slot-width', 'title-width'])) return;
  const minText = drawStaticPreview(layout, settings.color, '回覧印', (ctx) => drawCirculation(ctx, layout));
  let note = `全体の寸法は ${width} × ${layout.heightMm} mm です。`;
  if (width > MAX_WIDTH_MM) {
    const message = `全体の幅が${MAX_WIDTH_MM}mmを超えています。項目数や幅を減らしてください。`;
    $('slot-width').setCustomValidity(message);
    note += message;
  } else if (minText < MIN_TEXT_MM) {
    note += SMALL_TEXT_NOTE;
  }
  $('size-note').textContent = note;
}

const readText = () => ({
  text: $('text').value,
  widthMm: Number($('text-width').value),
  heightMm: Number($('text-height').value),
  align: $('text-align').value,
  color: $('color').value,
  menuLang: $('menu-lang').value,
});
const measureContext = document.createElement('canvas').getContext('2d');
const layoutText = (settings) => textLayout(settings, measureWith(measureContext));

function refreshText() {
  $('text').setCustomValidity('');
  if (hasInvalidSize(['text-width', 'text-height'])) return;
  const settings = readText();
  if (!settings.text.trim()) {
    $('text').setCustomValidity('文字を入力してください');
    clearPreview('文字を入力してください。');
    return;
  }
  const layout = layoutText(settings);
  drawStaticPreview(layout, settings.color, 'テキスト印', (ctx) => drawFreeText(ctx, layout, settings.align));
  let note = `全体の寸法は ${settings.widthMm} × ${settings.heightMm} mm です。`;
  if (layout.wrapped) note += '長い行を、読める大きさにするため途中で折り返しました。';
  if (layout.size < TOO_SMALL_MM) {
    const message = '文字が多く、読める大きさに収まりません。文字を減らすか、幅や高さを広げてください。';
    $('text').setCustomValidity(message);
    note += message;
  } else if (layout.size < MIN_TEXT_MM) {
    note += SMALL_TEXT_NOTE;
  }
  $('size-note').textContent = note;
}

function renderNames() {
  if (!$('rows').validity.valid || !$('columns').validity.valid) return;
  const columns = Number($('columns').value);
  $('names').replaceChildren(...names.slice(0, Number($('rows').value)).map((row, r) => {
    const group = document.createElement('div');
    const heading = document.createElement('p');
    heading.textContent = `${r + 1}行目（左から順）`;
    group.append(heading, ...row.slice(0, columns).map((name, c) => {
      const input = document.createElement('input');
      Object.assign(input, {
        type: 'text', value: name, placeholder: `氏名${r * columns + c + 1}`, autocomplete: 'off', ariaLabel: `${r + 1}行目${c + 1}列目の氏名`,
      });
      Object.assign(input.dataset, { nameRow: r, nameColumn: c });
      return input;
    }));
    return group;
  }));
}

const readNames = () => ({
  names: names.slice(0, Number($('rows').value)).map((row) => row.slice(0, Number($('columns').value)).map((n) => n.trim())),
  cellWidthMm: Number($('cell-width').value),
  nameHeightMm: Number($('name-height').value),
  slotHeightMm: Number($('slot-height').value),
  color: $('color').value,
  menuLang: $('menu-lang').value,
});

function refreshNames() {
  $('cell-width').setCustomValidity('');
  if (hasInvalidSize(['rows', 'columns', 'cell-width', 'name-height', 'slot-height'])) return;
  const settings = readNames();
  const layout = nameTableLayout(settings);
  const minText = drawStaticPreview(layout, settings.color, '氏名欄付き回覧印', (ctx) => {
    strokeLines(ctx, nameTableLines(layout));
    return drawNames(ctx, layout);
  });
  let note = `全体の寸法は ${layout.widthMm} × ${layout.heightMm} mm です。`;
  if (minText < TOO_SMALL_MM) {
    const message = '長すぎて読める大きさに収まらない氏名があります。短くするか、セルの幅を広げてください。';
    $('cell-width').setCustomValidity(message);
    note += message;
  } else if (minText < MIN_TEXT_MM) {
    note += SMALL_TEXT_NOTE;
  }
  $('size-note').textContent = note;
}

const KINDS = {
  receipt: {
    refresh: refreshReceipt,
    build() {
      const settings = readSettings();
      return buildStampPdf(settings, renderMask(settings.department));
    },
  },
  circulation: {
    refresh: refreshCirculation,
    build() {
      const settings = readCirculation();
      const layout = circulationLayout(settings);
      return buildCirculationPdf(settings, renderStaticMask(layout, (ctx) => drawTitles(ctx, layout)));
    },
  },
  names: {
    refresh: refreshNames,
    build() {
      const settings = readNames();
      const layout = nameTableLayout(settings);
      return buildNameTablePdf(settings, renderStaticMask(layout, (ctx) => drawNames(ctx, layout)));
    },
  },
  text: {
    refresh: refreshText,
    build() {
      const settings = readText();
      const layout = layoutText(settings);
      return buildTextPdf(settings, renderStaticMask(layout, (ctx) => drawFreeText(ctx, layout, settings.align)));
    },
  },
};
const currentKind = () => form.elements.kind.value;

function refresh() {
  // 前の設定で作ったPDFの案内を残さない
  $('result').textContent = '';
  // 選んでいない種類の欄は、入力の検証からも外す
  for (const kind of Object.keys(KINDS)) {
    const fields = $(`${kind}-fields`);
    fields.hidden = fields.disabled = kind !== currentKind();
  }
  KINDS[currentKind()].refresh();
}

form.addEventListener('input', ({ target }) => {
  if (target.dataset.title) items[target.dataset.title].title = target.value;
  if (target.dataset.slots) items[target.dataset.slots].slots = Number(target.value);
  if (target.dataset.nameRow) names[target.dataset.nameRow][target.dataset.nameColumn] = target.value;
  if (target.id === 'rows' || target.id === 'columns') renderNames();
  refresh();
});
$('items').addEventListener('click', ({ target }) => {
  if (target.dataset.action) changeItems(target.dataset.action, Number(target.dataset.index));
});
$('add-item').addEventListener('click', () => changeItems('add'));

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const { bytes, fileName } = await KINDS[currentKind()].build();
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    $('result').textContent = `${fileName} を作成しました。下の手順で Reader の Stamps フォルダに置いてください。`;
  } catch (err) {
    $('result').textContent = `PDFを作成できませんでした（${err.message}）。最新の Edge または Chrome でお試しください。`;
  }
});

renderItems();
renderNames();
refresh();
document.body.dataset.ready = 'true';
