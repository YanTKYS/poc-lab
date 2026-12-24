// 印影の寸法（単位は pt、原点は左下）。直径30mmのとき1ページが 90×90pt になる基準の座標で定義し、
// 直径に応じて全体を拡大・縮小する。プレビューとPDF生成の両方がここを参照する。
export const BASE_MM = 30;
export const BASE_PAGE = 90;
export const CENTER = 45;
export const LINE = 1.2;
// 外側の円は、線の外縁がちょうど直径30mm（85.04pt）になる半径
export const R_OUTER = (BASE_MM * 72) / 25.4 / 2 - LINE / 2;
// 内側の円は、線の外縁までが半径約9.4mm（実物の採寸に合わせて10mm以内）。外周に文字を置く幅を約5.2mm確保する
export const R_INNER = 26;
// 日付欄は、実機で成功した v0.2 と同じ位置・文字サイズ
export const DATE_RECT = [9, 35, 81, 55];
export const DATE_SIZE = 16;

const BAND = 10; // 中央から日付帯の罫線までの距離
const chord = (r) => Math.sqrt(r * r - BAND * BAND);

// 日付帯の罫線 [x1, y1, x2, y2]
export const BAND_LINES = [BAND, -BAND].map((dy) => {
  const w = chord(R_OUTER);
  return [CENTER - w, CENTER + dy, CENTER + w, CENTER + dy];
});

// 内側の円は日付帯で途切れる。上下の弧の [開始角, 終了角]（ラジアン、反時計回り）
const a = Math.asin(BAND / R_INNER);
export const INNER_ARCS = [[a, Math.PI - a], [Math.PI + a, 2 * Math.PI - a]];

// 円弧を3次ベジェ曲線に分割する。戻り値は [始点x, 始点y] と [x1,y1,x2,y2,x3,y3] の配列
export function arcToBezier(r, from, to) {
  const n = Math.ceil((to - from) / (Math.PI / 2));
  const step = (to - from) / n;
  const k = (4 / 3) * Math.tan(step / 4);
  const curves = [];
  for (let i = 0; i < n; i++) {
    const s = from + step * i;
    const e = s + step;
    const [cs, ss, ce, se] = [Math.cos(s), Math.sin(s), Math.cos(e), Math.sin(e)];
    curves.push([cs - k * ss, ss + k * cs, ce + k * se, se - k * ce, ce, se].map((v) => CENTER + r * v));
  }
  return { start: [CENTER + r * Math.cos(from), CENTER + r * Math.sin(from)], curves };
}

export const pageSize = (mm) => (BASE_PAGE * mm) / BASE_MM;
