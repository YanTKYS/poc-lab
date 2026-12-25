// 日時の値と読み取り。書かれていない日付や時刻は補わない。
// 値の形：{ d: 'YYYY-MM-DD' | '', t: 'HH:MM' | 'HH:MM:SS' | '', a: 「頃」が付くか, x: 読み取れない部分がある原文 }

export const NO_TIME = Object.freeze({ d: '', t: '', a: false, x: '' });
export const timeValue = (o = {}) => ({ d: o.d ?? '', t: o.t ?? '', a: Boolean(o.a && o.t), x: o.x ?? '' });
export const isEmptyTime = (v) => !v.d && !v.t && !v.x;
export const sameTime = (a, b) => a.d === b.d && a.t === b.t && a.a === b.a && a.x === b.x;

const pad = (n, w = 2) => String(n).padStart(w, '0');
export function validDate(y, m, d) {
  const v = new Date(Date.UTC(y, m - 1, d));
  return y >= 1868 && y <= 9999 && v.getUTCFullYear() === y && v.getUTCMonth() === m - 1 && v.getUTCDate() === d;
}
export const isDate = (s) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s); return Boolean(m) && validDate(+m[1], +m[2], +m[3]); };
export const isTime = (s) => /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(s);
export const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const dayNumber = (d) => Date.parse(`${d}T00:00:00Z`) / 86400000;
/** 時刻を0時からの秒にする */
export const seconds = (t) => { const [h, m, s = 0] = t.split(':').map(Number); return h * 3600 + m * 60 + s; };
/** 日付と時刻がそろっているときだけ、通算の分にする */
export const minutes = (v) => (v.d && v.t ? dayNumber(v.d) * 1440 + seconds(v.t) / 60 : null);

