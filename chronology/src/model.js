// 記録・事案・訂正・関連のデータ。変更はすべて新しいオブジェクトを返す（元に戻す・やり直すを単純にするため）。
import { formatTime, isDate, isTime, isEmptyTime, NO_TIME, now, sameTime, timeValue } from './time.js';

export const FORMAT = 'poc-lab/chronology';
export const VERSION = 1;
export const TIMES = ['occurred', 'received', 'recorded'];
export const MAX_TEXT = 32000; // Excel の1セルの上限（32,767字）に収める
export const MAX_RECORDS = 20000;

/** 記録の項目。organize: 整理のための項目（訂正の対象にせず、いつでも直せる） */
export const FIELDS = [
  { key: 'occurred', label: '発生日時', type: 'time' },
  { key: 'received', label: '受信日時', type: 'time' },
  { key: 'recorded', label: '記録日時', type: 'time' },
  { key: 'title', label: '件名', type: 'text' },
  { key: 'body', label: '内容', type: 'long' },
  { key: 'action', label: '対応内容', type: 'long' },
  { key: 'source', label: '情報源・発信元', type: 'text' },
  { key: 'to', label: '受信者・宛先', type: 'text' },
  { key: 'method', label: '受信手段', type: 'choice' },
  { key: 'dept', label: '担当部署', type: 'choice' },
  { key: 'persons', label: '関係者', type: 'text' },
  { key: 'category', label: '分類', type: 'choice' },
  { key: 'place', label: '場所', type: 'text' },
  { key: 'importance', label: '重要度', type: 'fixed', organize: true },
  { key: 'caseId', label: '事案', type: 'case', organize: true },
  { key: 'status', label: '対応状況', type: 'choice', organize: true },
  { key: 'verify', label: '確認状況', type: 'fixed', organize: true },
  { key: 'note', label: '備考・参照資料', type: 'long' },
];
export const FIELD = Object.fromEntries(FIELDS.map((f) => [f.key, f]));
export const TEXT_KEYS = FIELDS.filter((f) => !['time', 'fixed', 'case'].includes(f.type)).map((f) => f.key);
export const REVISABLE = FIELDS.filter((f) => !f.organize && f.key !== 'recorded').map((f) => f.key);

// 図や一覧の見た目が変わる項目は、意味を固定して名前だけを変えられるようにする
export const IMPORTANCE = ['high', 'mid', 'low'];
export const VERIFY = ['no', 'yes'];

const base = {
  labels: {},
  hidden: [],
  importance: { high: '重要', mid: '通常', low: '低' },
  verify: { no: '未確認', yes: '確認済み' },
  options: {},
};
export const PRESETS = {
  disaster: {
    name: '災害対応',
    settings: { ...base, options: {
      method: ['電話', '無線', 'FAX', 'メール', '来庁', '巡回', '防災情報システム'],
      dept: ['災害対策本部', '総務課', '土木課', '福祉課', '避難所班', '消防本部'],
      category: ['気象・警報', '通報', '被害', '避難', '指示・要請', '対応', '会議', '広報'],
      status: ['未対応', '対応中', '完了', '対応不要'],
      caseStatus: ['発生', '対応中', '経過観察', '終息'],
    } },
  },
  system: {
    name: 'システム障害',
    settings: { ...base, labels: { source: '連絡元', to: '連絡先', place: '対象システム', dept: '担当', persons: '関係者・業者' }, options: {
      method: ['電話', 'メール', 'チャット', '監視通知', '口頭'],
      dept: ['情報政策課', '運用業者', '開発業者', '業務担当課'],
      category: ['検知', '問合せ', '調査', '対処', '連絡', '復旧'],
      status: ['未対応', '対応中', '完了'],
      caseStatus: ['調査中', '暫定対処', '復旧', '終了'],
    } },
  },
  consult: {
    name: '相談・住民対応',
    settings: { ...base, labels: { occurred: '対応日時', received: '受付日時', source: '相手方', to: '対応者', place: '対応場所', dept: '担当課' }, options: {
      method: ['電話', '来庁', '訪問', 'メール', '手紙'],
      dept: ['福祉課', '市民課', '関係機関'],
      category: ['相談', '訪問', '連絡調整', '会議', '支援'],
      status: ['未対応', '対応中', '完了'],
      caseStatus: ['受付', '対応中', '見守り', '終了'],
    } },
  },
};
export const OPTION_KEYS = ['dept', 'category', 'method', 'status', 'caseStatus'];

