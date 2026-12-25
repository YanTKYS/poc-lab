// 回覧印の寸法と縦書きの描画（単位は mm、原点は左上）。
// 様式は benri の「PDF簡易操作」→「検収・回覧」（benri PR #220 の StampDesign）に合わせている。
// 高さと幅の初期値（index.html）だけは、実物の採寸に合わせて benri と変えている。
export const MAX_ITEMS = 12;
export const MAX_SLOTS = 5;
export const MAX_WIDTH_MM = 420; // A3の長辺
export const MIN_TEXT_MM = 1.8; // 約5pt。これより小さい文字は、読めるか確かめるよう案内する

export const TOO_SMALL_MM = 1; // テキスト印・氏名欄では、これより小さいと読めないため作成しない

export const defaultItems = () => [
  { title: '参事・課長', slots: 1 },
  { title: '主幹・係長', slots: 1 },
  { title: '係員', slots: 2 },
];

export const OUTER_LINE = 0.4;
export const INNER_LINE = 0.25;

// 押印欄は「マス数 × 1マス分の幅」の1つの空白欄で、内側に区切り線は持たない
export function circulationLayout({ items, heightMm, slotWidthMm, titleWidthMm }) {
  let x = 0;
  const cells = [];
  for (const { title, slots } of items) {
    cells.push({ type: 'title', title, x, width: titleWidthMm });
    x += titleWidthMm;
    cells.push({ type: 'slot', x, width: slotWidthMm * slots });
    x += slotWidthMm * slots;
  }
  return { widthMm: x, heightMm, cells };
}

// 外枠と、欄の境目の縦線。プレビューとPDFの両方がここを参照する
export function circulationLines({ widthMm, heightMm, cells }) {
  const o = OUTER_LINE;
  return {
    outer: { width: o, rect: [o / 2, o / 2, widthMm - o, heightMm - o] },
    inner: { width: INNER_LINE, lines: cells.slice(1).map(({ x }) => [x, o, x, heightMm - o]) },
  };
}

// 縦書きの文字の大きさと列数を決める。文字は省略せず、1列で小さくなりすぎる場合は列を増やす
export function fitVertical(count, width, height) {
  let best = { size: 0, rows: count, columns: 1 };
  for (let columns = 1; columns <= count; columns++) {
    const rows = Math.ceil(count / columns);
    const size = Math.min(width / columns, height / rows);
    if (size > best.size + 0.01) best = { size, rows, columns };
  }
  return best;
}

// 異体字セレクタ・結合文字を、もとの文字と分けずに1文字として扱う
export const splitChars = (text) => Array.from(new Intl.Segmenter('ja', { granularity: 'grapheme' }).segment(text), (s) => s.segment);

const FONT = '"Yu Gothic", "Meiryo", "Hiragino Kaku Gothic ProN", "Noto Sans CJK JP", sans-serif';
const ROTATED_CHARS = /^[ー－―‐\-—–〜～~…‥（）()「」『』【】〔〕［］[\]〈〉《》＜＞<>：:；;＝=]$/;
const SMALL_KANA = /^[ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ]$/;

// テキスト印・氏名欄用に、100pxのフォントを指定する。上下の中央に置くためのベースライン位置を返す
export function useFont(ctx) {
  ctx.font = `500 100px ${FONT}`;
  const m = ctx.measureText('国');
  return (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
}

function drawVerticalText(ctx, text, x, y, width, height) {
  const chars = splitChars(text.trim());
  if (!chars.length) return Infinity;
  const fit = fitVertical(chars.length, width, height);
  const pitch = Math.min(height / fit.rows, fit.size * 1.5);
  const top = y + (height - pitch * fit.rows) / 2;
  const right = x + (width + fit.size * fit.columns) / 2;
  // フォントは100pxで指定して縮小する（mm単位の小さい値では、文字の大きさや実測値が丸められるため）
  const k = (fit.size * 0.94) / 100; // 隣の文字・枠線に触れないよう、枠よりわずかに小さく描く
  ctx.font = `bold 100px ${FONT}`;
  ctx.textAlign = 'center';
  // 上下の中央は、漢字の実測値から求める（'middle' はフォントごとに位置がずれる）
  const m = ctx.measureText('国');
  const baseline = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
  chars.forEach((char, i) => {
    ctx.save();
    ctx.translate(right - fit.size * (Math.floor(i / fit.rows) + 0.5), top + pitch * ((i % fit.rows) + 0.5));
    ctx.scale(k, k);
    if (ROTATED_CHARS.test(char)) ctx.rotate(Math.PI / 2);
    else if (SMALL_KANA.test(char)) ctx.translate(10, -10);
    else if (char === '、' || char === '。') ctx.translate(60, -60);
    ctx.fillText(char, 0, baseline, 100 / 0.94);
    ctx.restore();
  });
  return fit.size;
}

// 役職名だけを描き、最も小さい文字の大きさ（mm）を返す
export function drawTitles(ctx, layout) {
  const sizes = layout.cells.filter((c) => c.type === 'title').map(({ title, x, width }) => {
    const padX = width * 0.12;
    const padY = 0.8;
    return drawVerticalText(ctx, title, x + padX, padY, width - padX * 2, layout.heightMm - padY * 2);
  });
  return Math.min(...sizes);
}

export function strokeLines(ctx, { outer, inner }) {
  ctx.lineWidth = outer.width;
  ctx.strokeRect(...outer.rect);
  ctx.lineWidth = inner.width;
  for (const [x1, y1, x2, y2] of inner.lines) {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
}

export function drawCirculation(ctx, layout) {
  strokeLines(ctx, circulationLines(layout));
  return drawTitles(ctx, layout);
}
