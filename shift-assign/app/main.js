// 画面。条件の入力 → 計算 → 検査と手直し → 出力。
import { datesOf, dayNumber, framesOf, fromDayNumber, markOf, parseDate, setMark, shortDate, slotKey, slotName, unusedMarks, validate, weekday } from '../src/problem.js';
import { check, reasonsAgainst, RULES } from '../src/check.js';
import { assignCsv, countCsv, decode, markText, parse, readTable, slotsCsv, staffCsv } from '../src/csv.js';
import { SAMPLES } from '../src/samples.js';
import { start, stop } from './engine.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const list = (items, limit = 12) => `<ul>${items.slice(0, limit).map((t) => `<li>${esc(t)}</li>`).join('')}${items.length > limit ? `<li>ほか${items.length - limit}件</li>` : ''}</ul>`;

/** grid.cells[日付|枠] = { need, exp }。0人の枠も画面には残す */
let state = { staff: [], grid: { dates: [], frames: [], cells: {} }, gap: 0, priority: 'wish' };
let plan = null; // { status, assign, original, conditions }
let nextId = 1;
let dirty = false;
let running = false;

const number = (el) => (el.value.trim() === '' ? (el.validity.badInput ? NaN : null) : Number(el.value));
function problem() {
  const { dates, frames, cells } = state.grid;
  const slots = dates.flatMap((date) => frames.map((frame) => ({ date, frame, ...(cells[`${date}|${frame}`] ?? { need: 0, exp: 0 }) }))).filter((s) => s.need !== 0 || s.exp !== 0);
  return { gap: state.gap, priority: state.priority, staff: state.staff, slots };
}
function load(p) {
  const cells = Object.fromEntries(p.slots.map((s) => [slotKey(s), { need: s.need, exp: s.exp }]));
  state = { staff: p.staff.map((s) => ({ ...s, id: `p${nextId++}` })), grid: { dates: datesOf(p.slots), frames: framesOf(p.slots), cells }, gap: p.gap, priority: p.priority };
  plan = null; dirty = false;
  say(''); $('why').hidden = true;
  renderInputs();
}
const say = (text, kind = '') => { $('status').textContent = text; $('status').className = kind; };
const keepGoing = (text) => !dirty || window.confirm(text);

// ---- 入力 ----
function dayClass(date) { return { 日: 'sun', 土: 'sat' }[weekday(date)] ?? ''; }
function renderInputs() {
  const { dates, frames, cells } = state.grid;
  $('slots').innerHTML = dates.length ? `<table><thead><tr><th>日付</th>${frames.map((f) => `<th>${esc(f)}<br><span class="tag">人数・うち経験者</span></th>`).join('')}</tr></thead><tbody>${dates.map((d) => `<tr><th class="${dayClass(d)}">${shortDate(d)}</th>${frames.map((f) => {
    const c = cells[`${d}|${f}`] ?? { need: 0, exp: 0 };
    return `<td>${[['need', '必要人数'], ['exp', '経験者']].map(([k, label]) => `<input type="number" min="0" max="999" data-key="${esc(`${d}|${f}`)}" data-field="${k}" value="${c[k] || ''}" aria-label="${esc(`${shortDate(d)} ${f} ${label}`)}">`).join(' ')}</td>`;
  }).join('')}</tr>`).join('')}</tbody></table>` : '<p class="hint">日程がありません。「日程をまとめて作る」か、CSVで入力してください。</p>';
  $('maker').open = !dates.length;
  const keep = $('mark-frame').value;
  $('mark-frame').innerHTML = `<option value="*">終日</option>${frames.map((f) => `<option>${esc(f)}</option>`).join('')}`;
  $('mark-frame').value = frames.includes(keep) ? keep : '*';
  $('staff').innerHTML = state.staff.length ? `<table><thead><tr><th>氏名</th><th>経験者</th><th>上限</th>${dates.map((d) => `<th class="${dayClass(d)}">${shortDate(d)}</th>`).join('')}<th></th></tr></thead><tbody>${state.staff.map((p, i) => `<tr data-i="${i}"><th><input class="name" data-field="name" value="${esc(p.name)}" aria-label="${i + 1}人目の氏名"></th><td><input type="checkbox" data-field="exp" ${p.exp ? 'checked' : ''} aria-label="${esc(p.name)} 経験者"></td><td><input type="number" class="max" min="0" max="999" data-field="max" value="${p.max ?? ''}" aria-label="${esc(p.name)} 担当上限"></td>${dates.map((d) => `<td class="mark ${markClass(p.marks[d])}"><button type="button" data-date="${d}" aria-label="${esc(`${p.name} ${shortDate(d)} ${markText(p.marks[d]) || '印なし'}`)}">${esc(markText(p.marks[d]))}</button></td>`).join('')}<td><button type="button" data-remove aria-label="${esc(p.name)}を除く">除く</button></td></tr>`).join('')}</tbody></table>` : '<p class="hint">職員がいません。下の欄に氏名を貼り付けるか、CSVで入力してください。</p>';
  $('gap').value = state.gap;
  document.querySelector(`[name="priority"][value="${state.priority}"]`).checked = true;
  update();
}
const markClass = (day) => { const v = Object.values(day ?? {}); return v.includes('x') ? 'x' : v.includes('w') ? 'w' : ''; };