export function newProject(preset = 'disaster') {
  return {
    format: FORMAT, version: VERSION,
    info: { title: '', note: '' },
    settings: structuredClone(PRESETS[preset].settings),
    records: [], cases: [], revisions: [], links: [], imports: [], log: [],
    next: { R: 1, J: 1, T: 1, L: 1, I: 1 },
  };
}
export const newRecord = (o = {}) => ({
  id: '', occurred: { ...NO_TIME }, received: { ...NO_TIME }, recorded: { ...NO_TIME },
  ...Object.fromEntries(TEXT_KEYS.map((k) => [k, ''])), importance: '', caseId: '', verify: '', src: null, ...o,
});

export const label = (p, key) => p.settings.labels[key] || FIELD[key].label;
export const caseOf = (p, id) => p.cases.find((c) => c.id === id) ?? null;
/** 選択肢。設定にない値でも、記録で使っていれば候補に出す。 */
export function optionsOf(p, key) {
  const used = key === 'caseStatus' ? p.cases.map((c) => c.status) : p.records.map((r) => r[key]);
  return [...new Set([...(p.settings.options[key] ?? []), ...used])].filter(Boolean);
}

/** 値を表示用の文字列にする */
export function display(p, key, v) {
  if (FIELD[key].type === 'time') return formatTime(v);
  if (key === 'importance' || key === 'verify') return v ? p.settings[key][v] : '';
  if (key === 'caseId') { const c = caseOf(p, v); return c ? `${c.id} ${c.name}` : ''; }
  return v;
}
const same = (key, a, b) => (FIELD[key].type === 'time' ? sameTime(a, b) : a === b);

const ID_WIDTH = { R: 4, J: 3, T: 3, L: 3, I: 1 };
const makeId = (kind, n) => kind + String(n).padStart(ID_WIDTH[kind], '0');
/** 番号を払い出す。削除した番号は再利用しない。 */
function take(p, kind) {
  return [makeId(kind, p.next[kind]), { ...p, next: { ...p.next, [kind]: p.next[kind] + 1 } }];
}
function logged(p, op, ids, detail = '') {
  const t = now();
  return { ...p, log: [...p.log, { at: `${t.d} ${t.t}`, op, ids, detail }] };
}
const changesText = (p, changes) => Object.entries(changes).map(([k, c]) => `${label(p, k)}：「${display(p, k, c.from)}」→「${display(p, k, c.to)}」`).join('／');

// ---- 記録 ----
export function addRecord(p, values) {
  const [id, q] = take(p, 'R');
  return { project: logged({ ...q, records: [...q.records, newRecord({ ...values, id })] }, '追加', [id]), id };
}
/** 訂正で変わった項目。通常の修正では直せない。 */
export const lockedKeys = (p, id) => new Set(p.revisions.filter((v) => v.target === id).flatMap((v) => Object.keys(v.changes)));

/** 誤入力の修正。元の内容は編集履歴にだけ残る。 */
export function updateRecord(p, id, values) {
  const old = p.records.find((r) => r.id === id);
  if (!old) throw new Error('記録が見つかりません');
  const locked = lockedKeys(p, id);
  const changes = {};
  for (const [k, v] of Object.entries(values)) if (FIELD[k] && !locked.has(k) && !same(k, old[k], v)) changes[k] = { from: old[k], to: v };
  if (!Object.keys(changes).length) return p;
  const next = { ...old, ...Object.fromEntries(Object.entries(changes).map(([k, c]) => [k, c.to])) };
  return logged({ ...p, records: p.records.map((r) => (r.id === id ? next : r)) }, '修正', [id], changesText(p, changes));
}
/** 1件だけ削除する。まとめて削除する機能は用意しない。訂正・取消のある記録は削除できない。 */
export function removeRecord(p, id) {
  if (p.revisions.some((v) => v.target === id)) throw new Error('訂正・取消のある記録は削除できません。先に訂正・取消の記録を外してください。');
  const r = p.records.find((x) => x.id === id);
  if (!r) throw new Error('記録が見つかりません');
  return logged({ ...p, records: p.records.filter((x) => x.id !== id), links: p.links.filter((l) => l.from !== id && l.to !== id) }, '削除', [id], [formatTime(r.occurred), r.title, r.body].filter(Boolean).join(' '));
}

