// 画面。入力はメモリにだけ持ち、保存は利用者がファイルに書き出したときだけ行う。
import {
  COUPLE_STATUS, FIELDS, InputError, LIMITS, PARENT_KIND, SHOW_ITEMS, STATES, addCouple, addParent, addSibling, check, cleanText, clone,
  couplesOf, deletionImpact, nameOf, newDoc, newPerson, parentsOf, parse, partnerIn, person, relationText, removePerson, removeRelation, serialize,
} from './model.js';
import { buildDiagram, buildPages, buildSheet, computeAutoLayout, setBoxWidth, spread, updatePositions } from './scene.js';
import { draw, el, pngBlob, svgPage, svgString } from './render-svg.js';
import { buildPptx } from './pptx.js';
import { SAMPLES } from './samples.js';

const $ = (id) => document.getElementById(id);
const PAD = 60;
const state = { doc: newDoc(), selected: null, undo: [], redo: [], key: null, saved: '', zoom: 1, view: 'edit' };
state.saved = serialize(state.doc);

// ---- 小さな道具 ---------------------------------------------------------

function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== 'list') e[k] = v;
    else e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter((x) => x !== null && x !== undefined && x !== false));
  return e;
}
const button = (text, onclick, className = '') => h('button', { type: 'button', className, onclick }, text);
const select = (options, value, onchange, props = {}) => {
  const s = h('select', { onchange: () => onchange?.(s.value), ...props }, options.map(([v, t]) => h('option', { value: v }, t)));
  s.value = String(value);
  return s;
};
const field = (label, control) => h('label', { className: 'field' }, h('span', {}, label), control);
const checkbox = (label, checked, onchange) => {
  const box = h('input', { type: 'checkbox', checked, onchange: () => onchange?.(box.checked) });
  return h('label', { className: 'check' }, box, label);
};

function say(text, error = false) {
  $('message').textContent = text;
  $('message').className = error ? 'error' : '';
}

// ---- 変更の記録 ---------------------------------------------------------

// key が同じ変更（同じ欄への続けての入力）は、まとめて1回分として戻せるようにする
function commit(change, { structure = false, resize = false, key = null, panel = true } = {}) {
  const before = serialize(state.doc);
  try {
    change(state.doc);
    updatePositions(state.doc, { structure, resize, before: resize ? JSON.parse(before) : null });
  } catch (err) {
    state.doc = JSON.parse(before);
    if (!(err instanceof InputError)) throw err;
    say(err.message, true);
    render();
    return false;
  }
  if (serialize(state.doc) !== before) {
    if (!key || key !== state.key) state.undo.push(before);
    if (state.undo.length > 200) state.undo.shift();
    state.redo = [];
    state.key = key;
  }
  say('');
  render(panel);
  return true;
}

function travel(from, to) {
  if (!from.length) return;
  to.push(serialize(state.doc));
  state.doc = JSON.parse(from.pop());
  state.key = null;
  if (!person(state.doc, state.selected)) state.selected = null;
  say('');
  render();
}

const dirty = () => serialize(state.doc) !== state.saved;

function load(doc, { saved = true } = {}) {
  state.doc = doc;
  updatePositions(doc, { structure: !Object.keys(doc.layout.pos).length });
  Object.assign(state, { undo: [], redo: [], key: null, selected: doc.rootId });
  if (saved) state.saved = serialize(doc);
  render();
  fit();
}
const discardOk = () => !dirty() || confirm('保存していない変更があります。破棄してよいですか。');

// ---- 図 -----------------------------------------------------------------

