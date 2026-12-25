// 一覧・事案別・Word・印刷で共通に使う、1件分の文章
import { display, entryOf, label, TIMES } from './model.js';
import { formatClock, formatSpan, formatTime, isEmptyTime, minutes, sameTime } from './time.js';

export const NOTICE = '出力した時点の内容です。このファイルを直しても、元の作業ファイルや他の出力には反映されません。';

/** 発生から受信までの差。両方の日時がそろうときだけ計算する。 */
export function delay(rec) {
  const [a, b] = [minutes(rec.occurred), minutes(rec.received)];
  return a === null || b === null ? null : b - a;
}
/** 基準にした日時以外の日時。日付は、基準の日時と違うときだけ書く。 */
export function otherTimes(project, rec, axis) {
  return TIMES.filter((k) => k !== axis && !isEmptyTime(rec[k]) && !sameTime(rec[k], rec[axis])).map((k) => {
    const v = rec[k];
    const d = k === 'received' && axis === 'occurred' ? delay(rec) : null;
    const time = v.d && v.d === rec[axis].d && v.t && !v.x ? formatClock(v) : formatTime(v, { year: false });
    return `${label(project, k).replace(/日時$/, '')} ${time}${d ? `（${formatSpan(d)}${d < 0 ? '前' : '後'}）` : ''}`;
  });
}
export const beforeText = (project, rev) => Object.entries(rev.changes).map(([k, c]) => `${label(project, k)}「${display(project, k, c.from) || '（空欄）'}」→「${display(project, k, c.to) || '（空欄）'}」`).join('、');
export function revisionText(project, rev) {
  const who = [formatTime(rev.at), rev.by].filter(Boolean).join(' ');
  return `${rev.type === 'cancel' ? '取消' : '訂正'} ${rev.id}（${who}）${rev.type === 'cancel' ? '' : `：${beforeText(project, rev)}`}${rev.reason ? `　理由：${rev.reason}` : ''}`;
}
export const OUT_OF_SCOPE = '（表示範囲外の記録）';
/** 関連する記録。相手の件名も添える。shown（表示範囲のID）にない相手は、番号だけにして内容と説明を出さない。 */
export function linkTexts(project, id, shown = null) {
  return project.links.filter((l) => l.from === id || l.to === id).map((l) => {
    const other = l.from === id ? l.to : l.from;
    if (shown && !shown.has(other)) return `${l.from === id ? '→' : '←'}${other}${OUT_OF_SCOPE}`;
    const e = entryOf(project, other);
    return `${l.from === id ? '→' : '←'}${other}${l.label ? `（${l.label}）` : ''} ${e?.rec.title || e?.rec.body.slice(0, 20) || ''}`.trim();
  });
}
/** 内容の欄に書く段落。kind: title / body / sub / before */
export function contentParts(project, e, view, shown) {
  const r = e.rec;
  const via = [(r.source || r.to) && `${r.source || '－'} → ${r.to || '－'}`, r.method, r.place && `${label(project, 'place')}：${r.place}`, r.persons && `${label(project, 'persons')}：${r.persons}`].filter(Boolean).join('　');
  const out = [];
  if (r.title) out.push({ kind: 'title', text: r.title });
  if (r.body) out.push({ kind: 'body', text: r.body });
  if (r.action) out.push({ kind: 'body', text: `${label(project, 'action')}：${r.action}` });
  if (via) out.push({ kind: 'sub', text: via });
  if (r.note) out.push({ kind: 'sub', text: `${label(project, 'note')}：${r.note}` });
  if (view.before) for (const v of e.revs) out.push({ kind: 'before', text: revisionText(project, v) });
  for (const t of linkTexts(project, e.id, shown)) out.push({ kind: 'sub', text: `関連 ${t}` });
  return out;
}
export const marks = (project, e) => [e.rec.importance === 'high' && project.settings.importance.high, e.rec.verify === 'no' && project.settings.verify.no, e.cancelled && '取消', e.corrected && '訂正あり'].filter(Boolean);
