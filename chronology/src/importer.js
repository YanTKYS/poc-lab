// 表を記録にする：見出し行と列の対応の推測、行ごとの変換、除外行と重複候補の検出。
import { addDays, formatTime, isEmptyTime, parseTimeCell, seconds } from './time.js';
import { FIELD, MAX_TEXT, TEXT_KEYS, TIMES } from './model.js';

/** 対応付け先。日時は「日付（または日時）」と「時刻」を別の列から取れる。 */
export const TARGETS = [
  { key: 'occurred.d', words: ['発生日時', '日時', '発生日', '発生年月日', '発生月日', '月日', '日付', '年月日', '日', '対応日時', '対応日', 'いつ', '発生日付', '検知日時'] },
  { key: 'occurred.t', words: ['発生時刻', '時刻', '時間', '発生時間', '対応時刻'] },
  { key: 'received.d', words: ['受信日時', '受付日時', '受理日時', '覚知日時', '入電日時', '受信日', '受信月日', '受付日', '受付月日'] },
  { key: 'received.t', words: ['受信時刻', '受付時刻', '受理時刻', '覚知時刻', '受付時間', '受信時間'] },
  { key: 'recorded.d', words: ['記録日時', '入力日時', '登録日時', '記録日', '記録月日', '入力日', '登録日'] },
  { key: 'recorded.t', words: ['記録時刻', '入力時刻', '登録時刻'] },
  { key: 'title', words: ['件名', '事象', '表題', '事項', 'タイトル', '見出し', '項目'] },
  { key: 'body', words: ['内容', '情報内容', '状況', '何を', '記事', '概要', '詳細', '本文', '通報内容', '出来事'] },
  { key: 'action', words: ['対応内容', '対応', '処置', '対応結果', '措置', '対応・結果', '処置（結果）', '処理内容', '指示事項'] },
  { key: 'source', words: ['情報源・発信元', '発', '発信元', '発信者', '情報源', '情報提供元', '通報者', '誰が', '報告者', '連絡元', '発信', '相手方'] },
  { key: 'to', words: ['受信者・宛先', '受', '受信者', '受信先', '発信先', '宛先', '誰に', '受付者', '連絡先', '受信'] },
  { key: 'method', words: ['受信手段', '手段', '方法', '媒体', '通報手段', '連絡手段'] },
  { key: 'dept', words: ['担当部署', '処置担当部署', '担当課', '担当', '所属', '班', '部署', '対応課', '担当班', '課名'] },
  { key: 'persons', words: ['関係者', '関係機関', '担当者', '対応者', '関係者・業者'] },
  { key: 'category', words: ['分類', '情報種別', '種別', '区分', '種類'] },
  { key: 'place', words: ['場所', '位置情報', '地区', '発生場所', '箇所', '対象システム', '住所'] },
  { key: 'importance', words: ['重要度', '優先度', '緊急度', '重要'] },
  { key: 'case', words: ['事案名', '事案', '案件', '案件名'] },
  { key: 'status', words: ['対応状況', '対処状況', '処理状況', '進捗', '完了', '状態'] },
  { key: 'verify', words: ['確認状況', '確認', '確度', '真偽'] },
  { key: 'note', words: ['備考・参照資料', '備考', '参考', '参照資料', '実施のキッカケ', 'メモ', '摘要'] },
  { key: 'srcNo', words: ['No', '番号', '整理番号', '記録ID', '通番', '連番', 'NO', '#'] },
];
export function targetLabel(key, label) {
  const [k, part] = key.split('.');
  if (key === 'srcNo') return '元の番号';
  if (key === 'case') return '事案（名前またはID）';
  return part ? `${label(k)}：${part === 'd' ? '日付・日時' : '時刻'}` : label(k);
}

const norm = (s) => String(s).normalize('NFKC').replace(/[\s.．・･:：()（）「」\-_/／]/g, '').toUpperCase();
const DICT = TARGETS.map((t) => ({ key: t.key, words: t.words.map(norm) }));
function score(head, words) {
  const h = norm(head);
  if (!h) return 0;
  const i = words.indexOf(h);
  if (i >= 0) return 100 - i;
  const w = words.filter((x) => x.length > 1 && h.includes(x)).sort((a, b) => b.length - a.length)[0];
  return w ? 20 + w.length : 0;
}
const isBlank = (row) => row.every((c) => c.s.trim() === '');