let view = null; // 編集画面に出している図の範囲
function renderCanvas(freeze = false) {
  const { doc } = state;
  const d = buildDiagram(doc);
  const canvas = $('canvas');
  if (!doc.persons.length) {
    canvas.replaceChildren(h('div', { className: 'empty' }, h('p', {}, '「人物を追加」で被相続人を登録し、続けて配偶者・子・父母・きょうだいを追加してください。図は自動で作られます。'), h('p', { className: 'hint' }, '試すときは、上の「見本」から架空の例を選べます。')));
    return d;
  }
  const old = view;
  if (!freeze || !view) view = { x: d.bounds.x - PAD, y: d.bounds.y - PAD, w: d.bounds.x2 - d.bounds.x + PAD * 2, h: d.bounds.y2 - d.bounds.y + PAD * 2 };
  const svg = el('svg', { viewBox: `${view.x} ${view.y} ${view.w} ${view.h}`, width: view.w * state.zoom, height: view.h * state.zoom, 'font-family': svgFont, role: 'group', 'aria-label': '関係図' });
  for (const r of d.lines) svg.append(draw({ t: 'lines', id: r.id, segs: r.segs }));
  for (const i of d.items) {
    const g = draw(i);
    if (i.t === 'box') {
      g.setAttribute('tabindex', '0');
      g.setAttribute('role', 'button');
      g.setAttribute('aria-label', i.name);
      if (i.id === state.selected) g.prepend(el('rect', { x: i.x - 4, y: i.y - 4, width: i.w + 8, height: i.h + 8, fill: 'none', stroke: '#0b57d0', 'stroke-width': 3, rx: 4 }));
    }
    svg.append(g);
  }
  const focused = document.activeElement?.closest?.('#canvas [data-id]')?.dataset.id;
  const scroll = [canvas.scrollLeft, canvas.scrollTop];
  canvas.replaceChildren(svg);
  if (old && old !== view) canvas.scrollTo(scroll[0] + (old.x - view.x) * state.zoom, scroll[1] + (old.y - view.y) * state.zoom);
  else canvas.scrollTo(...scroll);
  if (focused) boxNode(focused)?.focus({ preventScroll: true });
  return d;
}
const svgFont = svgPage({ w: 1, h: 1, objects: [] }).getAttribute('font-family');
const boxNode = (id) => $('canvas').querySelector(`[data-kind="box"][data-id="${id}"]`);

function setZoom(z) {
  state.zoom = Math.min(2.5, Math.max(0.2, z));
  $('zoom').textContent = `${Math.round(state.zoom * 100)}%`;
  renderCanvas();
}
function fit() {
  if (!view || !state.doc.persons.length) return;
  const c = $('canvas');
  setZoom(Math.min(1, (c.clientWidth - 4) / view.w, (c.clientHeight - 4) / view.h));
  c.scrollTo(0, 0);
}

let drag = null;
let frame = 0;
$('canvas').addEventListener('pointerdown', (ev) => {
  const g = ev.target.closest('[data-kind="box"]');
  if (!g || ev.button) return;
  const { id } = g.dataset;
  if (state.selected !== id) { state.selected = id; state.key = null; render(); }
  boxNode(id)?.focus({ preventScroll: true });
  ev.preventDefault();
  drag = { id, x: ev.clientX, y: ev.clientY, from: { ...state.doc.layout.pos[id] }, before: serialize(state.doc), moved: false };
  $('canvas').setPointerCapture(ev.pointerId);
});
$('canvas').addEventListener('pointermove', (ev) => {
  if (!drag) return;
  const dx = (ev.clientX - drag.x) / state.zoom;
  const dy = (ev.clientY - drag.y) / state.zoom;
  if (!drag.moved && Math.hypot(dx, dy) < 4) return;
  drag.moved = true;
  const p = { x: Math.round(drag.from.x + dx), y: Math.round(drag.from.y + dy) };
  // ほかの枠の左端・上端に近ければそろえる
  for (const k of ['x', 'y']) {
    const near = Object.entries(state.doc.layout.pos).filter(([id]) => id !== drag.id).map(([, q]) => q[k]).filter((v) => Math.abs(v - p[k]) <= 6);
    if (near.length) p[k] = near.reduce((a, b) => (Math.abs(b - p[k]) < Math.abs(a - p[k]) ? b : a));
  }
  state.doc.layout.pos[drag.id] = p;
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => renderCanvas(true));
});
function endDrag(cancel) {
  if (!drag) return;
  const { moved, before } = drag;
  drag = null;
  cancelAnimationFrame(frame);
  if (!moved) return;
  if (cancel) { state.doc = JSON.parse(before); render(); return; }
  const { pos } = state.doc.layout;
  state.doc = JSON.parse(before);
  commit((doc) => { doc.layout.pos = pos; doc.layout.manual = true; });
}
$('canvas').addEventListener('pointerup', () => endDrag(false));
$('canvas').addEventListener('pointercancel', () => endDrag(true));
$('canvas').addEventListener('keydown', (ev) => {
  const id = ev.target.closest?.('[data-kind="box"]')?.dataset.id;
  if (!id) return;
  const step = { ArrowLeft: [-10, 0], ArrowRight: [10, 0], ArrowUp: [0, -10], ArrowDown: [0, 10] }[ev.key];
  if (step) {
    ev.preventDefault();
    commit((doc) => { doc.layout.pos[id].x += step[0]; doc.layout.pos[id].y += step[1]; doc.layout.manual = true; }, { key: `move.${id}` });
  } else if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pick(id); } else if (ev.key === 'Delete') { ev.preventDefault(); askDelete(id); }
});
$('canvas').addEventListener('wheel', (ev) => {
  if (!ev.ctrlKey) return;
  ev.preventDefault();
  setZoom(state.zoom * (ev.deltaY < 0 ? 1.1 : 1 / 1.1));
}, { passive: false });

