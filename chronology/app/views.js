// 時系列一覧と事案別の表（画面と印刷で共通）。利用者の入力は必ず esc を通す。
import { caseColor } from '../src/diagram.js';
import { display, label } from '../src/model.js';
import { AXIS_NAME, groupByCase } from '../src/query.js';
import { contentParts, otherTimes } from '../src/report.js';
import { formatClock, formatDate } from '../src/time.js';
import { esc } from '../src/xml.js';

export function tags(p, e) {
  const { settings: s } = p;
  return [e.rec.importance === 'high' && ['high', s.importance.high], e.rec.verify === 'no' && ['no', s.verify.no], e.cancelled && ['cancel', '取消'], e.corrected && ['fix', '訂正あり']]
    .filter(Boolean).map(([c, t]) => `<span class="tag ${c}">${esc(t)}</span>`).join('');
}
function row(p, view, e, o) {
  const r = e.rec;
  const v = r[view.axis];
  const parts = contentParts(p, e, view, o.shown).map((x) => `<div class="t-${x.kind}">${esc(x.text)}</div>`).join('');
  const cls = [r.importance === 'high' && 'high', e.cancelled && 'cancelled', o.current === e.id && 'current'].filter(Boolean).join(' ');
  return `<tr data-id="${e.id}"${cls ? ` class="${cls}"` : ''}>`
    + (o.check ? `<td class="c-check"><input type="checkbox" data-pick="${e.id}" aria-label="${e.id}を選ぶ"${o.picked.has(e.id) ? ' checked' : ''}></td>` : '')
    + `<td><div class="time-main">${v.t ? formatClock(v) : '時刻不明'}</div>${v.x ? `<div class="t-sub">原文：${esc(v.x)}</div>` : ''}${otherTimes(p, r, view.axis).map((t) => `<div class="t-sub">${esc(t)}</div>`).join('')}</td>`
    + `<td>${o.check ? `<button type="button" class="small" data-open="${e.id}">${e.id}</button>` : e.id}<div>${tags(p, e)}</div></td>`
    + `<td>${esc(r.dept)}${r.category ? `<div class="t-sub">${esc(r.category)}</div>` : ''}</td><td>${parts}</td>`
    + (o.withCase ? `<td>${esc(display(p, 'caseId', r.caseId))}</td>` : '')
    + `<td>${esc(r.status)}${r.verify ? `<div class="t-sub">${esc(display(p, 'verify', r.verify))}</div>` : ''}</td></tr>`;
}
/** 記録の表。日付が変わるところに見出しの行を入れる。o.shown: 表示範囲のID */
export function recordTable(p, view, rows, o) {
  const n = 5 + (o.check ? 1 : 0) + (o.withCase ? 1 : 0);
  let day = null;
  let body = '';
  for (const e of rows) {
    const { d } = e.rec[view.axis];
    if (d !== day) { day = d; body += `<tr class="day${d ? '' : ' unknown'}"><th colspan="${n}" scope="rowgroup">${d ? formatDate(d) : `${esc(label(p, view.axis))}の日付が不明`}</th></tr>`; }
    body += row(p, view, e, o);
  }
  return `<table class="records"><thead><tr>${o.check ? '<th class="c-check"><input type="checkbox" id="pick-all" aria-label="表示中のすべてを選ぶ"></th>' : ''}<th class="c-time">${AXIS_NAME[view.axis]}日時</th><th class="c-id">ID</th><th class="c-dept">${esc(label(p, 'dept'))}</th><th>件名・内容・対応</th>${o.withCase ? `<th class="c-case">${esc(label(p, 'caseId'))}</th>` : ''}<th class="c-state">対応／確認</th></tr></thead><tbody>${body}</tbody></table>`;
}
export function caseTables(p, view, rows, o) {
  return groupByCase(p, rows).map((g) => {
    const no = g.rows.filter((e) => e.rec.verify === 'no' && !e.cancelled).length;
    const head = g.case
      ? `<h2>${g.case.id}　${esc(g.case.name)}</h2><span>事案の状況：<strong>${esc(g.case.status || '（未入力）')}</strong></span>${o.check ? `<button type="button" class="small" data-case="${g.case.id}">事案を編集</button>` : ''}`
      : '<h2>未分類の記録</h2>';
    return `<section class="case" style="--c:${g.case ? caseColor(p, g.case.id) : '#8d96a3'}"><div class="case-head">${head}<span>${g.rows.length}件${no ? `（${esc(p.settings.verify.no)} ${no}件）` : ''}</span>${g.case?.note ? `<span class="hint">${esc(g.case.note)}</span>` : ''}</div>${recordTable(p, view, g.rows, { ...o, check: false, withCase: false })}</section>`;
  }).join('');
}