/** 見出し行を探す。見つからなければ -1（見出しなし） */
export function guessHeader(rows) {
  let best = { row: -1, n: 1 };
  rows.slice(0, 30).forEach((row, y) => {
    const used = new Set();
    for (const c of row) { const hit = DICT.find((d) => !used.has(d.key) && d.words.includes(norm(c.s))); if (hit) used.add(hit.key); }
    if (used.size > best.n) best = { row: y, n: used.size };
  });
  return best.row;
}
/** 見出しが2段かどうか。上の段が結合されていて、下の段に続きがあれば2段とみなす。 */
export function guessHeaderRows(sheet, row) {
  if (row < 0) return { row: 0, count: 0 };
  const wide = (y) => (sheet.merged ?? []).some((m) => m.r1 === y && m.r2 === y && m.c2 > m.c1 && sheet.rows[y][m.c1].s.trim() && (sheet.merged ?? []).some((n) => n.r1 === y && n.r2 > y));
  if (wide(row)) return { row, count: 2 };
  if (row > 0 && wide(row - 1)) return { row: row - 1, count: 2 };
  return { row, count: 1 };
}
/** 列の見出し。2段のときは「上／下」でつなぐ。 */
export function headerNames(sheet, row, count) {
  const width = sheet.rows[0]?.length ? Math.max(...sheet.rows.map((r) => r.length)) : 0;
  return Array.from({ length: width }, (_, x) => {
    const parts = [];
    for (let y = row; y < row + count; y++) {
      const m = (sheet.merged ?? []).find((g) => g.r1 === y && g.c1 < x && x <= g.c2);
      const s = (m ? sheet.rows[y][m.c1] : sheet.rows[y]?.[x])?.s.replace(/\s+/g, ' ').trim();
      if (s && !parts.includes(s)) parts.push(s);
    }
    return parts.join('／');
  });
}
/** 見出しの名前から列の対応を推測する。1つの列は1か所にだけ使う。 */
export function guessMapping(names) {
  const pairs = names.flatMap((n, x) => DICT.map((d) => {
    const parts = n.split('／');
    // 2段の見出しは「発生／日」「発生／時刻」を発生日・発生時刻として照合する
    const s = Math.max(score(n, d.words), score(parts.join(''), d.words), parts.length > 1 ? score(parts.at(-1), d.words) - 40 : 0);
    return { x, key: d.key, s };
  })).filter((p) => p.s > 0).sort((a, b) => b.s - a.s || a.x - b.x);
  const map = {};
  const used = new Set();
  for (const p of pairs) if (!(p.key in map) && !used.has(p.x)) { map[p.key] = p.x; used.add(p.x); }
  return map;
}

const WORDS = {
  importance: { high: /^(高|重要|最重要|緊急|至急|大|A|◎|HIGH|1)$/i, mid: /^(中|通常|普通|B|○|〇|MIDDLE|2)$/i, low: /^(低|小|C|LOW|3)$/i },
  verify: { yes: /^(確認済み?|済み?|確認|確定|○|〇|OK|レ|✓)$/i, no: /^(未確認|未|未確定|確認中|不明|×|NG)$/i },
};
function fixed(key, s, names) {
  const v = s.normalize('NFKC').trim();
  if (!v) return '';
  return Object.keys(names).find((k) => names[k] === v) ?? Object.keys(WORDS[key]).find((k) => WORDS[key][k].test(v)) ?? null;
}

/**
 * 行を変換する。opt: { header, headerCount, map, year, carry, firstDate, midnight, extras }
 * 戻り値 rows: [{ row（1始まり）, values, caseName, no, notes, dups }]、excluded: [{ row, reason, text }]
 */