function pick(id) {
  state.selected = id;
  state.key = null;
  render();
}

// ---- 左の欄 -------------------------------------------------------------

function renderPeople() {
  const { doc, selected } = state;
  $('people').replaceChildren(...doc.persons.map((p, i) => {
    const li = h('li', {}, h('button', { type: 'button', className: 'pick', 'aria-pressed': String(p.id === selected), onclick: () => pick(p.id) }, `${p.id === doc.rootId ? '★ ' : ''}${nameOf(p)}${p.role ? `（${p.role}）` : ''}`));
    if (p.id === selected) {
      const swap = (d) => () => commit((x) => { [x.persons[i], x.persons[i + d]] = [x.persons[i + d], x.persons[i]]; }, { structure: true });
      li.append(h('button', { type: 'button', 'aria-label': '並び順を前へ', disabled: i === 0, onclick: swap(-1) }, '↑'), h('button', { type: 'button', 'aria-label': '並び順を後ろへ', disabled: i === doc.persons.length - 1, onclick: swap(1) }, '↓'));
    }
    return li;
  }));
}

function renderChecks(d) {
  const list = check(state.doc);
  for (const [a, b] of d.overlaps) {
    if (a.t === 'box' && b.t === 'box') list.push({ level: 'warn', text: `枠が重なっています：${a.name} と ${b.name}`, id: a.id });
  }
  const mark = { error: '要修正', warn: '確認', info: '参考' };
  $('checks').replaceChildren(...(list.length ? list.map((c) => h('li', {}, c.id ? h('button', { type: 'button', className: c.level, onclick: () => pick(c.id) }, `［${mark[c.level]}］${c.text}`) : h('span', { className: c.level }, `［${mark[c.level]}］${c.text}`))) : [h('li', { className: 'hint' }, state.doc.persons.length ? '抜け・食い違いは見つかりませんでした。' : '人物が登録されていません。')]));
  if (d.overlaps.length) $('checks').append(h('li', {}, button('重なりを解消する', () => commit((doc) => { spread(doc); doc.layout.manual = true; }))));
}

const textInput = (value, max, apply, key, opts = {}) => {
  const multi = opts.rows;
  const e = h(multi ? 'textarea' : 'input', { ...(multi ? { rows: opts.rows } : { type: 'text' }), value, autocomplete: 'off', ...(opts.list ? { list: opts.list } : {}), ...(opts.label ? { 'aria-label': opts.label } : {}) });
  e.maxLength = max;
  e.addEventListener('input', () => commit((doc) => apply(doc, cleanText(e.value, max, Boolean(multi))), { key, resize: true, panel: false }));
  e.addEventListener('blur', () => { if (state.key === key) state.key = null; });
  return e;
};

