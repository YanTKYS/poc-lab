// 氏名欄付き回覧印の寸法と描画（単位は mm、原点は左上）。
// 1つのセルは、上の細い氏名欄と、その下の空白の押印欄の組。
import { INNER_LINE, OUTER_LINE, useFont } from './circulation.js';

export const MAX_ROWS = 5;
export const MAX_COLUMNS = 10;

const MIN_STRETCH = 0.65; // 長い氏名は、まず幅をここまで詰める（長体）

export function nameTableLayout({ names, cellWidthMm, nameHeightMm, slotHeightMm }) {
  const rowHeight = nameHeightMm + slotHeightMm;
  return {
    widthMm: names[0].length * cellWidthMm,
    heightMm: names.length * rowHeight,
    cells: names.flatMap((row, r) => row.map((name, c) => ({ name, x: c * cellWidthMm, y: r * rowHeight, width: cellWidthMm, height: nameHeightMm }))),
    rowYs: names.flatMap((_, r) => [r * rowHeight, r * rowHeight + nameHeightMm]).slice(1),
    columnXs: names[0].map((_, c) => c * cellWidthMm).slice(1),
  };
}

export function nameTableLines({ widthMm, heightMm, rowYs, columnXs }) {
  const o = OUTER_LINE;
  return {
    outer: { width: o, rect: [o / 2, o / 2, widthMm - o, heightMm - o] },
    inner: {
      width: INNER_LINE,
      lines: [...rowYs.map((y) => [o, y, widthMm - o, y]), ...columnXs.map((x) => [x, o, x, heightMm - o])],
    },
  };
}

// 氏名だけを左寄せで描き、最も小さい文字の大きさ（mm）を返す
export function drawNames(ctx, { cells }) {
  const baseline = useFont(ctx);
  ctx.textAlign = 'left';
  let min = Infinity;
  for (const { name, x, y, width, height } of cells) {
    if (!name) continue;
    const pad = 0.8;
    const fit = (width - pad * 2) / (ctx.measureText(name).width / 100); // 幅を詰めずに収まる大きさ
    const size = Math.min(height * 0.7, fit / MIN_STRETCH);
    ctx.save();
    ctx.translate(x + pad, y + height / 2);
    ctx.scale((size / 100) * Math.min(1, fit / size), size / 100);
    ctx.fillText(name, 0, baseline);
    ctx.restore();
    min = Math.min(min, size);
  }
  return min;
}
