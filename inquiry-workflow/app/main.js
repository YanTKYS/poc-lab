// 画面の切り替えと操作の受け付け。
import { describeCandidates, readLayout, refOf } from '../lib/xlsx-layout.js';
import { inspect, patch } from '../lib/xlsx-patch.js';
import { verifyWriteBack } from '../lib/xlsx-verify.js';
import * as M from './model.js';
import { S, zip, load, save, reset, bytesToB64, sourceBytes, layout, answerUrl } from './store.js';
import { esc, gridHtml, dialogHtml, savedText, deptBadge } from './ui.js';
import { coordinatorHtml, selPanelHtml, selectedKeys, addSelectedAsInput, returnBarHtml } from './views-coordinator.js';
import { answerHtml, precheckHtml, printAnswersHtml, groupsFor, tableErrorsHtml, pasteResultHtml, pasteHead } from './views-answer.js';
import { applySampleAssignment, applySampleSubmissions } from './sample.js';

const SAMPLE = { file: 'fixtures/genpyo.xlsx', title: '地域デジタル化取組状況調査（架空）' };
const MAX_BYTES = 3 * 1024 * 1024;
const app = document.getElementById('app');
const dlg = document.getElementById('dlg');
const role = () => (S.ui.role === 'answer' ? '回答' : 'とりまとめ');

function log(action) {
  if (S.state.inquiry) M.logAction(S.state, role(), action);
}
/** 保存して、その成否を画面に出す（失敗を「保存済み」と見せない）。 */
function persist() {
  const ok = save();
  showSaveState();
  return ok;
}
function showSaveState() {
  const banner = document.getElementById('save-alert');
  banner.hidden = !S.ui.saveError;
  const s = document.getElementById('saved-at');
  if (s) {
    s.textContent = savedText();
    s.classList.toggle('err', S.ui.saveError);
  }
}

// 範囲貼り付けの取り消しは、直前の貼り付け1回だけ。ほかの操作（入力・提出・担当変更など）で無効にする
const PASTE_ACTIONS = ['表に貼り付け', '貼り付けを取り消す'];
function invalidatePaste() {
  if (!S.ui.pasteUndo) return;
  S.ui.pasteUndo = null;
  if (S.ui.pasteResult?.status === 'undoable') S.ui.pasteResult.status = 'stale';
  refreshPasteResults();
}
function refreshPasteResults() {
  app.querySelectorAll('.paste-result').forEach((box) => { box.innerHTML = pasteResultHtml(box.dataset.sheet); });
}
/** 数値回答表の「入力に誤りのある欄」の一覧を、いまの回答から作り直す（手入力・貼り付け・修正のどれでも同じ判定）。 */
function refreshTableErrors() {
  app.querySelectorAll('.tbl-errors').forEach((box) => {
    const keys = [...box.parentElement.querySelectorAll('table.tbl-in input[data-key]')].map((i) => i.dataset.key);
    box.innerHTML = tableErrorsHtml(S.state, S.ui.dept, keys);
  });
}

function commit(action) {
  if (action && !PASTE_ACTIONS.some((p) => action.startsWith(p))) invalidatePaste();
  if (action) log(action);
  // 状態が変わったら、前に出力したファイルは古くなるので表示から外す
  if (!action?.startsWith('確認用Excelを出力') && S.ui.output) {
    if (S.ui.output.url) URL.revokeObjectURL(S.ui.output.url);
    S.ui.output = null;
  }
  const saved = persist();
  render();
  return saved;
}

// ---- 描画 ----------------------------------------------------------------
function render() {
  // 課・画面の切替で、貼り付けの結果と取り消しは無効にする
  if (S.ui.pasteResult && (S.ui.role !== 'answer' || S.ui.pasteResult.dept !== S.ui.dept)) Object.assign(S.ui, { pasteResult: null, pasteUndo: null });
  const keepScroll = window.scrollY;
  document.querySelectorAll('[data-role]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.role === S.ui.role)));
  document.body.dataset.view = S.ui.role;
  app.innerHTML = S.ui.role === 'answer' ? answerHtml() : coordinatorHtml();
  renderReturnBar();
  const n = S.state.log.length;
  document.getElementById('log-count').textContent = n ? `（${n}件）` : '';
  if (S.ui.role === 'coordinator' && S.ui.tab === 'assign' && S.state.inquiry) markSelection();
  showSaveState();
  window.scrollTo(0, keepScroll);
  if (S.ui.focusKey) {
    const el = app.querySelector(`[data-key="${CSS.escape(S.ui.focusKey)}"]`);
    S.ui.focusKey = null;
    if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); }
  }
}