function renderSettings() {
  const { doc } = state;
  const set = (k, max, rows) => textInput(doc[k], max, (d, v) => { d[k] = v; }, `doc.${k}`, { rows });
  $('settings').replaceChildren(
    h('h2', {}, '図の設定'),
    field('表題', set('title', LIMITS.title)),
    field('作成日', set('date', LIMITS.date)),
    field('作成者・所属', set('author', LIMITS.author)),
    field('図全体の注記', set('note', LIMITS.docNote, 3)),
    h('h3', {}, '図に出す項目'),
    h('p', { className: 'hint' }, '出さない項目は、印刷物・画像・PowerPoint には含まれません。保存ファイルには残ります。'),
    h('div', {}, Object.entries(SHOW_ITEMS).map(([k, t]) => checkbox(t, doc.show[k], (v) => commit((d) => { d.show[k] = v; }, { resize: true })))),
    field('図の向き', select([['LR', '左から右へ（親→子）'], ['TB', '上から下へ（親→子）']], doc.layout.dir, (v) => commit((d) => { d.layout.dir = v; d.layout.manual = false; }, { structure: true }), { id: 'dir' })),
    field('枠の幅', select([[150, '狭い'], [180, '標準'], [240, '広い']], doc.layout.boxWidth, (v) => commit((d) => setBoxWidth(d, Number(v)), { structure: true, resize: true }), { id: 'box-width' })),
  );
}

// ---- 右の欄 -------------------------------------------------------------

function renderPerson() {
  const { doc, selected } = state;
  const p = person(doc, selected);
  if (!p) { $('right').replaceChildren(h('p', { className: 'hint' }, '図または一覧で人物を選ぶと、内容と関係を編集できます。')); return; }
  const edit = (fn) => (d, v) => fn(person(d, p.id), v);
  const stateField = (f) => {
    const isName = f.key === 'name';
    const get = (q) => (isName ? { state: q.nameState, text: q.name } : q[f.key]);
    const put = (q, s, t) => { if (isName) { q.nameState = s; q.name = t; } else q[f.key] = { state: s, text: t }; };
    const sel = select(f.states.map((s) => [s, STATES[s]]), get(p).state, (s) => commit((d) => {
      const q = person(d, p.id);
      put(q, s, s === 'blank' || s === 'none' ? '' : get(q).text);
    }, { resize: true }), { 'aria-label': `${f.label}の状態` });
    const input = textInput(get(p).text, f.max, edit((q, v) => {
      const s = get(q).state;
      put(q, v ? (s === 'blank' || s === 'none' ? 'known' : s) : (s === 'known' ? 'blank' : s), v);
      sel.value = get(q).state;
    }), `${p.id}.${f.key}`, { label: f.label });
    return h('div', { className: 'field' }, h('span', {}, f.label), h('div', { className: 'state' }, input, sel));
  };
  const hideable = Object.keys(SHOW_ITEMS).filter((k) => k !== 'category' && k !== 'blank');
  $('right').replaceChildren(
    h('div', { className: 'head' }, h('h2', {}, nameOf(p)), button('削除', () => askDelete(p.id), 'danger')),
    p.id === doc.rootId ? h('p', { className: 'hint' }, '★ この図の被相続人です。') : button('この人物を被相続人にする', () => commit((d) => { d.rootId = p.id; }, { structure: true }), 'small'),
    h('div', { className: 'quick' }, Object.entries(ADD).map(([k, a]) => button(a.title, () => askAdd(k, p.id)))),
    stateField({ key: 'name', label: '氏名・識別名', states: ['blank', 'known', 'unconfirmed', 'unknown'], max: LIMITS.name }),
    field('続柄', textInput(p.role, LIMITS.role, edit((q, v) => { q.role = v; }), `${p.id}.role`, { list: 'roles' })),
    ...FIELDS.map(stateField),
    field('職員の確認事項（相続放棄・代襲など、確認した事実）', textInput(p.legal, LIMITS.legal, edit((q, v) => { q.legal = v; }), `${p.id}.legal`, { rows: 2 })),
    field('注記', textInput(p.note, LIMITS.note, edit((q, v) => { q.note = v; }), `${p.id}.note`, { rows: 2 })),
    h('h3', {}, 'この人物だけ図に出さない項目'),
    h('div', {}, hideable.map((k) => checkbox(SHOW_ITEMS[k], p.hidden.includes(k), (v) => commit((d) => { const q = person(d, p.id); q.hidden = v ? [...q.hidden, k] : q.hidden.filter((x) => x !== k); }, { resize: true })))),
    ...renderRelations(p.id),
  );
}