// ---- 訂正・取消 ----
/** 元の記録は変えず、訂正の記録を足す。values は訂正後の値、at は訂正を記録した日時。 */
export function addRevision(p, target, { type, values = {}, reason = '', by = '', at = now() }) {
  const e = entryOf(p, target);
  if (!e) throw new Error('記録が見つかりません');
  if (e.cancelled) throw new Error('取り消した記録は訂正できません');
  const changes = {};
  if (type === 'correct') {
    for (const k of REVISABLE) if (k in values && !same(k, e.rec[k], values[k])) changes[k] = { from: e.rec[k], to: values[k] };
    if (!Object.keys(changes).length) throw new Error('訂正する項目がありません');
  }
  const [id, q] = take(p, 'T');
  const rev = { id, target, type, at: timeValue(at), by, reason, changes };
  return { project: logged({ ...q, revisions: [...q.revisions, rev] }, type === 'cancel' ? '取消' : '訂正', [target, id], [changesText(p, changes), reason].filter(Boolean).join('／')), id };
}
/** 間違えて付けた訂正・取消を外す。後の訂正と食い違わないよう、最後の1件だけ外せる。 */
export function removeRevision(p, id) {
  const rev = p.revisions.find((v) => v.id === id);
  if (!rev || p.revisions.filter((v) => v.target === rev.target).at(-1) !== rev) throw new Error('最後の訂正・取消だけを外せます');
  return logged({ ...p, revisions: p.revisions.filter((v) => v.id !== id) }, '訂正・取消を外す', [rev.target, id], [changesText(p, rev.changes), rev.reason].filter(Boolean).join('／'));
}

const cache = new WeakMap();
/** 訂正を反映した記録の一覧。{ rec: 訂正後, base: 元の記録, revs, cancelled, corrected } */
export function entries(p) {
  if (cache.has(p)) return cache.get(p);
  const byTarget = Map.groupBy ? Map.groupBy(p.revisions, (v) => v.target) : p.revisions.reduce((m, v) => m.set(v.target, [...(m.get(v.target) ?? []), v]), new Map());
  const list = p.records.map((r, i) => {
    const revs = byTarget.get(r.id) ?? [];
    let rec = r;
    for (const v of revs) for (const [k, c] of Object.entries(v.changes)) rec = { ...rec, [k]: c.to };
    return { id: r.id, i, rec, base: r, revs, cancelled: revs.some((v) => v.type === 'cancel'), corrected: revs.some((v) => v.type === 'correct') };
  });
  cache.set(p, list);
  return list;
}
export const entryOf = (p, id) => entries(p).find((e) => e.id === id) ?? null;