// ---- 出力前確認からの移動と戻り ---------------------------------------------------
// 画面操作用の一時的な状態（保存しない）。returnTo＝移動元の一覧と項目、backFrom＝戻った直後に結果を示す項目。
function renderReturnBar() {
  const bar = document.getElementById('return-bar');
  const html = returnBarHtml();
  bar.innerHTML = html;
  bar.hidden = !html;
  // 固定ヘッダーの高さが変わるので、追従する要素（割当てのパネル・回答画面の操作列）の位置をそろえる
  document.documentElement.style.setProperty('--top-h', `${document.querySelector('.top').offsetHeight}px`);
}
/** 移動先の要素を見つけやすくする：画面の中央へスクロールし、強調して、フォーカスを移す（操作は実行しない）。 */
function showTarget(target, focusEl = target) {
  if (!target) return;
  app.querySelectorAll('.nav-target').forEach((x) => x.classList.remove('nav-target'));
  target.classList.add('nav-target');
  target.scrollIntoView({ block: 'center' });
  if (!focusEl.matches('button, input, select, textarea, a[href], [tabindex]')) focusEl.setAttribute('tabindex', '-1');
  focusEl.focus({ preventScroll: true });
}
function gotoItem(it) {
  Object.assign(S.ui, { role: 'coordinator', tab: 'assign', sheet: it.sheet, lastChange: null,
    sel: { sheet: it.sheet, c1: it.col, r1: it.row, c2: it.col, r2: it.row } });
  render();
  app.querySelector(`#assign-grid td[data-ref="${CSS.escape(it.cell)}"]`)?.scrollIntoView({ block: 'center', inline: 'center' });
  document.querySelector('#sel-panel')?.scrollIntoView({ block: 'nearest' });
}
function fixGoto(el) {
  const it = S.state.items[el.dataset.key];
  if (!it) return;
  const to = el.dataset.to;
  S.ui.returnTo = { key: it.key, list: el.dataset.list, label: `${it.sheet} ${it.cell} ${it.label}` };
  S.ui.backFrom = null;
  if (to === 'assign') {
    gotoItem(it);
    document.querySelector('#sel-panel h2')?.setAttribute('tabindex', '-1');
    document.querySelector('#sel-panel h2')?.focus({ preventScroll: true });
    return;
  }
  Object.assign(S.ui, { role: 'coordinator', lastChange: null, tab: to === 'request' ? 'request' : 'progress' });
  render();
  if (to === 'request') return showTarget(app.querySelector('[data-act=open]') ?? app.querySelector('h2'));
  if (to === 'progress') return showTarget(app.querySelector(`[data-dept-row="${CSS.escape(el.dataset.dept)}"]`));
  // 回答の確認：絞り込みで対象行が隠れていたら「すべて」にする
  const rowOf = () => app.querySelector(`[data-item-row="${CSS.escape(it.key)}"]`);
  if (!rowOf()) { S.ui.filter = 'all'; render(); }
  const row = rowOf();
  showTarget(row, to === 'final' ? row?.querySelector('[data-final]') ?? row : row);
}
function backToOutput() {
  const back = S.ui.returnTo;
  Object.assign(S.ui, { role: 'coordinator', tab: 'output', returnTo: null, backFrom: back, lastChange: null });
  history.replaceState(null, '', location.pathname + location.search); // 回答部署の画面（#answer）から戻るときも、とりまとめ部署の画面にする
  render(); // 出力計画は描画のたびに最新の状態から作り直す
  if (!back) return;
  // 元の一覧の該当行へ。解消して消えたときは同じ一覧（なければ件数）を示す
  const list = back.list === 'cautions' ? 'plan-cautions-list' : 'plan-pending-list';
  const row = app.querySelector(`[data-testid="${list}"] [data-plan-key="${CSS.escape(back.key)}"]`);
  const note = app.querySelector('[data-testid=back-note]');
  if (row) return showTarget(row);
  note?.scrollIntoView({ block: 'center' });
  const head = document.getElementById(list);
  if (head) head.focus({ preventScroll: true });
  else if (note) { note.setAttribute('tabindex', '-1'); note.focus({ preventScroll: true }); }
}

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2500);
}

function openDialog(title, body, foot) {
  dlg.innerHTML = dialogHtml(title, body, foot);
  if (!dlg.open) dlg.showModal();
  dlg.querySelector('textarea, input:not([type=hidden]), select, .primary')?.focus();
}
const closeDialog = () => dlg.open && dlg.close();