function renderRelations(id) {
  const { doc } = state;
  const n = (x) => nameOf(person(doc, x));
  const row = (key, r, title, options, prop) => {
    const find = (d) => d[key].find((x) => x.id === r.id);
    const note = textInput(r.note, LIMITS.relNote, (d, v) => { find(d).note = v; }, `${r.id}.note`, { label: '関係の注記' });
    note.placeholder = '注記（日付など）';
    return h('div', { className: 'rel' }, h('p', {}, title), h('div', { className: options ? '' : 'short' },
      options && select(Object.entries(options), r[prop], (v) => commit((d) => { find(d)[prop] = v; }, { structure: true, resize: true }), { 'aria-label': '関係の種類' }),
      note, button('外す', () => commit((d) => removeRelation(d, r.id), { structure: true }), 'small')));
  };
  const rows = [
    ...couplesOf(doc, id).map((c) => row('couples', c, `配偶者等：${n(partnerIn(c, id))}`, COUPLE_STATUS, 'status')),
    ...parentsOf(doc, id).map((l) => row('parentLinks', l, `親：${n(l.parent)}`, PARENT_KIND, 'kind')),
    ...doc.parentLinks.filter((l) => l.parent === id).map((l) => row('parentLinks', l, `子：${n(l.child)}`, PARENT_KIND, 'kind')),
    ...doc.siblingLinks.filter((s) => s.a === id || s.b === id).map((s) => row('siblingLinks', s, `きょうだい：${n(partnerIn(s, id))}`)),
  ];
  const others = doc.persons.filter((p) => p.id !== id).map((p) => [p.id, nameOf(p)]);
  if (!others.length) return [h('h3', {}, '関係'), h('p', { className: 'hint' }, 'まだ関係がありません。')];
  const who = select(others, others[0][0], null, { 'aria-label': 'つなぐ相手' });
  const how = select([['couple', '配偶者等'], ['parent', '実親'], ['adopter', '養親'], ['child', '実子'], ['adoptee', '養子'], ['sibling', 'きょうだい（親は未登録）']], 'couple', null, { 'aria-label': 'つなぐ関係' });
  const connect = () => commit((d) => ({
    couple: () => addCouple(d, id, who.value), parent: () => addParent(d, who.value, id), adopter: () => addParent(d, who.value, id, 'adoptive'),
    child: () => addParent(d, id, who.value), adoptee: () => addParent(d, id, who.value, 'adoptive'), sibling: () => addSibling(d, id, who.value),
  })[how.value](), { structure: true });
  return [h('h3', {}, '関係'), ...rows, h('h3', {}, '登録済みの人物とつなぐ'), field('相手', who), field('相手の立場', how), h('div', { className: 'actions' }, button('つなぐ', connect))];
}

// ---- 人物の追加・削除 ---------------------------------------------------

function showDialog(...content) {
  const d = $('dialog');
  d.replaceChildren(...content);
  if (!d.open) d.showModal();
  return d;
}

const blank = { name: '', role: '' };
const make = (d, v) => newPerson(d, { name: v.name, nameState: v.name ? 'known' : 'blank', role: v.role });
const statusOptions = Object.entries(COUPLE_STATUS);
const kindOptions = Object.entries(PARENT_KIND);

