// CSV と貼り付け（タブ区切り）を表にする。1セルは { s: 文字列 }。
const MAX_CELLS = 2_000_000;

/** 文字コードを判定して文字列にする。encoding: 'auto' | 'utf-8' | 'shift_jis' */
export function decodeText(bytes, encoding = 'auto') {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(bytes), encoding: 'UTF-16' };
  if (encoding === 'shift_jis') return { text: new TextDecoder('shift_jis').decode(bytes), encoding: 'CP932（Shift_JIS）' };
  if (encoding === 'utf-8') return { text: new TextDecoder('utf-8').decode(bytes), encoding: 'UTF-8' };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'UTF-8' };
  } catch {
    return { text: new TextDecoder('shift_jis').decode(bytes), encoding: 'CP932（Shift_JIS）' };
  }
}

function delimiterOf(text) {
  const line = /^(?:[^\r\n"]|"(?:[^"]|"")*")*/.exec(text)[0].replace(/"(?:[^"]|"")*"/g, '');
  const n = (c) => line.split(c).length;
  return ['\t', ',', ';'].reduce((a, b) => (n(b) > n(a) ? b : a));
}

/** 引用符・セル内改行に対応した読み取り。閉じていない引用符は warnings で知らせる。 */
export function parseDelimited(text, delimiter = delimiterOf(text)) {
  const src = text.replace(/^\ufeff/, '');
  const rows = [];
  const warnings = [];
  let row = [];
  let i = 0;
  let count = 0;
  while (i < src.length) {
    let v = '';
    if (src[i] === '"') {
      i += 1;
      for (;;) {
        const q = src.indexOf('"', i);
        if (q < 0) { v += src.slice(i); i = src.length; warnings.push('閉じていない引用符（"）があります。最後の行の内容を確認してください。'); break; }
        v += src.slice(i, q);
        i = q + 1;
        if (src[i] !== '"') break;
        v += '"';
        i += 1;
      }
    }
    let j = i;
    while (j < src.length && src[j] !== delimiter && src[j] !== '\n' && src[j] !== '\r') j += 1;
    v += src.slice(i, j);
    i = j;
    row.push({ s: v.replace(/\r\n?/g, '\n') });
    if ((count += 1) > MAX_CELLS) throw new Error('表が大きすぎます');
    if (src[i] === delimiter) { i += 1; if (i === src.length) row.push({ s: '' }); continue; }
    if (src[i] === '\r') i += 1;
    if (src[i] === '\n') i += 1;
    rows.push(row);
    row = [];
  }
  if (row.length) rows.push(row);
  return { rows, warnings };
}
