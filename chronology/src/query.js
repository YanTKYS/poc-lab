// 絞り込みと並べ替え。画面と、すべての出力で同じ結果を使う。
import { compareTime, formatTime, isDate } from './time.js';
import { caseOf, entries, FIELD, IMPORTANCE, label, TEXT_KEYS, VERIFY } from './model.js';

export const NONE = '\u0000'; // 「未入力」「未分類」で絞り込むときの値
export const FILTER_KEYS = ['dept', 'category', 'caseId', 'status', 'verify', 'importance'];
export const defaultView = () => ({
  axis: 'occurred', desc: false, before: false, hideCancelled: false,
  filter: { from: '', to: '', undated: true, text: '', dept: '', category: '', caseId: '', status: '', verify: '', importance: '' },
  diagram: { lane: 'dept', order: [], orient: 'v', scale: 'even', pxPerHour: 80, text: 'full', appendix: true, links: true, size: 11 },
  paper: 'A4-landscape',
});

export function loadView(v = {}) {
  const d = defaultView();
  const pick = (x, list, def) => (list.includes(x) ? x : def);
  const s = (x, n = 200) => (typeof x === 'string' ? x.slice(0, n) : '');
  const f = v.filter ?? {};
  const g = v.diagram ?? {};
  return {
    axis: pick(v.axis, ['occurred', 'received', 'recorded'], d.axis), desc: v.desc === true, before: v.before === true, hideCancelled: v.hideCancelled === true,
    filter: {
      from: isDate(s(f.from)) ? f.from : '', to: isDate(s(f.to)) ? f.to : '', undated: f.undated !== false, text: s(f.text),
      dept: s(f.dept), category: s(f.category), caseId: s(f.caseId), status: s(f.status), verify: pick(f.verify, [NONE, ...VERIFY], ''), importance: pick(f.importance, [NONE, ...IMPORTANCE], ''),
    },
    diagram: {
      lane: pick(g.lane, LANES, d.diagram.lane), order: Array.isArray(g.order) ? g.order.filter((x) => typeof x === 'string').slice(0, 500) : [], orient: pick(g.orient, ['v', 'h'], 'v'), scale: pick(g.scale, ['even', 'real'], 'even'),
      pxPerHour: pick(g.pxPerHour, [40, 80, 160, 320], 80), text: pick(g.text, ['full', 'title', '40', '80'], 'full'), appendix: g.appendix !== false, links: g.links !== false, size: pick(g.size, [9, 11, 13, 15], 11),
    },
    paper: pick(v.paper, ['A4-portrait', 'A4-landscape', 'A3-portrait', 'A3-landscape'], d.paper),
  };
}
export const LANES = ['dept', 'category', 'source', 'persons', 'caseId', 'status', 'place'];

/** 条件に合う記録を並べて返す。除外した件数も数える。 */
export function select(project, view) {
  const all = entries(project);
  const f = view.filter;
  const words = f.text.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean);
  const period = Boolean(f.from || f.to);
  let cancelled = 0;
  let undated = 0;
  const hit = all.filter((e) => {
    const r = e.rec;
    for (const k of FILTER_KEYS) if (f[k] && (f[k] === NONE ? r[k] !== '' : r[k] !== f[k])) return false;
    if (words.length) {
      const c = caseOf(project, r.caseId);
      const texts = [e.id, ...TEXT_KEYS.map((k) => r[k]), c ? `${c.id} ${c.name}` : '', ...e.revs.flatMap((v) => [v.id, v.reason, ...Object.values(v.changes).map((x) => (typeof x.from === 'string' ? x.from : x.from.x))]), r.occurred.x, r.received.x];
      const hay = texts.join('\n').normalize('NFKC').toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    const { d } = r[view.axis];
    if (period && !d) { if (!f.undated) { undated += 1; return false; } } else if (period && ((f.from && d < f.from) || (f.to && d > f.to))) return false;
    if (view.hideCancelled && e.cancelled) { cancelled += 1; return false; }
    return true;
  });
  // 同じ日時は登録順。新しい順でも、日時が不明な記録は最後に置く
  const sign = view.desc ? -1 : 1;
  const known = (v) => (v.d ? 0 : 1);
  const rows = hit.sort((a, b) => {
    const [x, y] = [a.rec[view.axis], b.rec[view.axis]];
    return known(x) - known(y) || (x.d && x.d === y.d && !x.t !== !y.t ? (x.t ? -1 : 1) : sign * compareTime(x, y)) || sign * (a.i - b.i);
  });
  return { rows, total: all.length, excluded: all.length - rows.length, cancelled, undated, noTime: rows.filter((e) => !e.rec[view.axis].d || !e.rec[view.axis].t).length };
}

/** 条件を文章にする（画面と出力に必ず載せる） */
export function conditionText(project, view) {
  const f = view.filter;
  const out = [];
  if (f.from || f.to) out.push(`期間 ${f.from.replaceAll('-', '/') || '（指定なし）'}〜${f.to.replaceAll('-', '/') || '（指定なし）'}（日付不明の記録は${f.undated ? '含む' : '除く'}）`);
  for (const k of FILTER_KEYS) {
    if (!f[k]) continue;
    const name = f[k] === NONE ? (k === 'caseId' ? '未分類' : '未入力') : k === 'caseId' ? `${f[k]} ${caseOf(project, f[k])?.name ?? ''}` : FIELD[k].type === 'fixed' ? project.settings[k][f[k]] : f[k];
    out.push(`${label(project, k)}＝${name}`);
  }
  if (f.text) out.push(`検索「${f.text}」`);
  if (view.hideCancelled) out.push('取り消した記録を除く');
  return out.length ? out.join('、') : 'なし（全件）';
}
export const AXIS_NAME = { occurred: '発生', received: '受信', recorded: '記録' };
/** 出力物の先頭に載せる説明 */
export function basisLines(project, view, sel, at) {
  return [
    `日時の基準：${label(project, view.axis)}（${view.desc ? '新しい順' : '古い順'}）。日時が不明な記録は、他の日時で補わず、その日の最後か末尾に置いています`,
    `絞り込み：${conditionText(project, view)}`,
    `${sel.rows.length}件を表示（全${sel.total}件、除外${sel.excluded}件）　出力：${formatTime(at)}`,
  ];
}
/** 絞り込み条件が有効か。除外が0件でも、条件があれば絞り込み中とみなす。 */
export const isFiltered = ({ filter: f, hideCancelled }) => Boolean(f.from || f.to || f.text || hideCancelled || FILTER_KEYS.some((k) => f[k]));
/** 出力に載せる事案。絞り込み中は、表示範囲に記録がある事案だけにする。 */
export const casesInScope = (project, view, sel) => (isFiltered(view) ? project.cases.filter((c) => sel.rows.some((e) => e.rec.caseId === c.id)) : project.cases);
/** 事案ごとにまとめる。最後が未分類。 */
export function groupByCase(project, rows) {
  const groups = project.cases.map((c) => ({ case: c, rows: rows.filter((e) => e.rec.caseId === c.id) })).filter((g) => g.rows.length);
  const none = rows.filter((e) => !e.rec.caseId);
  if (none.length) groups.push({ case: null, rows: none });
  return groups;
}
