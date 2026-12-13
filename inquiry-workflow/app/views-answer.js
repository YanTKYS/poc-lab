// 回答部署の画面：自課の項目だけを表示し、回答・途中保存（自動）・提出・差戻し対応を行う。
import { colName } from '../lib/xlsx-layout.js';
import * as M from './model.js';
import { S, originalText } from './store.js';
import { esc, fmtTime, fmtDeadline, deptBadge, answerText, savedText, itemPlace, deptRelay, relayHtml, tagHtml } from './ui.js';

export function answerHtml() {
  const st = S.state;
  if (!st.inquiry) return '<h1>回答する</h1><p class="empty">まだ照会が登録されていません。とりまとめ部署の画面で原票を登録してください。</p>';
  if (!st.inquiry.opened) return `<h1>${esc(st.inquiry.title)}</h1><p class="empty">まだ回答の受付が始まっていません（とりまとめ部署が「② 依頼」で受付を始めると入力できます）。</p>`;
  const dept = S.ui.dept;
  if (!dept) return pickDeptHtml();
  return deptHtml(dept);
}

function pickDeptHtml() {
  const st = S.state;
  const list = M.DEPTS.filter((d) => M.itemsOf(st, d.id).length);
  return `<h1>${esc(st.inquiry.title)}</h1>
  <p>所属課を選んでください。選んだ課の項目だけが表示されます。</p>
  <p class="hint">本番では職員の所属から自動で判定する想定です。このPoCには認証がないため、課を選びます。</p>
  <ul class="dept-pick">${list.map((d) => `<li><button type="button" data-act="pick-dept" data-dept="${d.id}">
    <b>${esc(d.name)}</b><span>${M.itemsOf(st, d.id).length}項目</span>${deptBadge(st, d.id)}</button></li>`).join('')}</ul>`;
}

/** 自課の項目を、シートごとに「設問（行ごと）」か「表（数値の表）」にまとめる。 */
export function groupsFor(items) {
  const bySheet = new Map();
  for (const it of items) {
    if (!bySheet.has(it.sheet)) bySheet.set(it.sheet, []);
    bySheet.get(it.sheet).push(it);
  }
  const out = [];
  for (const [sheet, list] of bySheet) {
    const rows = new Map();
    for (const it of list) {
      if (!rows.has(it.row)) rows.set(it.row, []);
      rows.get(it.row).push(it);
    }
    const cols = [...new Set(list.map((it) => it.col))].sort((a, b) => a - b);
    const numeric = list.every((it) => it.type === 'number' || it.type === 'percent');
    if (numeric && rows.size >= 2 && cols.length >= 2) {
      out.push({ kind: 'table', sheet, rows: [...rows.keys()].sort((a, b) => a - b), cols, list });
    } else {
      out.push({ kind: 'list', sheet, questions: [...rows.entries()].sort(([a], [b]) => a - b).map(([row, its]) => ({ row, items: its.sort((a, b) => a.col - b.col) })) });
    }
  }
  return out;
}

const markOf = (st, it, dept) => {
  const p = M.parsed(st, it, dept);
  if (p.state === 'error') return '<span class="mark err">⚠ 誤り</span>';
  if (p.state === 'ok' || p.state === 'na') return '<span class="mark ok">✔ 入力済み</span>';
  return it.optional ? '<span class="mark opt">任意</span>' : '<span class="mark todo">● 未入力</span>';
};

const ADDED_MARK = '<span class="added-mark">追加</span>';

