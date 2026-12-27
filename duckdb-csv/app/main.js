// 画面。計算はワーカーに任せ、ここでは設定と結果の表示だけを行う。
import { CATEGORIES, LIMITS, NUMBER, TEXT } from '../src/spec.js';
import { duckdb } from '../vendor/engines.js';

const $ = (s) => document.querySelector(s);
const num = (n) => Number(n).toLocaleString('ja-JP');
const PAGE = 100;

function h(tag, props = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k.startsWith('on')) e[k] = v; else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v);
  e.append(...children.flat().filter((c) => c != null && c !== false));
  return e;
}
const options = (list, value) => list.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value) }, t));

// ---- ワーカー ----
let worker = null; // {w, kind, loaded: {A, B}, waiting}
let serial = 0;
class Stopped extends Error {}

function begin(kind) {
  const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  const me = { w, kind, loaded: {}, waiting: new Map() };
  const fail = (message) => { for (const { reject } of me.waiting.values()) reject(new Error(message)); me.waiting.clear(); if (worker === me) worker = null; w.terminate(); };
  w.onmessage = ({ data }) => {
    if (data.step) { say(data.step); return; }
    const p = me.waiting.get(data.id);
    me.waiting.delete(data.id);
    if (data.error !== undefined) p?.reject(new Error(data.error)); else p?.resolve(data.value);
  };
  w.onerror = (e) => { e.preventDefault(); fail('計算の処理が止まりました。メモリーが足りないか、部品を読み込めない可能性があります'); };
  return me;
}
const call = (action, args = {}) => new Promise((resolve, reject) => {
  const id = ++serial;
  worker.waiting.set(id, { resolve, reject });
  worker.w.postMessage({ id, action, ...args });
});
function endWorker(error) {
  const old = worker;
  worker = null;
  if (!old) return;
  old.w.terminate();
  for (const { reject } of old.waiting.values()) reject(error);
}

// ---- 状態 ----
const slots = { A: { file: null, options: {} }, B: { file: null, options: {} } };
let result = null;
let busy = false;
let stepText = '';
const say = (text, error = false) => { stepText = text; $('#status').textContent = text; $('#status').className = error ? 'error' : ''; };
const drop = () => { result = null; $('#result').hidden = true; };

/** 時間のかかる処理。経過秒を出し、停止できるようにする */
async function work(job) {
  if (busy) return;
  busy = true;
  const from = performance.now();
  const timer = setInterval(() => { $('#status').textContent = `${stepText}（${Math.round((performance.now() - from) / 1000)}秒）`; }, 1000);
  const locked = [...document.querySelectorAll('main button:not(#stop), main input, main select')].filter((e) => !e.disabled);
  for (const e of locked) e.disabled = true;
  $('#stop').hidden = false;
  try {
    const text = await job();
    say(`${text}（${((performance.now() - from) / 1000).toFixed(1)}秒）`);
  } catch (e) {
    if (e instanceof Stopped) say('停止しました。結果はありません。そのままもう一度計算できます');
    else {
      const memory = /memory|allocat|Array buffer|Invalid (string|array) length|unreachable/i.test(e.message);
      if (memory) endWorker(e); // 途中の状態を残さず、次は新しいワーカーで始める
      say(memory ? `メモリーが足りないため、止めました。結果はありません。行や列を減らすか、ファイルを分けてください（${e.message.split('\n')[0]}）` : e.message, true);
    }
  } finally {
    clearInterval(timer);
    for (const e of locked) e.disabled = false;
    busy = false;
    $('#stop').hidden = true;
    if (result) showPlace();
  }
}

async function ready() {
  const kind = $('#engine').value;
  if (worker && worker.kind !== kind) endWorker(new Stopped());
  if (worker) return;
  worker = begin(kind);
  try { await call('start', { kind }); } catch (e) { endWorker(e); throw e; } // 準備に失敗したワーカーは使い回さない
}
/** まだ読み込んでいない（または停止で失われた）表を読み込む */
async function load(name) {
  const s = slots[name];
  if (!s.file || worker.loaded[name]) return;
  const info = await call('load', { slot: name, file: s.file, options: s.options });
  if (!s.info) info.columns.forEach((c) => { c.type = c.suggested.type; });
  else info.columns.forEach((c, i) => { c.type = s.info.columns[i].type; }); // 停止後の読み直しでは、選んだ型を残す
  s.info = info;
  worker.loaded[name] = true;
}
async function open(name) {
  const s = slots[name];
  drop();
  s.info = null;
  if (worker) worker.loaded[name] = false;
  showSlot(name);
  if (s.file) {
    if (s.file.size > LIMITS.maxBytes) { say(`${s.file.name} は${Math.round(s.file.size / 1e6)}MBあります。上限（${LIMITS.maxBytes / 1e6}MB）を超えるため、読み込みません`, true); s.file = null; showSlot(name); showWork(); return; }
    if (s.file.size > LIMITS.warnBytes && !confirm(`${s.file.name} は${Math.round(s.file.size / 1e6)}MBあります。時間がかかり、メモリーが足りずに止まることがあります。読み込みますか？`)) { s.file = null; showSlot(name); showWork(); return; }
    await work(async () => { await ready(); await load(name); return `${name}を読み込みました`; });
  }
  showSlot(name);
  showWork();
}