/** 条件か割当が変わるたびに呼ぶ。入力の誤り、延べ人数、いまの案の検査をやり直す */
function update() {
  const p = problem();
  const errors = validate(p);
  const empty = !p.staff.length && !p.slots.length;
  $('errors').innerHTML = empty ? '' : errors.slice(0, 8).map((e) => `<li>${esc(e)}</li>`).join('') + (errors.length > 8 ? `<li>ほか${errors.length - 8}件</li>` : '');
  $('solve').disabled = running || errors.length > 0;
  const unused = errors.length ? [] : unusedMarks(p);
  $('unused').textContent = unused.length ? `日程にない日・枠に付いた印が${unused.length}個あり、使われません：${unused.slice(0, 5).join('、')}${unused.length > 5 ? ' ほか' : ''}` : '';
  const total = p.slots.reduce((a, s) => a + (s.need || 0), 0);
  $('load').textContent = p.staff.length && total ? `必要なのは延べ${total}人、職員は${p.staff.length}人です。1人あたり約${(total / p.staff.length).toFixed(1)}回になります。` : '';
  renderPlan(p, errors);
}
const changed = () => { dirty = true; $('why').hidden = true; update(); };

$('slots').addEventListener('change', (e) => {
  const { key, field } = e.target.dataset;
  if (!key) return;
  state.grid.cells[key] = { need: 0, exp: 0, ...state.grid.cells[key], [field]: number(e.target) ?? 0 };
  changed();
});
$('staff').addEventListener('change', (e) => {
  const p = state.staff[e.target.closest('tr')?.dataset.i];
  if (!p) return;
  if (e.target.dataset.field === 'exp') p.exp = e.target.checked;
  if (e.target.dataset.field === 'max') p.max = number(e.target);
  if (e.target.dataset.field === 'name') { p.name = e.target.value.replace(/[\s\u3000]+/g, ' ').trim(); e.target.value = p.name; }
  changed();
});
$('staff').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const i = Number(b.closest('tr').dataset.i);
  const p = state.staff[i];
  if ('remove' in b.dataset) { state.staff.splice(i, 1); dirty = true; $('why').hidden = true; renderInputs(); return; }
  const { date } = b.dataset;
  const mark = document.querySelector('[name="mark"]:checked').value;
  const frame = $('mark-frame').value;
  setMark(p, date, frame, p.marks[date]?.[frame] === mark ? '' : mark);
  b.textContent = markText(p.marks[date]);
  b.setAttribute('aria-label', `${p.name} ${shortDate(date)} ${markText(p.marks[date]) || '印なし'}`);
  b.parentElement.className = `mark ${markClass(p.marks[date])}`;
  changed();
});
$('gap').addEventListener('change', () => { state.gap = number($('gap')) ?? 0; changed(); });
document.querySelectorAll('[name="priority"]').forEach((el) => el.addEventListener('change', () => { state.priority = el.value; changed(); }));
$('add-staff').addEventListener('click', () => {
  const names = $('names').value.split(/\r?\n/).map((n) => n.replace(/[\s\u3000]+/g, ' ').trim()).filter(Boolean);
  if (!names.length) return;
  state.staff.push(...names.map((name) => ({ id: `p${nextId++}`, name, exp: false, max: null, marks: {} })));
  $('names').value = ''; dirty = true; renderInputs();
});
$('set-max').addEventListener('click', () => { const max = number($('all-max')); state.staff.forEach((p) => { p.max = max; }); dirty = true; renderInputs(); });

