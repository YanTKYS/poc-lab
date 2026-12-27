// 2つの計算方式（DuckDB・JavaScript）で共通の決まり：数値の形、判定の種類、出力の列、上限。
export const TEXT = 'text';
export const NUMBER = 'number';

// 数値とみなす形：符号（＋－△▲）、3桁ごとのカンマ、小数6桁まで。整数部は24桁まで。DuckDB（RE2）と共通の書き方にする
const BODY = '(\\d{1,3}(,\\d{3}){1,7}|\\d{1,24})(\\.\\d{1,6})?';
export const NUMERIC = `^[ 　]*[-+△▲−]?${BODY}[ 　]*$`;
export const LEADING_ZERO = '^[ 　]*0\\d';
export const LONG_DIGITS = '^[ 　]*\\d{16,}[ 　]*$';
export const BLANK = '^[ 　]*$';

/** 番号・コードらしい見出しの列は、中身が数字だけでも文字列にする */
const CODE_NAME = /番号|コード|記号|郵便|電話|[Cc]ode|CODE|\bID\b|\bNo\b|№|年度|年月|日付|[Ii][Dd]$/;

/** 列の型の案。迷うものは文字列にする。決めるのは利用者 */
export function suggest({ name, filled, numeric, zero, long }) {
  if (!filled || numeric < filled) return { type: TEXT, why: filled && numeric ? '数値でない値がある' : '' };
  if (zero) return { type: TEXT, why: '先頭が0の値がある' };
  if (long) return { type: TEXT, why: '16桁以上の値がある' };
  if (CODE_NAME.test(name)) return { type: TEXT, why: '番号・コードらしい列名' };
  return { type: NUMBER, why: 'すべて数値の形' };
}

export const CATEGORIES = [
  { id: 1, label: '一致', note: '1件対1件で、比べた列も同じ' },
  { id: 2, label: '値が違う', note: '1件対1件だが、比べた列に違いがある' },
  { id: 3, label: '複数対応', note: '同じキーがどちらかに2件以上ある。全部の組合せを出す' },
  { id: 4, label: 'Aだけ', note: 'Bに同じキーがない' },
  { id: 5, label: 'Bだけ', note: 'Aに同じキーがない' },
  { id: 6, label: 'Aのキーが空欄', note: '突合していない' },
  { id: 7, label: 'Bのキーが空欄', note: '突合していない' },
];

export const LIMITS = {
  warnBytes: 50_000_000, // これを超えたら、読み込む前に確かめる
  maxBytes: 200_000_000, // これを超えたら読み込まない（確かめたのは159MBと107MBの組合せまで）
  maxPairs: 2_000_000, // 複数対応の組合せを含む、結果の行数
  excelRows: 1_048_576,
};

export const tooMany = (n) => new Error(`結果が${n.toLocaleString('ja-JP')}行になるため、計算せずに止めました（上限${LIMITS.maxPairs.toLocaleString('ja-JP')}行）。同じキーが両方に多数あります。キーの列を増やすか、先に「重複を探す」で確かめてください`);
