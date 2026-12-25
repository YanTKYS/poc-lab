// 画面全体の状態と操作。データはメモリーの中だけに持ち、保存は利用者が押したときだけ行う。
import { layoutDiagram, PAPERS } from '../src/diagram.js';
import { buildDocx } from '../src/docx.js';
import { addCase, addImport, addLink, addRecord, addRevision, assignCase, caseOf, display, entryOf, FIELDS, hasContent, label, loadProject, lockedKeys, newProject, newRecord, optionsOf, removeLink, removeRecord, removeRevision, updateRecord } from '../src/model.js';
import { buildPptx } from '../src/pptx.js';
import { AXIS_NAME, basisLines, conditionText, defaultView, FILTER_KEYS, LANES, loadView, NONE, select } from '../src/query.js';
import { linkTexts, revisionText } from '../src/report.js';
import { bulk, SAMPLES } from '../src/samples.js';
import { toSvg } from '../src/svg.js';
import { formatClock, formatTime, now, NO_TIME } from '../src/time.js';
import { buildXlsx } from '../src/xlsx.js';
import { askRevision, caseDialog, historyDialog, laneDialog, outputDialog, settingsDialog } from './dialogs.js';
import { download, pack, safeName, toPng } from './files.js';
import { askMapping, askSource, readFile, readPaste } from './import-ui.js';
import { $, $$, confirmDialog, dataLists, esc, fieldInput, openDialog, options, readTime, timeInput } from './ui.js';
import { caseTables, recordTable } from './views.js';

const state = { p: newProject(), view: defaultView(), tab: 'list', current: null, picked: new Set(), undo: [], redo: [], dirty: false, zoom: 1, more: false, sel: null };
const title = () => state.p.info.title || '（題名なし）';

function message(text, error = false) {
  const m = $('#message');
  m.textContent = text;
  m.className = error ? 'error' : '';
}
const attempt = (fn) => { try { return fn(); } catch (e) { message(e.message, true); return undefined; } };

/** データの変更を確定する */
function commit(p, text = '', { pane = true } = {}) {
  if (p === state.p) return;
  state.undo.push(state.p);
  if (state.undo.length > 200) state.undo.shift();
  state.redo = [];
  state.p = p;
  state.dirty = true;
  if (text) message(text);
  render({ pane });
}
function travel(from, to, text) {
  if (!from.length) return;
  to.push(state.p);
  state.p = from.pop();
  state.dirty = true;
  message(text);
  render();
}
/** 別のデータに入れ替える */
function load(p, view, text) {
  Object.assign(state, { p, view, current: null, picked: new Set(), undo: [], redo: [], dirty: false });
  message(text);
  buildQuick();
  render();
}
const discardOk = async () => !state.dirty || await confirmDialog('保存していない変更があります。保存せずに進みますか？', '保存せずに進む');

// ---- 描画 ----
function render({ pane = true } = {}) {
  const { p, view } = state;
  if (state.current && !p.records.some((r) => r.id === state.current)) state.current = null;
  state.picked = new Set([...state.picked].filter((id) => p.records.some((r) => r.id === id)));
  state.sel = select(p, view);
  $('#lists').innerHTML = dataLists(p);
  $('#p-title').textContent = title();
  $('#undo').disabled = !state.undo.length;
  $('#redo').disabled = !state.redo.length;
  document.title = `${state.dirty ? '＊' : ''}${title()} - クロノロジー PoC`;
  for (const b of $$('[data-tab]')) b.setAttribute('aria-pressed', String(b.dataset.tab === state.tab));
  $('#axis').innerHTML = options(['occurred', 'received', 'recorded'].map((k) => [k, label(p, k)]), view.axis);
  $('#desc').value = view.desc ? '1' : '';
  $('#before').checked = view.before;
  $('#hide-cancelled').checked = view.hideCancelled;
  $('#zoom').textContent = `${Math.round(state.zoom * 100)}%`;
  renderFilter();
  renderQuickCases();
  renderCount();
  renderPicked();
  renderView();
  if (pane) renderPane();
}