// 日程をまとめて作る
$('weekdays').innerHTML = [...'月火水木金土日'].map((d) => `<label><input type="checkbox" value="${d}" checked> ${d}</label>`).join('');
const frameRow = (name = '', need = 1, exp = 0) => $('frame-rows').insertAdjacentHTML('beforeend', `<tr><td><input value="${esc(name)}" aria-label="枠の名前"></td><td><input type="number" min="0" max="999" value="${need}" aria-label="必要人数"></td><td><input type="number" min="0" max="999" value="${exp}" aria-label="うち経験者"></td></tr>`);
frameRow('午前', 2, 1); frameRow('午後', 2, 0);
$('add-frame').addEventListener('click', () => frameRow());
$('make-days').addEventListener('click', () => {
  const [from, to] = [parseDate($('from').value), parseDate($('to').value)];
  if (!from || !to || to < from) { window.alert('開始日と終了日を、正しい順に入れてください。'); return; }
  if (dayNumber(to) - dayNumber(from) > 366) { window.alert('期間は1年以内にしてください。'); return; }
  const on = [...$('weekdays').querySelectorAll('input:checked')].map((c) => c.value);
  const dates = Array.from({ length: dayNumber(to) - dayNumber(from) + 1 }, (_, i) => fromDayNumber(dayNumber(from) + i)).filter((d) => on.includes(weekday(d)));
  const frames = [...$('frame-rows').rows].map((r) => { const [n, a, b] = r.querySelectorAll('input'); return { name: n.value.trim(), need: number(a) ?? 0, exp: number(b) ?? 0 }; }).filter((f) => f.name);
  if (!dates.length || !frames.length) { window.alert('対象の日か、枠の名前がありません。'); return; }
  if (new Set(frames.map((f) => f.name)).size !== frames.length) { window.alert('同じ名前の枠があります。'); return; }
  if (state.grid.dates.length && !window.confirm('いまの日程と必要人数を置き換えます。職員と印は残ります。よろしいですか？')) return;
  state.grid = { dates, frames: frames.map((f) => f.name), cells: Object.fromEntries(dates.flatMap((d) => frames.map((f) => [`${d}|${f.name}`, { need: f.need, exp: f.exp }]))) };
  dirty = true; $('why').hidden = true; renderInputs();
});

