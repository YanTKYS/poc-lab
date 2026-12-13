// 庁内照会PoC の業務ロジック（画面に依存しない。Node のテストからも使う）。
// 状態はすべて JSON にできる普通のオブジェクトで、関数はそれを直接書き換える。

export const COORDINATOR = 'dx';
export const DEPTS = [
  { id: 'dx', name: 'デジタル推進課', short: '自課' },
  { id: 'shimin', name: '市民課', short: '市民' },
  { id: 'zeimu', name: '税務課', short: '税務' },
  { id: 'fukushi', name: '福祉課', short: '福祉' },
  { id: 'kosodate', name: '子育て支援課', short: '子育て' },
  { id: 'shisetsu', name: '施設管理課', short: '施設' },
];
export const deptName = (id) => DEPTS.find((d) => d.id === id)?.name ?? id;
export const TYPE_LABEL = { text: '文章', number: '数値', percent: '％', date: '日付', choice: '選択' };
export const STATUS = { none: '未着手', draft: '作成中', submitted: '提出済み', additional: '追加回答待ち', modified: '再提出待ち', returned: '差戻し', resubmit: '再提出が必要' };

export const keyOf = (sheet, cell) => `${sheet}!${cell}`;
// 担当の持ち方の版。2＝depts が空なら「担当未確認」（どの課の回答対象でもない）。
// それより前（ownerModel なし）は、空の depts を「自課が回答」として扱っていた。読み込み時に migrateOwners で移行する。
export const OWNER_MODEL = 2;

export function newState() {
  return {
    version: 1,
    ownerModel: OWNER_MODEL,
    inquiry: null, // { title, sourceName, sourceB64, deadline, opened, naAsText }
    items: {}, // key → 項目
    answers: {}, // key → { 課id → { raw, na, at } }
    submitted: {}, // 課id → 提出日時
    submittedAnswers: {}, // 課id → key → { answer: 提出時の回答（未回答は null）, correction?: とりまとめ課の修正 }
    returns: [], // 差戻しの記録
    finals: {}, // key → 複数課項目の確定値 { raw, na, by }
    edits: [], // とりまとめ部署が直接直した記録
    changes: [], // 受付開始後の担当・入力対象・必須/任意の変更の記録（影響した課と項目）
    ownerMigration: null, // 旧形式から移行したとき { at, keys }（自課担当にした項目。画面で知らせる）
    counters: { assignOps: 0 },
    log: [], // 操作の記録（評価用）
  };
}

/** 原票を登録する。descriptions は入力セル候補の一覧（describeCell の結果＋reasons）。 */
export function registerSource(state, { title, sourceName, sourceB64, descriptions }) {
  Object.assign(state, newState(), {
    inquiry: { title, sourceName, sourceB64, deadline: '', opened: false, naAsText: true },
  });
  for (const d of descriptions) addItem(state, d);
  return state;
}

export function addItem(state, d) {
  const key = keyOf(d.sheet, d.cell);
  state.items[key] = {
    key, sheet: d.sheet, cell: d.cell, col: d.col, row: d.row,
    label: d.label, rowLabel: d.rowLabel, colLabel: d.colLabel,
    type: d.type, options: d.options ?? null, rule: d.rule ?? null,
    reasons: d.reasons ?? [], note: '', optional: false, depts: [],
  };
  return state.items[key];
}

export const itemList = (state) => Object.values(state.items).sort((a, b) => a.sheet.localeCompare(b.sheet) || a.row - b.row || a.col - b.col);
// 担当の区別：depts が空＝担当未確認／['dx']＝自課担当／他の1課＝他課担当／2課以上＝複数課担当（自課を含むこともある）。
// 担当未確認の項目は、どの課の回答・提出・集約・確認用Excelの対象にもならない。
export const ownersOf = (item) => item.depts;
export const isUnconfirmed = (item) => !item.depts.length;
export const isMulti = (item) => item.depts.length > 1;
export const itemsOf = (state, dept) => itemList(state).filter((it) => ownersOf(it).includes(dept));
export const unconfirmedItems = (state) => itemList(state).filter(isUnconfirmed);
/** 担当の種類（画面の表示用）。 */
export function ownerKind(item) {
  if (isUnconfirmed(item)) return 'unconfirmed';
  if (isMulti(item)) return 'multi';
  return item.depts[0] === COORDINATOR ? 'self' : 'other';
}

/**
 * 旧形式（空の担当＝自課）の保存データを移行する。
 * 受付開始済みなら、空の担当を明示的な自課担当にする（回答・提出値・差戻し・確定値はそのまま）。
 * 受付開始前なら、空の担当は担当未確認のまま。新しい形式（ownerModel=2）は何も変えない。
 * @returns {string[]} 自課担当に移行した項目のキー
 */
export function migrateOwners(state) {
  if (state.ownerModel >= OWNER_MODEL) return [];
  const moved = [];
  if (state.inquiry?.opened) {
    for (const it of Object.values(state.items ?? {})) {
      if (it.depts.length) continue;
      it.depts = [COORDINATOR];
      moved.push(it.key);
    }
    if (moved.length) state.ownerMigration = { at: Date.now(), keys: moved };
  }
  state.ownerModel = OWNER_MODEL;
  return moved;
}

/** 回答の受付を始められない理由（空なら始められる）。担当未確認が残る間は始めない。 */
export function openBlockers(state) {
  const un = unconfirmedItems(state);
  const out = [];
  if (!Object.keys(state.items).length) out.push('入力セルがありません');
  if (un.length) out.push(`担当未確認の項目が ${un.length} 件あります（担当課を割り当てるか、自課で回答するか、入力不要にしてください）`);
  return out;
}
/** 回答の受付を始める。初回は担当未確認が0件のときだけ。 */
export function openInquiry(state) {
  if (state.inquiry.opened) return { ok: true, blockers: [] };
  const blockers = openBlockers(state);
  if (blockers.length) return { ok: false, blockers };
  state.inquiry.opened = true;
  return { ok: true, blockers: [] };
}

