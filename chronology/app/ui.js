// 入力欄などの小さな部品。利用者の入力は必ず esc を通す。
import { display, FIELD, IMPORTANCE, label, optionsOf, VERIFY } from '../src/model.js';
import { fromInputs, formatClock } from '../src/time.js';
import { esc } from '../src/xml.js';

export { esc };
export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];
export const options = (list, value) => list.map(([v, t]) => `<option value="${esc(v)}"${v === value ? ' selected' : ''}>${esc(t)}</option>`).join('');

/** 日時の欄（日付と、自由に書ける時刻） */
export function timeInput(key, v, name, { nowButton = true, disabled = false } = {}) {
  const dis = disabled ? ' disabled' : '';
  return `<div class="f" data-time="${key}"><span>${esc(name)}</span><span class="time"><input type="date" data-part="d" max="9999-12-31" value="${v.d}" aria-label="${esc(name)}の日付"${dis}><input type="text" data-part="t" value="${esc(v.t ? formatClock(v) : v.x)}" placeholder="例 1520" aria-label="${esc(name)}の時刻"${dis}>${nowButton ? `<button type="button" class="small" data-now="${key}"${dis}>今</button>` : ''}</span></div>`;
}
/** 日時の欄を読む。書き換えていなければ、原文などを保つために元の値を返す。 */
export function readTime(root, key, old) {
  const box = $(`[data-time="${key}"]`, root);
  const [d, t] = ['d', 't'].map((p) => $(`[data-part="${p}"]`, box).value.trim());
  if (old && d === old.d && t === (old.t ? formatClock(old) : old.x)) return { value: old, note: '' };
  return fromInputs(d, t);
}
/** 記録の1項目の入力欄 */
export function fieldInput(p, key, value, { cls = '', disabled = false, prefix = 'f' } = {}) {
  const f = FIELD[key];
  const name = label(p, key);
  const dis = disabled ? ' disabled' : '';
  if (f.type === 'time') return timeInput(key, value, name, { disabled });
  let input;
  if (f.type === 'long') input = `<textarea data-k="${key}" rows="2" maxlength="32000"${dis}>${esc(value)}</textarea>`;
  else if (f.type === 'fixed') input = `<select data-k="${key}"${dis}>${options([['', '（未入力）'], ...(key === 'verify' ? VERIFY : IMPORTANCE).map((k) => [k, p.settings[key][k]])], value)}</select>`;
  else if (f.type === 'case') input = `<select data-k="${key}"${dis}>${options([['', '（未分類）'], ...p.cases.map((c) => [c.id, display(p, 'caseId', c.id)])], value)}</select>`;
  else input = `<input type="text" data-k="${key}" value="${esc(value)}" maxlength="2000"${f.type === 'choice' ? ` list="list-${key}"` : ''}${dis}>`;
  return `<label class="f ${cls}" data-f="${prefix}-${key}"><span>${esc(name)}</span>${input}</label>`;
}
export const dataLists = (p) => ['dept', 'category', 'method', 'status', 'caseStatus'].map((k) => `<datalist id="list-${k}">${optionsOf(p, k).map((v) => `<option value="${esc(v)}"></option>`).join('')}</datalist>`).join('');

let settle = null;
/** ダイアログを開く。setup(root, close) で操作を付け、閉じたときの値を返す。開いているものがあれば閉じる。 */
export function openDialog(html, { wide = false, setup } = {}) {
  const d = $('#dialog');
  settle?.();
  if (d.open) d.close();
  d.className = wide ? 'wide' : '';
  d.innerHTML = html;
  return new Promise((resolve) => {
    let result;
    const close = (v) => { result = v; d.close(); };
    settle = () => { settle = null; resolve(result); };
    // close イベントは遅れて届くので、次のダイアログを開いた後なら無視する
    d.onclose = () => { if (d.open) return; d.innerHTML = ''; settle?.(); };
    d.onclick = (e) => { const b = e.target.closest('[data-close]'); if (b) close(); };
    d.showModal();
    setup?.(d, close);
  });
}
export const confirmDialog = (text, yes, { danger = true } = {}) => openDialog(`<p style="white-space:pre-line">${esc(text)}</p><div class="actions"><button type="button" data-close>やめる</button><button type="button" id="yes" class="${danger ? 'danger' : 'main'}">${esc(yes)}</button></div>`, { setup: (d, close) => { $('#yes', d).onclick = () => close(true); } });
