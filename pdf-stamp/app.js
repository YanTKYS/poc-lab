import {
  BAND_LINES, BASE_PAGE, CENTER, DATE_RECT, DATE_SIZE, INNER_ARCS, LINE, R_INNER, R_OUTER,
} from './geometry.js';
import { buildStampPdf } from './stamp-pdf.js';

const FONT = '"BIZ UDMincho", "Yu Mincho", "MS Mincho", "Hiragino Mincho ProN", "Noto Serif CJK JP", "Noto Sans CJK JP", serif';
const MASK_SIZE = 1440; // 直径30mmのとき約1150dpi（8の倍数にして行の端数をなくす）

const $ = (id) => document.getElementById(id);
const form = $('form');
const ring = (R_OUTER + R_INNER) / 2;

// 文字は端末のフォントで描く。(cx, cy) に中心を置き、angle だけ回す（canvasの座標、時計回り）
function drawText(ctx, text, cx, cy, size, angle = 0) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.font = `bold ${size}px ${FONT}`;
  ctx.textAlign = 'center';
  // 日本語の字面の中央が原点に来るよう、ベースラインを下げる
  ctx.fillText(text, 0, size * 0.36);
  ctx.restore();
}

// 90×90 の座標（canvasなので上が0）に、印影の文字だけを描く
function drawLabels(ctx, department) {
  drawText(ctx, '収', CENTER, CENTER - 19.5, 15);
  drawText(ctx, '受', CENTER, CENTER + 19.5, 15);
  for (const [c, deg] of [['第', -40], ['号', 40]]) {
    const t = (deg * Math.PI) / 180;
    drawText(ctx, c, CENTER + ring * Math.sin(t), CENTER - ring * Math.cos(t), 8.5, t);
  }
  // 所属名は下側の弧に沿って左から右へ並べる。長いときは弧（約130度）に収まるまで小さくする
  const chars = Array.from(department);
  ctx.font = `bold 100px ${FONT}`;
  const widths = chars.map((c) => ctx.measureText(c).width / 100 + 0.12);
  const total = widths.reduce((s, w) => s + w, 0);
  const size = Math.min(8.5, (ring * 130 * Math.PI) / 180 / total);
  let t = (total * size) / 2 / ring;
  chars.forEach((c, i) => {
    const half = (widths[i] * size) / 2 / ring;
    t -= half;
    drawText(ctx, c, CENTER - ring * Math.sin(t), CENTER + ring * Math.cos(t), size, t);
    t -= half;
  });
}

function renderMask(department) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = MASK_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.scale(MASK_SIZE / BASE_PAGE, MASK_SIZE / BASE_PAGE);
  drawLabels(ctx, department);
  const { data } = ctx.getImageData(0, 0, MASK_SIZE, MASK_SIZE);
  const bits = new Uint8Array((MASK_SIZE * MASK_SIZE) / 8);
  for (let i = 0; i < MASK_SIZE * MASK_SIZE; i++) {
    if (data[i * 4 + 3] >= 128) bits[i >> 3] |= 0x80 >> (i & 7);
  }
  return { size: MASK_SIZE, bits };
}

function todayText() {
  const d = new Date();
  return `${d.getFullYear() - 2018}.${d.getMonth() + 1}.${d.getDate()}`;
}

function drawPreview({ department, color }) {
  const canvas = $('preview');
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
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

const readSettings = () => ({
  department: $('department').value.trim(),
  diameterMm: Number($('diameter').value),
  color: $('color').value,
  menuLang: $('menu-lang').value,
});

function refresh() {
  // 前の設定で作ったPDFの案内を残さない
  $('result').textContent = '';
  $('department').setCustomValidity($('department').value.trim() ? '' : '所属名を入力してください');
  const settings = readSettings();
  drawPreview(settings);
  $('size-note').textContent = $('diameter').validity.valid ? `実寸の直径は約${settings.diameterMm}mmです。` : '';
}

form.addEventListener('input', refresh);
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const settings = readSettings();
    const { bytes, fileName } = await buildStampPdf(settings, renderMask(settings.department));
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

refresh();
document.body.dataset.ready = 'true';