// ---- 原票の登録 ------------------------------------------------------------
function register(bytes, name, title) {
  const ins = inspect(bytes, zip);
  const bad = [...ins.unsupported, ...ins.sheets.filter((s) => !s.supported).map((s) => `シート「${s.name}」：${s.reason}`)];
  if (!ins.ok || ins.sheets.every((s) => !s.supported)) {
    S.ui.registerError = bad.length ? bad : ['ワークシートが見つかりません'];
    return render();
  }
  const L = readLayout(zip.unzip(bytes));
  if (!L.sheets.length) {
    S.ui.registerError = [`表示されているシートがありません（すべて非表示：${L.hiddenSheets.map((h) => h.name).join('、')}）。非表示のシートは回答・割当ての対象にしないため、登録できません`];
    return render();
  }
  M.registerSource(S.state, { title, sourceName: name, sourceB64: bytesToB64(bytes), descriptions: describeCandidates(L) });
  S.layout = L;
  Object.assign(S.ui, { registerError: null, tab: 'assign', sheet: null, sel: null, output: null, lastChange: null, pasteResult: null, pasteUndo: null, returnTo: null, backFrom: null });
  if (bad.length) toast(`扱えないシートがあります：${bad.join('、')}`);
  commit(`原票を登録（入力セル候補 ${Object.keys(S.state.items).length}、非表示シート ${L.hiddenSheets.length}）`);
}

async function loadSample() {
  const res = await fetch(SAMPLE.file);
  register(new Uint8Array(await res.arrayBuffer()), 'genpyo.xlsx', SAMPLE.title);
}

async function loadAnswersJson() {
  return (await fetch('fixtures/answers.json')).json();
}

// ---- 割当て画面の範囲選択 ---------------------------------------------------
let drag = null;
function setSel(c1, r1, c2, r2) {
  const sheet = layout().byName[S.ui.sheet];
  S.ui.sel = { sheet: sheet.name, c1: Math.min(c1, c2), r1: Math.min(r1, r2), c2: Math.max(c1, c2), r2: Math.max(r1, r2) };
  markSelection();
  document.getElementById('sel-panel').innerHTML = selPanelHtml();
}
function markSelection() {
  const sel = S.ui.sel;
  app.querySelectorAll('#assign-grid td').forEach((td) => {
    const c = +td.dataset.c;
    const r = +td.dataset.r;
    const c2 = +(td.dataset.c2 ?? c);
    const r2 = +(td.dataset.r2 ?? r);
    const on = sel && sel.sheet === S.ui.sheet && c <= sel.c2 && c2 >= sel.c1 && r <= sel.r2 && r2 >= sel.r1;
    td.classList.toggle('sel', !!on);
  });
}
function cellOf(target) {
  const td = target.closest?.('#assign-grid td');
  return td ? { c: +td.dataset.c, r: +td.dataset.r, c2: +(td.dataset.c2 ?? td.dataset.c), r2: +(td.dataset.r2 ?? td.dataset.r) } : null;
}

app.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  const sheet = S.state.inquiry && S.ui.tab === 'assign' ? layout().byName[S.ui.sheet] : null;
  if (!sheet) return;
  const th = e.target.closest('#assign-grid th');
  if (th) {
    if (th.dataset.rowhead) setSel(1, +th.dataset.rowhead, sheet.maxCol, +th.dataset.rowhead);
    else if (th.dataset.colhead) setSel(+th.dataset.colhead, 1, +th.dataset.colhead, sheet.maxRow);
    else if (th.dataset.all) setSel(1, 1, sheet.maxCol, sheet.maxRow);
    return;
  }
  const p = cellOf(e.target);
  if (!p) return;
  e.preventDefault();
  if (e.shiftKey && S.ui.sel && S.ui.sel.sheet === S.ui.sheet) {
    const a = drag?.anchor ?? { c: S.ui.sel.c1, r: S.ui.sel.r1 };
    setSel(a.c, a.r, p.c2, p.r2);
    return;
  }
  drag = { anchor: { c: p.c, r: p.r }, active: true };
  setSel(p.c, p.r, p.c2, p.r2);
});
app.addEventListener('mouseover', (e) => {
  if (!drag?.active) return;
  const p = cellOf(e.target);
  if (p) setSel(Math.min(drag.anchor.c, p.c), Math.min(drag.anchor.r, p.r), Math.max(drag.anchor.c, p.c2), Math.max(drag.anchor.r, p.r2));
});
window.addEventListener('mouseup', () => { if (drag) drag.active = false; });