function renderFilter() {
  const { p, view: { filter: f } } = state;
  const box = $('#filter');
  const active = document.activeElement?.id;
  const sel = (k) => {
    const list = k === 'caseId' ? p.cases.map((c) => [c.id, display(p, 'caseId', c.id)]) : k === 'verify' || k === 'importance' ? Object.entries(p.settings[k]) : optionsOf(p, k).map((v) => [v, v]);
    return `<label>${esc(label(p, k))} <select id="f-${k}">${options([['', 'すべて'], ...list, [NONE, k === 'caseId' ? '（未分類）' : '（未入力）']], f[k])}</select></label>`;
  };
  const on = conditionText(p, { ...state.view, hideCancelled: false }) !== 'なし（全件）';
  box.className = on ? 'chrome on' : 'chrome';
  box.innerHTML = `<label>検索 <input type="search" id="f-text" value="${esc(f.text)}" placeholder="件名・内容・IDなど" size="16"></label>
    <span>期間 <input type="date" id="f-from" value="${f.from}" aria-label="期間の始まり">〜<input type="date" id="f-to" value="${f.to}" aria-label="期間の終わり"></span>
    ${f.from || f.to ? `<label class="check"><input type="checkbox" id="f-undated"${f.undated ? ' checked' : ''}> 日付不明も含む</label>` : ''}
    ${FILTER_KEYS.map(sel).join('')}<button type="button" id="f-clear" class="small"${on ? '' : ' disabled'}>絞り込みを解除</button>`;
  const set = (k, v) => { f[k] = v; render({ pane: false }); };
  for (const k of ['from', 'to', ...FILTER_KEYS]) $(`#f-${k}`).onchange = (e) => set(k, e.target.value);
  $('#f-text').onchange = (e) => set('text', e.target.value.trim());
  $('#f-text').onkeydown = (e) => { if (e.key === 'Enter') set('text', e.target.value.trim()); };
  const u = $('#f-undated');
  if (u) u.onchange = () => set('undated', u.checked);
  $('#f-clear').onclick = () => { state.view.filter = defaultView().filter; render({ pane: false }); };
  if (active?.startsWith('f-')) $(`#${active}`)?.focus();
}
function renderCount() {
  const { p, view, sel } = state;
  const parts = [`<b>${sel.rows.length}件</b>を表示（全${sel.total}件${sel.excluded ? `、<b class="warn">除外${sel.excluded}件</b>` : ''}）`];
  if (sel.undated) parts.push(`日付不明のため除外 ${sel.undated}件`);
  if (sel.cancelled) parts.push(`取消のため除外 ${sel.cancelled}件`);
  if (sel.noTime) parts.push(`<span class="warn">${AXIS_NAME[view.axis]}の日付か時刻が不明 ${sel.noTime}件</span>`);
  const cond = conditionText(p, view);
  if (sel.excluded) parts.push(`条件：${esc(cond)}`);
  if (document.body.classList.contains('present')) parts.push(`${esc(label(p, view.axis))}の${view.desc ? '新しい' : '古い'}順`);
  $('#count').innerHTML = parts.join('　');
}
function renderPicked() {
  const box = $('#picked');
  box.hidden = !state.picked.size;
  if (box.hidden) return;
  box.innerHTML = `<strong>${state.picked.size}件を選択中</strong><label>事案 <select id="pk-case">${options([['', '（未分類にする）'], ...state.p.cases.map((c) => [c.id, display(state.p, 'caseId', c.id)])], state.p.cases[0]?.id ?? '')}</select></label><button type="button" id="pk-set">関連付ける</button><label>新しい事案 <input type="text" id="pk-name" maxlength="200" placeholder="名前"></label><button type="button" id="pk-new">作って関連付ける</button><button type="button" id="pk-clear">選択を解除</button>`;
  const done = (p, id) => { const n = state.picked.size; state.picked = new Set(); commit(p, id ? `${n}件を ${display(p, 'caseId', id)} に関連付けました` : `${n}件を未分類にしました`); };
  $('#pk-set').onclick = () => { const id = $('#pk-case').value; done(assignCase(state.p, state.picked, id), id); };
  $('#pk-new').onclick = () => attempt(() => { const r = addCase(state.p, { name: $('#pk-name').value }); done(assignCase(r.project, state.picked, r.id), r.id); });
  $('#pk-clear').onclick = () => { state.picked = new Set(); render({ pane: false }); };
}