// ---- 割当て ------------------------------------------------------------
// 受付開始後に担当・入力対象・必須/任意を変えたときは、影響した課と項目を state.changes に記録する。
// 課の状態（追加回答待ち等）はこの記録からではなく、提出値と現在の担当から deptStatus が判定する。
const itemRef = (it) => ({ key: it.key, sheet: it.sheet, cell: it.cell, label: it.label });
function ownership(state) {
  const out = {};
  for (const it of Object.values(state.items)) for (const d of ownersOf(it)) (out[d] ??= {})[it.key] = it.optional;
  return out;
}
/**
 * fn で行う変更の前後を比べ、受付開始後なら影響した課ごとに記録する。
 * @returns {object|null} 記録（変化がない・受付前なら null）
 */
export function trackChanges(state, action, fn, now = Date.now()) {
  if (!state.inquiry?.opened) { fn(); return null; }
  const beforeOwn = ownership(state);
  const beforeUnconfirmed = new Set(unconfirmedItems(state).map((it) => it.key));
  const beforeItems = { ...state.items };
  const beforeStatus = Object.fromEntries(DEPTS.map((d) => [d.id, statusLabel(state, d.id)]));
  fn();
  const afterOwn = ownership(state);
  const depts = [];
  for (const { id } of DEPTS) {
    const b = beforeOwn[id] ?? {};
    const a = afterOwn[id] ?? {};
    const added = Object.keys(a).filter((k) => !(k in b));
    const removed = Object.keys(b).filter((k) => !(k in a));
    const required = Object.keys(a).filter((k) => k in b && b[k] && !a[k]);
    const optional = Object.keys(a).filter((k) => k in b && !b[k] && a[k]);
    if (!added.length && !removed.length && !required.length && !optional.length) continue;
    const refs = (keys, from) => keys.map((k) => itemRef(from[k])).sort((x, y) => x.sheet.localeCompare(y.sheet) || from[x.key].row - from[y.key].row || from[x.key].col - from[y.key].col);
    depts.push({
      dept: id,
      added: refs(added, state.items), removed: refs(removed, beforeItems),
      required: refs(required, state.items), optional: refs(optional, state.items),
      before: beforeStatus[id], after: statusLabel(state, id),
      resubmit: awaitingResubmission(state, id),
    });
  }
  // 担当未確認になった項目（担当から戻した・受付開始後に追加した入力セル）
  const unconfirmed = unconfirmedItems(state).filter((it) => !beforeUnconfirmed.has(it.key)).map(itemRef);
  if (!depts.length && !unconfirmed.length) return null;
  const rec = { at: now, action, depts, unconfirmed };
  (state.changes ??= []).push(rec);
  if (state.changes.length > 200) state.changes.splice(0, state.changes.length - 200);
  return rec;
}

/** 担当から外れた（または入力対象から除いた）項目の未解消の差戻しを、回答不要として解消扱いにする。記録は残す。 */
function dropReturns(state, key, dept, why, now) {
  for (const r of state.returns) {
    if (r.resolved || r.key !== key || (dept && r.dept !== dept)) continue;
    Object.assign(r, { resolved: true, resolvedAt: now, dropped: why, after: null });
  }
}

/**
 * 項目をまとめて課に割り当てる（1回の操作として数える）。depts が空なら担当未確認に戻す。
 * 自課が回答する項目は ['dx'] を明示的に割り当てる。
 */
export function assign(state, keys, depts, now = Date.now()) {
  const hit = keys.filter((k) => state.items[k]);
  if (!hit.length) return 0;
  const label = depts.length ? depts.map(deptName).join('・') : '担当未確認';
  trackChanges(state, `割当て → ${label}`, () => {
    for (const k of hit) {
      const item = state.items[k];
      const previous = ownersOf(item);
      item.depts = [...new Set(depts)];
      const current = ownersOf(item);
      for (const dept of previous) {
        if (current.includes(dept)) continue;
        // 担当から外れた課の提出値は消す（再び割り当てても復活させない）
        delete state.submittedAnswers?.[dept]?.[k];
        dropReturns(state, k, dept, 'unassigned', now);
      }
      // 担当課の構成が変わった複数課項目の確定値は、確定し直すまで使わない
      const same = previous.length === current.length && previous.every((d) => current.includes(d));
      if (!same && state.finals[k]) state.finals[k].stale = true;
    }
  }, now);
  state.counters.assignOps++;
  return hit.length;
}
export function removeItems(state, keys, now = Date.now()) {
  const hit = keys.filter((k) => state.items[k]);
  if (!hit.length) return;
  trackChanges(state, `入力不要にする（${hit.length}セル）`, () => {
    for (const k of hit) {
      delete state.items[k];
      delete state.answers[k];
      delete state.finals[k];
      for (const submission of Object.values(state.submittedAnswers ?? {})) delete submission[k];
      dropReturns(state, k, null, 'removed', now);
    }
  }, now);
}
/**
 * 表示されているシート以外（非表示・存在しないシート）にある項目を、対象から外す。
 * 非表示シートの対応前に登録した状態（ブラウザに保存済み）を読み込んだときに使う。
 * 項目に結び付いた回答・確定値・差戻し・修正の記録も一緒に外す。外した項目数を返す。
 */
export function removeItemsOutsideSheets(state, visibleSheetNames) {
  const visible = new Set(visibleSheetNames);
  const keys = Object.values(state.items).filter((it) => !visible.has(it.sheet)).map((it) => it.key);
  if (!keys.length) return 0;
  removeItems(state, keys);
  const gone = new Set(keys);
  state.returns = state.returns.filter((r) => !gone.has(r.key));
  state.edits = state.edits.filter((e) => !gone.has(e.key));
  return keys.length;
}
export function setOptional(state, keys, optional, now = Date.now()) {
  trackChanges(state, optional ? '任意項目にする' : '必須に戻す', () => {
    for (const k of keys) if (state.items[k]) state.items[k].optional = optional;
  }, now);
}

