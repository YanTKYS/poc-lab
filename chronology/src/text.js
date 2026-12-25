// 文字の幅と折り返し。全角=1em・半角=0.5em の等幅フォントを使い、端末で測らずに計算する。
// 画面・印刷・PNG・SVG・PPTX で同じ配置になるための前提。
export const FONT = '"BIZ UDGothic", "BIZ UDゴシック", "MS Gothic", "ＭＳ ゴシック", "IPAGothic", "Noto Sans Mono CJK JP", monospace';
export const PPTX_FONT = 'BIZ UDゴシック';
export const LINE = 1.35; // 行の高さ（文字の大きさに対する比）

const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });
// 結合文字・絵文字・異体字があるときだけ、文字の区切りを調べる
const chars = (s) => (/[\u0300-\u036f\u200d\u3099\u309a\ufe00-\ufe0f\ud800-\udfff]/.test(s) ? Array.from(segmenter.segment(s), (g) => g.segment) : Array.from(s));
const em = (g) => { const c = g.charCodeAt(0); return (c >= 0x20 && c <= 0x7e) || (c >= 0xff61 && c <= 0xff9f) ? 0.5 : 1; };
export const textWidth = (s, size) => chars(s).reduce((w, g) => w + em(g), 0) * size;

const NG_HEAD = new Set('、。，．,.）」』】〕］｝)]}・：；？！ー々ぁぃぅぇぉっゃゅょァィゥェォッャュョ');
const NG_TAIL = new Set('（「『【〔［｛([{');
const WORD = /[A-Za-z0-9]/;
/** 折り返す。句読点などで行が始まらず、始めのかっこで行が終わらず、IDや数字の途中で切れないようにする。 */
export function wrap(text, size, maxWidth) {
  const lines = [];
  for (const row of String(text).replace(/\t/g, '  ').split('\n')) {
    let line = [];
    let w = 0;
    for (const g of chars(row)) {
      const gw = em(g) * size;
      if (line.length && w + gw > maxWidth + 0.01) {
        if (/\s/.test(g)) { line.push(g); continue; } // 空白は行末に残す
        let at = line.length;
        if (WORD.test(g)) while (at > 0 && line.length - at < 12 && WORD.test(line[at - 1])) at -= 1;
        if (at === line.length && NG_HEAD.has(g) && !NG_HEAD.has(line[at - 1])) at -= 1;
        while (at > 0 && NG_TAIL.has(line[at - 1])) at -= 1;
        if (at < 2 || line.length - at >= 12) at = line.length;
        const carry = line.splice(at);
        lines.push(line.join(''));
        line = carry;
        w = carry.reduce((a, c) => a + em(c) * size, 0);
      }
      line.push(g);
      w += gw;
    }
    lines.push(line.join(''));
  }
  return lines;
}
/** 1行に収め、はみ出すときは末尾を「…」にする */
export function clip(text, size, maxWidth) {
  const s = String(text).replace(/\s+/g, ' ');
  if (textWidth(s, size) <= maxWidth) return s;
  let out = '';
  let w = size;
  for (const g of chars(s)) { w += em(g) * size; if (w > maxWidth) break; out += g; }
  return `${out}…`;
}
/** 先頭の n 文字。省いたときは「…」を付ける。 */
export function head(text, n) {
  const g = chars(text);
  return g.length > n ? { text: `${g.slice(0, n).join('')}…`, cut: true } : { text, cut: false };
}