const shownIds = (sel) => new Set(sel.rows.map((e) => e.id));
function renderView() {
  const { p, view, sel, tab } = state;
  const v = $('#view');
  const present = document.body.classList.contains('present');
  $('#order-label').hidden = false;
  $('#diagram-tools').hidden = tab !== 'diagram' || !p.records.length;
  v.style.setProperty('--fs', state.zoom);
  if (!p.records.length) {
    v.innerHTML = `<div class="empty"><h2>記録がありません</h2><ol><li>上の欄に入力して「追加」を押すか、「Excel・CSVを取り込む」で今ある記録を読み込みます。</li><li>「時系列一覧」「対応経過図」「事案別」を切り替えて確認します。図の入力は要りません。</li><li>「出力・印刷」で資料にし、「保存」で続きから使える作業ファイルを残します。</li></ol><p>右上の「見本」から、架空の大雨災害などの例を開けます。</p></div>`;
    return;
  }
  if (!sel.rows.length) { v.innerHTML = '<div class="empty"><p>条件に合う記録がありません。</p></div>'; return; }
  const o = { check: !present, picked: state.picked, current: state.current, withCase: true, shown: shownIds(sel) };
  if (tab === 'list') v.innerHTML = recordTable(p, view, sel.rows, o);
  else if (tab === 'cases') v.innerHTML = caseTables(p, view, sel.rows, o);
  else renderDiagram(v);
}
function renderDiagram(v) {
  const { p, view, sel } = state;
  const g = view.diagram;
  const width = Math.max(500, (v.clientWidth - 20) / state.zoom);
  const d = layoutDiagram(p, view, sel, { width });
  const [page] = d.pages;
  // 列の見出しは、図を動かしても見えるように重ねて置く
  const heads = page.objects.filter((o) => o.name === '基準' || o.name.startsWith('列見出し'));
  const cover = { w: Math.max(...heads.map((o) => o.x + o.w)), h: Math.max(...heads.map((o) => o.y + o.h)), objects: heads };
  v.innerHTML = `<div class="canvas" style="width:${page.w * state.zoom}px"><div class="stick" style="top:${-6 * state.zoom}px;left:${-6 * state.zoom}px" aria-hidden="true">${toSvg(cover, { scale: state.zoom, background: 'none' })}</div>${toSvg(page, { interactive: true, scale: state.zoom })}</div>`;
  if (state.current) for (const n of $$(`svg [data-id="${state.current}"]`, v)) n.classList.add('current');
  $('#diagram-tools').innerHTML = `<label>列 <select id="d-lane">${options(LANES.map((k) => [k, label(p, k)]), g.lane)}</select></label><button type="button" id="d-order" class="small">列の順番</button>
    <label>向き <select id="d-orient">${options([['v', '縦（上から下へ）'], ['h', '横（左から右へ）']], g.orient)}</select></label>
    <label>間隔 <select id="d-scale">${options([['even', '等間隔'], ['real', '実時間に比例']], g.scale)}</select></label>
    ${g.scale === 'real' ? `<label>1時間の長さ <select id="d-pxPerHour">${options([['40', '短い'], ['80', '標準'], ['160', '長い'], ['320', 'とても長い']], String(g.pxPerHour))}</select></label><span class="hint">3時間を超える空白は縮め、その長さを書きます。</span>` : ''}
    <label>札の文 <select id="d-text">${options([['full', '全文'], ['80', '先頭80字'], ['40', '先頭40字'], ['title', '件名だけ']], g.text)}</select></label>
    ${d.cut.length ? `<span class="warn">本文を省略した札 ${d.cut.length}件（札を押すと全文が見られます）</span><label class="check"><input type="checkbox" id="d-appendix"${g.appendix ? ' checked' : ''}> 出力の最後に全文を付ける</label>` : ''}
    <label>出力の文字 <select id="d-size">${options([['9', '小'], ['11', '標準'], ['13', '大'], ['15', '特大']], String(g.size))}</select></label>
    <label class="check"><input type="checkbox" id="d-links"${g.links ? ' checked' : ''}> 関連の線</label>`;
  const set = (k, val) => { g[k] = val; state.dirty = true; renderView(); $(`#d-${k}`)?.focus(); };
  for (const k of ['lane', 'orient', 'scale', 'text']) $(`#d-${k}`).onchange = (e) => { if (k === 'lane') g.order = []; set(k, e.target.value); };
  for (const k of ['pxPerHour', 'size']) { const n = $(`#d-${k}`); if (n) n.onchange = () => set(k, Number(n.value)); }
  for (const k of ['links', 'appendix']) { const n = $(`#d-${k}`); if (n) n.onchange = () => set(k, n.checked); }
  $('#d-order').onclick = async () => { const names = await laneDialog(p, view, sel); if (names) set('order', names); };
}