// ---- 回答 --------------------------------------------------------------
const toHalf = (s) => s.replace(/[０-９．－＋，]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)).replace(/ー/g, '-');

/**
 * 入力された文字列を、項目の型に合わせて解釈する。
 * @returns {{state:'empty'|'na'|'ok'|'error', value?:any, error?:string}}
 *   value は 数値／'YYYY-MM-DD'／文字列。％は画面の値（12.5）のまま持ち、書き出すときに 0.125 にする
 */
export function parseAnswer(item, a) {
  if (!a) return { state: 'empty' };
  if (a.na) return { state: 'na' };
  const raw = String(a.raw ?? '');
  if (raw.trim() === '') return { state: 'empty' };
  if (item.type === 'number' || item.type === 'percent') {
    const t = toHalf(raw.trim()).replace(/,/g, '').replace(/%$/, '');
    if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return { state: 'error', error: '数値で入力してください' };
    const n = Number(t);
    const r = item.rule;
    if (r?.integer && !Number.isInteger(n)) return { state: 'error', error: '整数で入力してください（原票の入力規則）' };
    if (r) {
      const ok = { greaterThanOrEqual: n >= r.bound, greaterThan: n > r.bound, lessThanOrEqual: n <= r.bound, lessThan: n < r.bound, equal: n === r.bound, notEqual: n !== r.bound }[r.operator];
      if (ok === false) return { state: 'error', error: `原票の入力規則に合いません（基準値 ${r.bound}）` };
    }
    return { state: 'ok', value: n };
  }
  if (item.type === 'date') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
    const d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
    if (!d || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3] || +m[1] < 1901) return { state: 'error', error: '日付を正しく入力してください' };
    return { state: 'ok', value: raw.trim() };
  }
  if (item.type === 'choice') {
    if (!item.options?.includes(raw)) return { state: 'error', error: '選択肢から選んでください' };
    return { state: 'ok', value: raw };
  }
  return { state: 'ok', value: raw.replace(/\r\n?/g, '\n') };
}

export const answerOf = (state, key, dept) => state.answers[key]?.[dept] ?? null;
export const parsed = (state, item, dept) => parseAnswer(item, answerOf(state, item.key, dept));

export function setAnswer(state, key, dept, raw, now = Date.now()) {
  (state.answers[key] ??= {})[dept] = { raw: String(raw ?? ''), na: false, at: now };
}
export function setNA(state, key, dept, na, now = Date.now()) {
  const cur = answerOf(state, key, dept);
  (state.answers[key] ??= {})[dept] = { raw: na ? '' : cur?.raw ?? '', na, at: now };
}

// ---- 表への範囲貼り付け ----------------------------------------------------------
// Excelからコピーした範囲（タブ・改行区切り）を、数値回答表の欄へ位置どおりに入れる。回答者の下書きへの操作で、
// 提出値（submittedAnswers）は変えない。入れられない位置は飛ばし、後ろの欄へずらさない。1回分は取り消せる。
export const NA_WORDS = new Set(['-', '－', 'ー', '―', '該当なし']);
/** 貼り付けた1セル分の文字を、表の欄の回答として入れる（「-」等は該当なし、空欄は未入力）。 */
export function setTableCell(state, key, dept, text, now = Date.now()) {
  const v = String(text).trim();
  if (NA_WORDS.has(v)) setNA(state, key, dept, true, now);
  else setAnswer(state, key, dept, v, now);
}
const answerKey = (a) => (a ? `${a.na ? 'na' : 'v'}:${a.raw}` : 'v:');
const copyAnswer = (a) => (a ? { ...a } : null);
/** 貼り付けできない位置の理由の名前。 */
export const PASTE_SKIP = {
  outside: '表の外',
  noField: '入力欄なし（この課の担当外・対象外）',
  locked: '提出済みで入力できません',
  returned: '差戻し中のため入力できません（差戻しの欄で修正してください）',
};
const lockedNow = (state, dept) => deptStatus(state, dept) === 'submitted';

/**
 * 範囲貼り付け。table は回答画面の表（rows＝行番号、cols＝列番号、list＝その課の入力項目）、(r0, c0) は貼り付け先の左上の欄（表の中の位置）。
 * matrix は貼り付けた文字の2次元配列（空欄のセルも数える）。
 * @returns {{total:number, applied:number, skipped:Record<string,number>, errors:{key:string,raw:string,error:string}[], undo:object|null}}
 *   applied は反映したセル数（入力エラーになった値も含む）。errors は applied の内数。undo は取り消しに使う記録（何も反映しなければ null）
 */