// CSV・貼り付け
function take(texts) {
  const tables = texts.map(([name, text]) => {
    try { return { name, ...readTable(parse(text)) }; } catch (e) { return { name, errors: [e.message] }; }
  });
  const errors = tables.flatMap((t) => (t.errors ?? []).map((e) => (t.name ? `${t.name}：${e}` : e)));
  if (new Set(tables.map((t) => t.kind)).size !== tables.length && !errors.length) errors.push('同じ種類の表が2つあります。職員と必要人数を1つずつ選んでください。');
  if (errors.length) { say(`取り込めませんでした。何も変えていません。${errors.slice(0, 5).join(' ')}${errors.length > 5 ? ` ほか${errors.length - 5}件` : ''}`, 'error'); return false; }
  for (const t of tables) {
    if (t.kind === 'slots') state.grid = { dates: datesOf(t.slots), frames: framesOf(t.slots), cells: Object.fromEntries(t.slots.map((s) => [slotKey(s), { need: s.need, exp: s.exp }])) };
    else {
      // 同じ氏名の人は同じ人とみなし、いまの割当案を引き継ぐ
      const ids = new Map(state.staff.map((p) => [p.name, p.id]));
      state.staff = t.staff.map((p) => { const id = ids.get(p.name) ?? `p${nextId++}`; ids.delete(p.name); return { id, ...p }; });
    }
  }
  dirty = true; $('why').hidden = true; renderInputs();
  say(tables.map((t) => (t.kind === 'staff' ? `職員${t.staff.length}人` : `枠${t.slots.length}個`)).join('と') + 'を取り込みました。', 'ok');
  return true;
}
$('read-paste').addEventListener('click', () => { if ($('paste').value.trim() && take([['', $('paste').value]])) $('paste').value = ''; });
$('file').addEventListener('change', async () => {
  const files = [...$('file').files]; $('file').value = '';
  try { if (files.length) take(await Promise.all(files.map(async (f) => [f.name, decode(await f.arrayBuffer())]))); } catch (e) { say(`取り込めませんでした。何も変えていません。${e.message}`, 'error'); }
});
function save(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
$('save-staff').addEventListener('click', () => save('職員.csv', staffCsv(problem())));
$('save-slots').addEventListener('click', () => save('必要人数.csv', slotsCsv(problem())));

$('sample').innerHTML = Object.entries(SAMPLES).map(([k, s]) => `<option value="${k}">${esc(s.title)}</option>`).join('');
$('open-sample').addEventListener('click', () => { if (keepGoing('いまの入力と割当案は消えます。見本を開きますか？')) load(SAMPLES[$('sample').value].make()); });
$('clear').addEventListener('click', () => { if (keepGoing('いまの入力と割当案は消えます。空にしますか？')) load({ staff: [], slots: [], gap: 0, priority: 'wish' }); });
window.addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });

// ---- 計算 ----
const conditions = (p) => JSON.stringify(p);
const same = (a, b) => [...new Set([...a.keys(), ...b.keys()])].every((k) => [...(a.get(k) ?? [])].sort().join() === [...(b.get(k) ?? [])].sort().join());
$('solve').addEventListener('click', async () => {
  if (plan && !same(plan.assign, plan.original) && !window.confirm('手直しした案は、新しい案に置き換わります。よろしいですか？')) return;
  const p = structuredClone(problem());
  const limit = Number($('limit').value);
  running = true; $('inputs').disabled = true; $('result').inert = true; $('stop').hidden = false; $('why').hidden = true; update();
  const began = Date.now();
  const tick = () => say(`計算しています…（${Math.floor((Date.now() - began) / 1000)}秒）`);
  tick(); const timer = setInterval(tick, 500);
  const r = await start(p, limit);
  clearInterval(timer);
  running = false; $('inputs').disabled = false; $('result').inert = false; $('stop').hidden = true;
  const seconds = r.seconds === undefined ? '' : `（計算 ${r.seconds < 0.1 ? '0.1秒未満' : `${r.seconds.toFixed(1)}秒`}）`;
  const left = plan ? '前の案はそのまま残しています。' : '';
  if (r.status === 'aborted') say(`中止しました。${left}`);
  else if (r.status === 'error') say(`計算できませんでした。割り当てられないという意味ではありません。理由：${r.message}${left ? `　${left}` : ''}`, 'error');
  else {
    plan = r.assign ? { status: r.status, assign: new Map([...r.assign].map(([k, v]) => [k, [...v]])), original: r.assign, conditions: conditions(p) } : null;
    if (plan) dirty = true;
    if (r.status === 'optimal') say(`最適な案ができました。必ず守る条件をすべて守り、これより良い案がないことも確かめました。${seconds}`, 'ok');
    if (r.status === 'feasible') say(`時間切れのため、途中までに見つかった案です。必ず守る条件は守っていますが、もっと良い案があるかもしれません。${seconds}`, 'warn');
    if (r.status === 'timeout') say(`時間内に案が見つかりませんでした。割り当てられないとは限りません。計算時間の上限を延ばすか、条件を見直してください。${seconds}`, 'warn');
    if (r.status === 'infeasible') { say(`割り当てられません。必ず守る条件を全部守る組合せは、1つもありません。${seconds}`, 'error'); explain(p, r.diagnosis); }
  }
  update();
});
$('stop').addEventListener('click', stop);