// ---- 右の欄（選んだ記録） ----
function renderPane() {
  const { p, current } = state;
  const box = $('#pane');
  box.hidden = !current;
  if (!current) return;
  const e = entryOf(p, current);
  const locked = lockedKeys(p, current);
  const shown = FIELDS.filter((f) => !p.settings.hidden.includes(f.key) || (typeof e.base[f.key] === 'string' && e.base[f.key]));
  const links = p.links.filter((l) => l.from === current || l.to === current);
  const texts = linkTexts(p, current);
  const imp = e.base.src && p.imports.find((m) => m.id === e.base.src.imp);
  box.innerHTML = `<div class="head"><h2>${current}${e.cancelled ? '（取消済み）' : ''}</h2><button type="button" id="p-close" class="small">閉じる</button></div>
    <p class="hint">入力ミスは、下の欄を直すとすぐに反映します。続報や誤報で事実が変わったときは、元の内容が残る「訂正」「取消」を使います。</p>
    <div class="row"><button type="button" id="p-correct"${e.cancelled ? ' disabled' : ''}>訂正を記録</button><button type="button" id="p-cancel"${e.cancelled ? ' disabled' : ''}>取消を記録</button></div>
    ${e.revs.length ? `<section><h3 style="margin-top:0">訂正・取消</h3><ul>${e.revs.map((v, i) => `<li>${esc(revisionText(p, v))}${i === e.revs.length - 1 ? ` <button type="button" class="small" data-unrev="${v.id}">間違えて付けたので外す</button>` : ''}</li>`).join('')}</ul></section>` : ''}
    ${locked.size ? `<p class="hint">灰色の欄は訂正済みです。もう一度直すときは「訂正を記録」を使います。</p>` : ''}
    <div id="p-fields">${shown.map((f) => fieldInput(p, f.key, e.rec[f.key], { disabled: locked.has(f.key), prefix: 'p' })).join('')}</div>
    <section><h3 style="margin-top:0">関連する記録</h3><p class="hint">ここで指定したものだけを図の線でつなぎます。</p><ul>${links.map((l, i) => `<li>${esc(texts[i])} <button type="button" class="small" data-go="${l.from === current ? l.to : l.from}">開く</button> <button type="button" class="small" data-unlink="${l.id}">外す</button></li>`).join('')}</ul>
      <div class="row"><select id="p-link" aria-label="この記録からつなぐ先">${options([['', 'この記録からつなぐ先を選ぶ'], ...state.sel.rows.filter((x) => x.id !== current).map((x) => [x.id, `${x.id} ${formatTime(x.rec.occurred, { year: false })} ${(x.rec.title || x.rec.body).slice(0, 24)}`])], '')}</select><input type="text" id="p-link-text" placeholder="説明（任意）" maxlength="200" aria-label="関連の説明"><button type="button" id="p-link-add">つなぐ</button></div></section>
    <section>${imp ? `<p class="hint">取り込み元：${esc(imp.file)}${imp.sheet ? `／${esc(imp.sheet)}` : ''} ${e.base.src.row}行目${e.base.src.no ? `（元の番号 ${esc(e.base.src.no)}）` : ''}</p>` : ''}<div class="row"><button type="button" id="p-delete" class="danger"${e.revs.length ? ' disabled' : ''}>この記録を削除</button></div>${e.revs.length ? '<p class="hint">訂正・取消のある記録は削除できません。</p>' : ''}</section>`;
  const save = (key, value, note = '') => {
    commit(updateRecord(state.p, current, { [key]: value }), `${current} の${label(state.p, key)}を直しました${note ? `。${note}` : ''}`, { pane: false });
  };
  for (const n of $$('#p-fields [data-k]', box)) n.onchange = () => save(n.dataset.k, n.value.trim());
  for (const t of $$('#p-fields [data-time]', box)) {
    const key = t.dataset.time;
    const apply = () => {
      const { value, note } = readTime(box, key, entryOf(state.p, current).rec[key]);
      save(key, value, note);
      $('[data-part="d"]', t).value = value.d;
      $('[data-part="t"]', t).value = value.t ? formatClock(value) : value.x;
    };
    for (const i of $$('input', t)) i.onchange = apply;
    const b = $('[data-now]', t);
    if (b) b.onclick = () => { const v = now(); $('[data-part="d"]', t).value = v.d; $('[data-part="t"]', t).value = formatClock(v); apply(); };
  }
  $('#p-close').onclick = () => { choose(null); };
  for (const [id, type] of [['#p-correct', 'correct'], ['#p-cancel', 'cancel']]) {
    $(id).onclick = async () => {
      const r = await askRevision(state.p, entryOf(state.p, current), type);
      if (r) attempt(() => { const q = addRevision(state.p, current, r); commit(q.project, `${current} の${type === 'cancel' ? '取消' : '訂正'}（${q.id}）を記録しました`); });
    };
  }
  for (const b of $$('[data-unrev]', box)) b.onclick = async () => { if (await confirmDialog(`${b.dataset.unrev} を外して、訂正・取消の前に戻しますか？\n業務上の再訂正は、外さずに「訂正を記録」を使ってください。`, '外す')) attempt(() => commit(removeRevision(state.p, b.dataset.unrev), `${b.dataset.unrev} を外しました`)); };
  for (const b of $$('[data-go]', box)) b.onclick = () => choose(b.dataset.go, true);
  for (const b of $$('[data-unlink]', box)) b.onclick = () => commit(removeLink(state.p, b.dataset.unlink), '関連を外しました');
  $('#p-link-add').onclick = () => { const to = $('#p-link').value; if (to) attempt(() => commit(addLink(state.p, current, to, $('#p-link-text').value.trim()), `${current} から ${to} へつなぎました`)); else message('つなぐ先の記録を選んでください', true); };
  $('#p-delete').onclick = async () => {
    const n = state.p.links.filter((l) => l.from === current || l.to === current).length;
    if (await confirmDialog(`${current}「${e.rec.title || e.rec.body.slice(0, 30)}」を削除しますか？${n ? `\nこの記録の関連${n}件も外れます。` : ''}\n誤報だったときは、削除せずに「取消を記録」を使ってください。`, '削除する')) attempt(() => commit(removeRecord(state.p, current), `${current} を削除しました（「元に戻す」で戻せます）`));
  };
}
function choose(id, scroll = false) {
  if (document.body.classList.contains('present') && id) { showFull(id); return; }
  const changed = state.current !== id;
  state.current = id;
  for (const n of $$('#view .current')) n.classList.remove('current');
  if (id) for (const n of $$(`#view [data-id="${id}"]`)) n.classList.add('current');
  if (changed) { const w = $('#view').clientWidth; renderPane(); if (state.tab === 'diagram' && $('#view').clientWidth !== w) { const v = $('#view'); const [x, y] = [v.scrollLeft, v.scrollTop]; renderDiagram(v); v.scrollTo(x, y); } $('#pane').scrollTop = 0; }
  if (scroll) $(`#view [data-id="${id}"]`)?.scrollIntoView({ block: 'center' });
}
/** 大画面表示のときに全文を見せる */
function showFull(id) {
  const e = entryOf(state.p, id);
  const view = { ...state.view, before: true };
  openDialog(`<div style="--fs:${Math.max(1, state.zoom)}">${recordTable(state.p, view, [e], { check: false, picked: new Set(), withCase: true, shown: shownIds(state.sel) })}</div><div class="actions"><button type="button" class="main" data-close>閉じる</button></div>`, { wide: true });
}