export function pasteRange(state, dept, table, r0, c0, matrix, now = Date.now()) {
  const byPos = new Map(table.list.map((it) => [`${it.row}:${it.col}`, it]));
  const locked = lockedNow(state, dept);
  const returned = new Set(openReturns(state, dept).map((r) => r.key));
  const skipped = { outside: 0, noField: 0, locked: 0, returned: 0 };
  const entries = [];
  let total = 0;
  matrix.forEach((cells, i) => cells.forEach((text, j) => {
    total++;
    const r = r0 + i;
    const c = c0 + j;
    if (r < 0 || c < 0 || r >= table.rows.length || c >= table.cols.length) { skipped.outside++; return; }
    const it = byPos.get(`${table.rows[r]}:${table.cols[c]}`);
    if (!it || !state.items[it.key] || !ownersOf(it).includes(dept)) { skipped.noField++; return; }
    if (locked) { skipped.locked++; return; }
    if (returned.has(it.key)) { skipped.returned++; return; }
    entries.push({ key: it.key, before: copyAnswer(answerOf(state, it.key, dept)) });
    setTableCell(state, it.key, dept, text, now);
    entries.at(-1).after = copyAnswer(answerOf(state, it.key, dept));
  }));
  const errors = entries.map((e) => ({ key: e.key, p: parsed(state, state.items[e.key], dept), raw: e.after.raw }))
    .filter((x) => x.p.state === 'error').map((x) => ({ key: x.key, raw: x.raw, error: x.p.error }));
  // 貼り付け直後の課の状態を記録する。貼り付け自体で状態が変わること（再提出待ち→提出済み等）はあるので、
  // 取り消せるかは「貼り付けの前」ではなく「貼り付け直後」と比べて判定する
  const undo = entries.length ? {
    dept, inquiry: state.inquiry, entries, at: now,
    status: deptStatus(state, dept),
    submittedAt: state.submitted[dept] ?? null,
    submission: state.submittedAnswers?.[dept] ?? null,
    returned: [...returned].sort().join(','),
  } : null;
  return { total, applied: entries.length, skipped, errors, undo };
}

/**
 * 直前の範囲貼り付けを取り消す。貼り付けた欄が貼り付け直後の値のまま、かつ同じ照会・同じ課で、課の状態・提出値・提出日時・差戻しが
 * 貼り付け直後から変わっていないときだけ、貼り付け前の状態（未入力・該当なしを含む）に戻す。ほかの欄・提出値は変えない。
 */
export function undoPaste(state, undo) {
  const stale = (reason) => ({ ok: false, reason });
  if (!undo || undo.inquiry !== state.inquiry) return stale('取り消せる貼り付けがありません');
  const { dept } = undo;
  if ((state.submitted[dept] ?? null) !== undo.submittedAt || (state.submittedAnswers?.[dept] ?? null) !== undo.submission
    || [...openReturns(state, dept).map((r) => r.key)].sort().join(',') !== undo.returned || deptStatus(state, dept) !== undo.status) {
    return stale('提出状態や差戻しが変わったため、取り消せません');
  }
  for (const e of undo.entries) {
    if (!state.items[e.key] || !ownersOf(state.items[e.key]).includes(dept)) return stale('担当が変わったため、取り消せません');
    if (answerKey(answerOf(state, e.key, dept)) !== answerKey(e.after)) return stale('貼り付けた後に入力が変わった欄があるため、取り消せません');
  }
  for (const e of undo.entries) {
    if (e.before) (state.answers[e.key] ??= {})[dept] = { ...e.before };
    else {
      delete state.answers[e.key]?.[dept];
      if (state.answers[e.key] && !Object.keys(state.answers[e.key]).length) delete state.answers[e.key];
    }
  }
  return { ok: true, restored: undo.entries.length };
}

/** 課の進み具合。必須項目のうち入力済みの数、誤りのある項目、任意で空欄の数。 */
export function progress(state, dept) {
  const items = itemsOf(state, dept);
  const r = { total: items.length, required: 0, done: 0, missing: [], errors: [], optionalEmpty: 0 };
  for (const it of items) {
    const p = parsed(state, it, dept);
    if (p.state === 'error') r.errors.push(it);
    if (it.optional) {
      if (p.state === 'empty') r.optionalEmpty++;
      continue;
    }
    r.required++;
    if (p.state === 'ok' || p.state === 'na') r.done++;
    else if (p.state === 'empty') r.missing.push(it);
  }
  return r;
}

// ---- 差戻し ------------------------------------------------------------
// 担当でなくなった項目の差戻しは、記録が古い形式でも課の状態や提出を妨げない
const stillOwned = (state, r) => !!state.items[r.key] && ownersOf(state.items[r.key]).includes(r.dept);
export const openReturns = (state, dept) => state.returns.filter((r) => !r.resolved && (!dept || r.dept === dept) && stillOwned(state, r));
const snapshot = (state, key, dept) => {
  const a = answerOf(state, key, dept);
  return a ? (a.na ? '（該当なし）' : a.raw) : '';
};

/** とりまとめ部署が、ある課のある項目を差し戻す。 */
/**
 * その課・項目を差し戻せない理由（空なら差し戻せる）。単独担当・複数課項目の課ごとの内訳で共通に使う。
 * 差し戻せるのは、担当課で、提出値が記録されていて（任意で提出時に空欄だった場合も含む）、同じ課・項目の差戻しが未解消でないとき。
 */
export function returnBlocker(state, key, dept) {
  const item = state.items[key];
  if (!item) return '項目がありません';
  if (isUnconfirmed(item)) return '担当未確認の項目は差し戻せません';
  if (!ownersOf(item).includes(dept)) return `${deptName(dept)}はこの項目の担当ではありません`;
  if (submittedAnswerOf(state, key, dept) === undefined) return `${deptName(dept)}のこの項目には提出値がありません（未提出・追加直後など）`;
  if (openReturns(state, dept).some((r) => r.key === key)) return `${deptName(dept)}のこの項目は、すでに差戻し中です`;
  return '';
}
/** 差戻しの記録（課・項目ごと）。新しい順。 */
export const returnsOf = (state, key, dept) => state.returns.filter((r) => r.key === key && r.dept === dept).reverse();

/** とりまとめ部署が、ある課のある項目を差し戻す。差し戻せないとき（returnBlocker）は何もせず null を返す。 */
export function returnItem(state, key, dept, reason, now = Date.now()) {
  if (returnBlocker(state, key, dept)) return null;
  const rec = { id: `r${state.returns.length + 1}`, key, dept, reason: String(reason).trim(), at: now, resolved: false, resolvedAt: null, reply: '', before: snapshot(state, key, dept), after: null };
  state.returns.push(rec);
  return rec;
}
export function replyReturn(state, id, text) {
  const r = state.returns.find((x) => x.id === id);
  if (r && !r.resolved) r.reply = String(text);
}
/** 未解消の差戻しのうち、まだ対応していないもの（値も変えず、返答も書いていない）。 */
export const unhandledReturns = (state, dept) => openReturns(state, dept).filter((r) => snapshot(state, r.key, dept) === r.before && !r.reply.trim());