function selectByText(text) {
  const m = /^\s*([A-Za-z]{1,3})(\d+)(?:\s*[:：]\s*([A-Za-z]{1,3})(\d+))?\s*$/.exec(text);
  if (!m) return toast('範囲は「C5:D8」のように入力してください');
  const col = (s) => [...s.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const [c1, r1, c2, r2] = [col(m[1]), +m[2], col(m[3] ?? m[1]), +(m[4] ?? m[2])];
  // 表示中のシートの範囲を超える指定は受け付けない（巨大な範囲を指定すると、選択の処理で画面が固まるため）
  const sheet = layout().byName[S.ui.sheet];
  if (Math.min(c1, c2, r1, r2) < 1 || Math.max(c1, c2) > sheet.maxCol || Math.max(r1, r2) > sheet.maxRow) {
    return toast(`このシートの範囲外です（A1:${refOf(sheet.maxCol, sheet.maxRow)} の中で指定してください）`);
  }
  setSel(c1, r1, c2, r2);
}

// ---- 受付開始後の変更の表示 ------------------------------------------------------
/** 割当て等の操作を行い、受付開始後の変更として記録されたら、割当て画面に影響した課・項目を出す。 */
function withChange(fn) {
  const before = S.state.changes?.length ?? 0;
  const result = fn();
  S.ui.lastChange = (S.state.changes?.length ?? 0) > before ? S.state.changes.at(-1) : null;
  return result;
}
function changeNote() {
  const rec = S.ui.lastChange;
  const re = rec?.depts.filter((d) => d.resubmit).map((d) => M.deptName(d.dept)) ?? [];
  return re.length ? `。${re.join('・')}は追加回答待ち（再提出が必要）です` : '';
}

// ---- クリック操作 -----------------------------------------------------------
const actions = {
  role: (el) => { S.ui.role = el.dataset.role; if (S.ui.role === 'coordinator') history.replaceState(null, '', location.pathname + location.search); render(); },
  tab: (el) => { S.ui.tab = el.dataset.tab; S.ui.lastChange = null; S.ui.backFrom = null; render(); window.scrollTo(0, 0); },
  'load-sample': () => loadSample(),
  sheet: (el) => { S.ui.sheet = el.dataset.sheet; S.ui.sel = null; S.ui.lastChange = null; render(); },
  'select-range': () => selectByText(document.getElementById('range-input').value),
  assign: (el) => {
    const keys = selectedKeys();
    const depts = el.dataset.dept ? [el.dataset.dept] : [];
    const n = withChange(() => M.assign(S.state, keys, depts));
    S.ui.sel = null;
    commit(`割当て ${n}項目 → ${depts.length ? M.deptName(depts[0]) : '担当未確認'}`);
    toast(`${n}項目を${depts.length ? `${M.deptName(depts[0])}${depts[0] === M.COORDINATOR ? '（自課）' : ''}に割り当てました` : '担当未確認に戻しました（どの課の回答対象にもなりません）'}${changeNote()}`);
  },
  'assign-multi': () => {
    const depts = [...app.querySelectorAll('input[name=multi]:checked')].map((x) => x.value);
    if (depts.length < 2) return toast('2つ以上の課を選んでください');
    const n = withChange(() => M.assign(S.state, selectedKeys(), depts));
    S.ui.sel = null;
    commit(`割当て ${n}項目 → 複数課（${depts.map(M.deptName).join('・')}）`);
  },
  optional: (el) => { withChange(() => M.setOptional(S.state, selectedKeys(), el.dataset.v === '1')); commit(el.dataset.v === '1' ? '任意項目にする' : '必須に戻す'); },
  'remove-input': () => { const k = selectedKeys(); withChange(() => M.removeItems(S.state, k)); commit(`入力不要にする ${k.length}セル`); },
  'add-input': () => {
    const n = withChange(() => {
      let added = 0;
      M.trackChanges(S.state, '入力セルにする', () => { added = addSelectedAsInput(); });
      return added;
    });
    commit(`入力セルにする ${n}セル`);
  },
  'sample-assign': () => {
    // 戻り値は「設定した入力セル数」と「一括割当ての処理（範囲）の数」。どちらも人の操作回数ではない
    const { cells, ranges } = applySampleAssignment(S.state);
    commit(`例の割当てを適用（${cells}セル・${ranges}範囲）`);
  },
  open: () => {
    // ボタンの表示だけでなく、ここでも担当未確認が残っていないかを確かめる
    const r = M.openInquiry(S.state);
    if (!r.ok) { render(); return toast(`まだ受付を始められません：${r.blockers.join('。')}`); }
    commit('回答の受付を始める');
  },
  // 担当未確認の一覧などから、原票の該当シート・セルを選んだ状態で割当て画面を開く
  'goto-item': (el) => {
    const it = S.state.items[el.dataset.key];
    if (it) gotoItem(it);
  },
  // 出力前確認の「書き込まない項目」「注意」から、理由に応じた確認・修正先へ移動する（移動だけで操作は実行しない）
  fix: (el) => fixGoto(el),
  'back-to-output': () => backToOutput(),
  'dismiss-migration': () => { S.state.ownerMigration = null; commit('担当の移行の案内を閉じる'); },
  copy: async (el) => {
    const url = answerUrl();
    const text = el.dataset.copy === 'request' ? M.requestText(S.state, url)
      : el.dataset.copy === 'reminder' ? M.reminderText(S.state, url).text
        : M.returnText(S.state, el.dataset.dept, url);
    // クリップボードに入ったことを確かめてから成功と表示する（失敗したのに「コピーしました」と見せない）
    if (!(await copyText(text))) {
      // 催促文・差戻しの連絡文は画面に文面が出ていないので、手動でコピーできるよう文面を表示する
      openDialog('コピーできませんでした', `<p><strong>コピーできませんでした。</strong>下に表示した文面を手動で選択してコピーしてください（デモ専用の文面です）。</p>
        <textarea class="copytext" id="manual-copy" readonly rows="14">${esc(text)}</textarea>`,
      '<button type="button" class="primary" data-act="close-dialog">閉じる</button>');
      dlg.querySelector('#manual-copy')?.select();
      return;
    }
    // 「コピーした」という記録は、成功したときだけ残す
    log({ request: '依頼文をコピー', reminder: '催促文をコピー', return: '差戻しの連絡文をコピー' }[el.dataset.copy]);
    persist();
    toast('コピーしました（デモ専用の文面です。実際の依頼・連絡には使えません）');
  },
  'goto-own': () => { Object.assign(S.ui, { role: 'answer', dept: M.COORDINATOR }); render(); window.scrollTo(0, 0); },
  'sample-answers': async () => {
    const pending = M.DEPTS.filter((d) => M.itemsOf(S.state, d.id).length && !S.state.submitted[d.id]).map((d) => d.id);
    const done = applySampleSubmissions(S.state, await loadAnswersJson(), pending);
    commit(`回答例を入力して提出（${done.length}課）`);
  },
  return: (el) => {
    const it = S.state.items[el.dataset.key];
    const dept = el.dataset.dept;
    const blocker = M.returnBlocker(S.state, it.key, dept);
    if (blocker) return toast(blocker);
    const others = M.ownersOf(it).filter((d) => d !== dept);
    openDialog('この項目を差し戻す', `<p><b>${esc(it.sheet)} ${esc(it.cell)}　${esc(it.label)}</b></p>
      <p>差し戻す課：<b data-testid="return-dept">${esc(M.deptName(dept))}</b></p>
      ${others.length ? `<p class="hint" data-testid="return-scope">複数課で回答する項目です。差し戻すのは${esc(M.deptName(dept))}だけで、${esc(others.map(M.deptName).join('・'))}の提出値・提出状態は変わりません。</p>` : ''}
      <label class="fld">理由（回答部署の画面の一番上に表示されます）<textarea id="return-reason" rows="3" required></textarea></label>`,
    `<button type="button" data-act="close-dialog">やめる</button><button type="button" class="primary" data-act="return-ok" data-key="${esc(el.dataset.key)}" data-dept="${el.dataset.dept}">差し戻す</button>`);
  },
  'return-ok': (el) => {
    const reason = document.getElementById('return-reason').value.trim();
    if (!reason) return toast('理由を入力してください');
    const rec = M.returnItem(S.state, el.dataset.key, el.dataset.dept, reason);
    if (!rec) { closeDialog(); render(); return toast(M.returnBlocker(S.state, el.dataset.key, el.dataset.dept) || '差し戻せません'); }
    closeDialog();
    commit(`差戻し ${el.dataset.key}（${M.deptName(el.dataset.dept)}）`);
    toast('差し戻しました。連絡文のコピーを試せます（デモ専用）');
  },
  edit: (el) => {
    const it = S.state.items[el.dataset.key];
    const a = M.submittedAnswerOf(S.state, it.key, el.dataset.dept);
    openDialog('回答を直す（軽微な誤りの修正）', `<p><b>${esc(it.label)}</b>（${esc(M.deptName(el.dataset.dept))}の回答）</p>
      <label class="fld">新しい値<input type="text" id="edit-value" value="${esc(a?.raw ?? '')}"></label>
      <p class="hint">誰がいつ直したかは履歴に残ります。回答部署への確認が必要なら「差戻し」を使ってください。</p>`,
    `<button type="button" data-act="close-dialog">やめる</button><button type="button" class="primary" data-act="edit-ok" data-key="${esc(it.key)}" data-dept="${el.dataset.dept}">直す</button>`);
  },
  'edit-ok': (el) => {
    const it = S.state.items[el.dataset.key];
    const raw = document.getElementById('edit-value').value;
    const result = M.coordinatorEdit(S.state, it.key, el.dataset.dept, raw);
    if (!result.ok) return toast(result.reason);
    closeDialog();
    commit(`とりまとめ課が修正 ${it.key}`);
  },
  'final-suggest': (el) => {
    const sug = M.mergeSuggestion(S.state, S.state.items[el.dataset.key]);
    const box = app.querySelector(`[data-final="${CSS.escape(el.dataset.key)}"]`);
    if (sug && box) { box.value = sug.raw; box.dataset.by = sug.by; box.focus(); }
  },
  'final-set': (el) => {
    const it = S.state.items[el.dataset.key];
    const box = app.querySelector(`[data-final="${CSS.escape(it.key)}"]`);
    const p = M.parseAnswer(it, { raw: box.value, na: false });
    if (p.state !== 'ok') return toast(p.state === 'empty' ? '確定値を入力してください' : p.error);
    const r = M.setFinal(S.state, it.key, box.value, box.dataset.by || 'manual');
    if (!r.ok) return toast(r.reason);
    commit(`複数課項目を確定 ${it.key}（${M.FINAL_BY[S.state.finals[it.key].by]}）`);
  },
  'final-clear': (el) => { M.clearFinal(S.state, el.dataset.key); commit(`確定を取り消す ${el.dataset.key}`); },
  export: () => exportXlsx(),
  // 回答部署
  'pick-dept': (el) => { S.ui.dept = el.dataset.dept; S.ui.onlyMissing = false; commit(`課を選ぶ（${M.deptName(el.dataset.dept)}）`); window.scrollTo(0, 0); },
  'switch-dept': () => { S.ui.dept = null; render(); },
  pos: (el) => {
    const it = S.state.items[el.dataset.item];
    const sheet = layout().byName[it.sheet];
    openDialog(`原票での位置：${it.sheet} ${it.cell}`, `<p>${esc(it.label)}</p><div class="grid-wrap small">${gridHtml(sheet, { state: S.state, rows: [it.row - 4, it.row + 4], highlight: it.cell })}</div>`);
    log(`原票での位置を見る ${it.key}`);
  },
  precheck: () => {
    const { body, foot } = precheckHtml(S.ui.dept);
    log('提出前の確認を開く');
    openDialog('提出前の確認', body, foot);
  },
  focus: (el) => { closeDialog(); S.ui.onlyMissing = false; S.ui.focusKey = el.dataset.item; render(); },
  // 表の下の「入力に誤りのある欄」から、その欄へ移る（再描画しない）
  'focus-cell': (el) => {
    const input = app.querySelector(`[data-key="${CSS.escape(el.dataset.item)}"]`);
    if (!input) return;
    input.scrollIntoView({ block: 'center' });
    input.focus();
    input.select?.();
  },
  'show-all': () => { S.ui.onlyMissing = false; render(); },
  'undo-paste': () => {
    const prev = S.ui.pasteResult;
    const r = M.undoPaste(S.state, S.ui.pasteUndo);
    if (!r.ok) { invalidatePaste(); return toast(r.reason); }
    S.ui.pasteUndo = null;
    S.ui.pasteResult = { sheet: prev.sheet, dept: prev.dept, status: 'undone', undoneCount: r.restored };
    const saved = commit(`貼り付けを取り消す ${r.restored}欄`);
    S.ui.pasteResult.saved = saved;
    refreshPasteResults();
    toast(`直前の貼り付けを取り消しました（${r.restored}欄）${saved ? '' : '。保存できていません'}`);
  },
  submit: () => {
    const returned = M.openReturns(S.state, S.ui.dept).length > 0;
    const re = M.awaitingResubmission(S.state, S.ui.dept);
    const r = M.submit(S.state, S.ui.dept);
    closeDialog();
    if (!r.ok) return toast(r.blockers.join('。'));
    commit(re ? '再提出' : '提出');
    toast(returned ? '再提出しました。差戻しは解消済みになりました' : re ? '再提出しました' : '提出しました');
    window.scrollTo(0, 0);
  },
  withdraw: () => { if (M.withdraw(S.state, S.ui.dept)) commit('提出を取り消す'); },
  print: () => { log('回答一覧を印刷'); persist(); window.print(); },
  'close-dialog': () => closeDialog(),
  'download-log': () => download(new Blob([`﻿${M.logCsv(S.state)}`], { type: 'text/csv' }), 'operation-log.csv'),
  reset: () => {
    openDialog('最初からやり直す', '<p>登録した原票・割当て・回答・差戻しの記録を、このブラウザからすべて消します。</p>',
      '<button type="button" data-act="close-dialog">やめる</button><button type="button" class="danger" data-act="reset-ok">消してやり直す</button>');
  },
  'reset-ok': () => { reset(); Object.assign(S.ui, { returnTo: null, backFrom: null }); closeDialog(); render(); toast('最初の状態に戻しました'); },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act], button[data-role]');
  if (!el || el.disabled) return;
  if (el.dataset.role) return actions.role(el);
  const fn = actions[el.dataset.act];
  if (fn) { e.preventDefault(); Promise.resolve(fn(el)).catch((err) => { console.error(err); toast(`エラー：${err.message}`); }); }
});