const ADD = {
  spouse: {
    title: '配偶者等を追加',
    extra: () => [['status', '関係', statusOptions, 'married']],
    apply: (d, id, v) => { const p = make(d, v.people[0]); addCouple(d, id, p.id, v.status); return p; },
  },
  child: {
    title: '子を追加',
    extra: (doc, id) => {
      const mates = couplesOf(doc, id).map((c) => [partnerIn(c, id), `${nameOf(person(doc, partnerIn(c, id)))}（${COUPLE_STATUS[c.status]}）`]);
      return [['other', 'もう一方の親', [...mates, ['', '登録しない']], mates[0]?.[0] ?? ''], ['kind', '親子の種類', kindOptions, 'birth']];
    },
    apply: (d, id, v) => {
      const p = make(d, v.people[0]);
      addParent(d, id, p.id, v.kind);
      if (v.other) addParent(d, v.other, p.id, v.kind);
      return p;
    },
    repeat: true,
  },
  parents: {
    title: '父母を追加',
    people: [{ name: '', role: '父' }, { name: '', role: '母' }],
    extra: () => [['who', '追加する人', [['both', '2人とも'], ['0', '1人目だけ'], ['1', '2人目だけ']], 'both'], ['status', '2人の関係', statusOptions, 'married'], ['kind', '親子の種類', kindOptions, 'birth']],
    apply: (d, id, v) => {
      const list = v.people.filter((_, i) => v.who === 'both' || v.who === String(i)).map((x) => make(d, x));
      if (list.length === 2) addCouple(d, list[0].id, list[1].id, v.status);
      list.forEach((p) => addParent(d, p.id, id, v.kind));
      return list[0];
    },
  },
  sibling: {
    title: 'きょうだいを追加',
    extra: (doc, id) => {
      const ps = parentsOf(doc, id).filter((l) => l.kind === 'birth').map((l) => l.parent);
      if (!ps.length) return [];
      return [['shared', '共通の親', [...(ps.length > 1 ? [['all', `${ps.map((x) => nameOf(person(doc, x))).join('・')}`]] : []), ...ps.map((x) => [x, `${nameOf(person(doc, x))} だけ`])], ps.length > 1 ? 'all' : ps[0]]];
    },
    note: (doc, id) => (parentsOf(doc, id).some((l) => l.kind === 'birth') ? '' : '実親が登録されていないため、きょうだいの線だけを引きます。'),
    apply: (d, id, v) => {
      const p = make(d, v.people[0]);
      const ps = parentsOf(d, id).filter((l) => l.kind === 'birth').map((l) => l.parent).filter((x) => v.shared === 'all' || v.shared === x);
      if (ps.length) ps.forEach((x) => addParent(d, x, p.id)); else addSibling(d, id, p.id);
      return p;
    },
    repeat: true,
  },
};

