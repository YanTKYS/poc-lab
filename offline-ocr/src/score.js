// 正解テキストとの照合。CER = 編集距離 ÷ 正解の文字数。
/** 全角・半角をそろえ（NFKC）、空白と改行を除く。横線の種類の違いもそろえる。 */
export const normalize = (s) => String(s).normalize('NFKC').replace(/[‐‑‒–—―−]/g, '-').replace(/[〜∼]/g, '~').replace(/\s+/g, '');

/** 編集距離と、内訳（誤読・欠落・余分） */
export function align(truth, text) {
  const [a, b] = [Array.from(truth), Array.from(text)];
  const w = b.length + 1;
  const d = new Uint32Array((a.length + 1) * w);
  for (let j = 0; j < w; j++) d[j] = j;
  for (let i = 1; i <= a.length; i++) {
    d[i * w] = i;
    for (let j = 1; j < w; j++) d[i * w + j] = Math.min(d[(i - 1) * w + j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), d[(i - 1) * w + j] + 1, d[i * w + j - 1] + 1);
  }
  let [i, j] = [a.length, b.length];
  const out = { distance: d[i * w + j], length: a.length, wrong: 0, missing: 0, extra: 0, pairs: [] };
  while (i || j) {
    const here = d[i * w + j];
    if (i && j && here === d[(i - 1) * w + j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) { if (a[i - 1] !== b[j - 1]) { out.wrong += 1; out.pairs.push(`${a[i - 1]}→${b[j - 1]}`); } i -= 1; j -= 1; } else if (i && here === d[(i - 1) * w + j] + 1) { out.missing += 1; i -= 1; } else { out.extra += 1; j -= 1; }
  }
  return out;
}
/** 読み順を無視した一致の割合（文字の種類と個数）。CERと差が大きいときは、順番の入れ替わりを疑う。 */
export function bag(truth, text) {
  const count = new Map();
  for (const c of text) count.set(c, (count.get(c) ?? 0) + 1);
  let hit = 0;
  for (const c of truth) { const n = count.get(c) ?? 0; if (n) { hit += 1; count.set(c, n - 1); } }
  return truth.length ? hit / Array.from(truth).length : 1;
}
export function score(truth, text, keys = []) {
  const [t, x] = [normalize(truth), normalize(text)];
  const a = align(t, x);
  const lost = keys.filter((k) => !x.includes(normalize(k)));
  return { cer: a.distance / a.length, wrong: a.wrong, missing: a.missing, extra: a.extra, bag: bag(t, x), keys: keys.length - lost.length, total: keys.length, lost, pairs: a.pairs };
}