// ---- 入力（全体を描き直さずに保存し、表示だけ更新する） ------------------------
let saveTimer;
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persist, 300);
}
function refreshField(key) {
  const dept = S.ui.dept;
  const it = S.state.items[key];
  const p = M.parsed(S.state, it, dept);
  app.querySelectorAll(`[data-key="${CSS.escape(key)}"]`).forEach((el) => {
    el.toggleAttribute('aria-invalid', p.state === 'error');
    el.closest('td')?.classList.toggle('err', p.state === 'error');
    if (el.dataset.table) el.title = p.state === 'error' ? p.error : `${it.sheet} ${it.cell}`;
  });
  const f = app.querySelector(`.field[data-field="${CSS.escape(key)}"]`);
  if (f) {
    f.querySelector('.msg').textContent = p.state === 'error' ? p.error : '';
    f.querySelector('.status-slot').innerHTML = p.state === 'error' ? '<span class="mark err">⚠ 誤り</span>'
      : p.state === 'ok' || p.state === 'na' ? '<span class="mark ok">✔ 入力済み</span>'
        : it.optional ? '<span class="mark opt">任意</span>' : '<span class="mark todo">● 未入力</span>';
  }
  const dc = document.getElementById('done-count');
  if (dc) dc.textContent = M.progress(S.state, dept).done;
  const badge = app.querySelector('.ans-head .badge');
  const status = M.deptStatus(S.state, dept);
  if (badge && !badge.classList.contains(`st-${status}`)) badge.outerHTML = deptBadge(S.state, dept);
  refreshTableErrors();
}
function setFromInput(el) {
  const key = el.dataset.key;
  if (el.dataset.table && M.NA_WORDS.has(el.value.trim())) M.setNA(S.state, key, S.ui.dept, true);
  else M.setAnswer(S.state, key, S.ui.dept, el.value);
  refreshField(key);
}
function wasEmpty(key) {
  return M.parsed(S.state, S.state.items[key], S.ui.dept).state === 'empty';
}