export function convert(sheet, opt, project) {
  const { map } = opt;
  const names = headerNames(sheet, opt.header, opt.headerCount);
  const start = opt.headerCount ? opt.header + opt.headerCount : 0;
  const mapped = new Set(Object.values(map));
  const rest = names.map((n, x) => x).filter((x) => !mapped.has(x));
  const rows = [];
  const excluded = [];
  const textOf = (row) => row.map((c) => c.s.trim()).filter(Boolean).join(' | ').slice(0, 200);
  sheet.rows.slice(0, start).forEach((row, y) => { if (!isBlank(row)) excluded.push({ row: y + 1, reason: y >= opt.header ? '見出し' : '見出しより上の行', text: textOf(row) }); });
  let carried = opt.carry ? opt.firstDate || '' : '';
  let prevTime = '';
  let backwards = 0;
  const heads = JSON.stringify(sheet.rows[opt.header]?.map((c) => c.s) ?? []);

  sheet.rows.slice(start).forEach((row, i) => {
    const no = start + i + 1;
    if (isBlank(row)) { excluded.push({ row: no, reason: '空の行', text: '' }); return; }
    if (opt.headerCount && JSON.stringify(row.map((c) => c.s)) === heads) { excluded.push({ row: no, reason: '繰り返しの見出し', text: textOf(row) }); return; }
    const filled = row.filter((c) => c.s.trim());
    if (opt.carry && filled.length === 1) {
      const v = parseTimeCell(filled[0], { year: opt.year });
      if (v.d && !v.t && !v.x) { carried = v.d; prevTime = ''; excluded.push({ row: no, reason: '日付の見出し（下の行の日付に使用）', text: textOf(row) }); return; }
    }
    const notes = [];
    const values = {};
    const extra = [];
    for (const key of TIMES) {
      const [dc, tc] = [row[map[`${key}.d`]], row[map[`${key}.t`]]];
      const a = parseTimeCell(dc, { year: opt.year, role: 'datetime' });
      const b = parseTimeCell(tc, { year: opt.year, role: 'time' });
      const v = { d: a.d || b.d, t: b.t || a.t, a: b.t ? b.a : a.a, x: [...new Set([a.x, b.x].filter(Boolean))].join(' ') };
      const over = b.over ?? a.over;
      const own = [...a.notes, ...b.notes];
      if (key === 'occurred' && opt.carry) {
        if (v.d) { if (v.d !== carried) prevTime = ''; carried = v.d; } else if (carried && !isRange(dc) && (v.t || over || isEmptyTime(v) || (!a.x && b.x))) { v.d = carried; own.push(`日付は上の行の${carried.replaceAll('-', '/')}を使いました`); }
      }
      if (over && v.d) { v.d = addDays(v.d, 1); v.t = over.t; v.a = over.a; const k = own.findIndex((s) => s.startsWith('24時以降')); if (k >= 0) own.splice(k, 1); own.push('24時以降の表記を翌日の時刻にしました'); } else if (key === 'occurred' && v.d && v.t) {
        if (prevTime && opt.carry && !(a.d || b.d) && seconds(prevTime) - seconds(v.t) >= 12 * 3600) {
          backwards += 1;
          if (opt.midnight) { v.d = addDays(v.d, 1); carried = v.d; own.push('時刻が上の行より12時間以上戻るため、翌日としました'); } else own.push('時刻が上の行より12時間以上戻っています。翌日の可能性があります');
        }
        prevTime = v.t;
      }
      values[key] = v;
      notes.push(...own.map((s) => `${project.settings.labels[key] || FIELD[key].label}：${s}`));
    }
    let error = '';
    const read = (key) => (map[key] === undefined ? '' : row[map[key]]?.s ?? '');
    for (const key of TEXT_KEYS) values[key] = read(key).replace(/[ \t\u3000]+$/gm, '').trim();
    for (const key of ['importance', 'verify']) {
      const s = read(key);
      const v = fixed(key, s, project.settings[key]);
      values[key] = v ?? '';
      if (v === null) { extra.push(`${names[map[key]] || FIELD[key].label}：${s.trim()}`); notes.push(`${FIELD[key].label}「${s.trim()}」は区分に当てはまらないため、備考に入れます`); }
    }
    if (opt.extras) for (const x of rest) { const s = row[x]?.s.trim(); if (s) extra.push(`${names[x] || `${x + 1}列目`}：${s}`); }
    if (extra.length) values.note = [values.note, ...extra].filter(Boolean).join('\n');
    for (const key of TEXT_KEYS) if (values[key].length > MAX_TEXT) error = `「${FIELD[key].label}」が${MAX_TEXT.toLocaleString()}字を超えている`;
    if (row.some((c) => c.error)) notes.push('エラー値（#N/Aなど）のセルがあります');
    if (!error && !TEXT_KEYS.some((k) => values[k]) && !TIMES.some((k) => values[k].t || values[k].x)) error = TIMES.some((k) => values[k].d) ? '日付だけの行' : '対応付けた列がすべて空';
    if (error) { excluded.push({ row: no, reason: error, text: textOf(row) }); return; }
    rows.push({ row: no, values, caseName: read('case').trim(), no: read('srcNo').trim(), notes, dups: [] });
  });
  findDuplicates(rows, project);
  const unmapped = rest.filter((x) => names[x] || sheet.rows.slice(start).some((r) => r[x]?.s.trim())).map((x) => names[x] || `${x + 1}列目`);
  return { rows, excluded, names, unmapped, backwards };
}
const isRange = (c) => Boolean(c?.s) && /[~〜～]/.test(c.s);

const plain = (s) => s.normalize('NFKC').replace(/\s+/g, '');
/** 重複の候補を探す（日時と、件名または内容が同じもの）。候補を示すだけで、統合も除外もしない。 */
export function findDuplicates(rows, project) {
  const index = new Map();
  const keys = (r) => {
    const v = r.occurred;
    const time = isEmptyTime(v) ? (isEmptyTime(r.received) ? 'なし' : `受${formatTime(r.received)}`) : `${v.d} ${v.t} ${v.t ? '' : v.x}`;
    return [r.title && `件${plain(r.title)}`, r.body && `内${plain(r.body)}`].filter(Boolean).map((s) => `${time}|${s}`);
  };
  const add = (k, ref) => { if (!index.has(k)) index.set(k, []); index.get(k).push(ref); };
  for (const r of project.records) for (const k of keys(r)) add(k, r.id);
  for (const r of rows) {
    const ks = keys(r.values);
    r.dups = [...new Set(ks.flatMap((k) => index.get(k) ?? []))];
    for (const k of ks) add(k, `${r.row}行目`);
  }
}
