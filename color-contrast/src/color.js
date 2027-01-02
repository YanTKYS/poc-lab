// 色の計算：sRGBの伝達関数、相対輝度とコントラスト比（WCAG 2.2）、色覚の参考シミュレーション、グレースケール。
// 式と係数の出典・利用条件は README.md の「計算方法と根拠」を参照。

/** sRGB（0〜255）を線形の値（0〜1）にする */
export const toLinear = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const LINEAR = Float64Array.from({ length: 256 }, (_, v) => toLinear(v));

// 線形の値を sRGB の整数へ四捨五入する。毎回べき乗を計算すると遅いので、境目の値と、あたりを付ける表を先に作る。
const EDGE = Float64Array.from({ length: 257 }, (_, v) => (v === 0 ? -Infinity : v === 256 ? Infinity : toLinear(v - 0.5)));
const STEPS = 4095;
const GUESS = new Uint8Array(STEPS + 1);
for (let i = 0, v = 0; i <= STEPS; i++) { while (i / STEPS >= EDGE[v + 1]) v++; GUESS[i] = v; }
/** 線形の値を sRGB（0〜255の整数）にする。0〜1の外は端の値に丸める */
export function toSrgb(x) {
  if (!(x > 0)) return 0;
  if (x >= 1) return 255;
  let v = GUESS[(x * STEPS) | 0];
  while (x >= EDGE[v + 1]) v++;
  return v;
}

/** 相対輝度（0〜1） */
export const luminance = ([r, g, b]) => 0.2126 * LINEAR[r] + 0.7152 * LINEAR[g] + 0.0722 * LINEAR[b];
/** コントラスト比（1〜21）。2色の順番は問わない */
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
/** 表示用。切り上がって目安を満たしたように見えないよう、小数第3位以下を切り捨てる */
export const ratioText = (r) => (Math.floor(r * 100 + 1e-9) / 100).toFixed(2);

/** HEX（#rgb・#rrggbb、#の省略と全角も可）を [r, g, b] にする。読めなければ null */
export function parseHex(text) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(text).normalize('NFKC').trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}
export const toHex = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}`;

// 1型・2型：Machado, Oliveira, Fernandes (2009) の程度1.0の行列。線形RGBに掛ける。
// 値は colour-science 0.4.7（BSD 3-Clause、Copyright 2013 Colour Developers）から写した。条文は licenses/ にある。
const MACHADO = {
  p: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  d: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.011820, 0.042940, 0.968881],
};
// 3型：Brettel, Viénot, Mollon (1997)。色を2つの面のどちらかへ移す。side が0以上なら行列 a、負なら b を線形RGBに掛ける。
// 係数は libDaltonLens（パブリックドメイン）の計算済みの値。
const BRETTEL_T = {
  side: [0.03901, -0.02788, -0.01113],
  a: [1.01277, 0.13548, -0.14826, -0.01243, 0.86812, 0.14431, 0.07589, 0.80500, 0.11911],
  b: [0.93678, 0.18979, -0.12657, 0.06154, 0.81526, 0.12320, -0.37562, 1.12767, 0.24796],
};

/** 見え方の種類。画面にもこの順で並べる */
export const VIEWS = [
  { key: 'o', name: '元の画像', note: '' },
  { key: 'p', name: 'P型（1型）', note: '赤と緑が似て見え、赤は暗く見えやすい' },
  { key: 'd', name: 'D型（2型）', note: '赤と緑が似て見えやすい' },
  { key: 't', name: 'T型（3型）', note: '青と緑、黄と薄い赤紫が似て見えやすい' },
  { key: 'g', name: 'グレースケール', note: '明るさ（相対輝度）だけを残した表示' },
];

/** RGBA の画素列を、指定した見え方に変えて out に書く（不透明な画素だけを渡す） */
export function simulate(key, src, out) {
  for (let i = 0; i < src.length; i += 4) {
    const r = LINEAR[src[i]], g = LINEAR[src[i + 1]], b = LINEAR[src[i + 2]];
    out[i + 3] = 255;
    if (key === 'g') { out[i] = out[i + 1] = out[i + 2] = toSrgb(0.2126 * r + 0.7152 * g + 0.0722 * b); continue; }
    if (key === 'o') { out[i] = src[i]; out[i + 1] = src[i + 1]; out[i + 2] = src[i + 2]; continue; }
    const s = BRETTEL_T.side;
    const m = key === 't' ? (s[0] * r + s[1] * g + s[2] * b >= 0 ? BRETTEL_T.a : BRETTEL_T.b) : MACHADO[key];
    out[i] = toSrgb(m[0] * r + m[1] * g + m[2] * b);
    out[i + 1] = toSrgb(m[3] * r + m[4] * g + m[5] * b);
    out[i + 2] = toSrgb(m[6] * r + m[7] * g + m[8] * b);
  }
  return out;
}
/** 1色だけを変える */
export const simulateColor = (key, rgb) => [...simulate(key, [...rgb, 255], [0, 0, 0, 0]).slice(0, 3)];
