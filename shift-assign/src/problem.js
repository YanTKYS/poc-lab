// 割当の条件（職員・日程・決まり）の形と、入力の検査。
//
// problem = {
//   gap: 0,              担当した日のあと、最低あける日数（0 = 制限なし）
//   priority: 'wish',    'wish' = 希望を優先、'even' = 回数の均等を優先
//   staff: [{ id, name, exp, max, marks }],  max は担当上限（null = なし）
//   slots: [{ date, frame, need, exp }],     exp は need のうち必要な経験者の人数
// }
// marks[日付][枠名または '*'] = 'x'（対応不可・厳守）／'w'（できれば避けたい・希望）。'*' は終日。
export const LIMITS = { staff: 300, slots: 400, name: 30, frame: 12 };
const DAY = 86400000;

export const slotKey = (slot) => `${slot.date}|${slot.frame}`;
export const dayNumber = (date) => Date.parse(`${date}T00:00:00Z`) / DAY;
export const fromDayNumber = (n) => new Date(n * DAY).toISOString().slice(0, 10);
export const weekday = (date) => '日月火水木金土'[new Date(`${date}T00:00:00Z`).getUTCDay()];
/** 画面・文章用の「5/1(金)」 */
export const shortDate = (date) => `${+date.slice(5, 7)}/${+date.slice(8, 10)}(${weekday(date)})`;
export const slotName = (slot) => `${shortDate(slot.date)} ${slot.frame}`;
export const datesOf = (slots) => [...new Set(slots.map((s) => s.date))].sort();
export const framesOf = (slots) => [...new Set(slots.map((s) => s.frame))];

/** 「2027-05-01」「2027/5/1」「2027年5月1日」を 2027-05-01 にそろえる。存在しない日付は null */
export function parseDate(text) {
  const m = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(String(text).normalize('NFKC').trim());
  if (!m) return null;
  const date = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  const n = dayNumber(date);
  return Number.isFinite(n) && fromDayNumber(n) === date ? date : null;
}

/** その職員・その枠の印。終日と枠の両方にあるときは、対応不可を優先する */
export function markOf(person, slot) {
  const day = person.marks[slot.date];
  if (!day) return '';
  if (day['*'] === 'x' || day[slot.frame] === 'x') return 'x';
  return day['*'] === 'w' || day[slot.frame] === 'w' ? 'w' : '';
}

/** 印を1つ付け外しする。終日に付けるときは、枠ごとの印を消す */
export function setMark(person, date, frame, mark) {
  const day = frame === '*' ? {} : { ...person.marks[date] };
  if (mark) day[frame] = mark; else delete day[frame];
  if (Object.keys(day).length) person.marks[date] = day; else delete person.marks[date];
}

/** 入力の誤りを、直す場所の分かる文で返す（空なら問題なし）。割り当てられるかどうかは、ここでは見ない */
export function validate(problem) {
  const errors = [];
  const { staff, slots, gap } = problem;
  if (!staff.length) errors.push('職員が1人もいません。');
  if (!slots.length) errors.push('必要人数が入っている枠がありません。');
  if (staff.length > LIMITS.staff) errors.push(`職員は${LIMITS.staff}人までです（いま${staff.length}人）。`);
  if (slots.length > LIMITS.slots) errors.push(`枠は${LIMITS.slots}個までです（いま${slots.length}個）。`);
  if (!Number.isInteger(gap) || gap < 0 || gap > 30) errors.push('「あける日数」は0〜30の整数にしてください。');
  const names = new Map();
  staff.forEach((p, i) => {
    const at = `職員 ${i + 1}行目`;
    const bad = nameError(p.name, LIMITS.name);
    if (bad) errors.push(`${at}：氏名${bad}`);
    else if (names.has(p.name)) errors.push(`${at}：「${p.name}」は${names.get(p.name)}行目と同じ氏名です。区別できる書き方にしてください。`);
    else names.set(p.name, i + 1);
    if (p.max !== null && !(Number.isInteger(p.max) && p.max >= 0 && p.max <= 999)) errors.push(`${at}：担当上限は0〜999の整数にしてください（空欄は上限なし）。`);
  });
  const seen = new Set();
  for (const s of slots) {
    const at = `枠「${s.date} ${s.frame}」`;
    if (parseDate(s.date) !== s.date) errors.push(`${at}：日付が正しくありません。`);
    const bad = nameError(s.frame, LIMITS.frame) || (/[×△\s*]/.test(s.frame) ? 'に、空白・×・△・* は使えません。' : '');
    if (bad) errors.push(`${at}：枠の名前${bad}`);
    if (seen.has(slotKey(s))) errors.push(`${at}：同じ日付・同じ枠が2つあります。`);
    seen.add(slotKey(s));
    if (!(Number.isInteger(s.need) && s.need >= 1 && s.need <= 999)) errors.push(`${at}：必要人数は1〜999の整数にしてください。`);
    if (!(Number.isInteger(s.exp) && s.exp >= 0)) errors.push(`${at}：経験者の人数は0以上の整数にしてください。`);
    else if (s.exp > s.need) errors.push(`${at}：経験者の人数（${s.exp}人）が、必要人数（${s.need}人）より多くなっています。`);
  }
  return errors;
}
// 先頭の = + - @ は、CSVをExcelで開いたときに数式として動くため受け付けない
function nameError(text, limit) {
  if (!text) return 'が空です。';
  if (text.length > limit) return `は${limit}文字までです。`;
  if (/^[=+\-@＝＋－＠]/.test(text)) return 'は = + - @ で始められません。';
  return /[\u0000-\u001f|]/.test(text) ? 'に、改行・タブ・| は使えません。' : '';
}

/** 日程にない日・枠に付いた印。割当には使われないので、書き間違いに気付けるよう知らせる */
export function unusedMarks(problem) {
  const frames = new Map();
  for (const s of problem.slots) frames.set(s.date, [...(frames.get(s.date) ?? []), s.frame]);
  return problem.staff.flatMap((p) => Object.entries(p.marks).flatMap(([date, day]) => Object.entries(day)
    .filter(([f]) => !(f === '*' ? frames.has(date) : frames.get(date)?.includes(f)))
    .map(([f, m]) => `${p.name}さん ${shortDate(date)} ${m === 'x' ? '×' : '△'}${f === '*' ? '' : f}`)));
}