app.addEventListener('input', (e) => {
  const el = e.target;
  if (S.ui.role === 'answer' && el.dataset.key) {
    invalidatePaste();
    const first = wasEmpty(el.dataset.key) && el.value !== '';
    setFromInput(el);
    if (first) log(`入力 ${el.dataset.key}`);
    saveSoon();
  } else if (el.dataset.reply) {
    invalidatePaste();
    M.replyReturn(S.state, el.dataset.reply, el.value);
    saveSoon();
  }
});

app.addEventListener('change', (e) => {
  const el = e.target;
  if (el.dataset.na) {
    M.setNA(S.state, el.dataset.na, S.ui.dept, el.checked);
    return commit(`該当なし ${el.checked ? 'ON' : 'OFF'} ${el.dataset.na}`);
  }
  if (S.ui.role === 'answer' && el.dataset.key && el.tagName === 'SELECT') { invalidatePaste(); setFromInput(el); log(`選択 ${el.dataset.key}`); return saveSoon(); }
  if (el.id === 'only-missing') { S.ui.onlyMissing = el.checked; return render(); }
  if (el.id === 'filter') { S.ui.filter = el.value; return render(); }
  if (el.dataset.summable) {
    const r = M.setSummable(S.state, el.dataset.summable, el.checked);
    if (!r.ok) { toast(r.reason); return render(); }
    return commit(`単純合計できる項目に${el.checked ? '設定' : 'しない'} ${el.dataset.summable}`);
  }
  if (el.id === 'deadline') { S.state.inquiry.deadline = el.value; return commit('庁内締切を設定'); }
  if (el.id === 'na-text') { S.state.inquiry.naAsText = el.checked; S.ui.output = null; return commit('該当なしの書き方を変更'); }
  if (el.id === 'file' && el.files[0]) return readFile(el.files[0]);
  if (el.dataset.edit) {
    const [key] = selectedKeys();
    const it = S.state.items[key];
    if (!it) return;
    it[el.dataset.edit] = el.value;
    log(`見出し・型を修正 ${key}`);
    persist();
    return toast('直しました');
  }
});

