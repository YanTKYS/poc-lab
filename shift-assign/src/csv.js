// CSV・貼り付けの読み込みと、書き出し。
import { datesOf, framesOf, markOf, parseDate, slotKey, weekday } from './problem.js';

/** UTF-8 でなければ Shift_JIS（Excel の「CSV」）として読む */
export function decode(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* 次へ */ }
  try { return new TextDecoder('shift_jis', { fatal: true }).decode(bytes); } catch { throw new Error('文字コードを読み取れません。UTF-8 か Shift_JIS の CSV にしてください。'); }
}

/** カンマ区切りと、Excel から貼り付けたタブ区切りの両方を読む */
export function parse(text) {
  const src = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  const sep = src.split('\n', 1)[0].includes('\t') ? '\t' : ',';
  const rows = [[]]; let cell = ''; let quoted = false; let wasQuoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) { if (c !== '"') cell += c; else if (src[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false; }
    else if (c === '"' && !cell && !wasQuoted) { quoted = true; wasQuoted = true; }
    else if (c === sep || c === '\n') { rows.at(-1).push(cell.trim()); cell = ''; wasQuoted = false; if (c === '\n') rows.push([]); }
    else cell += c;
  }
  if (quoted) throw new Error('「"」が閉じていないため、読み取れません。');
  rows.at(-1).push(cell.trim());
  return rows.filter((r) => r.some(Boolean));
}

const quote = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replaceAll('"', '""')}"` : String(v));
/** Excel でそのまま開けるよう、BOM と CRLF を付ける */
export const toCsv = (rows) => `\ufeff${rows.map((r) => r.map(quote).join(',')).join('\r\n')}\r\n`;

const count = (text) => { const t = text.normalize('NFKC').replace(/[人回]$/, ''); return /^\d{1,4}$/.test(t) ? Number(t) : NaN; };
const YES = /^(○|〇|◯|1|はい|有|あり|経験者)$/; const NO = /^(|-|ー|×|0|いいえ|無|なし)$/;

/**
 * 見出しから、職員の表か必要人数の表かを見分けて読む。1つでも読めない欄があれば、何も取り込まずに理由を返す。
 *   職員：    氏名, 経験者, 担当上限, 2027-05-01, 2027-05-02, …（欄は ×・△・「×午前」・空欄）
 *   必要人数：日付, 枠, 必要人数, 経験者
 */
export function readTable(rows) {
  const head = (rows[0] ?? []).map((h) => h.normalize('NFKC').trim());
  const errors = [];
  const at = (name) => head.indexOf(name);
  const body = rows.slice(1);
  if (at('氏名') >= 0) {
    const [n, e, m] = [at('氏名'), at('経験者'), at('担当上限')];
    const dates = head.map((h, i) => { if ([n, e, m].includes(i) || !h) return null; const d = parseDate(h); if (!d) errors.push(`見出し「${h}」が、日付として読めません（例 2027-05-01）。`); return d; });
    const given = dates.filter(Boolean);
    if (new Set(given).size !== given.length) errors.push('同じ日付の列が2つあります。');
    const staff = body.map((r, i) => {
      const line = `職員の表 ${i + 2}行目`;
      const p = { name: (r[n] ?? '').replace(/[\s\u3000]+/g, ' '), exp: false, max: null, marks: {} };
      const exp = (r[e] ?? '').normalize('NFC');
      if (e >= 0) { if (YES.test(exp)) p.exp = true; else if (!NO.test(exp)) errors.push(`${line}：経験者の「${exp}」が読めません（○ か空欄）。`); }
      if (m >= 0 && r[m]) { p.max = count(r[m]); if (Number.isNaN(p.max)) errors.push(`${line}：担当上限の「${r[m]}」が数字ではありません。`); }
      dates.forEach((d, c) => {
        if (!r[c]) return;
        if (!d) { if (!head[c]) errors.push(`${line}：見出しのない列に「${r[c]}」があります。`); return; }
        for (const word of r[c].split(/[\s\u3000]+/)) {
          const mk = /^([×✕xX△▲])(.*)$/.exec(word);
          if (!mk) { errors.push(`${line} ${d}：「${r[c]}」が読めません（×・△・×午前 など）。`); break; }
          setMarkKeep(p, d, mk[2] || '*', '△▲'.includes(mk[1]) ? 'w' : 'x');
        }
      });
      return p;
    });
    if (!staff.length) errors.push('職員の行がありません。');
    return errors.length ? { errors } : { kind: 'staff', staff, dates: given };
  }
  if (at('日付') >= 0 && at('枠') >= 0 && at('必要人数') >= 0) {
    const [d, f, n, e] = ['日付', '枠', '必要人数', '経験者'].map(at);
    const slots = body.map((r, i) => {
      const line = `必要人数の表 ${i + 2}行目`;
      const s = { date: parseDate(r[d] ?? ''), frame: r[f] ?? '', need: count(r[n] ?? ''), exp: e >= 0 && r[e] ? count(r[e]) : 0 };
      if (!s.date) errors.push(`${line}：日付の「${r[d] ?? ''}」が読めません。`);
      if (Number.isNaN(s.need) || Number.isNaN(s.exp)) errors.push(`${line}：人数が数字ではありません。`);
      return s;
    }).filter((s) => s.need !== 0 || s.exp);
    if (!slots.length) errors.push('必要人数の行がありません。');
    return errors.length ? { errors } : { kind: 'slots', slots };
  }
  return { errors: ['見出しが違います。職員の表は「氏名」、必要人数の表は「日付・枠・必要人数」の列が必要です。'] };
}
function setMarkKeep(p, date, frame, mark) {
  p.marks[date] = { ...p.marks[date], [frame]: mark };
}