// ---- 提出 --------------------------------------------------------------
// 旧形式は提出日時だけを保持していた。残っている下書きから提出値は復元しない。
export const needsResubmission = (state, dept) => !!state.submitted[dept] && !state.submittedAnswers?.[dept];

export function submittedAnswerOf(state, key, dept) {
  const entry = state.submittedAnswers?.[dept]?.[key];
  return entry?.correction ?? entry?.answer; // undefined＝提出値なし、null＝提出時に空欄
}

const answerSig = (answer) => answer ? `${answer.na ? 'na' : 'v'}:${answer.raw}` : '';
export function differsFromSubmitted(state, item, dept) {
  const submitted = submittedAnswerOf(state, item.key, dept);
  const draft = answerOf(state, item.key, dept);
  const before = parseAnswer(item, submitted);
  const after = parseAnswer(item, draft);
  return before.state !== after.state || before.value !== after.value
    || (before.state === 'error' && submitted.raw !== draft.raw);
}

/**
 * 提出済みの課で、いまの担当項目のうち有効な提出値がないもの。
 * 提出後に新しく担当になった項目（任意でも確認が必要）と、任意から必須に変わって前回の提出が空欄だった項目。
 * 旧形式（提出日時だけ）の課は needsResubmission で扱うので含めない。
 */
export function additionalItems(state, dept) {
  const submission = state.submitted[dept] && state.submittedAnswers?.[dept];
  if (!submission) return [];
  return itemsOf(state, dept).filter((it) => {
    const entry = submission[it.key];
    if (!entry) return true;
    return !it.optional && parseAnswer(it, entry.correction ?? entry.answer).state === 'empty';
  });
}

/**
 * 提出済みの課で、いまの担当項目のうち、編集中の値が提出値と異なるもの（未提出の修正）。
 * 差戻し・追加回答で入力を再開して直したあと、差戻しや追加の対象が担当から外れても、修正を黙って捨てたり
 * 提出値に昇格させたりせず、再提出を待つために使う。
 */
export function unsentEdits(state, dept) {
  const submission = state.submitted[dept] && state.submittedAnswers?.[dept];
  if (!submission) return [];
  return itemsOf(state, dept).filter((it) => submission[it.key] && differsFromSubmitted(state, it, dept));
}

export function deptStatus(state, dept) {
  if (openReturns(state, dept).length) return 'returned';
  if (needsResubmission(state, dept)) return 'resubmit';
  if (state.submitted[dept]) {
    if (additionalItems(state, dept).length) return 'additional';
    return unsentEdits(state, dept).length ? 'modified' : 'submitted';
  }
  return itemsOf(state, dept).some((it) => parsed(state, it, dept).state !== 'empty') ? 'draft' : 'none';
}
/** 画面・連絡文に出す状態の名前。差戻しと追加回答が重なっていれば両方を示す。 */
export function statusLabel(state, dept) {
  const status = deptStatus(state, dept);
  if (status === 'returned' && additionalItems(state, dept).length) return `${STATUS.returned}・${STATUS.additional}`;
  return STATUS[status];
}
/** 再提出を待っている理由（「再提出待ち（…）」の括弧内に入れる）。 */
export const resubmitReason = (state, dept) => (deptStatus(state, dept) === 'modified' ? '提出後の修正が未提出' : statusLabel(state, dept));
/** 前回の提出値を残したまま、再提出を待っている（差戻し・追加回答待ち・未提出の修正・旧形式）。 */
export const awaitingResubmission = (state, dept) => ['returned', 'additional', 'modified', 'resubmit'].includes(deptStatus(state, dept));

/** 提出できない理由の一覧（空なら提出できる）。 */
export function submitBlockers(state, dept) {
  const p = progress(state, dept);
  const out = [];
  if (!p.total) out.push('担当の項目がありません');
  if (p.missing.length) out.push(`未入力の項目が ${p.missing.length} 件あります`);
  if (p.errors.length) out.push(`入力に誤りのある項目が ${p.errors.length} 件あります`);
  const un = unhandledReturns(state, dept);
  if (un.length) out.push(`差戻しに未対応の項目が ${un.length} 件あります（値を直すか、直さない理由を返答してください）`);
  return out;
}

/** 提出（再提出）。未解消の差戻しは、この時点で解消済みになる。記録は消さない。 */
export function submit(state, dept, now = Date.now()) {
  const blockers = submitBlockers(state, dept);
  if (blockers.length) return { ok: false, blockers };
  const submission = Object.fromEntries(itemsOf(state, dept).map((it) => {
    const answer = answerOf(state, it.key, dept);
    return [it.key, { answer: answer ? { ...answer } : null }];
  }));
  for (const r of openReturns(state, dept)) {
    r.resolved = true;
    r.resolvedAt = now;
    r.after = snapshot(state, r.key, dept);
  }
  state.submitted[dept] = now;
  (state.submittedAnswers ??= {})[dept] = submission;
  return { ok: true, blockers: [] };
}
export function withdraw(state, dept) {
  if (openReturns(state, dept).length) return false;
  delete state.submitted[dept];
  delete state.submittedAnswers?.[dept];
  return true;
}