// ---- 1. ファイル ----
function showSlot(name) {
  const s = slots[name];
  const { info } = s;
  const set = (key, value) => { s.options[key] = value; if (s.file) open(name); };
  const text = !info || info.kind === 'text';
  $(`[data-slot="${name}"]`).replaceChildren(
    h('h3', {}, name === 'A' ? '表A' : '表B（突合のときだけ）'),
    h('p', {}, h('label', {}, 'CSV・TSV・Excel（.xlsx） ', h('input', { type: 'file', id: `file${name}`, accept: '.csv,.tsv,.txt,.xlsx', onchange: (e) => { [s.file] = e.target.files; s.options = { header: s.options.header }; open(name); } }))),
    h('div', { class: 'line' },
      h('label', {}, h('input', { type: 'checkbox', checked: s.options.header !== false, onchange: (e) => set('header', e.target.checked) }), ' 1行目は見出し'),
      text && h('label', {}, '文字コード ', h('select', { 'data-option': 'encoding', onchange: (e) => set('encoding', e.target.value) }, options([['auto', '自動'], ['utf-8', 'UTF-8'], ['shift_jis', 'Shift_JIS'], ['utf-16le', 'UTF-16']], s.options.encoding))),
      text && h('label', {}, '区切り ', h('select', { 'data-option': 'delimiter', onchange: (e) => set('delimiter', e.target.value) }, options([['auto', '自動'], [',', 'カンマ'], ['\t', 'タブ']], s.options.delimiter))),
      !text && h('label', {}, 'シート ', h('select', { 'data-option': 'sheet', onchange: (e) => set('sheet', e.target.value) }, options(info.sheets.map((x) => [x, x]), info.sheet)))),
    ...(info ? [
      h('p', { 'data-info': name }, h('strong', {}, s.file.name), `　${num(info.count)}件・${info.columns.length}列`, text ? `　${info.encoding}・${info.delimiter === '\t' ? 'タブ' : 'カンマ'}区切り` : ''),
      ...info.notes.map((n) => h('p', { class: 'note' }, n)),
      h('p', { class: 'hint' }, 'すべて文字列として読み、値は変えません。「数値」にした列だけ、合計や大きさの等しさ（1,200＝1200）で扱います。'),
      h('div', { class: 'scroll' }, h('table', {},
        h('thead', {}, h('tr', {}, ['列', '扱い', '案の理由', '空欄', '数値の形', '例'].map((t) => h('th', {}, t)))),
        h('tbody', {}, info.columns.map((c, i) => h('tr', {},
          h('td', {}, c.name),
          h('td', {}, h('select', { 'aria-label': `${c.name}の扱い`, onchange: (e) => { c.type = e.target.value; drop(); showWork(); } }, options([[TEXT, '文字列'], [NUMBER, '数値']], c.type))),
          h('td', {}, c.suggested.why),
          h('td', { class: 'n' }, num(c.blank)),
          h('td', { class: 'n' }, num(c.numeric)),
          h('td', { class: 'cut' }, info.preview.map((r) => r[i]).filter(Boolean).slice(0, 3).join(' ｜ ')))))))] : []));
}

// ---- 2. 計算 ----
const choice = { keys: [], compare: [], dup: new Set(), by: new Set(), sums: new Set() };
let shape = '';
const op = () => $('[name="op"]:checked').value;
const both = (p) => slots.A.info.columns[p.a]?.type === NUMBER && slots.B.info.columns[p.b]?.type === NUMBER;