// ---- 追加の欄 ----
const QUICK = ['source', 'dept', 'caseId', 'verify'];
function buildQuick() {
  const { p } = state;
  const hidden = (k) => p.settings.hidden.includes(k);
  const r = newRecord();
  const rest = FIELDS.map((f) => f.key).filter((k) => !['occurred', 'recorded', 'title', 'body', ...QUICK].includes(k) && !hidden(k));
  $('#quick').innerHTML = `<div class="line">${timeInput('occurred', { ...NO_TIME }, label(p, 'occurred'))}
    ${hidden('title') ? '' : fieldInput(p, 'title', '', { cls: 'grow', prefix: 'q' })}${fieldInput(p, 'body', '', { cls: 'wide', prefix: 'q' })}
    ${QUICK.filter((k) => !hidden(k)).map((k) => fieldInput(p, k, k === 'caseId' ? '' : r[k], { prefix: 'q' })).join('')}
    <button type="submit" class="main">追加</button><button type="button" id="q-more" aria-expanded="${state.more}">${state.more ? '少なく' : 'ほかの項目'}</button></div>
    <div class="line" id="q-rest"${state.more ? '' : ' hidden'}>${rest.map((k) => fieldInput(p, k, r[k], { cls: 'grow', prefix: 'q' })).join('')}</div>
    <p class="hint" id="q-hint"${state.more || !p.records.length ? '' : ' hidden'}>分からない欄は空けたままで追加できます。時刻は「1520」「15:20頃」でも入ります。記録日時には、追加した時刻が入ります。Ctrl+Enterでも追加できます。</p>`;
  for (const b of $$('#quick [data-now]')) b.onclick = () => { const v = now(); const t = b.closest('[data-time]'); $('[data-part="d"]', t).value = v.d; $('[data-part="t"]', t).value = formatClock(v); };
  $('#q-more').onclick = () => { state.more = !state.more; $('#q-rest').hidden = !state.more; $('#q-hint').hidden = !state.more; $('#q-more').textContent = state.more ? '少なく' : 'ほかの項目'; $('#q-more').setAttribute('aria-expanded', String(state.more)); };
}
function renderQuickCases() {
  const n = $('#quick [data-k="caseId"]');
  if (n) n.innerHTML = options([['', '（未分類）'], ...state.p.cases.map((c) => [c.id, display(state.p, 'caseId', c.id)])], caseOf(state.p, n.value) ? n.value : '');
}
$('#quick').onsubmit = (ev) => {
  ev.preventDefault();
  const form = $('#quick');
  const values = {};
  const notes = [];
  for (const n of $$('[data-k]', form)) values[n.dataset.k] = n.value.trim();
  for (const t of $$('[data-time]', form)) { const { value, note } = readTime(form, t.dataset.time); values[t.dataset.time] = value; if (note) notes.push(note); }
  if (!hasContent(newRecord({ ...values, dept: '' }))) { message('件名か内容などを入れてください', true); $('[data-k="body"]', form).focus(); return; }
  const r = addRecord(state.p, { ...values, recorded: now() });
  // 続けて入れやすいよう、日付・担当部署・事案は残す
  for (const n of $$('[data-k]', form)) if (!['dept', 'caseId'].includes(n.dataset.k)) n.value = '';
  for (const n of $$('[data-part="t"]', form)) n.value = '';
  commit(r.project, `${r.id} を追加しました${notes.length ? `。${notes.join('。')}` : ''}${select(r.project, state.view).rows.some((e) => e.id === r.id) ? '' : '（今の絞り込みでは表示されません）'}`, { pane: false });
  $(`#view [data-id="${r.id}"]`)?.scrollIntoView({ block: 'center' });
  $('[data-time="occurred"] [data-part="t"]', form).focus();
};
$('#quick').onkeydown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); $('#quick').requestSubmit(); } };