// ---- 事案・関連 ----
export function addCase(p, { name, status = '', note = '' }) {
  if (!name.trim()) throw new Error('事案の名前を入れてください');
  const [id, q] = take(p, 'J');
  return { project: logged({ ...q, cases: [...q.cases, { id, name: name.trim(), status, note }] }, '事案を作成', [id], name.trim()), id };
}
export function updateCase(p, id, values) {
  const old = caseOf(p, id);
  const next = { ...old, ...values };
  if (!next.name.trim()) throw new Error('事案の名前を入れてください');
  const diff = Object.entries({ name: '名前', status: '状況', note: 'メモ' }).filter(([k]) => old[k] !== next[k]);
  if (!diff.length) return p;
  return logged({ ...p, cases: p.cases.map((c) => (c.id === id ? next : c)) }, '事案を変更', [id], diff.map(([k, n]) => `${n}：「${old[k]}」→「${next[k]}」`).join('／'));
}
/** 事案だけを消す。記録は残り、未分類になる。 */
export function removeCase(p, id) {
  return logged({ ...p, cases: p.cases.filter((c) => c.id !== id), records: p.records.map((r) => (r.caseId === id ? { ...r, caseId: '' } : r)) }, '事案を削除', [id], caseOf(p, id).name);
}
export function assignCase(p, ids, caseId) {
  const set = new Set(ids);
  return logged({ ...p, records: p.records.map((r) => (set.has(r.id) && r.caseId !== caseId ? { ...r, caseId } : r)) }, caseId ? '事案に関連付け' : '事案から外す', [...ids], caseId);
}
export function addLink(p, from, to, text = '') {
  if (from === to) throw new Error('同じ記録どうしは関連付けられません');
  if (!p.records.some((r) => r.id === from) || !p.records.some((r) => r.id === to)) throw new Error('記録が見つかりません');
  if (p.links.some((l) => l.from === from && l.to === to)) throw new Error('この関連は登録済みです');
  const [id, q] = take(p, 'L');
  return logged({ ...q, links: [...q.links, { id, from, to, label: text }] }, '関連を追加', [from, to], text);
}
export const removeLink = (p, id) => { const l = p.links.find((x) => x.id === id); return logged({ ...p, links: p.links.filter((x) => x !== l) }, '関連を削除', [l.from, l.to], l.label); };

// ---- 取り込み ----
/** 取り込む行をまとめて追加する。rows: [{ row, values, caseName }] */
export function addImport(p, { file, sheet, rows, excluded }) {
  let q = p;
  let importId;
  [importId, q] = take(q, 'I');
  const names = new Map(q.cases.flatMap((c) => [[c.id, c.id], [c.name, c.id]]));
  const records = [];
  let n = q.next.R;
  for (const r of rows) {
    let caseId = '';
    if (r.caseName) {
      caseId = names.get(r.caseName);
      if (!caseId) {
        ({ project: q, id: caseId } = addCase(q, { name: r.caseName }));
        names.set(r.caseName, caseId);
      }
    }
    records.push(newRecord({ ...r.values, caseId, id: makeId('R', n), src: { imp: importId, row: r.row, no: r.no ?? '' } }));
    n += 1;
  }
  const t = now();
  q = { ...q, next: { ...q.next, R: n }, records: [...q.records, ...records], imports: [...q.imports, { id: importId, file, sheet, at: `${t.d} ${t.t}`, count: records.length, excluded }] };
  return { project: logged(q, '取り込み', [importId], `${file}${sheet ? `／${sheet}` : ''}：${records.length}件（${records[0]?.id ?? ''}〜${records.at(-1)?.id ?? ''}）、除外${excluded.length}行`), id: importId, ids: records.map((r) => r.id) };
}
export const updateSettings = (p, settings) => logged({ ...p, settings }, '項目の設定を変更', []);
export const updateInfo = (p, info) => ({ ...p, info: { ...p.info, ...info } });