function askAdd(kind, id) {
  const { doc } = state;
  const a = ADD[kind];
  const people = (a.people ?? [blank]).map((init, i, all) => {
    const tag = all.length > 1 ? `${i + 1}人目の` : '';
    const name = h('input', { type: 'text', value: init.name, maxLength: LIMITS.name, autocomplete: 'off' });
    const role = h('input', { type: 'text', value: init.role, maxLength: LIMITS.role, autocomplete: 'off', list: 'roles' });
    return { name, role, nodes: [field(`${tag}氏名・識別名（空欄可）`, name), field(`${tag}続柄（空欄可）`, role)] };
  });
  const extra = a.extra(doc, id).map(([key, label, options, value]) => ({ key, label, control: select(options, value) }));
  const done = h('p', { className: 'hint', role: 'status' });
  const submit = (again) => {
    const values = Object.fromEntries(extra.map((x) => [x.key, x.control.value]));
    values.people = people.map((p) => ({ name: cleanText(p.name.value.trim(), LIMITS.name), role: cleanText(p.role.value.trim(), LIMITS.role) }));
    let added;
    if (!commit((d) => { added = a.apply(d, id, values).id; }, { structure: true })) { $('dialog').close(); return; }
    if (again) {
      done.textContent = `${nameOf(person(state.doc, added))} を追加しました。続けて入力できます。`;
      people.forEach((p) => { p.name.value = ''; p.role.value = ''; });
      people[0].name.focus();
    } else { $('dialog').close(); pick(added); boxNode(added)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  };
  const form = h('form', { onsubmit: (ev) => { ev.preventDefault(); submit(false); } },
    h('h2', {}, `${nameOf(person(doc, id))}：${a.title}`),
    a.note?.(doc, id) && h('p', { className: 'hint' }, a.note(doc, id)),
    ...people.flatMap((p) => p.nodes),
    ...extra.map((x) => field(x.label, x.control)),
    h('p', { className: 'hint' }, '生年月日などは、追加した後に右の欄で入力します。'),
    done,
    h('div', { className: 'actions' }, button('閉じる', () => $('dialog').close()), a.repeat && button('追加して続ける', () => submit(true)), h('button', { type: 'submit', className: 'main' }, '追加')));
  showDialog(form);
  people[0].name.focus();
}

function askDelete(id) {
  const { doc } = state;
  const impact = deletionImpact(doc, id);
  const list = (title, items) => (items.length ? [h('p', {}, title), h('ul', {}, items.map((t) => h('li', {}, t)))] : []);
  showDialog(h('h2', {}, `${nameOf(person(doc, id))} を削除しますか`),
    impact.isRoot && h('p', {}, 'この人物は被相続人です。削除すると、被相続人が未指定になります。'),
    ...list('次の関係の線も消えます。', impact.relations),
    ...list('次の人物は、被相続人とのつながりがなくなります（人物は残ります）。', impact.isolated),
    h('p', { className: 'hint' }, '人物を残したまま「氏名不明」などにすることもできます。削除は「元に戻す」で取り消せます。'),
    h('div', { className: 'actions' }, button('やめる', () => $('dialog').close()), button('削除する', () => {
      $('dialog').close();
      if (state.selected === id) state.selected = null;
      commit((d) => removePerson(d, id), { structure: true });
    }, 'danger')));
}

// ---- 印刷イメージ -------------------------------------------------------

function pageInfo(r) {
  const small = r.bodyPt < 6.95 ? '　文字が小さくなっています。用紙を大きくするか、倍率を上げてください。' : '';
  return `${r.paper}${r.landscape ? '横' : '縦'}・${r.pages.length}枚・倍率${Math.round(r.scale * 100)}%（枠内の文字 約${r.bodyPt.toFixed(1)}pt）${small}`;
}

function renderPreview() {
  const { page } = state.doc;
  const set = (k, num) => (v) => commit((d) => { d.page[k] = num && v !== 'auto' ? Number(v) : v; });
  const r = buildPages(state.doc);
  $('print-tools').replaceChildren(
    h('label', {}, '用紙 ', select([['A4', 'A4'], ['A3', 'A3']], page.paper, set('paper'), { id: 'paper' })),
    h('label', {}, '向き ', select([['auto', '自動'], ['portrait', '縦'], ['landscape', '横']], page.orientation, set('orientation'), { id: 'orientation' })),
    h('label', {}, '倍率 ', select([['auto', '自動'], ...[50, 60, 70, 80, 90, 100, 120].map((v) => [v, `${v}%`])], page.scale, set('scale', true), { id: 'scale' })),
    page.scale === 'auto' ? h('label', {}, '文字の下限 ', select([6, 7, 8, 9].map((v) => [v, `${v}pt`]), page.minPt, set('minPt', true), { id: 'min-pt' })) : '',
    h('span', { id: 'page-info', className: 'hint' }, pageInfo(r)),
  );
  $('preview').replaceChildren(...r.pages.map((p) => svgPage(p)));
}

function preparePrint() {
  const r = buildPages(state.doc);
  let style = $('page-size');
  if (!style) { style = h('style', { id: 'page-size' }); document.head.append(style); }
  style.textContent = `@page { size: ${r.paper} ${r.landscape ? 'landscape' : 'portrait'}; margin: 0; }`;
  $('print-pages').replaceChildren(...r.pages.map((p) => {
    const svg = svgPage(p, { mm: true });
    // 端数で白紙のページが増えないよう、紙よりわずかに低くする
    svg.setAttribute('height', `${(p.h * 25.4) / 96 - 0.3}mm`);
    svg.setAttribute('preserveAspectRatio', 'xMinYMin meet');
    return svg;
  }));
}
window.addEventListener('beforeprint', preparePrint);
window.addEventListener('afterprint', () => $('print-pages').replaceChildren());

// ---- ファイル -----------------------------------------------------------

function download(blob, ext) {
  const d = new Date();
  const z = (v) => String(v).padStart(2, '0');
  const a = h('a', { href: URL.createObjectURL(blob), download: `相続関係説明図_${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}.${ext}` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
const exporting = (label, make) => async () => {
  if (!state.doc.persons.length) { say('人物が登録されていません。', true); return; }
  try {
    await make();
    say(`${label}を書き出しました。個人情報が含まれる場合は、保存先に注意してください。`);
  } catch (err) { console.error(err); say(`${label}を書き出せませんでした。`, true); }
};
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const actions = {
  new: () => { if (discardOk()) { load(newDoc()); say('新しい図を始めます。'); } },
  open: () => $('file').click(),
  save: () => { download(new Blob([serialize(state.doc)], { type: 'application/json' }), 'json'); state.saved = serialize(state.doc); say('保存用のファイルを書き出しました。図に出さない項目も含まれます。保存先に注意してください。'); renderBar(); },
  undo: () => travel(state.undo, state.redo),
  redo: () => travel(state.redo, state.undo),
  print: exporting('印刷用の図', () => window.print()),
  png: exporting('PNG', async () => download(await pngBlob(buildSheet(state.doc)), 'png')),
  svg: exporting('SVG', () => download(new Blob([svgString(svgPage(buildSheet(state.doc)))], { type: 'image/svg+xml' }), 'svg')),
  pptx: exporting('PowerPoint ファイル', () => download(new Blob([buildPptx(buildPages(state.doc).pages)], { type: PPTX }), 'pptx')),
  'add-person': () => { let id; commit((d) => { id = newPerson(d).id; }, { structure: true }); pick(id); $('right').querySelector('input').focus(); },
  'zoom-in': () => setZoom(state.zoom * 1.2),
  'zoom-out': () => setZoom(state.zoom / 1.2),
  'zoom-fit': fit,
  relayout: () => { commit((d) => { d.layout.manual = false; d.layout.pos = computeAutoLayout(d); }); say('自動配置をやり直しました。手で動かした位置に戻すには「元に戻す」を押してください。'); },
  'view-edit': () => { state.view = 'edit'; render(); },
  'view-print': () => { state.view = 'print'; render(); },
};
for (const [id, fn] of Object.entries(actions)) $(id).addEventListener('click', fn);

$('file').addEventListener('change', async () => {
  const [file] = $('file').files;
  $('file').value = '';
  if (!file) return;
  try {
    if (file.size > 5e6) throw new InputError('ファイルが大きすぎます。');
    const doc = parse(await file.text());
    if (!discardOk()) return;
    load(doc);
    say(`「${file.name}」を開きました。`);
  } catch (err) {
    if (!(err instanceof InputError)) console.error(err);
    say(err instanceof InputError ? err.message : 'ファイルを開けませんでした。', true);
  }
});

$('sample').append(...SAMPLES.map((s, i) => h('option', { value: i }, s.name)));
$('sample').addEventListener('change', () => {
  const s = SAMPLES[$('sample').value];
  $('sample').value = '';
  if (s && discardOk()) { load(s.make()); say(`${s.name} を開きました（架空の内容です）。`); }
});

document.addEventListener('keydown', (ev) => {
  if (!(ev.ctrlKey || ev.metaKey) || $('dialog').open || ev.isComposing) return;
  const k = ev.key.toLowerCase();
  const act = k === 'z' ? (ev.shiftKey ? 'redo' : 'undo') : { y: 'redo', s: 'save' }[k];
  if (act) { ev.preventDefault(); actions[act](); }
});
window.addEventListener('beforeunload', (ev) => { if (dirty()) ev.preventDefault(); });

// ---- 描画 ---------------------------------------------------------------

function renderBar() {
  const none = !state.doc.persons.length;
  $('undo').disabled = !state.undo.length;
  $('redo').disabled = !state.redo.length;
  for (const id of ['print', 'png', 'svg', 'pptx', 'relayout']) $(id).disabled = none;
  $('save').textContent = dirty() ? '保存（未保存の変更あり）' : '保存';
  $('layout-state').textContent = none ? '' : state.doc.layout.manual ? '手動で調整した配置' : '自動配置';
}

function render(panel = true) {
  const edit = state.view === 'edit';
  $('canvas').hidden = $('edit-tools').hidden = !edit;
  $('preview').hidden = $('print-tools').hidden = edit;
  $('view-edit').setAttribute('aria-pressed', String(edit));
  $('view-print').setAttribute('aria-pressed', String(!edit));
  const d = renderCanvas();
  if (!edit) renderPreview();
  renderPeople();
  renderChecks(d);
  renderBar();
  if (panel) { renderSettings(); renderPerson(); }
}

render();
document.body.dataset.ready = 'true';