app.addEventListener('keydown', (e) => {
  const el = e.target;
  if (el.id === 'range-input' && e.key === 'Enter') { e.preventDefault(); selectByText(el.value); return; }
  if (el.dataset.table && e.key === 'Enter') {
    e.preventDefault();
    const tbl = el.closest('table');
    const next = tbl.querySelector(`input[data-r="${+el.dataset.r + (e.shiftKey ? -1 : 1)}"][data-c="${el.dataset.c}"]`);
    next?.focus();
    next?.select();
  }
});

// 表への貼り付け：Excelからコピーした範囲（タブ区切り・改行区切り）を、選んだ欄から右下へ位置どおりに入れる。
// 入れられない位置（表の外・入力欄なし・ロック・差戻し中）は飛ばし、値を後ろの欄へずらさない。結果は表の近くに出し、1回分は取り消せる。
app.addEventListener('paste', (e) => {
  const el = e.target;
  if (!el.dataset?.table) return;
  const text = e.clipboardData.getData('text/plain');
  if (!/[\t\n]/.test(text.replace(/\r?\n$/, ''))) return; // 1セルだけの貼り付けは通常どおり
  e.preventDefault();
  const dept = S.ui.dept;
  const sheet = el.closest('table').dataset.sheet;
  // 「未入力・誤りだけ表示」中は表の行が絞り込まれていて、貼り付け位置が原票の位置とずれるため、範囲貼り付けは反映しない
  if (S.ui.onlyMissing) {
    S.ui.pasteResult = { sheet, dept, rejected: 'filtered' };
    S.ui.pasteUndo = null;
    refreshPasteResults();
    return toast('絞り込み中のため貼り付けを反映しませんでした。すべての項目を表示して貼り付けてください');
  }
  const table = groupsFor(M.itemsOf(S.state, dept)).find((g) => g.kind === 'table' && g.sheet === sheet);
  if (!table) return toast('この表には貼り付けできません');
  const matrix = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((r) => r.split('\t'));
  const res = M.pasteRange(S.state, dept, table, +el.dataset.r, +el.dataset.c, matrix);
  S.ui.pasteUndo = res.undo;
  S.ui.pasteResult = { sheet, dept, total: res.total, applied: res.applied, skipped: res.skipped, errors: res.errors, status: res.undo ? 'undoable' : 'none' };
  const head = pasteHead(S.ui.pasteResult);
  const action = `表に貼り付け ${res.applied}/${res.total}セル${res.errors.length ? `（入力エラー${res.errors.length}）` : ''}`;
  if (!res.applied) {
    // 何も変更していない。理由を表の近くに出す
    log(action);
    persist();
    refreshPasteResults();
    return toast(`貼り付け：${head}。入力は変更していません`);
  }
  const saved = commit(action); // 入力済み件数・エラー・状態の表示を作り直し、保存する
  S.ui.pasteResult.saved = saved;
  refreshPasteResults();
  app.querySelector(`table.tbl-in[data-sheet="${CSS.escape(sheet)}"] input[data-r="${el.dataset.r}"][data-c="${el.dataset.c}"]`)?.focus({ preventScroll: true });
  toast(`貼り付け：${head}${saved ? '' : '。保存できていません'}`);
});