function explain(p, d) {
  const html = [];
  if (d.facts.length) html.push(`<h3>足りないことが確かな所</h3>${list(d.facts, 8)}`);
  else html.push('<p>枠・日・期間ごとに数えた範囲では、足りない所は見つかりませんでした。いくつかの条件が重なって割り当てられません。原因を1つには決められません。</p>');
  if (d.shortage) {
    const { need, exp, places } = d.shortage;
    html.push(`<h3>足りない量</h3><p>ほかの条件を全部守ると、${[need ? `<strong>職員が最低でも延べ${need}人</strong>` : '', exp ? `<strong>経験者が${need ? 'さらに' : '最低でも'}延べ${exp}人</strong>` : ''].filter(Boolean).join('、')}足りません。</p>
      <p>不足の出方の一例です。<strong>ほかの枠に移せる場合があり、原因の場所とは限りません。</strong></p>${list(places.map((s) => `${slotName(s)}：${[s.need ? `職員${s.need}人` : '', s.exp ? `経験者${s.exp}人` : ''].filter(Boolean).join('・')}`), 8)}`);
  } else html.push('<p>足りない量は、時間内に計算できませんでした。</p>');
  const names = (v) => d.relaxed.filter((r) => r.solvable === v).map((r) => `「${RULES[r.rule]}」`).join('');
  html.push(`<h3>条件を1つだけ外した場合</h3><ul>${names(true) ? `<li>${names(true)}は、どれか1つを全部外せば割り当てられます。</li>` : ''}${names(false) ? `<li>${names(false)}は、それだけを外しても割り当てられません。</li>` : ''}${names(null) ? `<li>${names(null)}は、時間内に確かめられませんでした。</li>` : ''}</ul>`);
  html.push('<p class="hint">条件は変えていません。人数を増やすか、どの条件を見直すかは、担当者が決めてください。</p>');
  $('why').innerHTML = html.join(''); $('why').hidden = false;
}