// ---- 表の操作 ----
$('#view').onclick = (e) => {
  const c = e.target.closest('[data-case]');
  if (c) { caseDialog(() => state.p, (p) => commit(p), c.dataset.case); return; }
  if (e.target.id === 'pick-all') { state.picked = new Set(e.target.checked ? state.sel.rows.map((x) => x.id) : []); const all = e.target.checked; for (const n of $$('#view [data-pick]')) n.checked = all; renderPicked(); return; }
  const k = e.target.closest('[data-pick]');
  if (k) { if (k.checked) state.picked.add(k.dataset.pick); else state.picked.delete(k.dataset.pick); renderPicked(); return; }
  if (e.target.closest('.c-check') || String(getSelection()).length) return;
  const n = e.target.closest('[data-id]');
  if (n) choose(n.dataset.id);
};
$('#view').onkeydown = (e) => { const n = e.target.closest('svg [data-id]'); if (n && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); choose(n.dataset.id); } };

// ---- 上のボタン ----
for (const b of $$('[data-tab]')) b.onclick = () => { state.tab = b.dataset.tab; render({ pane: false }); $('#view').scrollTo(0, 0); };
const viewSet = (k, v) => { state.view[k] = v; render({ pane: false }); };
$('#axis').onchange = (e) => viewSet('axis', e.target.value);
$('#desc').onchange = (e) => viewSet('desc', Boolean(e.target.value));
$('#before').onchange = (e) => viewSet('before', e.target.checked);
$('#hide-cancelled').onchange = (e) => viewSet('hideCancelled', e.target.checked);
const ZOOMS = [0.5, 0.65, 0.8, 1, 1.25, 1.5, 1.8, 2.2, 2.6];
const zoom = (step) => { const i = ZOOMS.indexOf(state.zoom) + step; if (ZOOMS[i]) { state.zoom = ZOOMS[i]; render({ pane: false }); } };
$('#smaller').onclick = () => zoom(-1);
$('#larger').onclick = () => zoom(1);

$('#undo').onclick = () => travel(state.undo, state.redo, '元に戻しました');
$('#redo').onclick = () => travel(state.redo, state.undo, 'やり直しました');
$('#new').onclick = async () => { if (await discardOk()) load(newProject(), defaultView(), '新しく始めました'); };
$('#cases').onclick = () => caseDialog(() => state.p, (p) => commit(p));
$('#settings').onclick = async () => { const p = await settingsDialog(state.p); if (p) { commit(p, '設定を反映しました'); buildQuick(); renderQuickCases(); } };
$('#history').onclick = () => historyDialog(state.p);