function showWork() {
  const A = slots.A.info?.columns;
  const B = slots.B.info?.columns;
  $('#work').hidden = !A;
  if (!A) return;
  const now = JSON.stringify([A.map((c) => c.name), B?.map((c) => c.name)]);
  if (now !== shape) { // 列が変わったら、選択を初めに戻す
    shape = now;
    const at = B ? A.findIndex((c) => B.some((d) => d.name === c.name)) : -1;
    choice.keys = B ? [{ a: Math.max(at, 0), b: at < 0 ? 0 : B.findIndex((d) => d.name === A[at].name) }] : [];
    choice.compare = [];
    for (const k of ['dup', 'by', 'sums']) choice[k].clear();
  }
  const pairs = (key, title, note) => h('fieldset', { 'data-pairs': key }, h('legend', {}, title), note && h('p', { class: 'hint' }, note),
    choice[key].map((p, i) => h('div', { class: 'line' },
      h('select', { 'aria-label': `${title} Aの列`, onchange: (e) => { p.a = Number(e.target.value); refresh(); } }, options(A.map((c, j) => [j, `A：${c.name}`]), p.a)), '＝',
      h('select', { 'aria-label': `${title} Bの列`, onchange: (e) => { p.b = Number(e.target.value); refresh(); } }, options(B.map((c, j) => [j, `B：${c.name}`]), p.b)),
      h('span', { class: 'hint' }, both(p) ? '数値として比べる' : `文字列として比べる${A[p.a].type !== B[p.b].type ? '（AとBで扱いが違います）' : ''}`),
      (key === 'compare' || choice.keys.length > 1) && h('button', { type: 'button', onclick: () => { choice[key].splice(i, 1); refresh(); } }, '外す'))),
    h('div', { class: 'line' }, h('button', { type: 'button', 'data-add': key, onclick: () => { choice[key].push({ a: 0, b: 0 }); refresh(); } }, '列を加える'),
      key === 'compare' && h('button', { type: 'button', 'data-add': 'same', onclick: () => {
        A.forEach((c, a) => { const b = B.findIndex((d) => d.name === c.name); if (b >= 0 && ![...choice.keys, ...choice.compare].some((p) => p.a === a)) choice.compare.push({ a, b }); });
        refresh();
      } }, '同じ名前の列をすべて加える')));
  const checks = (key, title, list, empty) => h('fieldset', { 'data-checks': key }, h('legend', {}, title), list.length ? list.map(([i, c]) => h('label', {}, h('input', { type: 'checkbox', checked: choice[key].has(i), onchange: (e) => { choice[key][e.target.checked ? 'add' : 'delete'](i); drop(); } }), ` ${c.name}`)) : empty);
  const all = A.map((c, i) => [i, c]);
  const numbers = all.filter(([, c]) => c.type === NUMBER);
  for (const i of choice.sums) if (A[i].type !== NUMBER) choice.sums.delete(i);
  $('#form').replaceChildren(...{
    match: () => (B ? [pairs('keys', '突き合わせるキー', 'すべての列が同じ行どうしを対応させます。空欄のキーは突き合わせません。'), pairs('compare', '中身を比べる列（なくてもよい）')] : [h('p', {}, '表Bを選んでください。')]),
    duplicates: () => [checks('dup', '同じかどうかを見る列', all)],
    aggregate: () => [checks('by', 'まとめる列（選ばなければ全体）', all), checks('sums', '合計する列', numbers, '「数値」の列がありません。上の表で扱いを変えてください。')],
  }[op()]());
}
const refresh = () => { drop(); showWork(); };

function request() {
  const trim = $('#trim').checked;
  const A = slots.A.info.columns;
  const single = (i) => ({ a: i, at: i, asNumber: A[i].type === NUMBER });
  const pair = (p) => ({ a: p.a, b: p.b, asNumber: both(p) });
  if (op() === 'match') {
    if (!slots.B.info) throw new Error('表Bを選んでください');
    return { op: 'match', args: { trim, keys: choice.keys.map(pair), compare: choice.compare.map(pair) } };
  }
  if (op() === 'duplicates') {
    if (!choice.dup.size) throw new Error('同じかどうかを見る列を選んでください');
    return { op: 'duplicates', args: { trim, keys: [...choice.dup].sort((x, y) => x - y).map(single) } };
  }
  return { op: 'aggregate', args: { trim, by: [...choice.by].sort((x, y) => x - y).map(single), sums: [...choice.sums].sort((x, y) => x - y) } };
}

async function run() {
  drop();
  await work(async () => {
    const req = request();
    await ready();
    await load('A');
    if (req.op === 'match') await load('B');
    const r = await call('run', req);
    result = { ...r, op: req.op, args: req.args, cat: 0, from: 0 };
    await showPage();
    showSummary();
    $('#result').hidden = false;
    return '計算が終わりました';
  });
}

