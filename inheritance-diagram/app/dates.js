// 日付の読み取り。入力の不整合（死亡日が出生日より前など）を知らせるためだけに使う。
// 図には入力された文字をそのまま出し、読み取れなくても入力は拒まない。

const ERAS = [
  { names: ['令和', 'R', 'r'], base: 2018, from: 20190501, to: 99991231 },
  { names: ['平成', 'H', 'h'], base: 1988, from: 19890108, to: 20190430 },
  { names: ['昭和', 'S', 's'], base: 1925, from: 19261225, to: 19890107 },
  { names: ['大正', 'T', 't'], base: 1911, from: 19120730, to: 19261224 },
  { names: ['明治', 'M', 'm'], base: 1867, from: 18680125, to: 19120729 },
];

const PATTERN = /^(令和|平成|昭和|大正|明治|[RHSTMrhstm])?(元|\d{1,4})(?:年|[./-])(\d{1,2})(?:月|[./-])(\d{1,2})日?$/;

// 年月日がそろった日付だけを yyyymmdd の数値にする。読み取れなければ null
export function parseDate(text) {
  const s = String(text ?? '').normalize('NFKC').replace(/\s/g, '');
  const m = PATTERN.exec(s);
  if (!m) return null;
  const era = m[1] && ERAS.find((e) => e.names.includes(m[1]));
  if (!era && !/^\d{4}$/.test(m[2])) return null;
  const year = (m[2] === '元' ? 1 : Number(m[2])) + (era ? era.base : 0);
  const month = Number(m[3]);
  const day = Number(m[4]);
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  const value = year * 10000 + month * 100 + day;
  if (era && (value < era.from || value > era.to)) return null;
  return value;
}

// 年月日の形で書かれているのに、存在しない日付（2月30日、昭和70年など）
export function looksInvalid(text) {
  const s = String(text ?? '').normalize('NFKC').replace(/\s/g, '');
  return PATTERN.test(s) && parseDate(s) === null;
}