function save() {
  download(JSON.stringify({ ...state.p, view: state.view }, null, 1), `${safeName(title())}.json`, 'application/json');
  state.dirty = false;
  message('作業ファイルを保存しました。ファイルには記録・訂正の履歴がすべて入っています。取扱いに注意してください。');
  document.title = `${title()} - クロノロジー PoC`;
}
$('#save').onclick = save;
$('#open').onclick = async () => { if (await discardOk()) $('#file-open').click(); };
$('#file-open').onchange = async (e) => {
  const [file] = e.target.files;
  e.target.value = '';
  if (!file) return;
  try {
    if (file.size > 200_000_000) throw new Error('ファイルが大きすぎます');
    let src;
    try { src = JSON.parse(await file.text()); } catch { throw new Error('作業ファイル（JSON）として読めませんでした'); }
    const r = loadProject(src);
    load(r.project, loadView(src.view), [`${file.name} を開きました（${r.project.records.length}件）`, ...r.warnings.slice(0, 5)].join('\n'));
  } catch (err) { message(`開けませんでした：${err.message}`, true); }
};
$('#import').onclick = async () => {
  const s = await askSource();
  if (s?.pick) $('#file-import').click();
  else if (s) importFrom(() => readPaste(s.text));
};
$('#file-import').onchange = (e) => { const [file] = e.target.files; e.target.value = ''; if (file) importFrom(() => readFile(file)); };
async function importFrom(read) {
  try {
    const src = await read();
    if (!src.sheets.some((s) => s.rows.length)) throw new Error('表が見つかりません');
    const r = await askMapping(src, state.p);
    if (!r) return;
    const q = addImport(state.p, r);
    commit(q.project, `${r.rows.length}件を取り込みました（${q.ids[0]}〜${q.ids.at(-1)}）。除外${r.excluded.length}行${r.notes ? `、確認が必要な行${r.notes}件` : ''}。内訳は「履歴」で確認できます。やめるときは「元に戻す」を押します。`);
  } catch (err) { message(`取り込めませんでした：${err.message}`, true); }
}
$('#sample').innerHTML += [...SAMPLES.map((s) => [s.key, s.name]), ['100', '動作確認用 100件'], ['1000', '動作確認用 1,000件']].map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('');
$('#sample').onchange = async (e) => {
  const key = e.target.value;
  e.target.value = '';
  if (!key || !(await discardOk())) return;
  const s = SAMPLES.find((x) => x.key === key);
  load(s ? s.make() : bulk(Number(key)), defaultView(), '架空の見本を開きました');
};

// ---- 大画面 ----
async function present(on) {
  document.body.classList.toggle('present', on);
  $('#present-end').hidden = !on;
  if (on) { message(''); state.zoom = Math.max(state.zoom, 1.5); try { await document.documentElement.requestFullscreen(); } catch { /* 全画面にできなくても表示は切り替える */ } } else { state.zoom = 1; if (document.fullscreenElement) await document.exitFullscreen(); }
  render();
  // 図は、できるだけ横にはみ出さない大きさから始める
  const v = $('#view');
  while (on && state.tab === 'diagram' && state.zoom > 1 && v.scrollWidth > v.clientWidth + 1 && state.view.diagram.orient === 'v') zoom(-1);
}
$('#present').onclick = () => present(true);
$('#present-end').onclick = () => present(false);
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('present')) present(false); else if (state.tab === 'diagram') renderView(); });
let resizing;
window.addEventListener('resize', () => { clearTimeout(resizing); resizing = setTimeout(() => { if (state.tab === 'diagram') renderView(); }, 150); });