function fieldHtml(st, it, dept, { locked, label, added }) {
  const a = M.answerOf(st, it.key, dept);
  const p = M.parsed(st, it, dept);
  const na = !!a?.na;
  const raw = a?.raw ?? '';
  const id = `f-${btoa(unescape(encodeURIComponent(it.key))).replace(/[^A-Za-z0-9]/g, '')}`;
  const dis = locked || na ? ' disabled' : '';
  const common = `id="${id}" data-key="${esc(it.key)}" aria-describedby="${id}-msg"${p.state === 'error' ? ' aria-invalid="true"' : ''}${dis}`;
  let input;
  if (it.type === 'choice') {
    input = `<select ${common}><option value="">選んでください</option>${it.options.map((o) => `<option${o === raw ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  } else if (it.type === 'date') {
    input = `<input type="date" ${common} value="${esc(raw)}">`;
  } else if (it.type === 'number' || it.type === 'percent') {
    input = `<span class="num-in"><input type="text" inputmode="decimal" ${common} value="${esc(raw)}">${it.type === 'percent' ? '<span class="unit">％</span>' : ''}</span>`;
  } else {
    input = `<textarea rows="${raw.includes('\n') || raw.length > 40 ? 3 : 2}" ${common}>${esc(raw)}</textarea>`;
  }
  // 原票に元からある内容（「　年　月」等）。入力欄には入れず、入力済みにも数えない。回答しなければ原票のまま残る
  const orig = originalText(it);
  const origRef = orig ? `<p class="orig-ref" data-testid="orig-ref"><span class="orig-label">原票の記入例／既存値</span><span class="orig-val">${esc(orig)}</span><small>入力欄には入っていません。回答しなければ、原票のままです</small></p>` : '';
  // 照合の札：回答の確認（とりまとめ側）と同じ識別情報を欄の先頭に置く。複数課の項目は回答課も添える
  return `<div class="field" data-field="${esc(it.key)}">
    <p class="field-tag">${tagHtml(it, { dept: M.isMulti(it) ? dept : undefined })}</p>
    <label for="${id}">${esc(label)}${it.optional ? '<span class="opt">任意</span>' : ''}<span class="tlabel">${M.TYPE_LABEL[it.type]}</span>${added ? ADDED_MARK : ''}</label>
    ${origRef}
    ${input}
    <div class="field-foot">
      <label class="check small"><input type="checkbox" data-na="${esc(it.key)}"${na ? ' checked' : ''}${locked ? ' disabled' : ''}> 該当なし</label>
      <button type="button" class="link" data-act="pos" data-item="${esc(it.key)}" aria-label="原票での位置を見る（${esc(it.sheet)} ${esc(it.cell)}）">原票での位置を見る</button>
      <span class="status-slot">${markOf(st, it, dept)}</span>
    </div>
    <p class="msg" id="${id}-msg">${p.state === 'error' ? esc(p.error) : ''}</p>
  </div>`;
}

function questionHtml(st, q, dept, locked, returnedKeys, addedKeys) {
  const first = q.items[0];
  const title = first.rowLabel || first.label;
  const multi = q.items.some(M.isMulti);
  const notes = q.items.map((it) => it.note).filter(Boolean);
  return `<article class="q" id="q-${esc(first.sheet)}-${q.row}">
    <h3>${esc(title)}</h3>
    ${notes.length ? `<p class="note">補足：${esc(notes.join('／'))}</p>` : ''}
    ${multi ? '<p class="note multi">※ 複数課で回答する項目です。とりまとめ課が各課の回答をまとめます。</p>' : ''}
    ${q.items.map((it) => (returnedKeys.has(it.key)
    ? `<p class="note returned-note">「${esc(it.colLabel || '回答')}」は差戻し中です。上の「差戻し」で修正してください。</p>`
    : fieldHtml(st, it, dept, { locked, label: it.colLabel && it.colLabel !== title ? it.colLabel : '回答', added: addedKeys.has(it.key) }))).join('')}
  </article>`;
}

/** 数値回答表で入力に誤りのある欄の一覧（具体的な理由と、その欄への移動付き）。keys は表の欄のキー。 */
export function tableErrorsHtml(st, dept, keys) {
  const rows = keys.map((k) => st.items[k]).filter(Boolean).map((it) => ({ it, p: M.parsed(st, it, dept) })).filter((x) => x.p.state === 'error');
  if (!rows.length) return '';
  return `<div class="alert error" role="alert"><strong>入力に誤りのある欄 ${rows.length}件</strong>（値は下書きとして残っています。直すと、この一覧から消えます）
    <ul class="tbl-error-list">${rows.map(({ it, p }) => `<li><button type="button" class="link" data-act="focus-cell" data-item="${esc(it.key)}">${esc(it.rowLabel)}／${esc(it.colLabel)}（${esc(it.sheet)} ${esc(it.cell)}）</button>：値「${esc(M.answerOf(st, it.key, dept)?.raw ?? '')}」は${esc(p.error)}</li>`).join('')}</ul></div>`;
}

const SKIP_ORDER = ['outside', 'noField', 'locked', 'returned'];
/** 「4セル中1セル反映・3セルは表外」のような結果の見出し。 */
export function pasteHead(r) {
  const skippedParts = SKIP_ORDER.filter((k) => r.skipped[k]).map((k) => `${r.skipped[k]}セルは${M.PASTE_SKIP[k]}`);
  return `${r.total}セル中${r.applied}セル反映${skippedParts.length ? `・${skippedParts.join('・')}` : ''}${r.errors.length ? `（うち入力エラー${r.errors.length}セル）` : ''}`;
}
/** 範囲貼り付けの結果（表の近くに出す）。S.ui.pasteResult が、この表のシートのときだけ。 */
export function pasteResultHtml(sheet) {
  const r = S.ui.pasteResult;
  if (!r || r.sheet !== sheet || r.dept !== S.ui.dept) return '';
  if (r.rejected === 'filtered') {
    return `<div class="alert warn" role="status" data-testid="paste-result"><strong>貼り付けは反映していません。</strong>
      「未入力・誤りだけ表示」で表が絞り込まれており、貼り付けた値が別の欄にずれるおそれがあるためです。すべての項目を表示して、もう一度貼り付けてください。
      <div class="btn-row"><button type="button" data-act="show-all">すべての項目を表示する</button></div></div>`;
  }
  if (r.status === 'undone') {
    return `<div class="alert ok" role="status" data-testid="paste-result"><strong>直前の貼り付けを取り消しました。</strong>${r.undoneCount}欄を貼り付け前の状態（未入力・該当なしを含む）に戻しました。${r.saved === false ? '<br><strong>ただし、保存できていません（再読み込みすると入力が失われます）。</strong>' : ''}</div>`;
  }
  const skippedParts = SKIP_ORDER.filter((k) => r.skipped[k]);
  const head = pasteHead(r);
  const lines = [];
  if (!r.applied) lines.push('反映されたセルがないため、入力は何も変更していません。');
  if (r.errors.length) lines.push(`<strong>うち入力エラー ${r.errors.length}セル</strong>（反映したセル数に含みます。値は下書きとして残っています。理由は上の一覧で確認し、直してください）`);
  if (r.skipped.outside) lines.push('表の外にはみ出した値は入れていません。後ろの欄へずらして入れることもしていません。');
  if (r.saved === false) lines.push('<strong>反映しましたが、保存できていません（再読み込みすると入力が失われます）。</strong>');
  const warn = r.errors.length || skippedParts.length || r.saved === false;
  const undo = r.status === 'undoable' && S.ui.pasteUndo ? '<div class="btn-row"><button type="button" data-act="undo-paste">直前の貼り付けを取り消す</button></div>'
    : r.applied ? '<p class="hint">その後に入力・提出などの操作があったため、この貼り付けは取り消せません（取り消せるのは直前の貼り付け1回だけです）。</p>' : '';
  return `<div class="alert ${warn ? 'warn' : 'ok'}" role="status" data-testid="paste-result"><strong data-testid="paste-summary">貼り付け結果：${esc(head)}</strong>
    ${lines.map((l) => `<p class="hint">${l}</p>`).join('')}${undo}</div>`;
}

function tableHtml(st, g, dept, locked, returnedKeys, addedKeys) {
  let hasOrig = false;
  const byPos = new Map(g.list.map((it) => [`${it.row}:${it.col}`, it]));
  const head = g.cols.map((c) => {
    const it = g.list.find((x) => x.col === c);
    return `<th scope="col">${esc(it?.colLabel || colName(c))}</th>`;
  }).join('');
  const body = g.rows.map((r) => {
    const rowItem = g.list.find((x) => x.row === r);
    const cells = g.cols.map((c) => {
      const it = byPos.get(`${r}:${c}`);
      if (!it) return '<td class="none"></td>';
      const a = M.answerOf(st, it.key, dept);
      const p = M.parsed(st, it, dept);
      const shown = a?.na ? '-' : a?.raw ?? '';
      const ret = returnedKeys.has(it.key);
      const added = addedKeys.has(it.key);
      const lbl = `${it.rowLabel} ${it.colLabel}${added ? '（追加された項目）' : ''}`;
      const orig = originalText(it);
      if (orig) hasOrig = true;
      return `<td class="${p.state === 'error' ? 'err' : ''}${ret ? ' returned' : ''}${added ? ' added' : ''}"><input type="text" inputmode="decimal" data-key="${esc(it.key)}" data-table="1" data-r="${g.rows.indexOf(r)}" data-c="${g.cols.indexOf(c)}"
        aria-label="${esc(lbl)}" value="${esc(shown)}"${orig ? ` placeholder="${esc(orig)}"` : ''}${p.state === 'error' ? ' aria-invalid="true"' : ''}${locked || ret ? ' disabled' : ''} title="${esc(ret ? '差戻し中：上の欄で修正してください' : p.state === 'error' ? p.error : `${it.sheet} ${it.cell}${orig ? `／原票の記入例・既存値：${orig}` : ''}`)}">${it.type === 'percent' ? '<span class="unit">％</span>' : ''}</td>`;
    }).join('');
    return `<tr><th scope="row">${esc(rowItem?.rowLabel || r)}</th>${cells}</tr>`;
  }).join('');
  return `<div class="tbl-in-wrap"><table class="tbl tbl-in" data-sheet="${esc(g.sheet)}"><thead><tr><th></th>${head}</tr></thead><tbody>${body}</tbody></table></div>
  <div class="tbl-errors" data-sheet="${esc(g.sheet)}" data-testid="tbl-errors">${tableErrorsHtml(st, dept, g.list.map((it) => it.key))}</div>
  <div class="paste-result" data-sheet="${esc(g.sheet)}">${pasteResultHtml(g.sheet)}</div>
  <p class="hint">表の欄はExcelと同じように扱えます：Excelの範囲をコピーして貼り付けたい欄（左上の欄など）を選んで貼り付けると、位置どおりにまとめて入ります（表の外・入力できない欄は飛ばし、結果を下に表示します）。Enterで下の欄へ移ります。該当がない欄は「-」と入力してください。</p>
  ${hasOrig ? '<p class="hint" data-testid="orig-hint">欄の中の<span class="orig-ph">薄い文字</span>は、原票に元からある記入例・既存値です（入力済みではありません。回答しなければ、原票のままです）。</p>' : ''}`;
}

/** 提出後に追加された項目（追加回答待ち）の案内。既存の回答はそのまま残っている。 */
function additionalHtml(st, dept, added) {
  if (!added.length) return '';
  return `<section class="alert warn" role="status" data-testid="additional">
    <strong>提出後に、担当の項目が ${added.length}件 追加されました（前回提出 ${fmtTime(st.submitted[dept])}）。</strong>
    追加された項目に回答して、再提出してください。提出を取り消す必要はありません。すでに入力した回答はそのまま残っており、入力し直す必要はありません。
    <ul class="jump">${added.map((it) => `<li><button type="button" class="link" data-act="focus" data-item="${esc(it.key)}">${esc(itemPlace(it))}</button>${it.optional ? '<span class="opt">任意</span>' : ''}</li>`).join('')}</ul>
    <p class="hint">既存の回答を直した場合も、再提出するまでは下書きです（とりまとめ課の確認用Excelには前回の提出値が使われ、追加された項目は再提出まで書き込まれません）。</p></section>`;
}

/** 差戻し・追加の対象が担当から外れたあとも、提出後に直した未提出の項目が残っている（再提出待ち）。 */
function modifiedHtml(st, dept, status) {
  if (status !== 'modified') return '';
  const edited = M.unsentEdits(st, dept);
  return `<section class="alert warn" role="status" data-testid="modified">
    <strong>提出後に修正した、まだ提出していない項目が ${edited.length}件 あります（前回提出 ${fmtTime(st.submitted[dept])}）。</strong>
    修正を確定するには、再提出してください。提出を取り消す必要はありません。
    <ul class="jump">${edited.map((it) => `<li><button type="button" class="link" data-act="focus" data-item="${esc(it.key)}">${esc(itemPlace(it))}</button></li>`).join('')}</ul>
    <p class="hint">再提出するまでは下書きです（とりまとめ課の確認用Excelには前回の提出値が使われます）。</p></section>`;
}

function returnsHtml(st, dept, locked) {
  const recs = M.openReturns(st, dept);
  if (!recs.length) return '';
  return `<section class="returns" aria-labelledby="ret-h"><h2 id="ret-h">差戻し（未解消 ${recs.length}件）</h2>
  <p class="hint">値を直すか、直さない理由を返答してから、再提出してください。ほかの項目は直す必要はありません。</p>
  ${recs.map((r) => {
    const it = st.items[r.key];
    if (!it) return '';
    return `<article class="q returned">
      <h3>${esc(it.label)}</h3>
      <p class="reason"><b>とりまとめ課より（${fmtTime(r.at)}）：</b>${esc(r.reason)}</p>
      ${fieldHtml(st, it, dept, { locked, label: '回答' })}
      <label class="fld">直さない場合の返答（任意）<input type="text" data-reply="${esc(r.id)}" value="${esc(r.reply)}" placeholder="例：確認しましたが、この値で正しいです"></label>
    </article>`;
  }).join('')}</section>`;
}

function deptHtml(dept) {
  const st = S.state;
  const items = M.itemsOf(st, dept);
  const p = M.progress(st, dept);
  const status = M.deptStatus(st, dept);
  const locked = status === 'submitted';
  const needsResubmission = M.needsResubmission(st, dept);
  const added = M.additionalItems(st, dept);
  const addedKeys = new Set(added.map((it) => it.key));
  const resubmitting = M.awaitingResubmission(st, dept);
  const returnedKeys = new Set(M.openReturns(st, dept).map((r) => r.key));
  const visible = S.ui.onlyMissing ? items.filter((it) => M.parsed(st, it, dept).state === 'empty' || M.parsed(st, it, dept).state === 'error') : items;
  const groups = groupsFor(visible);
  const resolvedCount = st.returns.filter((r) => r.dept === dept && r.resolved).length;
  return `<div class="ans-head">
    <div><h1>${esc(st.inquiry.title)}</h1>
      <p class="sub"><b>${esc(M.deptName(dept))}</b>　${deptBadge(st, dept)}　庁内締切 ${esc(fmtDeadline(st.inquiry.deadline))}${resubmitting && st.submitted[dept] ? `　<span class="muted">前回提出 ${fmtTime(st.submitted[dept])}（再提出待ち）</span>` : ''}</p></div>
    <div class="ans-meter" aria-live="polite"><b id="done-count">${p.done}</b> / ${p.required}<span>入力済み（必須）</span>
      <small id="saved-at" class="${S.ui.saveError ? 'err' : ''}">${esc(savedText())}</small></div>
  </div>
  <p class="hint">問合せ先：${esc(M.deptName(M.COORDINATOR))}（とりまとめ）　<button type="button" class="link" data-act="switch-dept">課を切り替える</button></p>
  <section class="relay-sec" aria-label="受け渡し">${relayHtml(deptRelay(st, dept), { doneText: '提出済み。この課の次の作業はありません（とりまとめ部署が確認します）' })}</section>
  ${locked ? `<div class="alert ok" role="status">提出済みです（${fmtTime(st.submitted[dept])}）。直したいときは、提出を取り消してから修正し、もう一度提出してください。
      <button type="button" data-act="withdraw">提出を取り消して修正する</button></div>` : ''}
  ${status === 'returned' ? '<div class="alert warn" role="status">差戻しがあります。下の項目を確認して、再提出してください。</div>' : ''}
  ${needsResubmission ? '<div class="alert warn" role="status">前回提出時の回答を確認できません。画面の回答を確認して再提出してください。それまで確認用Excelには書き込まれません。</div>' : ''}
  ${additionalHtml(st, dept, added)}
  ${modifiedHtml(st, dept, status)}
  <div class="toolbar">
    <label class="check"><input type="checkbox" id="only-missing"${S.ui.onlyMissing ? ' checked' : ''}> 未入力・誤りだけ表示</label>
    <button type="button" data-act="print">回答一覧を印刷（課内確認用）</button>
  </div>
  ${returnsHtml(st, dept, locked)}
  ${groups.map((g) => `<section class="sheet-sec"><h2>${esc(g.sheet)}</h2>
    ${g.kind === 'table' ? tableHtml(st, g, dept, locked, returnedKeys, addedKeys) : g.questions.map((q) => questionHtml(st, q, dept, locked, returnedKeys, addedKeys)).join('')}</section>`).join('')}
  ${!groups.length && S.ui.onlyMissing ? '<p class="empty">未入力・誤りの項目はありません。</p>' : ''}
  ${resolvedCount ? `<p class="hint">解消済みの差戻し ${resolvedCount}件は、とりまとめ課の画面に履歴として残っています。</p>` : ''}
  <div class="submit-bar">${locked ? '' : `<button type="button" class="primary" data-act="precheck">${resubmitting ? '再提出前の確認へ →' : '提出前の確認へ →'}</button>`}</div>
  <section class="print-only"></section>`;
}

export function printAnswersHtml(dept) {
  const st = S.state;
  const status = M.deptStatus(st, dept);
  const createdAt = new Date().toLocaleString('ja-JP', { dateStyle: 'long', timeStyle: 'medium' });
  const re = M.awaitingResubmission(st, dept);
  const note = re ? '（再提出前の内容）' : status === 'submitted' ? '' : '（未提出の内容）';
  const added = new Set(M.additionalItems(st, dept).map((it) => it.key));
  const edited = new Set(M.unsentEdits(st, dept).map((it) => it.key));
  const last = st.submitted[dept] ? `<br>前回提出 ${esc(new Date(st.submitted[dept]).toLocaleString('ja-JP', { dateStyle: 'long', timeStyle: 'short' }))}${re ? '（この一覧は再提出前の内容です）' : ''}` : '';
  return `<h1>${esc(st.inquiry.title)}　${esc(M.deptName(dept))} 回答一覧（課内確認用）</h1>
    <p>作成日時 ${esc(createdAt)}<br>提出状態 ${esc(M.statusLabel(st, dept))}${note}${last}${added.size ? `<br>提出後に追加された項目 ${added.size}件（「追加」と表示）` : ''}${edited.size ? `<br>提出後に修正した未提出の項目 ${edited.size}件（「未提出の修正」と表示。前回提出値とは異なります）` : ''}</p>
    <table><thead><tr><th>位置</th><th>項目</th><th>回答</th></tr></thead><tbody>
    ${M.itemsOf(st, dept).map((it) => `<tr><td>${esc(it.sheet)} ${esc(it.cell)}</td><td>${esc(it.label)}${added.has(it.key) ? '（追加）' : ''}${edited.has(it.key) ? '（未提出の修正）' : ''}</td><td>${esc(answerText(st, it, dept))}</td></tr>`).join('')}</tbody></table>`;
}

/** 提出前の確認（ダイアログの中身）。 */
export function precheckHtml(dept) {
  const st = S.state;
  const p = M.progress(st, dept);
  const un = M.unhandledReturns(st, dept);
  const blockers = M.submitBlockers(st, dept);
  const added = M.additionalItems(st, dept);
  const list = (title, its) => (its.length ? `<h3>${title}（${its.length}件）</h3><ul class="jump">${its.map((it) => `<li><button type="button" class="link" data-act="focus" data-item="${esc(it.key)}">${esc(it.label)}</button></li>`).join('')}</ul>` : '');
  return {
    body: `${blockers.length ? '<div class="alert warn">まだ提出できません。下の項目を確認してください。</div>' : '<div class="alert ok">すべての必須項目に入力があります。</div>'}
      <p>入力済み（必須） ${p.done} / ${p.required}${p.optionalEmpty ? `　任意で空欄 ${p.optionalEmpty}件（空欄のまま提出できます）` : ''}</p>
      ${list('未入力', p.missing)}${list('入力に誤り', p.errors)}${list('差戻しに未対応', un.map((r) => st.items[r.key]).filter(Boolean))}${list('提出後に追加された項目（再提出で提出値になります）', added)}`,
    foot: blockers.length ? '<button type="button" data-act="close-dialog">入力に戻る</button>'
      : `<button type="button" data-act="close-dialog">戻る</button><button type="button" class="primary" data-act="submit">${M.awaitingResubmission(st, dept) ? '再提出する' : '提出する'}</button>`,
  };
}