const SIGN = { x: '×', w: '△' };
export const markText = (day) => Object.entries(day ?? {}).map(([f, m]) => SIGN[m] + (f === '*' ? '' : f)).join(' ');
export function staffCsv(problem) {
  const dates = [...new Set([...datesOf(problem.slots), ...problem.staff.flatMap((p) => Object.keys(p.marks))])].sort();
  return toCsv([['氏名', '経験者', '担当上限', ...dates], ...problem.staff.map((p) => [p.name, p.exp ? '○' : '', p.max ?? '', ...dates.map((d) => markText(p.marks[d]))])]);
}
export const slotsCsv = (problem) => toCsv([['日付', '枠', '必要人数', '経験者'], ...problem.slots.map((s) => [s.date, s.frame, s.need, s.exp])]);

/** 割当表。違反は、その枠の行に文で残す（職員ごとの違反は、担当回数の表に出る） */
export function assignCsv(problem, assign, result, state) {
  const people = new Map(problem.staff.map((p) => [p.id, p]));
  const width = Math.max(1, ...problem.slots.map((s) => (assign.get(slotKey(s)) ?? []).length));
  return toCsv([['日付', '曜日', '枠', '必要人数', ...Array.from({ length: width }, (_, i) => `担当${i + 1}`), '検査結果', '案の状態'], ...problem.slots.map((s) => {
    const key = slotKey(s); const ids = assign.get(key) ?? [];
    const bad = result.violations.filter((v) => v.key === key || v.keys?.includes(key)).map((v) => v.text);
    return [s.date, weekday(s.date), s.frame, s.need, ...Array.from({ length: width }, (_, i) => people.get(ids[i])?.name ?? ''), bad.length ? `違反あり：${bad.join('／')}` : '違反なし', state];
  })]);
}
export function countCsv(problem, assign, result, state) {
  const frames = framesOf(problem.slots);
  return toCsv([['氏名', '経験者', '担当上限', '担当回数', ...frames, '希望に反する回数', '検査結果', '案の状態'], ...problem.staff.map((p) => {
    const mine = problem.slots.filter((s) => (assign.get(slotKey(s)) ?? []).includes(p.id));
    const bad = result.violations.filter((v) => v.id === p.id).map((v) => v.text);
    return [p.name, p.exp ? '○' : '', p.max ?? '', mine.length, ...frames.map((f) => mine.filter((s) => s.frame === f).length), mine.filter((s) => markOf(p, s) === 'w').length, bad.length ? `違反あり：${bad.join('／')}` : '違反なし', state];
  })]);
}