/** この端末の現在日時 */
export function now(date = new Date()) {
  return { d: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`, t: `${pad(date.getHours())}:${pad(date.getMinutes())}`, a: false, x: '' };
}

// ---- 表示 ----
const WEEK = '日月火水木金土';
export const formatDate = (d) => { const [y, m, dd] = d.split('-').map(Number); return `${y}年${m}月${dd}日（${WEEK[new Date(`${d}T00:00:00Z`).getUTCDay()]}）`; };
export const shortDate = (d) => { const [, m, dd] = d.split('-').map(Number); return `${m}/${dd}`; };
export const formatClock = (v) => (v.t ? v.t.replace(/^0/, '') + (v.a ? '頃' : '') : '');
/** 1つの文字列にする。分からない部分は「不明」と書き、原文があれば添える。 */
export function formatTime(v, { year = true } = {}) {
  if (isEmptyTime(v)) return '';
  const known = v.d || v.t;
  const text = [v.d ? (year ? v.d.replaceAll('-', '/') : shortDate(v.d)) : '日付不明', v.t ? formatClock(v) : '時刻不明'].join(' ');
  if (!known) return `日時不明（原文：${v.x}）`;
  return v.x ? `${text}（原文：${v.x}）` : text;
}
/** 分の差を「2時間10分」にする */
export function formatSpan(min) {
  const m = Math.round(Math.abs(min));
  const [d, h, r] = [Math.floor(m / 1440), Math.floor((m % 1440) / 60), m % 60];
  return `${d ? `${d}日` : ''}${h ? `${h}時間` : ''}${r || (!d && !h) ? `${r}分` : ''}`;
}

// ---- 読み取り ----
const ERAS = [
  { names: ['令和', 'R'], base: 2018, from: '2019-05-01', to: '9999-12-31' },
  { names: ['平成', 'H'], base: 1988, from: '1989-01-08', to: '2019-04-30' },
  { names: ['昭和', 'S'], base: 1925, from: '1926-12-25', to: '1989-01-07' },
];
const RE_FULL = /^(令和|平成|昭和|[RHS])?\s*(元|\d{1,4})\s*(?:年|[./-])\s*(\d{1,2})\s*(?:月|[./-])\s*(\d{1,2})\s*日?/i;
const RE_MD = /^(\d{1,2})\s*(?:月|\/)\s*(\d{1,2})\s*日?/;
const RE_CLOCK = /^(午前|午後|AM|PM)?\s*(\d{1,2})\s*(?::|時)\s*(?:(\d{1,2})\s*(?:分|(?::(\d{1,2})(?:\.\d+)?))?|(半))?\s*(AM|PM)?\s*(頃|ごろ|ころ)?$/i;

const clean = (s) => String(s ?? '').normalize('NFKC').replace(/[\s\u3000]+/g, ' ').trim();

/** 日付の部分を読む。戻り値は { d, rest, issue } か null（日付で始まっていない） */
function readDate(s, year) {
  let m = /^(\d{4})(\d\d)(\d\d)(?!\d)/.exec(s);
  let y; let mo; let da; let era = null;
  if (m) [y, mo, da] = [+m[1], +m[2], +m[3]];
  else if ((m = RE_FULL.exec(s)) && (m[1] || /^\d{4}$/.test(m[2]))) {
    era = m[1] && ERAS.find((e) => e.names.includes(m[1].toUpperCase()));
    y = (m[2] === '元' ? 1 : +m[2]) + (era ? era.base : 0);
    [mo, da] = [+m[3], +m[4]];
  } else if (!(m = RE_MD.exec(s)) || RE_FULL.test(s)) return null;
  else {
    [mo, da] = [+m[1], +m[2]];
    if (!year) return { d: '', rest: s.slice(m[0].length), issue: '年の記載がない' };
    y = +year;
  }
  const rest = s.slice(m[0].length);
  const d = `${pad(y, 4)}-${pad(mo)}-${pad(da)}`;
  if (!validDate(y, mo, da) || (era && (d < era.from || d > era.to))) return { d: '', rest, issue: '存在しない日付の' };
  return { d, rest };
}

/** 時刻の部分を読む。24時以降は翌日として扱えるよう over に日数を返す。 */
function readClock(s) {
  const m = RE_CLOCK.exec(s);
  if (!m) return null;
  let h = +m[2];
  const half = (m[1] || m[6] || '').toUpperCase();
  if (half) {
    if (h > 12 || (m[1] && m[6])) return null;
    if (/午後|PM/.test(half) && h < 12) h += 12;
    if (/午前|AM/.test(half) && h === 12) h = 0;
  }
  const mi = m[5] ? 30 : +(m[3] ?? 0);
  if (h > 47 || mi > 59 || +(m[4] ?? 0) > 59) return null;
  return { t: `${pad(h % 24)}:${pad(mi)}${m[4] && +m[4] ? `:${pad(+m[4])}` : ''}`, over: h >= 24 ? 1 : 0, a: Boolean(m[7]), hourOnly: !m[3] && !m[5] };
}

/**
 * 文字列を読む。role が 'time' なら「1520」「930」も時刻とみなす。
 * 戻り値 { d, t, a, x, notes }。読めない部分は捨てずに x（原文）へ残す。
 */
export function parseTimeText(raw, { year = '', role = 'datetime' } = {}) {
  const out = { d: '', t: '', a: false, x: '', notes: [] };
  const src = String(raw ?? '').trim();
  let s = clean(src).replace(/\([日月火水木金土](?:曜日?)?(?:[・･]?祝)?\)/g, ' ').replace(/ +/g, ' ').trim();
  if (!s || /^[-ー―]+$/.test(s)) return out;
  const keep = (note) => { out.x = src; out.notes.push(note); return out; };
  const date = readDate(s, year);
  if (date) {
    const rest = date.rest.replace(/^T(?=\d)/, '').trim();
    if (/^(?:[~〜～\-–―]|から)/.test(rest)) return keep('期間で書かれているため、日時は不明として原文を残します');
    if (date.issue) {
      const c = rest && readClock(rest);
      if (c && !c.over) { out.t = c.t; out.a = c.a; }
      return keep(`${date.issue}ため、日付は不明として原文を残します`);
    }
    out.d = date.d;
    s = rest;
    if (!s) return out;
  }
  let clock = readClock(s);
  if (!clock && role === 'time' && /^\d{3,4}$/.test(s)) {
    clock = readClock(`${s.slice(0, -2)}:${s.slice(-2)}`);
    if (clock) out.notes.push(`「${src}」を${clock.t}と読みました`);
  }
  if (!clock) return keep(out.d ? '時刻を読み取れないため、時刻は不明として原文を残します' : '日時として読み取れないため、原文を残します');
  if (clock.over && !out.d) return { ...keep('24時以降の表記ですが、日付がないため原文を残します'), over: { t: clock.t, a: clock.a } };
  out.t = clock.t;
  out.a = clock.a;
  if (clock.over) { out.d = addDays(out.d, 1); out.x = src; out.notes.push('24時以降の表記を翌日の時刻にしました'); }
  if (clock.hourOnly) { out.x = src; out.notes.push('分の記載がないため0分とし、原文を残します'); }
  return out;
}

/** 画面の日付欄と時刻欄から値を作る。読めない時刻は「時刻不明」とし、原文を残す。 */
export function fromInputs(date, clock) {
  const v = parseTimeText(clock, { role: 'time' });
  const d = isDate(date) ? date : v.d;
  if (v.over && d) return { value: { d: addDays(d, 1), t: v.over.t, a: v.over.a, x: '' }, note: '24時以降の表記を翌日の時刻にしました' };
  return { value: { d, t: v.t, a: v.a, x: v.t && v.notes[0]?.startsWith('分の記載') ? '' : v.x }, note: v.x && !v.t ? `「${v.x}」は時刻として読めないため、時刻不明とし、原文を残しました` : '' };
}

/** Excel の日付シリアルを日付と時刻に分ける */
export function fromSerial(n, date1904 = false) {
  let total = Math.round((n + (date1904 ? 1462 : 0)) * 86400);
  if (total < 60 * 86400) total += 86400; // 1900-02-29 の扱いの違い
  const day = Math.floor(total / 86400);
  const sec = total - day * 86400;
  const t = `${pad(Math.floor(sec / 3600))}:${pad(Math.floor(sec / 60) % 60)}`;
  return { d: new Date((day - 25569) * 86400000).toISOString().slice(0, 10), t: sec % 60 ? `${t}:${pad(sec % 60)}` : t };
}
export const toSerialDate = (d) => dayNumber(d) + 25569;
export const toSerialTime = (t) => seconds(t) / 86400;

/**
 * 表の1セルを読む。cell: { s: 表示文字列, n?: 数値, k?: 'date' | 'time' | 'datetime' }
 */
export function parseTimeCell(cell, opt = {}) {
  if (!cell || (cell.s === '' && cell.n === undefined)) return { ...NO_TIME, notes: [] };
  const { n, k } = cell;
  if (n === undefined) return parseTimeText(cell.s, opt);
  const out = { ...NO_TIME, notes: [] };
  const hasTime = Math.abs(n - Math.round(n)) > 1e-9;
  if (k) {
    if (n < 0) return { ...out, x: cell.s, notes: ['日時として読み取れないため、原文を残します'] };
    const v = fromSerial(n, cell.date1904);
    if (n < 1 && k !== 'date') return { ...out, t: v.t };
    if (n < 2 && k === 'time') return { ...out, x: cell.s, over: { t: v.t, a: false }, notes: ['24時以降の表記ですが、日付がないため原文を残します'] };
    out.d = v.d;
    if (k === 'time') { out.t = v.t; if (opt.role !== 'time') out.notes.push('セルに表示されていない日付を使いました'); else out.d = ''; } else if (k === 'datetime') {
      out.t = v.t;
      if (!hasTime) out.notes.push('0:00は、時刻が入力されていないためかもしれません');
    } else if (hasTime) { out.t = v.t; out.notes.push('セルに表示されていない時刻を使いました'); }
    return out;
  }
  // 書式のない数値
  if (opt.role === 'time') {
    if (n >= 0 && n < 1 && (hasTime || n === 0)) return { ...out, t: fromSerial(n).t, notes: ['数値を時刻に変換しました'] };
    return parseTimeText(String(n), opt);
  }
  if (Number.isInteger(n) && n >= 18680101 && n <= 99991231) return parseTimeText(String(n), opt);
  if (n >= 32874 && n < 73051) { const v = fromSerial(n, cell.date1904); return { ...out, d: v.d, t: hasTime ? v.t : '', notes: ['数値を日付に変換しました'] }; }
  return { ...out, x: cell.s, notes: ['日時として読み取れないため、原文を残します'] };
}

// ---- 並べ替え ----
/** 日時がそろう → その日の時刻不明 → 日付不明 の順。同じ日時は 0 を返し、呼ぶ側で登録順にする。 */
export function compareTime(a, b) {
  if (a.d !== b.d) { if (!a.d) return 1; if (!b.d) return -1; return a.d < b.d ? -1 : 1; }
  if (!a.t !== !b.t) return a.t ? -1 : 1;
  if (a.t === b.t) return 0;
  return seconds(a.t) - seconds(b.t);
}