// ---- 3. 結果 ----
const table = (head, rows) => h('table', {}, h('thead', {}, h('tr', {}, head.map((t) => h('th', {}, t)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((v, i) => h('td', { class: i && /^-?[\d,.]+$/.test(v) ? 'n' : null }, v))))));
function showSummary() {
  const r = result;
  const A = slots.A.info;
  const out = [];
  if (r.op === 'match') {
    const get = (id, k) => r.counts[id]?.[k] ?? 0;
    const sum = (k) => CATEGORIES.reduce((n, c) => n + get(c.id, k), 0);
    const [a, b] = [sum('a'), sum('b')];
    out.push(table(['判定', '結果の行数', 'Aの件数', 'Bの件数', '意味'], [...CATEGORIES.map((c) => [c.label, num(get(c.id, 'rows')), num(get(c.id, 'a')), num(get(c.id, 'b')), c.note]), ['合計', num(r.total), num(a), num(b), '']]));
    const same = a === A.count && b === slots.B.info.count;
    out.push(h('p', { id: 'check', class: same ? null : 'error' }, same ? '検算：AもBも、全部の行がどれか1つの判定に入っています' : `検算が合いません（A ${num(A.count)}件、B ${num(slots.B.info.count)}件）。この結果は使わないでください`));
    if (!r.args.compare.length) out.push(h('p', { class: 'hint' }, '中身を比べる列を選んでいないため、「一致」はキーが同じという意味だけです。'));
  } else if (r.op === 'duplicates') {
    out.push(h('p', {}, h('strong', {}, `重複しているキー ${num(r.groups)}種類、${num(r.total)}行`), r.blanks ? `　キーが空欄の${num(r.blanks)}行は対象外です` : ''));
  } else {
    out.push(h('p', {}, h('strong', {}, `${num(r.total)}グループ、全体の件数 ${num(r.all[0])}`)));
    if (r.args.sums.length) out.push(table(['合計した列', '全体の合計', '空欄', '数値でない'], r.args.sums.map((c, i) => [A.columns[c].name, r.all[i * 3 + 1], num(r.all[i * 3 + 2]), num(r.all[i * 3 + 3])])));
    if (r.args.sums.some((_, i) => r.all[i * 3 + 3] !== '0')) out.push(h('p', { class: 'error' }, '数値でない値は、合計に入っていません。'));
  }
  if (r.total > LIMITS.excelRows - 1) out.push(h('p', { class: 'error' }, `結果が${num(r.total)}行あり、Excelの1シート（1,048,576行）に入りません。`));
  $('#summary').replaceChildren(...out);
  $('#filter').replaceChildren(...(r.op === 'match' ? [h('label', {}, '表示・保存する判定 ', h('select', { id: 'cat', onchange: (e) => { r.cat = Number(e.target.value); r.from = 0; turn(); } }, options([[0, `すべて（${num(r.total)}）`], ...CATEGORIES.filter((c) => r.counts[c.id]).map((c) => [c.id, `${c.label}（${num(r.counts[c.id].rows)}）`])], r.cat)))] : []));
}
const shown = () => (result.cat ? result.counts[result.cat].rows : result.total);
function showPlace() {
  $('#place').textContent = shown() ? `${num(result.from + 1)}〜${num(Math.min(result.from + PAGE, shown()))}行 ／ ${num(shown())}行` : '該当する行はありません';
  $('#prev').disabled = !result.from;
  $('#next').disabled = result.from + PAGE >= shown();
}
async function showPage() {
  const { rows } = await call('page', { cat: result.cat, from: result.from, size: PAGE });
  $('#rows').replaceChildren(h('thead', {}, h('tr', {}, result.head.map((t) => h('th', {}, t)))), h('tbody', {}, rows.map((r) => h('tr', {}, r.map((v) => h('td', { class: 'cut' }, v))))));
}
const turn = () => work(async () => { await showPage(); return '表示しました'; });

async function save() {
  await work(async () => {
    const { blob } = await call('csv', { cat: result.cat });
    const label = result.op === 'match' ? `突合結果${result.cat ? `_${CATEGORIES.find((c) => c.id === result.cat).label}` : ''}` : result.op === 'duplicates' ? '重複' : '集計';
    const url = URL.createObjectURL(blob);
    h('a', { href: url, download: `${label}.csv` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return `${num(shown())}行をCSVにしました`;
  });
}

// 比較用のビルド（DUCKDB=1）のときだけ、計算方式を選べる
for (const id of ['#engines', '#more-licenses']) $(id).hidden = !duckdb;
$('#engine').onchange = refresh;
$('#trim').onchange = drop;
$('#ops').onchange = refresh;
$('#run').onclick = run;
$('#stop').onclick = () => { drop(); endWorker(new Stopped()); };
$('#prev').onclick = () => { result.from -= PAGE; turn(); };
$('#next').onclick = () => { result.from += PAGE; turn(); };
$('#save').onclick = save;
$('#sample').onclick = async () => {
  for (const [name, file] of [['A', 'a-cp932.csv'], ['B', 'b-utf8.csv']]) {
    const res = await fetch(`samples/${file}`);
    if (!res.ok) { say('見本を読み込めませんでした', true); return; }
    slots[name].file = new File([await res.blob()], file);
    slots[name].options = {};
    await open(name);
  }
};
for (const n of ['A', 'B']) showSlot(n);
document.body.dataset.ready = 'true';