// ---- とりまとめ部署の確認・集約 ------------------------------------------
/** とりまとめ部署が軽微な誤りを自分で直す。差戻しの記録は作らず、誰がいつ直したかを残す。 */
export function coordinatorEdit(state, key, dept, raw, now = Date.now()) {
  const item = state.items[key];
  const entry = state.submittedAnswers?.[dept]?.[key];
  if (!item || !entry || !ownersOf(item).includes(dept) || deptStatus(state, dept) !== 'submitted') {
    return { ok: false, reason: '有効な提出済み回答だけを修正できます。提出を待ってください' };
  }
  const correction = { raw: String(raw), na: false, at: now };
  const p = parseAnswer(item, correction);
  if (p.state === 'error') return { ok: false, reason: p.error };
  const before = submittedAnswerOf(state, key, dept);
  state.edits.push({ key, dept, before: before?.na ? '（該当なし）' : before?.raw ?? '', after: correction.raw, at: now });
  entry.correction = correction;
  setAnswer(state, key, dept, raw, now);
  return { ok: true };
}

// ---- 複数課項目の集約 ------------------------------------------------------
// 数値であることと、単純に足してよいことは別。平均・単価・比率・割合は合計できない。
// 合計の候補は、とりまとめ課が「単純合計できる」と明示的に設定した数値型の項目にだけ出す（初期値は未確認＝手動確定）。
/** この項目に合計の候補を出してよいか（数値型で、単純合計できると設定済み）。 */
export const canSum = (item) => item?.type === 'number' && item.summable === true;

/**
 * 「単純合計できる」の設定を変える。数値型の項目だけ設定できる。
 * 設定を変えたら、合計の候補で確定した値は確定し直すまで使わない。
 */
export function setSummable(state, key, on) {
  const item = state.items[key];
  if (!item) return { ok: false, reason: '項目がありません' };
  if (on && item.type !== 'number') return { ok: false, reason: '単純合計の設定は数値型の項目だけです（割合などは手動で確定してください）' };
  if (!!item.summable === !!on) return { ok: true };
  if (on) item.summable = true;
  else delete item.summable;
  const f = state.finals[key];
  if (f?.by === 'sum') f.recheck = true;
  return { ok: true };
}

/**
 * 複数課項目のまとめ方の候補。単純合計できると設定した数値は合計、文章は「【課名】回答」を改行でつないだもの。
 * 割合・合計の可否が未確認の数値・日付・選択は候補なし（各課の提出値を見て手動で確定する）。
 * excluded は、該当なし・空欄のため合計・連結に含めなかった課。
 */
export function mergeSuggestion(state, item) {
  if (!allOwnersSubmitted(state, item)) return null;
  if (!canSum(item) && item.type !== 'text') return null;
  const all = ownersOf(item).map((d) => ({ dept: d, p: parseAnswer(item, submittedAnswerOf(state, item.key, d)) }));
  const parts = all.filter((x) => x.p.state === 'ok');
  const excluded = all.filter((x) => x.p.state !== 'ok').map((x) => ({ dept: x.dept, why: x.p.state === 'na' ? '該当なし' : '空欄' }));
  if (!parts.length) return null;
  const note = excluded.length ? `${excluded.map((x) => `${deptName(x.dept)}（${x.why}）`).join('・')}は含めていません` : '';
  if (canSum(item)) {
    const sum = parts.reduce((s, x) => s + x.p.value, 0);
    return { by: 'sum', raw: String(Math.round(sum * 1e9) / 1e9), label: `合計 ${parts.map((x) => x.p.value).join('＋')}`, depts: parts.map((x) => x.dept), excluded, note };
  }
  return { by: 'concat', raw: parts.map((x) => `【${deptName(x.dept)}】${x.p.value}`).join('\n'), label: '各課の回答を連結', depts: parts.map((x) => x.dept), excluded, note };
}
// 複数課項目の確定値は、確定した時点の各課の回答と結び付けて記録する。
// あとで回答が変わったり、提出が取り消されたり、差戻し中になったりしたら、確定値は使わない（再確認・再確定が必要）。
/** 担当課が集約に使える値を提出しているか。 */
export function hasFinalBasis(state, item, dept) {
  const answer = submittedAnswerOf(state, item.key, dept);
  if (answer === undefined || deptStatus(state, dept) !== 'submitted') return false;
  const p = parseAnswer(item, answer);
  return p.state === 'ok' || p.state === 'na' || (p.state === 'empty' && item.optional);
}
// 担当なし（担当未確認）を「全課提出済み」と判定しない
export const allOwnersSubmitted = (state, item) => ownersOf(item).length > 0 && ownersOf(item).every((d) => hasFinalBasis(state, item, d));

/**
 * 複数課項目の確定値の状態。
 * none＝未設定／waiting＝未提出・差戻し中の課がある／recheck＝合計で確定したが、合計できる設定がない・変わった
 * ／stale＝確定後に回答が変わった／ok＝そのまま使える
 */
export function finalStatus(state, item) {
  const f = state.finals[item.key];
  if (!f) return 'none';
  if (!allOwnersSubmitted(state, item)) return 'waiting';
  // 合計の候補で確定した値は、いまも単純合計できる設定で、設定が変わっていないときだけ使う（旧データの合計確定も含む）
  if (f.by === 'sum' && (!canSum(item) || f.recheck)) return 'recheck';
  if (f.stale) return 'stale';
  const owners = ownersOf(item);
  return owners.length === Object.keys(f.basis ?? {}).length
    && owners.every((d) => f.basis?.[d] === answerSig(submittedAnswerOf(state, item.key, d))) ? 'ok' : 'stale';
}
export const FINAL_WHY = {
  none: '複数課の回答をまとめた確定値が未設定',
  waiting: '有効な提出値がない課、または差戻し中の課があるため、確定値を使えません',
  stale: '確定した後に回答または担当課の構成が変わったため、再確認・再確定が必要',
  recheck: '合計の候補で確定した値ですが、単純合計できる項目として設定されていない（または設定が変わった）ため、再確認・再確定が必要',
};
export const FINAL_BY = { sum: '合計の候補', concat: '連結の候補', manual: '手入力' };