// ---- 作業ファイル ----
/** 読み込んだ JSON を検査し、知っている項目だけで作り直す。直した点は warnings で知らせる。 */
export function loadProject(src) {
  if (!src || typeof src !== 'object' || src.format !== FORMAT) throw new Error('このPoCの作業ファイルではありません');
  if (src.version !== VERSION) throw new Error(`対応していない版の作業ファイルです（版：${String(src.version).slice(0, 10)}）`);
  const warnings = [];
  const str = (v, max = MAX_TEXT) => {
    if (typeof v !== 'string') return '';
    if (v.length > max) warnings.push(`長すぎる文字列を${max}字に切りました`);
    return v.slice(0, max);
  };
  const list = (v, max = 100000) => { if (!Array.isArray(v)) return []; if (v.length > max) throw new Error('件数が多すぎます'); return v.filter((x) => x && typeof x === 'object'); };
  const strs = (v, max = 200) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 2000).map((x) => str(x, max)) : []);
  const time = (v) => ({ d: isDate(str(v?.d, 10)) ? v.d : '', t: isTime(str(v?.t, 8)) ? v.t : '', a: v?.a === true, x: str(v?.x, 500) });
  const p = newProject();
  p.info = { title: str(src.info?.title, 200), note: str(src.info?.note, 2000) };
  const s = src.settings ?? {};
  const labels = {};
  for (const f of FIELDS) { const v = str(s.labels?.[f.key], 40); if (v) labels[f.key] = v; }
  const names = (keys, v, def) => Object.fromEntries(keys.map((k) => [k, str(v?.[k], 20) || def[k]]));
  p.settings = {
    labels,
    hidden: strs(s.hidden).filter((k) => FIELD[k]),
    importance: names(IMPORTANCE, s.importance, base.importance),
    verify: names(VERIFY, s.verify, base.verify),
    options: Object.fromEntries(OPTION_KEYS.map((k) => [k, strs(s.options?.[k])])),
  };
  const used = new Set();
  const id = (v, kind) => {
    if (typeof v !== 'string' || !new RegExp(`^${kind}\\d{1,9}$`).test(v) || used.has(v)) throw new Error(`IDが正しくないか、重複しています（${String(v).slice(0, 20)}）`);
    used.add(v);
    p.next[kind] = Math.max(p.next[kind], Number(v.slice(1)) + 1);
    return v;
  };
  p.cases = list(src.cases).map((c) => ({ id: id(c.id, 'J'), name: str(c.name, 200) || '（名前なし）', status: str(c.status, 100), note: str(c.note) }));
  p.records = list(src.records, MAX_RECORDS).map((r) => {
    const out = newRecord({ id: id(r.id, 'R') });
    for (const k of TIMES) out[k] = time(r[k]);
    for (const k of TEXT_KEYS) out[k] = str(r[k]);
    if (IMPORTANCE.includes(r.importance)) out.importance = r.importance;
    if (VERIFY.includes(r.verify)) out.verify = r.verify;
    if (r.caseId && caseOf(p, r.caseId)) out.caseId = r.caseId;
    else if (r.caseId) warnings.push(`${out.id}の事案が見つからないため、未分類にしました`);
    if (r.src && typeof r.src === 'object') out.src = { imp: str(r.src.imp, 20), row: Number(r.src.row) || 0, no: str(r.src.no, 100) };
    return out;
  });
  const has = new Set(p.records.map((r) => r.id));
  for (const v of list(src.revisions)) {
    if (!has.has(v.target) || !['correct', 'cancel'].includes(v.type)) { warnings.push('対象の記録がない訂正を除きました'); continue; }
    const changes = {};
    for (const k of REVISABLE) {
      const c = v.changes?.[k];
      if (c && typeof c === 'object') changes[k] = FIELD[k].type === 'time' ? { from: time(c.from), to: time(c.to) } : { from: str(c.from), to: str(c.to) };
    }
    p.revisions.push({ id: id(v.id, 'T'), target: v.target, type: v.type, at: time(v.at), by: str(v.by, 200), reason: str(v.reason), changes });
  }
  for (const l of list(src.links)) {
    if (!has.has(l.from) || !has.has(l.to) || l.from === l.to) { warnings.push('相手の記録がない関連を除きました'); continue; }
    p.links.push({ id: id(l.id, 'L'), from: l.from, to: l.to, label: str(l.label, 200) });
  }
  p.imports = list(src.imports).map((m) => ({ id: id(m.id, 'I'), file: str(m.file, 300), sheet: str(m.sheet, 100), at: str(m.at, 20), count: Number(m.count) || 0, excluded: list(m.excluded).map((x) => ({ row: Number(x.row) || 0, reason: str(x.reason, 200), text: str(x.text, 500) })) }));
  p.log = list(src.log).map((g) => ({ at: str(g.at, 20), op: str(g.op, 40), ids: strs(g.ids, 20), detail: str(g.detail) }));
  for (const k of Object.keys(p.next)) { const n = Number(src.next?.[k]); if (Number.isSafeInteger(n) && n > p.next[k] && n < 1e9) p.next[k] = n; }
  return { project: p, warnings: [...new Set(warnings)] };
}
export const hasContent = (r) => TEXT_KEYS.some((k) => r[k]) || TIMES.some((k) => k !== 'recorded' && !isEmptyTime(r[k]));