dlg.addEventListener('close', () => { dlg.innerHTML = ''; });

window.addEventListener('beforeprint', () => {
  const answers = app.querySelector('.print-only');
  if (answers) answers.innerHTML = printAnswersHtml(S.ui.dept);
});

// ---- ファイル ---------------------------------------------------------------
async function readFile(file) {
  if (file.size > MAX_BYTES) {
    S.ui.registerError = [`ファイルが大きすぎます（${Math.round(file.size / 1024)}KB）。このPoCは3MBまでです`];
    return render();
  }
  register(new Uint8Array(await file.arrayBuffer()), file.name, file.name.replace(/\.xlsx$/i, ''));
}

/** クリップボードへコピーし、入ったかどうかを返す（Clipboard API が拒否されたら旧方式を試す）。 */
async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch { /* 許可されない・フォーカスがない等。旧方式を試す */ }
  }
  return fallbackCopy(text);
}
function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function exportXlsx() {
  const plan = M.outputPlan(S.state);
  const orig = sourceBytes();
  if (S.ui.output?.url) URL.revokeObjectURL(S.ui.output.url);
  const r = patch(orig, plan.writes, zip);
  const out = { ok: r.ok, errors: r.errors, at: Date.now() };
  if (r.ok) {
    out.verify = verifyWriteBack(orig, r.bytes, plan.writes, zip);
    if (out.verify.ok) {
      // 日本語のファイル名は、検証に使った Chromium で「download」（拡張子なし）に置き換わったため英数字にする
      const base = S.state.inquiry.sourceName.replace(/\.xlsx$/i, '');
      out.name = `${/^[\w.-]+$/.test(base) ? base : 'inquiry'}_preview.xlsx`;
      out.url = URL.createObjectURL(new Blob([r.bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    }
  }
  S.ui.output = out;
  commit(`確認用Excelを出力（${plan.writes.length}セル、照合 ${out.verify?.ok ? 'OK' : 'NG'}）`);
}

// ---- 起動 -----------------------------------------------------------------
if (load() && S.state.inquiry) {
  // 非表示シートの対応前に登録した状態が保存されていたら、非表示シートの項目を対象から外す
  const removed = M.removeItemsOutsideSheets(S.state, layout().sheets.map((s) => s.name));
  if (S.ui.ownerMigrated && !removed) persist(); // 担当の持ち方を新しい形式で保存し直す（再読み込みで移行し直さない）
  if (removed) {
    persist();
    setTimeout(() => toast(`非表示シートにあった ${removed}項目を、回答・割当ての対象から外しました`), 0);
  }
}
if (location.hash === '#answer') S.ui.role = 'answer';
window.addEventListener('hashchange', () => { if (location.hash === '#answer') { S.ui.role = 'answer'; render(); } });
render();
document.body.dataset.ready = 'true';
// 自動テスト用に状態を見せる（画面の操作には使わない）
window.__poc = { S, M };