/**
 * 確定値を記録する。担当課がすべて提出済みのときだけ確定できる。
 * 確定方法（by）は、いまの候補と同じ値のときだけ「合計」「連結」と記録し、それ以外（候補を採用後に書き換えた等）は手入力とする。
 */
export function setFinal(state, key, raw, by = 'manual', now = Date.now()) {
  const item = state.items[key];
  if (!allOwnersSubmitted(state, item)) return { ok: false, reason: 'すべての担当課が提出してから確定してください' };
  const sug = by === 'manual' ? null : mergeSuggestion(state, item);
  if (!sug || sug.by !== by || sug.raw !== String(raw)) by = 'manual';
  const basis = Object.fromEntries(ownersOf(item).map((d) => [d, answerSig(submittedAnswerOf(state, key, d))]));
  state.finals[key] = { raw: String(raw), na: false, by, at: now, basis };
  return { ok: true };
}
export const clearFinal = (state, key) => delete state.finals[key];

/** 複数課項目で、有効な提出値を待っている課と、その理由（差戻し中・未提出など）。 */
export function waitingOwners(state, item) {
  return ownersOf(item).filter((d) => !hasFinalBasis(state, item, d)).map((d) => {
    const status = deptStatus(state, d);
    const returned = openReturns(state, d).some((r) => r.key === item.key);
    const why = returned ? 'この項目を差戻し中'
      : status === 'resubmit' ? '前回提出値を確認できないため再提出が必要'
        : ['returned', 'additional', 'modified'].includes(status) ? `再提出待ち（${resubmitReason(state, d)}）`
          : submittedAnswerOf(state, item.key, d) === undefined ? (state.submitted[d] ? '提出値なし（追加回答待ち）' : '未提出') : STATUS[status];
    return { dept: d, why };
  });
}
function pendingFinalReason(state, item, status) {
  const waiting = waitingOwners(state, item);
  if (status !== 'waiting' && status !== 'none' || !waiting.length) return FINAL_WHY[status];
  return `${FINAL_WHY[status]}。待っている課：${waiting.map((w) => `${deptName(w.dept)}（${w.why}）`).join('、')}`;
}

/**
 * 確認用Excel（ドラフト）に何を書くかの計画。
 * - 単独担当項目は直近の提出値（とりまとめ課による修正を含む）、複数課項目は有効な確定値を書く
 * - 書かない項目は pending に理由を付けて返す（原票のセルはそのまま残る）
 * - pending・cautions の fix は、出力前確認から確認・修正先へ移動するための情報（判定はここで済ませ、画面は文面で分岐しない）
 *   unconfirmed＝担当未確認／waiting＝depts の課の提出・再提出を待つ（answer: true なら回答の確認も案内）
 *   ／final＝複数課項目の確定値を確認／answer＝提出済みの回答を確認
 * @returns {{writes:object[], rows:object[], pending:object[], cautions:object[], skippedOptional:number}}
 */
export function outputPlan(state) {
  const plan = { writes: [], rows: [], pending: [], cautions: [], skippedOptional: 0 };
  for (const it of itemList(state)) {
    let p;
    let source;
    if (isUnconfirmed(it)) {
      plan.pending.push({ item: it, why: '担当未確認：どの課にも回答を依頼していないため、原票を維持', fix: { kind: 'unconfirmed' } });
      continue;
    }
    if (isMulti(it)) {
      const fs = finalStatus(state, it);
      if (fs !== 'ok') {
        const waiting = waitingOwners(state, it).map((w) => w.dept);
        plan.pending.push({ item: it, why: pendingFinalReason(state, it, fs), fix: waiting.length ? { kind: 'waiting', depts: waiting } : { kind: 'final' } });
        continue;
      }
      p = parseAnswer(it, state.finals[it.key]);
      source = `確定値（${it.depts.map(deptName).join('・')}）`;
    } else {
      const d = ownersOf(it)[0];
      const submittedAnswer = submittedAnswerOf(state, it.key, d);
      const waitFix = { kind: 'waiting', depts: [d] };
      if (submittedAnswer === undefined) {
        if (needsResubmission(state, d)) plan.pending.push({ item: it, why: `${deptName(d)}は前回提出値を確認できないため再提出が必要`, fix: waitFix });
        else if (state.submitted[d]) plan.pending.push({ item: it, why: `追加回答待ち：${deptName(d)}に提出後に追加された項目のため、再提出まで原票を維持`, fix: waitFix });
        else if (it.optional && parsed(state, it, d).state === 'empty') plan.skippedOptional++;
        else plan.pending.push({ item: it, why: `${deptName(d)}が未提出`, fix: waitFix });
        continue;
      }
      p = parseAnswer(it, submittedAnswer);
      const corrected = !!state.submittedAnswers[d][it.key].correction;
      source = deptName(d) + (corrected ? '（とりまとめ課修正）' : '');
      if (awaitingResubmission(state, d)) {
        const waiting = `再提出待ち（${resubmitReason(state, d)}）`;
        if (p.state === 'empty' && !it.optional) {
          // 任意から必須に変わり、前回の提出が空欄だった項目
          plan.pending.push({ item: it, why: `${waiting}：前回の提出が空欄（任意だった項目）のため、再提出まで原票を維持`, fix: waitFix });
          continue;
        }
        const adopted = p.state === 'empty' ? '前回提出が空欄のため原票を維持'
          : p.state === 'error' ? '前回提出値に入力規則上の誤りがあるため原票を維持'
            : corrected ? 'とりまとめ課の修正値を使用' : '前回提出値を使用';
        const why = `${waiting}：${adopted}${differsFromSubmitted(state, it, d) ? '（編集中の値と異なります）' : ''}`;
        source += `／${why}`;
        plan.cautions.push({ item: it, why, fix: { kind: 'waiting', depts: [d], answer: true } });
      }
    }
    if (p.state === 'empty') {
      if (it.optional) plan.skippedOptional++;
      else plan.pending.push({ item: it, why: '未回答', fix: isMulti(it) ? { kind: 'final' } : { kind: 'answer', depts: ownersOf(it) } });
      continue;
    }
    if (p.state === 'error') { plan.pending.push({ item: it, why: `入力に誤り（${p.error}）`, fix: isMulti(it) ? { kind: 'final' } : { kind: 'answer', depts: ownersOf(it) } }); continue; }
    const w = { sheet: it.sheet, cell: it.cell };
    let shown;
    if (p.state === 'na') {
      const asText = it.type === 'text' && state.inquiry.naAsText;
      Object.assign(w, asText ? { type: 'text', value: '該当なし' } : { type: 'blank' });
      shown = asText ? '該当なし' : '（空欄：該当なし）';
    } else if (it.type === 'number') {
      Object.assign(w, { type: 'number', value: p.value });
      shown = String(p.value);
    } else if (it.type === 'percent') {
      Object.assign(w, { type: 'number', value: Math.round(p.value * 1e10) / 1e12 });
      shown = `${p.value}％`;
    } else if (it.type === 'date') {
      Object.assign(w, { type: 'date', value: p.value });
      shown = p.value;
    } else {
      Object.assign(w, { type: 'text', value: p.value });
      shown = p.value;
    }
    plan.writes.push(w);
    plan.rows.push({ item: it, shown, source });
  }
  return plan;
}

