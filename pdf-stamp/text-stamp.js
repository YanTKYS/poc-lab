// テキスト印（自由記入）の文字の配置と描画（単位は mm、原点は左上）。枠線はない。
import { MIN_TEXT_MM, TOO_SMALL_MM, splitChars, useFont } from './circulation.js';

const PAD = 0.5; // 左右の余白
const LINE_HEIGHT = 1.25;

const NO_LINE_START = /^[、。，．,.）)」』】〕］\]・：；ー]$/;

// 幅 max（文字の大きさを1とした長さ）で折り返す。句読点や閉じ括弧が行頭に来るときは、前の1文字も次の行へ送る
function wrap(line, max, measure) {
  const rows = [''];
  for (const char of splitChars(line)) {
    const last = rows[rows.length - 1];
    if (last && measure(last + char) > max) {
      const chars = splitChars(last);
      const carry = NO_LINE_START.test(char) && chars.length > 1 ? chars.pop() : '';
      rows.splice(-1, 1, chars.join(''), carry + char);
    } else rows[rows.length - 1] = last + char;
  }
  return rows;
}

/**
 * 全行を同じ大きさにし、枠に収まる最大の大きさを決める。入力した改行は必ず残す。
 * 折り返さないと MIN_TEXT_MM より小さくなるときだけ、長い行を折り返す（文字は省略しない）。
 * @param {(text: string) => number} measure 大きさ1で描いたときの幅
 */
export function textLayout({ text, widthMm, heightMm }, measure) {
  const lines = text.replace(/\r\n?/g, '\n').trimEnd().split('\n');
  const room = widthMm - PAD * 2;
  const sizeFor = (rows) => Math.min(heightMm / rows.length / LINE_HEIGHT, room / Math.max(...rows.map(measure), 0.001));
  let rows = lines;
  let size = sizeFor(rows);
  if (size < MIN_TEXT_MM) {
    // 行数を1つずつ増やし、その行数の高さで折り返しても収まる最初の大きさを使う
    for (let n = lines.length + 1; heightMm / n / LINE_HEIGHT > Math.max(size, TOO_SMALL_MM); n++) {
      const max = room / (heightMm / n / LINE_HEIGHT);
      const wrapped = lines.flatMap((line) => wrap(line, max, measure));
      if (wrapped.length <= n) {
        rows = wrapped;
        size = sizeFor(rows);
        break;
      }
    }
  }
  return { widthMm, heightMm, rows, size, wrapped: rows.length > lines.length };
}

export function measureWith(ctx) {
  useFont(ctx);
  return (text) => ctx.measureText(text).width / 100;
}

export function drawText(ctx, { widthMm, heightMm, rows, size }, align) {
  const baseline = useFont(ctx);
  ctx.textAlign = align;
  const pitch = size * LINE_HEIGHT;
  const x = align === 'left' ? PAD : widthMm / 2;
  rows.forEach((row, i) => {
    ctx.save();
    ctx.translate(x, heightMm / 2 + pitch * (i - (rows.length - 1) / 2));
    ctx.scale(size / 100, size / 100);
    ctx.fillText(row, 0, baseline);
    ctx.restore();
  });
}