// ---- 割当案 ----
/** いまの案の状態を、1つの文で返す */
function planState(p, result) {
  const edited = !same(plan.assign, plan.original);
  const moved = conditions(p) !== plan.conditions;
  const base = edited ? '手直しした案' : plan.status === 'optimal' ? '最適な案' : '時間切れの途中の案（最適かどうかは未確認）';
  const text = moved ? `条件を変える前に作った${edited ? '手直し済みの' : ''}案（作り直していません。最適かどうかは未確認）` : edited ? `${base}（最適かどうかは未確認）` : base;
  return { edited, moved, text: result.violations.length ? `違反あり${result.violations.length}件・${text}` : text };
}
function renderPlan(p, errors) {
  $('result').hidden = !plan;
  if (!plan) return;
  const broken = errors.length > 0;
  for (const id of ['summary', 'by-slot', 'by-staff', 'problems']) $(id).hidden = broken;
  for (const id of ['save-assign', 'save-count', 'print']) $(id).disabled = broken;
  if (broken) { $('state').textContent = '条件の入力に誤りがあるため、この案を検査できません。直すと表示します。'; $('state').className = 'error'; return; }
  // 消えた枠・職員は案からも除く。足りなくなった分は、検査で違反として出る
  const known = new Set(p.staff.map((s) => s.id));
  const assign = new Map(p.slots.map((s) => [slotKey(s), (plan.assign.get(slotKey(s)) ?? []).filter((id) => known.has(id))]));
  const result = check(p, assign);
  const st = planState(p, result);
  plan.view = { p, assign, result, st };
  $('state').textContent = `この案：${st.text}`;
  $('state').className = result.violations.length ? 'error' : st.moved || st.edited || plan.status !== 'optimal' ? 'warn' : 'ok';
  $('undo').disabled = !st.edited;
  const counts = [...result.counts.values()];
  $('summary').innerHTML = [['必ず守る条件の違反', `${result.violations.length}件`, result.violations.length ? 'bad' : 'ok'], ['「できれば避けたい」に当たった数', `${result.wishes.length}件`], ['担当回数', `${Math.min(...counts)}〜${Math.max(...counts)}回（差${result.spread}）`]].map(([k, v, c]) => `<div><dt>${k}</dt><dd class="${c ?? ''}">${v}</dd></div>`).join('');
  $('problems').innerHTML = (result.violations.length ? `<h3 class="bad">違反</h3>${list(result.violations.map((v) => `【${RULES[v.rule]}】${v.text}`), 30)}` : '')
    + (result.wishes.length ? `<details class="screen"><summary>「できれば避けたい」に当たった担当</summary>${list(result.wishes.map((w) => w.text), 100)}</details>` : '');
  const badKeys = new Set(result.violations.flatMap((v) => [v.key, ...(v.keys ?? [])]).filter(Boolean));
  const badIds = new Set(result.violations.map((v) => v.id).filter(Boolean));
  const wish = new Set(result.wishes.map((w) => `${w.key}/${w.id}`));
  const person = new Map(p.staff.map((s) => [s.id, s]));
  const slotAt = new Map(p.slots.map((s) => [slotKey(s), s]));
  const dates = datesOf(p.slots); const frames = framesOf(p.slots);
  $('by-slot').innerHTML = `<table><thead><tr><th>日付</th>${frames.map((f) => `<th>${esc(f)}</th>`).join('')}</tr></thead><tbody>${dates.map((d) => `<tr><th class="${dayClass(d)}">${shortDate(d)}</th>${frames.map((f) => {
    const key = `${d}|${f}`; const s = slotAt.get(key);
    if (!s) return '<td></td>';
    const ids = assign.get(key);
    return `<td class="${badKeys.has(key) ? 'viol' : ''}"><button type="button" data-key="${esc(key)}">${ids.map((id) => `<span class="person">${esc(person.get(id).name)}${person.get(id).exp ? '<span class="tag">（経）</span>' : ''}${wish.has(`${key}/${id}`) ? '<span class="tag">△</span>' : ''}</span>`).join('')}${ids.length < s.need ? `<span class="bad">あと${s.need - ids.length}人</span>` : ''}</button></td>`;
  }).join('')}</tr>`).join('')}</tbody></table>`;
  const mine = new Map(p.staff.map((s) => [s.id, new Map()]));
  for (const s of p.slots) for (const id of assign.get(slotKey(s))) mine.get(id).set(s.date, [...(mine.get(id).get(s.date) ?? []), s.frame]);
  $('by-staff').innerHTML = `<table><thead><tr><th>氏名</th><th>回数／上限</th>${dates.map((d) => `<th class="${dayClass(d)}">${shortDate(d)}</th>`).join('')}</tr></thead><tbody>${p.staff.map((s) => `<tr><th class="${badIds.has(s.id) ? 'viol' : ''}">${esc(s.name)}${s.exp ? '<span class="tag">（経）</span>' : ''}</th><td>${result.counts.get(s.id)}／${s.max ?? '—'}</td>${dates.map((d) => {
    // 担当がある日は、その枠に付いた印だけを色で示す（午後が×の人の、午前の担当を赤くしない）
    const own = mine.get(s.id).get(d);
    return own ? `<td class="on ${markClass(own.map((f) => markOf(s, { date: d, frame: f })))}">${esc(own.join('・'))}</td>` : `<td class="${markClass(s.marks[d])}"><span class="tag">${esc(markText(s.marks[d]))}</span></td>`;
  }).join('')}</tr>`).join('')}</tbody></table>`;
}