// ---- 出力 ----
const MIME = { xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' };
$('#output').onclick = async () => {
  if (!state.p.records.length) { message('出力する記録がありません', true); return; }
  const { p, view } = state;
  const at = now();
  const sel = select(p, view);
  const lines = basisLines(p, view, sel, at);
  const diagram = (paper) => layoutDiagram(p, view, sel, { page: paper, title: title(), lines });
  const pages = {};
  const plan = (paper) => { pages[paper] ??= diagram(paper); return { pages: pages[paper].pages.length, cut: pages[paper].cut.length, appendix: view.diagram.appendix }; };
  const r = await outputDialog(view, lines, plan);
  if (!r) return;
  view.paper = r.paper;
  message('出力しています…');
  document.body.setAttribute('aria-busy', 'true');
  await new Promise((f) => { setTimeout(f, 20); });
  try { await output(r, { at, sel, lines, pages: pages[r.paper] ?? diagram(r.paper) }); } catch (err) { message(`出力できませんでした：${err.message}`, true); } finally { document.body.removeAttribute('aria-busy'); }
};
async function output({ kind, paper }, { at, sel, lines, pages: d }) {
  const { p, view } = state;
  const name = `${safeName(title())}_${at.d.replaceAll('-', '')}`;
  const opt = { title: title(), at };
  const done = (what, extra = '') => message(`${what}を出力しました${extra}`);
  if (kind === 'xlsx') {
    const x = buildXlsx(p, view, sel, opt);
    download(pack(x.files), `${name}_一覧.xlsx`, MIME.xlsx);
    done('Excel', x.warnings.length ? `\n${x.warnings.slice(0, 3).join('\n')}${x.warnings.length > 3 ? `\nほか${x.warnings.length - 3}件` : ''}` : '');
  } else if (kind === 'handover' || kind === 'review') {
    download(pack(buildDocx(p, view, sel, { ...opt, kind })), `${name}_${kind === 'review' ? '事後検証資料' : '引継ぎ資料'}.docx`, MIME.docx);
    done('Word');
  } else if (kind === 'pptx') {
    download(pack(buildPptx(d.pages, title())), `${name}_対応経過図.pptx`, MIME.pptx);
    done('PowerPoint', `（${d.pages.length}枚）`);
  } else if (kind === 'png' || kind === 'svg') {
    const files = {};
    for (const [i, g] of d.pages.entries()) {
      const svg = toSvg(g);
      files[`${name}_対応経過図_${String(i + 1).padStart(3, '0')}.${kind}`] = kind === 'svg' ? svg : await toPng(svg, g.w, g.h);
      if (i % 5 === 4) message(`画像を作っています… ${i + 1}／${d.pages.length}ページ`);
    }
    const [[file, data], ...more] = Object.entries(files);
    if (more.length) download(pack(files), `${name}_対応経過図_${kind}.zip`, 'application/zip'); else download(data, file, kind === 'svg' ? 'image/svg+xml' : 'image/png');
    done(kind.toUpperCase(), `（${d.pages.length}ページ${more.length ? '、ZIPにまとめています' : ''}）`);
  } else {
    const [size, orient] = paper.split('-');
    const isDiagram = kind === 'print-diagram';
    const [w, h] = PAPERS[paper];
    const o = { check: false, picked: new Set(), withCase: true, shown: shownIds(sel) };
    const body = isDiagram ? d.pages.map((g) => toSvg(g)).join('') : `<h1>${esc(title())}　${kind === 'print-cases' ? '事案別の経過' : '時系列一覧'}</h1><div class="basis">${lines.map((t) => `<p>${esc(t)}</p>`).join('')}</div>${kind === 'print-cases' ? caseTables(p, view, sel.rows, o) : recordTable(p, view, sel.rows, o)}`;
    const page = isDiagram ? 'margin:0' : `margin:12mm 10mm 14mm;@bottom-center{content:counter(page) " / " counter(pages);font-size:9px}`;
    // 端数で白紙のページが増えないよう、図の高さを紙よりわずかに小さくする
    $('#print').innerHTML = `<style>@page{size:${size} ${orient};${page}}#print svg{width:${w}px;height:${h - 2}px}</style>${body}`;
    message('印刷の画面を開きました。PDFにするときは、送信先で「PDFに保存」を選びます。');
    window.print();
  }
}

// ---- 全体のキー操作 ----
document.addEventListener('keydown', (e) => {
  if ($('#dialog').open) return;
  const ctrl = e.ctrlKey || e.metaKey;
  const typing = e.target.closest?.('input:not([type="checkbox"]), textarea, select');
  const k = e.key.toLowerCase();
  if (ctrl && k === 's') { e.preventDefault(); document.activeElement?.blur(); save(); } else if (ctrl && !typing && k === 'z' && !e.shiftKey) { e.preventDefault(); $('#undo').click(); } else if (ctrl && !typing && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); $('#redo').click(); } else if (e.key === 'Escape' && document.body.classList.contains('present')) present(false);
});
window.addEventListener('beforeunload', (e) => { if (state.dirty) e.preventDefault(); });

buildQuick();
render();
document.body.dataset.ready = 'true';