// ---- 連絡文（ツールは送信しない。文面のコピーを試すためのデモ専用） ---------
// このPoCは1台・同一ブラウザの localStorage だけで動く。別端末では回答内容を共有できないので、
// コピーした文面は実際の依頼・催促・差戻しには使えない。冒頭にそれが読み取れる見出しを必ず付ける。
export const DEMO_HEADING = '【デモ専用・実際の依頼として送付禁止】';
export const DEMO_NOTICE = [
  DEMO_HEADING,
  'この文面は、PoC（試作）の画面で作った見本です。実際の依頼・催促・差戻しには使えません。',
  'このPoCは1台の端末・同じブラウザの中だけで動き、別の端末でリンクを開いても回答内容は共有されません。',
  '',
];
const fmtDate = (iso) => (iso ? iso.replace(/^(\d{4})-(\d{2})-(\d{2})$/, (_, y, m, d) => `${y}年${+m}月${+d}日`) : '（未設定）');

export function requestText(state, url) {
  const lines = DEPTS.filter((d) => d.id !== COORDINATOR && itemsOf(state, d.id).length).map((d) => `・${d.name}：${itemsOf(state, d.id).length}項目`);
  return [
    ...DEMO_NOTICE,
    '関係各課 御中',
    '',
    `「${state.inquiry.title}」への回答をお願いします。`,
    `庁内締切：${fmtDate(state.inquiry.deadline)}`,
    '',
    '下のリンクを開き、所属課を選んで回答してください。',
    'Excelファイルの配布・返信はありません。入力は、このブラウザの中に自動で保存されます。',
    url,
    '',
    '担当項目数',
    ...lines,
    '',
    `問合せ先：${deptName(COORDINATOR)}`,
  ].join('\n');
}

export function reminderText(state, url) {
  // 差戻し中の課には差戻しの連絡文で知らせる。
  const late = DEPTS.filter((d) => d.id !== COORDINATOR && itemsOf(state, d.id).length && ['none', 'draft', 'resubmit', 'additional', 'modified'].includes(deptStatus(state, d.id)));
  const addedNote = (id) => {
    const added = additionalItems(state, id);
    if (added.length) return `　追加された項目 ${added.length}件：${added.map((it) => `${it.sheet} ${it.cell}`).join('、')}`;
    const edited = unsentEdits(state, id);
    return edited.length ? `　提出後に修正した未提出の項目 ${edited.length}件` : '';
  };
  return {
    depts: late,
    text: [
      ...DEMO_NOTICE,
      `${late.map((d) => d.name).join('、')} 御中`,
      '',
      `「${state.inquiry.title}」の回答がまだ提出されていません（提出後に担当項目が追加された課を含みます）。`,
      `庁内締切：${fmtDate(state.inquiry.deadline)}`,
      ...late.map((d) => `・${d.name}：${statusLabel(state, d.id)}（入力済み ${progress(state, d.id).done} / ${progress(state, d.id).required}）${addedNote(d.id)}`),
      '',
      '下のリンクから回答・提出をお願いします。',
      url,
      '',
      `問合せ先：${deptName(COORDINATOR)}`,
    ].join('\n'),
  };
}

export function returnText(state, dept, url) {
  const recs = openReturns(state, dept);
  return [
    ...DEMO_NOTICE,
    `${deptName(dept)} 御中`,
    '',
    `「${state.inquiry.title}」の回答について、${recs.length}件の確認をお願いします。`,
    ...recs.map((r) => `・${state.items[r.key]?.label ?? r.key}：${r.reason}`),
    ...(additionalItems(state, dept).length ? ['', `あわせて、提出後に追加された項目 ${additionalItems(state, dept).length}件の回答もお願いします。`,
      ...additionalItems(state, dept).map((it) => `・${it.sheet} ${it.cell} ${it.label}`)] : []),
    '',
    '下のリンクを開くと、該当の項目が一番上に表示されます。修正のうえ再提出してください。',
    url,
    '',
    `問合せ先：${deptName(COORDINATOR)}`,
  ].join('\n');
}

/** 操作の記録（評価のときに操作回数・時刻を数えるため）。 */
export function logAction(state, role, action, now = Date.now()) {
  state.log.push({ at: now, role, action });
  if (state.log.length > 2000) state.log.splice(0, state.log.length - 2000);
}
export const logCsv = (state) => ['時刻,役割,操作', ...state.log.map((l) => `${new Date(l.at).toISOString()},${l.role},${l.action}`)].join('\n');