// 手直し
let editing = null;
$('by-slot').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) openEditor(b.dataset.key); });
function openEditor(key) {
  editing = key;
  const { p, assign, result } = plan.view;
  const slot = p.slots.find((s) => slotKey(s) === key);
  $('editor-title').textContent = `${slotName(slot)}の担当`;
  const inside = new Set(assign.get(key));
  const rows = p.staff.map((s) => {
    const why = inside.has(s.id) ? [] : reasonsAgainst(p, assign, s.id, key, result).map((v) => RULES[v.rule]);
    const wish = [s.marks[slot.date]?.['*'], s.marks[slot.date]?.[slot.frame]].includes('w');
    return { s, why, wish, order: inside.has(s.id) ? 0 : why.length ? 3 : wish ? 2 : 1 };
  }).sort((a, b) => a.order - b.order || result.counts.get(a.s.id) - result.counts.get(b.s.id));
  $('editor-list').innerHTML = rows.map(({ s, why, wish }) => `<li><label><input type="checkbox" value="${s.id}" ${inside.has(s.id) ? 'checked' : ''}><span class="who">${esc(s.name)}${s.exp ? '（経）' : ''} <span class="tag">${result.counts.get(s.id)}回</span></span><span class="${why.length ? 'bad' : wish ? 'warn' : 'ok'}">${why.length ? `入れると違反：${[...new Set(why)].join('・')}` : inside.has(s.id) ? 'いまの担当' : wish ? 'できれば避けたい' : '入れます'}</span></label></li>`).join('');
  editorState(slot);
  $('editor').showModal();
}
function editorState(slot) {
  const { assign, result } = plan.view;
  const here = result.violations.filter((v) => v.key === editing || v.keys?.includes(editing) || (v.id && assign.get(editing).includes(v.id)));
  $('editor-state').textContent = `必要${slot.need}人${slot.exp ? `（うち経験者${slot.exp}人）` : ''}・いま${assign.get(editing).length}人。${here.length ? `違反：${here.map((v) => v.text).join('／')}` : 'この枠に違反はありません。'}`;
  $('editor-state').className = here.length ? 'error' : 'ok';
}
$('editor-list').addEventListener('change', (e) => {
  const { p, assign } = plan.view;
  plan.assign = new Map(assign);
  plan.assign.set(editing, e.target.checked ? [...assign.get(editing), e.target.value] : assign.get(editing).filter((id) => id !== e.target.value));
  dirty = true; update();
  editorState(p.slots.find((s) => slotKey(s) === editing));
});
$('editor-close').addEventListener('click', () => $('editor').close());
$('undo').addEventListener('click', () => { plan.assign = new Map(plan.original); update(); });

// 出力。違反のある案は、ファイル名でも分かるようにする
function output(kind, make) {
  const { p, assign, result, st } = plan.view;
  save(`${kind}_確定前${result.violations.length ? '_違反あり' : ''}.csv`, make(p, assign, result, st.text));
}
$('save-assign').addEventListener('click', () => output('割当案', assignCsv));
$('save-count').addEventListener('click', () => output('担当回数', countCsv));
$('print').addEventListener('click', () => window.print());

load(SAMPLES.counter.make());
document.body.dataset.ready = 'true';
