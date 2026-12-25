// 文字の幅と折り返し。全角=1em・半角=0.5em の等幅フォントを使うので、端末で測らずに計算できる。
// 画面・印刷・PNG・SVG・PPTX で同じ位置で折り返すための前提。
export const FONT = '"BIZ UDGothic", "BIZ UDゴシック", "MS Gothic", "ＭＳ ゴシック", "IPAGothic", "Noto Sans Mono CJK JP", monospace';
export const PPTX_FONT = 'BIZ UDゴシック';

const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });
const chars = (s) => Array.from(segmenter.segment(s), (g) => g.segment); // 異体字セレクタ付きの漢字を割らない
const em = (g) => (/^[\u0020-\u007e\uff61-\uff9f]/.test(g) ? 0.5 : 1);

export const textWidth = (s, size) => chars(s).reduce((w, g) => w + em(g), 0) * size;

export function wrap(text, size, maxWidth) {
  const lines = [];
  for (const row of String(text).split('\n')) {
    let line = '';
    let w = 0;
    for (const g of chars(row)) {
      const gw = em(g) * size;
      if (line && w + gw > maxWidth + 0.01) { lines.push(line); line = ''; w = 0; }
      line += g;
      w += gw;
    }
    lines.push(line);
  }
  return lines;
}
export const LINE = 1.35; // 行の高さ（文字の大きさに対する比）
