// とりまとめ部署の画面：原票の登録、① 割当て、② 依頼、③ 進捗・集約、④ 出力。
import { describeCell, refOf, colName, REASON_LABEL } from '../lib/xlsx-layout.js';
import * as M from './model.js';
import { S, layout, answerUrl, originalText } from './store.js';
import { esc, fmtTime, deptBadge, ownerChip, gridHtml, legendHtml, answerText, formatAnswer, deptRelay, nextCheckHtml, tagHtml, deptIdHtml } from './ui.js';

const TABS = [['assign', '① 割当て'], ['request', '② 依頼'], ['progress', '③ 進捗・集約'], ['output', '④ 確認用Excel（ドラフト）']];

export function coordinatorHtml() {
  const st = S.state;
  if (!st.inquiry) return registerHtml();
  const tab = S.ui.tab;
  const body = { assign: assignHtml, request: requestHtml, progress: progressHtml, output: outputHtml }[tab]();
  return `<div class="inq-head"><h1>${esc(st.inquiry.title)}</h1>
    <p class="sub">原票：${esc(st.inquiry.sourceName)}（登録後は書き換えません）</p></div>
    <nav class="tabs" aria-label="とりまとめ部署の作業">${TABS.map(([id, label]) => `<button type="button" data-act="tab" data-tab="${id}"${id === tab ? ' aria-current="step"' : ''}>${label}</button>`).join('')}</nav>
    ${body}`;
}

// ---- 原票の登録 ----------------------------------------------------------
function registerHtml() {
  const err = S.ui.registerError;
  return `<h1>照会を始める（原票の登録）</h1>
  <p>国等から届いたExcel（原票）を登録します。原票は書き換えずに保管し、最後にその複製へ回答を書き込みます。</p>
  ${err ? `<div class="alert error" role="alert"><strong>この原票は扱えません。</strong><ul>${err.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>` : ''}
  <div class="cards2">
    <section class="card">
      <h2>架空の原票で試す</h2>
      <p>「地域デジタル化取組状況調査（架空）」。4シート・入力セル62個の検証用の様式です。</p>
      <button type="button" class="primary" data-act="load-sample">架空の原票を読み込む</button>
    </section>
    <section class="card">
      <h2>手元の .xlsx を選ぶ</h2>
      <p><strong>架空のデータだけ</strong>を使ってください。ファイルはこのブラウザの中だけで処理し、外部へ送信しません。</p>
      <label class="file">ファイルを選ぶ <input type="file" id="file" accept=".xlsx"></label>
      <p class="hint">対象外：旧形式（.xls）、マクロ付き（.xlsm）、パスワード付き、行を追加していく様式</p>
    </section>
  </div>`;
}

// ---- ① 割当て ------------------------------------------------------------
export function selectedRefs() {
  const sel = S.ui.sel;
  const sheet = layout().byName[S.ui.sheet];
  if (!sel || !sheet) return [];
  const out = [];
  for (let r = sel.r1; r <= sel.r2; r++) for (let c = sel.c1; c <= sel.c2; c++) {
    const ref = refOf(c, r);
    if (!sheet.covered.has(ref)) out.push(ref);
  }
  return out;
}
export const selectedKeys = () => selectedRefs().map((ref) => M.keyOf(S.ui.sheet, ref)).filter((k) => S.state.items[k]);
const selLabel = (sel) => (sel.c1 === sel.c2 && sel.r1 === sel.r2 ? refOf(sel.c1, sel.r1) : `${refOf(sel.c1, sel.r1)}:${refOf(sel.c2, sel.r2)}`);

/** 回答・割当ての対象にしていない非表示シートの案内（なければ空）。 */
function hiddenNoteHtml() {
  const hs = layout().hiddenSheets;
  if (!hs.length) return '';
  const label = (h) => `「${esc(h.name)}」（${h.state === 'hidden' ? '非表示' : '非表示 veryHidden'}）`;
  return `<p class="hint" data-testid="hidden-note"><strong>非表示のシートは、回答・割当ての対象にしていません：</strong>${hs.map(label).join('、')}。確認用Excelには、これらのシートも内容・数式・書式・表示状態を変えずに残ります。</p>`;
}

function assignHtml() {
  const st = S.state;
  const L = layout();
  if (!S.ui.sheet || !L.sheets.some((x) => x.name === S.ui.sheet)) S.ui.sheet = (L.sheets.find((s) => M.itemList(st).some((it) => it.sheet === s.name)) ?? L.sheets[0]).name;
  const sheet = L.byName[S.ui.sheet];
  const items = M.itemList(st);
  const unconfirmed = items.filter(M.isUnconfirmed);
  const self = items.filter((it) => it.depts.includes(M.COORDINATOR));
  const counts = (name) => {
    const all = items.filter((it) => it.sheet === name);
    return { all: all.length, un: all.filter(M.isUnconfirmed).length };
  };
  return `<div class="assign-layout">
    <section aria-label="原票">
      <div class="sheet-tabs" role="tablist">${L.sheets.map((s) => {
        const c = counts(s.name);
        return `<button type="button" role="tab" data-act="sheet" data-sheet="${esc(s.name)}" aria-selected="${s.name === sheet.name}">${esc(s.name)}<small>${c.all ? `入力${c.all}${c.un ? `・未確認${c.un}` : ''}` : '入力なし'}</small></button>`;
      }).join('')}</div>
      ${hiddenNoteHtml()}
      <p class="hint">セルをドラッグ（または Shift＋クリック）で範囲を選び、右の担当課を押します。行番号・列名・左上の角を押すと、行・列・シート全体を選べます。</p>
      <div class="range-row"><label for="range-input">範囲を番地で指定</label><input type="text" id="range-input" placeholder="例 C5:D8" autocomplete="off" size="10"><button type="button" data-act="select-range">選択</button></div>
      <div class="grid-wrap" id="assign-grid">${gridHtml(sheet, { state: st, assign: true })}</div>
      ${legendHtml()}
    </section>
    <aside class="panel" aria-label="割当て">
      <div class="stat-row">
        <div><b>${items.length}</b><span>入力セル</span></div>
        <div><b>${items.length - unconfirmed.length}</b><span>担当確定</span></div>
        <div><b data-testid="unconfirmed-count">${unconfirmed.length}</b><span>担当未確認</span></div>
        <div title="自課（${esc(M.deptName(M.COORDINATOR))}）が回答する項目。複数課項目に自課が含まれるものも数えます"><b data-testid="self-count">${self.length}</b><span>うち自課担当</span></div>
        <div title="一括割当ての処理を行った回数（例：10範囲を割り当てれば10回）。クリックやドラッグの回数ではありません"><b data-testid="assign-ops">${st.counters.assignOps}</b><span>割当て処理（回）</span></div>
      </div>
      ${S.ui.lastChange ? `<div class="alert ${S.ui.lastChange.depts.some((d) => d.resubmit) ? 'warn' : 'ok'}" role="status" data-testid="last-change"><strong>受付開始後の変更を記録しました</strong>${changeHtml(S.ui.lastChange)}</div>` : ''}
      ${migrationHtml()}
      ${unconfirmedHtml()}
      <div id="sel-panel">${selPanelHtml()}</div>
      <details class="demo"><summary>デモ用ショートカット</summary>
        <p class="hint">架空の原票専用。設計資料の例（9範囲）に自課が回答する基本情報（1範囲）を加え、10範囲を10回の一括割当て処理として割り当てます（ボタンを押す操作は1回です）。</p>
        <button type="button" data-act="sample-assign">例の割当てを適用する</button>
      </details>
      <p class="next"><button type="button" class="primary" data-act="tab" data-tab="request">依頼内容の確認へ →</button></p>
    </aside></div>`;
}

/** 選択範囲に対する操作のパネル（選択が変わるたびに、ここだけ描き直す）。 */
export function selPanelHtml() {
  const st = S.state;
  const sel = S.ui.sel;
  if (!sel) return '<p class="empty">左の表で範囲を選ぶと、ここに操作が表示されます。</p>';
  const sheet = layout().byName[S.ui.sheet];
  const refs = selectedRefs();
  const keys = selectedKeys();
  const addable = refs.filter((ref) => !st.items[M.keyOf(sheet.name, ref)] && !sheet.cells.get(ref)?.isFormula);
  const one = keys.length === 1 ? st.items[keys[0]] : null;
  const others = M.DEPTS.filter((d) => d.id !== M.COORDINATOR);
  return `<h2>選択中：${esc(sheet.name)} ${selLabel(sel)}<small>入力セル ${keys.length}個</small></h2>
  ${keys.length ? `
    <h3>担当課を割り当てる</h3>
    <div class="dept-buttons">${others.map((d) => `<button type="button" class="chip-btn c-${d.id}" data-act="assign" data-dept="${d.id}">${esc(d.name)}</button>`).join('')}
      <button type="button" class="chip-btn c-dx" data-act="assign" data-dept="${M.COORDINATOR}">自課（${esc(M.deptName(M.COORDINATOR))}）が回答する</button>
      <button type="button" class="chip-btn c-none" data-act="assign" data-dept="">担当未確認に戻す</button></div>
    <details class="multi"><summary>複数課で回答する項目にする</summary>
      <div class="checks">${M.DEPTS.map((d) => `<label><input type="checkbox" name="multi" value="${d.id}"> ${esc(d.name)}${d.id === M.COORDINATOR ? '（自課）' : ''}</label>`).join('')}</div>
      <button type="button" data-act="assign-multi">選んだ課に割り当てる</button>
    </details>
    <h3>その他</h3>
    <div class="btn-row">
      <button type="button" data-act="optional" data-v="1">任意項目にする</button>
      <button type="button" data-act="optional" data-v="0">必須に戻す</button>
      <button type="button" data-act="remove-input">入力不要にする</button>
    </div>
    <p class="hint">「担当未確認に戻す」はどの課にも依頼しない状態に、「入力不要にする」は回答の対象から外します。</p>` : '<p class="empty">この範囲に入力セルはありません。</p>'}
  ${addable.length ? `<div class="btn-row"><button type="button" data-act="add-input">入力セルにする（${addable.length}セル）</button></div>` : ''}
  ${one ? `<h3>見出し・型（自動抽出。違っていたら直す）</h3>
    <label class="fld">見出し<input type="text" data-edit="label" value="${esc(one.label)}"></label>
    <label class="fld">型<select data-edit="type">${Object.entries(M.TYPE_LABEL).filter(([t]) => t !== 'choice' || one.options).map(([t, l]) => `<option value="${t}"${t === one.type ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="fld">補足・記入例（任意）<input type="text" data-edit="note" value="${esc(one.note)}" placeholder="例：4月1日時点の件数"></label>
    ${originalText(one) ? `<p class="hint" data-testid="sel-orig">原票の内容：<span class="orig">${esc(originalText(one))}</span>（割り当てても変わりません。回答がなければ、出力でもそのまま残ります）</p>` : ''}
    <p class="hint">担当：${ownerChip(one)}${one.optional ? '　任意項目' : ''}　候補の根拠：${one.reasons.map((r) => REASON_LABEL[r] ?? '手動で追加').join('・') || '手動で追加'}${one.options ? `<br>選択肢：${esc(one.options.join('／'))}` : ''}</p>`
    : keys.length ? `<h3>見出し（自動抽出）</h3><ul class="labels">${keys.slice(0, 4).map((k) => `<li>${esc(st.items[k].cell)}　${esc(st.items[k].label)}${originalText(st.items[k]) ? `　<span class="orig">${esc(originalText(st.items[k]))}</span>` : ''}</li>`).join('')}${keys.length > 4 ? `<li>ほか ${keys.length - 4} 項目</li>` : ''}</ul><p class="hint">1セルだけ選ぶと、見出し・型・補足を直せます。</p>` : ''}`;
}

export function addSelectedAsInput() {
  const st = S.state;
  const L = layout();
  const sheet = L.byName[S.ui.sheet];
  const isInput = (ref) => !!st.items[M.keyOf(sheet.name, ref)];
  let n = 0;
  for (const ref of selectedRefs()) {
    if (isInput(ref) || sheet.cells.get(ref)?.isFormula) continue;
    M.addItem(st, { ...describeCell(L, sheet.name, ref, isInput), reasons: ['manual'] });
    n++;
  }
  return n;
}

// ---- 担当未確認 ------------------------------------------------------------------
/** 担当未確認の項目の一覧。押すと割当て画面で、その項目のシート・セルを選んだ状態になる。 */
export function unconfirmedListHtml(limit = 50) {
  const un = M.unconfirmedItems(S.state);
  if (!un.length) return '';
  return `<ul class="unconfirmed-list" data-testid="unconfirmed-list">${un.slice(0, limit).map((it) => `<li><button type="button" class="link" data-act="goto-item" data-key="${esc(it.key)}">${esc(it.sheet)} ${esc(it.cell)}　${esc(it.label)}</button>${it.optional ? '<span class="opt">任意</span>' : ''}</li>`).join('')}
    ${un.length > limit ? `<li>ほか ${un.length - limit} 項目（シートのタブに件数を表示しています）</li>` : ''}</ul>`;
}
function unconfirmedHtml() {
  const n = M.unconfirmedItems(S.state).length;
  if (!n) return '';
  const opened = S.state.inquiry.opened;
  return `<section class="alert warn" data-testid="unconfirmed"><strong>担当未確認の項目が ${n}件 あります。</strong>
    ${opened ? 'どの課の回答対象にもならず、確認用Excelにも書き込みません（原票のまま）。' : '受付を始める前に、担当課を割り当てるか、自課で回答するか、入力不要にしてください（任意項目も同じです）。'}
    ${unconfirmedListHtml()}</section>`;
}
/** 旧形式から移行したときの案内（受付開始済みの照会で、空の担当を自課担当にした）。 */
function migrationHtml() {
  const m = S.state.ownerMigration;
  if (!m?.keys?.length) return '';
  return `<section class="alert warn" role="status" data-testid="owner-migration"><strong>担当の扱いを移行しました（旧バージョンの保存データ）。</strong>
    旧バージョンでは、担当を割り当てていない項目を自課（${esc(M.deptName(M.COORDINATOR))}）が回答する扱いでした。受付開始済みだったため、その ${m.keys.length}項目を<strong>自課担当</strong>として移行しました（回答・提出値・差戻し・確定値はそのままです）。必要に応じて、担当を見直してください。
    <div class="btn-row"><button type="button" data-act="dismiss-migration">確認した（この案内を閉じる）</button></div></section>`;
}

// ---- 受付開始後の変更 --------------------------------------------------------
const refsText = (refs) => refs.map((r) => `${r.sheet} ${r.cell}「${r.label}」`).join('、');
/** 変更1件で影響した課・項目と、再提出が必要になったか。 */
export function changeHtml(rec) {
  return `<ul class="change-list">${rec.depts.map((d) => {
    const parts = [
      d.added.length && `追加 ${d.added.length}項目：${refsText(d.added)}`,
      d.removed.length && `除外 ${d.removed.length}項目：${refsText(d.removed)}`,
      d.required.length && `必須に変更 ${d.required.length}項目：${refsText(d.required)}`,
      d.optional.length && `任意に変更 ${d.optional.length}項目：${refsText(d.optional)}`,
    ].filter(Boolean);
    const state = d.before === d.after ? esc(`状態は変わりません（${d.after}）`) : `${esc(d.before)} → <b>${esc(d.after)}</b>`;
    return `<li><b>${esc(M.deptName(d.dept))}</b>：${esc(parts.join('／'))}<br><span class="${d.resubmit ? '' : 'muted'}">${d.resubmit ? '<b>再提出が必要</b>　' : ''}${state}</span></li>`;
  }).join('')}${rec.unconfirmed?.length ? `<li><b>担当未確認</b>：${esc(`${rec.unconfirmed.length}項目：${refsText(rec.unconfirmed)}`)}<br><span class="muted">どの課の回答対象にもならず、確認用Excelにも書き込みません</span></li>` : ''}</ul>`;
}

function changesHtml() {
  const recs = (S.state.changes ?? []).slice(-5).reverse();
  if (!recs.length) return '';
  return `<details class="hist" data-testid="changes"${recs[0].depts.some((d) => d.resubmit) ? ' open' : ''}><summary>受付開始後の担当・入力対象の変更（直近 ${recs.length}件／全 ${S.state.changes.length}件）</summary>
    ${recs.map((r) => `<p><b>${fmtTime(r.at)}</b> ${esc(r.action)}</p>${changeHtml(r)}`).join('')}</details>`;
}

// ---- ② 依頼 --------------------------------------------------------------
function requestHtml() {
  const st = S.state;
  const items = M.itemList(st);
  const un = M.unconfirmedItems(st).length;
  const blockers = M.openBlockers(st);
  const rows = M.DEPTS.map((d) => {
    const mine = M.itemsOf(st, d.id);
    return `<tr><th scope="row">${esc(d.name)}${d.id === M.COORDINATOR ? '（自課）' : ''}</th><td class="num">${mine.length}</td><td class="num">${mine.filter((it) => it.optional).length}</td><td class="num">${mine.filter(M.isMulti).length}</td></tr>`;
  }).join('');
  return `<h2>依頼内容の確認</h2>
  <table class="tbl narrow" data-testid="request-counts"><thead><tr><th>課</th><th>担当項目</th><th>うち任意</th><th>うち複数課項目</th></tr></thead><tbody>${rows}
    <tr class="${un ? 'has-caution' : ''}"><th scope="row">担当未確認</th><td class="num" data-testid="request-unconfirmed">${un}</td><td class="num">${M.unconfirmedItems(st).filter((it) => it.optional).length}</td><td class="num">－</td></tr></tbody></table>
  <p class="hint">入力セルは ${items.length} 個です。複数課項目は関係する課それぞれに数えています。担当未確認の項目は、どの課にも依頼しません。</p>
  ${migrationHtml()}
  ${un ? `<section class="alert ${st.inquiry.opened ? 'warn' : 'error'}" data-testid="open-blockers"><strong>${st.inquiry.opened ? `担当未確認の項目が ${un}件 あります。` : '担当未確認の項目があるため、まだ受付を始められません。'}</strong>
    ${st.inquiry.opened ? 'どの課の回答対象にもならず、確認用Excelにも書き込みません。' : '下の一覧から原票の該当セルを開き、担当課を割り当てるか、自課で回答するか、入力不要にしてください（任意項目も同じです）。'}
    ${unconfirmedListHtml()}</section>` : ''}
  <label class="fld inline">庁内締切 <input type="date" id="deadline" value="${esc(st.inquiry.deadline)}"></label>
  ${st.inquiry.opened ? `
    <div class="alert ok" role="status">回答の受付を始めました。下の依頼文は、<strong>コピーの使い勝手を試すためのデモ専用</strong>です。</div>
    <div class="alert warn" role="note"><strong>この文面は実際の依頼には使えません。</strong>このPoCは1台の端末・同じブラウザの中だけで動き、別の端末でリンクを開いても回答内容は共有されません。実際のメール送信・自動通知・共有の機能もありません（実運用では、同様の文面を既存のメール／グループウェアで人が送る想定です）。</div>
    <h3>依頼文（デモ専用・共通リンク入り）</h3>
    <textarea class="copytext" id="request-text" readonly rows="14">${esc(M.requestText(st, answerUrl()))}</textarea>
    <div class="btn-row"><button type="button" class="primary" data-act="copy" data-copy="request">依頼文をコピー</button>
      <button type="button" data-act="tab" data-tab="progress">進捗・集約へ →</button></div>
    <p class="hint">リンクは照会ごとに共通の1本です。開いた人が所属課を選ぶと、その課の項目だけが表示されます。このPoCでは、同じ端末・同じブラウザで開いたときだけ回答内容が見えます。</p>`
    : `<div class="btn-row"><button type="button" class="primary" data-act="open"${blockers.length ? ' disabled' : ''}>回答の受付を始める</button>${blockers.length ? `<span class="hint">${esc(blockers.join('。'))}</span>` : ''}</div><p class="hint">受付を始めると、回答部署の画面で入力できるようになり、依頼文が表示されます。</p>`}`;
}

// ---- ③ 進捗・集約 ---------------------------------------------------------
function progressHtml() {
  const st = S.state;
  if (!st.inquiry.opened) return '<p class="empty">まだ回答の受付を始めていません。「② 依頼」で受付を始めてください。</p>';
  const late = M.reminderText(st, answerUrl()).depts;
  const depts = M.DEPTS.filter((d) => M.itemsOf(st, d.id).length);
  const prog = Object.fromEntries(depts.map((d) => [d.id, M.progress(st, d.id)]));
  // 入力済み（必須）の棒は、全課共通の原点0と上限（必須項目数の最大）で描く。全課0なら棒を出さず実数だけ示す
  const scaleMax = Math.max(0, ...depts.map((d) => prog[d.id].required));
  const rows = depts.map((d) => {
    const p = prog[d.id];
    const open = M.openReturns(st, d.id).length;
    const stt = M.deptStatus(st, d.id);
    const added = M.additionalItems(st, d.id);
    const waiting = M.needsResubmission(st, d.id) ? '前回提出値を確認できないため再提出が必要'
      : open || added.length ? `再提出待ち（単独担当項目は前回提出値を使用${added.length ? `。提出後に追加された ${added.length}項目：${added.map((it) => `${it.sheet} ${it.cell}`).join('、')}` : ''}）`
        : stt === 'modified' ? `再提出待ち（提出後に修正した未提出の項目 ${M.unsentEdits(st, d.id).length}件。前回提出値を使用）` : '';
    return `<tr data-dept-row="${d.id}"><th scope="row">${esc(d.name)}${d.id === M.COORDINATOR ? '（自課）' : ''}</th><td data-label="状態">${deptBadge(st, d.id)}${waiting ? `<div class="muted">${esc(waiting)}</div>` : ''}</td>
      <td data-label="次に確認" data-testid="next-check">${nextCheckHtml(deptRelay(st, d.id).next, '提出済み・この課の次の作業なし')}</td>
      <td class="num lane-cell" data-label="入力済み（必須）">${p.done} / ${p.required}${laneBarHtml(p, scaleMax)}${p.optionalEmpty ? `<small>（任意の空欄 ${p.optionalEmpty}）</small>` : ''}</td>
      <td data-label="最終提出">${fmtTime(st.submitted[d.id])}</td>
      <td class="ops">${open ? `<button type="button" data-act="copy" data-copy="return" data-dept="${d.id}">差戻しの連絡文をコピー（${open}件）</button>` : ''}
        ${d.id === M.COORDINATOR && stt !== 'submitted' ? '<button type="button" data-act="goto-own">自課の回答を入力する</button>' : ''}</td></tr>`;
  }).join('');
  const un = M.unconfirmedItems(st).length;
  return `<section><h2>進捗</h2>
    ${un ? `<div class="alert warn" data-testid="progress-unconfirmed"><strong>担当未確認の項目が ${un}件 あります。</strong>どの課の回答・提出・集約の対象にもならず、確認用Excelにも書き込みません。${unconfirmedListHtml()}</div>` : ''}
    <table class="tbl" data-testid="progress"><thead><tr><th>課</th><th>状態</th><th>次に確認すること</th><th class="lane-head">入力済み（必須）${scaleMax ? `<span class="lane-axis" aria-hidden="true"><span>0</span><span>${scaleMax}件</span></span><small class="lane-axis-note">棒は件数。全課共通の目盛り</small>` : ''}</th><th>最終提出日時</th><th></th></tr></thead><tbody>${rows}</tbody></table>
    <div class="btn-row">${late.length ? `<button type="button" data-act="copy" data-copy="reminder">催促文をコピー（未提出・追加回答待ち ${late.length}課：${esc(late.map((d) => d.name).join('・'))}）</button>` : '<span class="hint">催促対象の課はありません。</span>'}</div>
    ${changesHtml()}
    <p class="hint">催促文・差戻しの連絡文のコピーも<strong>デモ専用</strong>です（冒頭に「${esc(M.DEMO_HEADING)}」が付き、実際の連絡には使えません。別の端末とは共有されません）。提出されると、この表に自動で反映されます。</p>
    <details class="demo"><summary>デモ用ショートカット</summary>
      <p class="hint">架空の原票専用。まだ提出していない課に回答例を入力し、提出済みにします。</p>
      <button type="button" data-act="sample-answers">回答例を入力して全課を提出済みにする</button></details>
  </section>
  <section><h2>回答の確認</h2>${reviewHtml()}</section>`;
}

/**
 * 入力済み（必須）の棒（三村のハーレー）。目盛りは全課共通（0〜scaleMax件）で、同じ件数は同じ長さになる。
 * 枠＝その課の必須項目数、塗り＝入力済み（該当なしを含む）。任意項目・担当未確認・差戻しは棒に載せない。
 * 値は棒の前の「入力済み / 必須」の文字で読めるため、棒は装飾として読み上げない。
 */
function laneBarHtml(p, scaleMax) {
  if (!scaleMax) return '';
  if (!p.required) return '<small class="lane-none">必須項目なし（割合は算出不可）</small>';
  const pct = (n) => `${(n / scaleMax) * 100}%`;
  return `<span class="lane-track" aria-hidden="true"><span class="lane-req" style="width:${pct(p.required)}"><span class="lane-done" style="width:${(p.done / p.required) * 100}%"></span></span></span>
    <small class="lane-scale">目盛り 0〜${scaleMax}件（全課共通）</small>`;
}

function historyHtml(key, dept) {
  const st = S.state;
  const recs = st.returns.filter((r) => r.key === key && (!dept || r.dept === dept));
  const eds = st.edits.filter((e) => e.key === key && (!dept || e.dept === dept));
  if (!recs.length && !eds.length) return '';
  return `<details class="hist"><summary>履歴 ${recs.length + eds.length}件</summary><ul>
    ${recs.map((r) => `<li>${fmtTime(r.at)} 差戻し「${esc(r.reason)}」→ ${r.dropped ? `${fmtTime(r.resolvedAt)} ${r.dropped === 'removed' ? '入力不要にしたため' : `${esc(M.deptName(r.dept))}の担当から外れたため`}回答不要（解消扱い）` : r.resolved ? `${fmtTime(r.resolvedAt)} 再提出で解消（${r.before === r.after ? `値は変更なし${r.reply ? `／返答「${esc(r.reply)}」` : ''}` : `${esc(r.before || '空欄')} → ${esc(r.after || '空欄')}`}）` : '未解消'}</li>`).join('')}
    ${eds.map((e) => `<li>${fmtTime(e.at)} とりまとめ課が修正（${esc(e.before || '空欄')} → ${esc(e.after || '空欄')}）</li>`).join('')}</ul></details>`;
}

/**
 * 複数課項目の内訳1課分：回答、その課の状態、この項目の差戻し（未解消・解消済みの結果）、履歴、この課だけへの差戻し。
 * 集約全体の注意（確定値の状態）は行の右端に別に出す。
 */
function partHtml(st, it, d) {
  const recs = M.returnsOf(st, it.key, d);
  const open = recs.find((r) => !r.resolved);
  const last = recs.find((r) => r.resolved);
  const status = M.deptStatus(st, d);
  const notes = [];
  if (open) notes.push(`<span class="part-returned">差戻し中（未解消）：${esc(open.reason)}</span>${open.reply.trim() ? `<span class="muted">／返答（未提出）：${esc(open.reply)}</span>` : ''}`);
  else if (last?.dropped) notes.push('<span class="muted">以前の差戻しは担当対象外になったため回答不要として解消</span>');
  else if (last) notes.push(`<span class="muted">差戻し「${esc(last.reason)}」→ ${last.before === last.after ? `値は変更なしで再提出${last.reply ? `（返答「${esc(last.reply)}」）` : ''}` : `再提出で修正（${esc(last.before || '空欄')} → ${esc(last.after || '空欄')}）`}</span>`);
  if (!open && status !== 'submitted') notes.push(`<span class="muted">課の状態：${esc(M.statusLabel(st, d))}</span>`);
  const blocker = M.returnBlocker(st, it.key, d);
  // 絞り込みの課と一致する回答には、印と文字を添える（他課の回答も消さずに残す）
  const match = S.ui.filter === d;
  return `<li data-part="${d}"${match ? ' class="part-match"' : ''}>${deptIdHtml(d)}${match ? '<span class="match-mark">◆ 絞り込み中の課</span>' : ''}：<span class="part-ans">${reviewAnswerHtml(st, it, d)}</span>
    ${notes.length ? `<div class="part-notes">${notes.join('<br>')}</div>` : ''}
    <div class="btn-row">${blocker ? '' : `<button type="button" data-act="return" data-key="${esc(it.key)}" data-dept="${d}">この課に差し戻す</button>`}</div>
    ${historyHtml(it.key, d)}</li>`;
}

function reviewAnswerHtml(st, it, dept) {
  const answer = M.submittedAnswerOf(st, it.key, dept);
  const draft = esc(answerText(st, it, dept)) || '空欄';
  const added = M.additionalItems(st, dept).some((x) => x.key === it.key);
  if (answer === undefined) return `<span class="muted">${added ? '提出後に追加・再提出待ち（編集中）' : '編集中（有効な提出値なし）'}：</span>${draft}`;
  const shown = esc(formatAnswer(it, answer)) || '空欄';
  if (!M.awaitingResubmission(st, dept)) return shown;
  const label = st.submittedAnswers[dept][it.key].correction ? '前回採用値（とりまとめ課修正）' : '前回提出値';
  const difference = M.differsFromSubmitted(st, it, dept)
    ? `<br><span class="muted">編集中（前回と異なる）：</span>${draft}` : '';
  return `<span class="muted">${label}：</span>${shown}${difference}`;
}

/** 複数課項目のまとめ方の案内。合計の候補は、単純合計できると設定した数値型の項目だけ（判定は業務モデルの canSum）。 */
function aggregationGuideHtml(it, sug, ready) {
  const note = sug?.note && ready ? `<p class="hint" data-testid="merge-note">候補の対象：${esc(sug.depts.map(M.deptName).join('・'))}。${esc(sug.note)}。</p>` : '';
  if (it.type === 'number') {
    return `<label class="check small"><input type="checkbox" data-summable="${esc(it.key)}"${M.canSum(it) ? ' checked' : ''}> この項目は単純合計できる（同じ単位で、課の間で重複のない件数・金額など）</label>
      ${M.canSum(it) ? note : '<p class="hint" data-testid="merge-guide">合計できるか未確認のため、合計の候補は出しません。平均・単価・比率などは、各課の提出値と算出根拠を確認して確定値を入力してください。</p>'}`;
  }
  if (it.type === 'percent') return '<p class="hint" data-testid="merge-guide">割合の項目です。各課の値は単純に合計できません。分母・分子や算出根拠を確認し、確定値を入力してください。</p>';
  if (it.type === 'text') return note;
  return '<p class="hint" data-testid="merge-guide">各課の提出値を確認して、確定値を入力してください。</p>';
}

function reviewHtml() {
  const st = S.state;
  const f = S.ui.filter;
  const rows = [];
  for (const it of M.itemList(st)) {
    const owners = M.ownersOf(it);
    const pos = tagHtml(it);
    if (M.isUnconfirmed(it)) {
      if (f !== 'caution' && f !== 'all') continue;
      rows.push(`<tr class="has-caution" data-unconfirmed="1" data-item-row="${esc(it.key)}"><td class="pos">${pos}</td><td data-label="見出し">${esc(it.label)}${it.optional ? ' <span class="opt">任意</span>' : ''}</td>
        <td data-label="回答課"><span class="chip c-none">未確認</span></td><td class="ans" data-label="回答"><span class="muted">回答の対象外</span></td>
        <td class="caution" data-label="注意・操作">担当未確認：どの課にも依頼していないため、確認用Excelには書き込みません（原票のまま）
          <div class="btn-row"><button type="button" data-act="goto-item" data-key="${esc(it.key)}">担当を決める</button></div></td></tr>`);
      continue;
    }
    if (M.isMulti(it)) {
      const fin = st.finals[it.key];
      const fs = M.finalStatus(st, it);
      const ready = M.allOwnersSubmitted(st, it);
      const sug = M.mergeSuggestion(st, it);
      const waiting = M.waitingOwners(st, it).map((w) => `${M.deptName(w.dept)}（${w.why}）`);
      const caution = {
        none: `確定値が未設定${waiting.length ? `（有効な提出値を待っています：${waiting.join('・')}）` : ''}`,
        waiting: `確定値はありますが、有効な提出値を待っているため書き出しません（${waiting.join('・')}）`,
        stale: '確定した後に回答または担当課の構成が変わりました。回答を見直して、確定し直してください（それまで書き出しません）',
        recheck: '合計の候補で確定した値ですが、単純合計できる項目として設定されていない（または設定が変わった）ため書き出しません。値を再確認して、確定し直してください',
        ok: '',
      }[fs];
      const guide = aggregationGuideHtml(it, sug, ready);
      if (f === 'caution' ? !caution : f !== 'all' && !owners.includes(f)) continue;
      const parts = owners.map((d) => partHtml(st, it, d)).join('');
      const waitingNames = M.waitingOwners(st, it).map((w) => M.deptName(w.dept));
      const coord = `${M.deptName(M.COORDINATOR)}（とりまとめ）`;
      // 次に確認すること：有効な提出値がそろうまでは待っている課、そろったらとりまとめ部署。確定済みなら次の作業なし
      const next = fs === 'ok' ? null : waitingNames.length ? { who: waitingNames.join('・'), text: '有効な提出値を渡す（提出・再提出）' }
        : { who: coord, text: fs === 'none' ? '各課の提出値を確認して確定値を確定する' : '回答を見直して確定し直す' };
      rows.push(`<tr class="multi-row${caution ? ' has-caution' : ''}" data-final-status="${fs}" data-item-row="${esc(it.key)}"><td class="pos">${pos}</td><td data-label="見出し">${esc(it.label)}<br><span class="chip c-multi">複数${owners.length}課</span></td>
        <td colspan="2" class="multi-cell"><div class="relay relay-multi${next ? '' : ' done'}">
          <div class="relay-from"><span class="relay-role">渡す側：各担当課の提出値</span><ul class="parts">${parts}</ul></div>
          ${next ? '<span class="relay-arrow" aria-hidden="true"></span>' : ''}
          <div class="relay-to"><span class="relay-role">受け取る側：${esc(coord)}が確定する値</span>
          ${guide}
          <label class="fld">確定値（原票に書く値）
            ${it.type === 'text' ? `<textarea rows="3" data-final="${esc(it.key)}">${esc(fin?.raw ?? '')}</textarea>` : `<input type="text" inputmode="decimal" data-final="${esc(it.key)}" value="${esc(fin?.raw ?? '')}">`}</label>
          <div class="btn-row">${sug && ready ? `<button type="button" data-act="final-suggest" data-key="${esc(it.key)}">${esc(sug.by === 'sum' ? `${sug.label}＝${sug.raw} を採用` : '各課の回答を連結して入れる')}</button>` : ''}
            <button type="button" class="primary" data-act="final-set" data-key="${esc(it.key)}"${ready ? '' : ' disabled'}>${fs === 'stale' || fs === 'recheck' ? 'この値で確定し直す' : 'この値で確定'}</button>
            ${fs === 'ok' ? `<span class="okmark">確定済み</span><span class="muted">（${esc(M.FINAL_BY[fin.by] ?? M.FINAL_BY.manual)}）</span>` : fin ? `<span class="muted">前回の確定値（${esc(M.FINAL_BY[fin.by] ?? M.FINAL_BY.manual)}。いまは使いません）</span>` : ''}
            ${fin ? `<button type="button" class="link" data-act="final-clear" data-key="${esc(it.key)}">確定を取り消す</button>` : ''}</div>
          ${ready ? '' : '<p class="hint">すべての担当課からこの項目の有効な提出値がそろうと確定できます。</p>'}</div>
          <p class="relay-next" data-testid="multi-next">${next ? `<span class="relay-role">次に確認</span>${nextCheckHtml(next)}` : nextCheckHtml(null, '確定済み。次の作業はありません')}</p></div></td>
        <td class="caution" data-label="注意">${esc(caution)}</td></tr>`);
      continue;
    }
    const d = owners[0];
    const p = M.parsed(st, it, d);
    const open = st.returns.find((r) => !r.resolved && r.key === it.key && r.dept === d);
    const last = [...st.returns].reverse().find((r) => r.resolved && r.key === it.key && r.dept === d);
    const status = M.deptStatus(st, d);
    const hasAnswer = M.submittedAnswerOf(st, it.key, d) !== undefined;
    const notes = [];
    const added = M.additionalItems(st, d).some((x) => x.key === it.key);
    if (M.needsResubmission(st, d)) notes.push('前回提出値を確認できないため再提出が必要');
    else if (added) notes.push(`提出後に追加された項目（${M.statusLabel(st, d)}。再提出まで書き出しません）`);
    else if (M.awaitingResubmission(st, d)) notes.push(`再提出待ち（${M.resubmitReason(st, d)}）`);
    if (open) notes.push(`差戻し中（未解消）：${open.reason}`);
    else if (last?.dropped) notes.push('以前の差戻しは担当対象外になったため回答不要として解消');
    else if (last) notes.push(last.before === last.after ? `差戻しに返答あり：${last.reply}` : `差戻し後に修正あり（${last.before || '空欄'} → ${last.after || '空欄'}）`);
    else if (p.state === 'error') notes.push(`入力に誤り：${p.error}`);
    const caution = notes.join('／');
    if (f === 'caution' ? !caution : f !== 'all' && f !== d) continue;
    rows.push(`<tr class="${caution ? 'has-caution' : ''}" data-item-row="${esc(it.key)}"><td class="pos">${pos}</td><td data-label="見出し">${esc(it.label)}${it.optional ? ' <span class="opt">任意</span>' : ''}</td>
      <td data-label="回答課">${esc(M.deptName(d))}</td>
      <td class="ans" data-label="回答">${reviewAnswerHtml(st, it, d)}${historyHtml(it.key, d)}</td>
      <td class="caution" data-label="注意・操作">${esc(caution)}
        <div class="btn-row">${!M.returnBlocker(st, it.key, d) ? `<button type="button" data-act="return" data-key="${esc(it.key)}" data-dept="${d}">差戻し</button>` : ''}
          ${hasAnswer && status === 'submitted' ? `<button type="button" data-act="edit" data-key="${esc(it.key)}" data-dept="${d}">編集</button>` : ''}</div></td></tr>`);
  }
  return `<label class="fld inline">表示 <select id="filter">
      <optgroup label="項目の状態"><option value="caution"${f === 'caution' ? ' selected' : ''}>注意のある項目だけ</option>
      <option value="all"${f === 'all' ? ' selected' : ''}>すべて</option></optgroup>
      <optgroup label="回答課（複数課の項目は他課の回答も残す）">${M.DEPTS.filter((d) => M.itemsOf(st, d.id).length).map((d) => `<option value="${d.id}"${f === d.id ? ' selected' : ''}>${esc(d.name)}の項目</option>`).join('')}</optgroup></select></label>
    ${rows.length ? `<table class="tbl review" data-testid="review"><thead><tr><th>項目（シート・セル）</th><th>見出し</th><th>回答課</th><th>回答</th><th>注意・操作</th></tr></thead><tbody>${rows.join('')}</tbody></table>`
    : `<p class="empty">${f === 'caution' ? '注意のある項目はありません。' : '該当する項目はありません。'}</p>`}`;
}

// ---- ④ 確認用Excel（ドラフト） -----------------------------------------------
function outputHtml() {
  const st = S.state;
  const plan = M.outputPlan(st);
  const total = M.itemList(st).length;
  const o = S.ui.output;
  return `<h2>確認用Excel（ドラフト）：出力前の確認</h2>
  <div class="alert warn" data-testid="demo-notice"><strong>デモの確認用ファイルです。正式提出には使用しないでください。</strong> Microsoft Excel実機での開封・再計算・保存、および提出先での受理は未確認です（出力方式は条件付き採用：<a href="https://github.com/YanTKYS/poc-lab/blob/main/inquiry-workflow/EXCEL.md" rel="noopener">検証記録</a>）。</div>
  ${hiddenNoteHtml()}
  <div class="stat-row wide">
    <div><b data-testid="plan-writes">${plan.writes.length}</b><span>書き込むセル（全 ${total}）</span></div>
    <div><b data-testid="plan-pending">${plan.pending.length}</b><span>書き込まない（未提出・未回答・未確定など）</span></div>
    <div><b data-testid="plan-cautions">${plan.cautions.length}</b><span>注意</span></div>
    <div><b>${plan.skippedOptional}</b><span>任意で空欄</span></div>
  </div>
  <p data-testid="plan-summary"><strong>書き込む ${plan.writes.length}件／書き込まない ${plan.pending.length}件（未提出・未回答・未確定など）／注意 ${plan.cautions.length}件。</strong>${plan.skippedOptional ? `任意項目で空欄の ${plan.skippedOptional}件は、別に数えています（空欄のまま）。` : ''}出力する前に、下の「書き込まない項目」と「注意」を確認してください。</p>
  ${backNoteHtml(plan)}
  ${plan.pending.length ? `<h3 id="plan-pending-list" tabindex="-1">書き込まない項目（原票のセルはそのまま残ります）</h3><table class="tbl plan-pending" data-testid="plan-pending-list"><thead><tr><th>位置</th><th>見出し</th><th>理由</th><th>原票の内容（そのまま残る）</th><th>確認・修正先</th></tr></thead><tbody>
    ${plan.pending.map((p) => `<tr data-plan-key="${esc(p.item.key)}"><td data-label="位置">${esc(p.item.sheet)} ${esc(p.item.cell)}</td><td data-label="見出し">${esc(p.item.label)}</td><td data-label="理由">${esc(p.why)}</td><td data-label="原票の内容">${originalText(p.item) ? `<span class="orig">${esc(originalText(p.item))}</span>` : '<span class="muted">（空欄）</span>'}</td><td data-label="確認・修正先"><div class="fix-btns">${fixButtonsHtml(st, p, 'pending')}</div></td></tr>`).join('')}</tbody></table>` : ''}
  ${plan.cautions.length ? `<h3 id="plan-cautions-list" tabindex="-1">注意</h3><ul class="plan-cautions" data-testid="plan-cautions-list">${plan.cautions.map((c) => `<li data-plan-key="${esc(c.item.key)}">${esc(c.item.sheet)} ${esc(c.item.cell)}　${esc(c.item.label)}：${esc(c.why)}<div class="fix-btns">${fixButtonsHtml(st, c, 'cautions')}</div></li>`).join('')}</ul>` : ''}
  <label class="check"><input type="checkbox" id="na-text"${st.inquiry.naAsText ? ' checked' : ''}> 文章の項目の「該当なし」は、文言「該当なし」として書く（外すと空欄。数値・日付・選択の項目は常に空欄）</label>
  <details${plan.writes.length && plan.writes.length <= 12 ? ' open' : ''}><summary>書き込む内容の一覧（${plan.rows.length}セル）</summary>
    <table class="tbl" data-testid="plan-rows"><thead><tr><th>シート</th><th>セル</th><th>見出し</th><th>書き込む値</th><th>回答元</th></tr></thead><tbody>
    ${plan.rows.map((r) => `<tr><td>${esc(r.item.sheet)}</td><td>${esc(r.item.cell)}</td><td>${esc(r.item.label)}</td><td class="ans">${esc(r.shown)}</td><td>${esc(r.source)}</td></tr>`).join('')}</tbody></table></details>
  <div class="btn-row"><button type="button" class="primary" data-act="export"${plan.writes.length ? '' : ' disabled'}>確認用Excelを出力する</button>
    ${plan.pending.length ? '<span class="hint">未提出・未回答が残っていても出力できます（途中経過を原票の様式で確かめるため）。</span>' : ''}</div>
  ${o ? outputResultHtml(o) : ''}`;
}

/**
 * 出力前確認の1件から、理由に応じた確認・修正先へ移動するボタン。
 * 移動先は業務モデル（outputPlan）が付けた fix で決め、理由の文面では分岐しない。移動するだけで、確定・差戻し・提出は行わない。
 */
function fixButtonsHtml(st, entry, list) {
  const f = entry.fix;
  if (!f) return '';
  const it = entry.item;
  const btn = (to, label, dept) => `<button type="button" class="small" data-act="fix" data-to="${to}" data-key="${esc(it.key)}" data-list="${list}"${dept ? ` data-dept="${dept}"` : ''}>${esc(label)}</button>`;
  if (f.kind === 'unconfirmed') return btn('assign', '担当を決める');
  // 受付前は③で操作できないため、受付を始められる②へ案内する
  if (!st.inquiry.opened) return btn('request', '② 依頼で受付を始める');
  const out = [];
  if (f.kind === 'waiting') {
    for (const d of f.depts) out.push(btn('progress', `${M.deptName(d)}${d === M.COORDINATOR ? '（自課）' : ''}の進捗を確認`, d));
    if (M.isMulti(it)) out.push(btn('review', '内訳を確認'));
    else if (f.answer) out.push(btn('review', '回答を確認'));
  } else if (f.kind === 'final') out.push(btn('final', '確定値を確認'));
  else if (f.kind === 'answer') out.push(btn('review', '回答を確認'));
  return out.join('');
}

/** 移動先から戻ったときの、その項目の最新の状態（移動しただけで解消扱いにしない）。 */
function backNoteHtml(plan) {
  const back = S.ui.backFrom;
  if (!back) return '';
  const it = S.state.items[back.key];
  const pos = it ? `${it.sheet} ${it.cell}` : back.label;
  const pending = plan.pending.find((p) => p.item.key === back.key);
  const caution = plan.cautions.find((c) => c.item.key === back.key);
  const written = plan.rows.some((r) => r.item.key === back.key);
  const counts = `いまの件数：書き込む ${plan.writes.length}件／書き込まない ${plan.pending.length}件／注意 ${plan.cautions.length}件。`;
  const msg = pending ? `<strong>${esc(pos)} はまだ書き込まない項目に残っています。</strong>理由：${esc(pending.why)}`
    // 再提出待ちの課の任意空欄は、注意に載るが書き込まない（原票を維持）。書き込むかどうかは rows で判断する
    : caution ? `<strong>${esc(pos)} は${written ? '書き込みます' : '原票を維持します（書き込みません）'}が、注意が残っています。</strong>${esc(caution.why)}`
      : written ? `<strong>${esc(pos)} は解消し、書き込む項目になりました。</strong>`
        : `<strong>${esc(pos)} は一覧から外れました。</strong>`;
  return `<div class="alert ${pending || caution ? 'warn' : 'ok'}" role="status" data-testid="back-note">${msg}<br>${esc(counts)}</div>`;
}

/** 出力前確認から移動したときに、移動先の画面の上部に出す「戻る」（出力前確認の画面では出さない）。 */
export function returnBarHtml() {
  const back = S.ui.returnTo;
  if (!back || !S.state.inquiry || (S.ui.role === 'coordinator' && S.ui.tab === 'output')) return '';
  const it = S.state.items[back.key];
  return `<div class="return-in"><button type="button" class="primary" data-act="back-to-output" data-testid="back-to-output">← 出力前確認へ戻る</button>
    <span${it ? ` title="${esc(it.label)}"` : ''}>移動元：④「${back.list === 'cautions' ? '注意' : '書き込まない項目'}」の ${esc(it ? `${it.sheet} ${it.cell}` : back.label)}</span></div>`;
}

function outputResultHtml(o) {
  if (!o.ok) {
    return `<div class="alert error" role="alert"><strong>出力を中止しました。</strong>原票に書けない指定があります（何も出力していません）。
      <ul>${o.errors.map((e) => `<li>${esc(e.sheet ?? '')} ${esc(e.cell ?? '')}：${esc(e.message)}</li>`).join('')}</ul></div>`;
  }
  const v = o.verify;
  if (!v.ok) {
    return `<div class="alert error" role="alert"><strong>出力後の自動照合で問題が見つかったため、ファイルを渡しません。</strong>
      <ul>${v.problems.slice(0, 20).map((p) => `<li>${esc(p)}</li>`).join('')}</ul></div>`;
  }
  const s = v.summary;
  return `<section class="result" data-testid="export-result"><h2>確認用Excelを出力しました（${fmtTime(o.at)}）</h2>
    <div class="alert warn" data-testid="result-notice"><strong>デモの確認用ファイルです。正式提出には使用しないでください。</strong>Microsoft Excel実機での開封・再計算・保存、および提出先での受理は未確認です。</div>
    <p><a class="download" id="download" href="${o.url}" download="${esc(o.name)}">${esc(o.name)} をダウンロード</a></p>
    <h3>出力直後の自動照合：<span class="okmark">問題なし</span></h3>
    <ul>
      <li>書き込んだセル ${s.checkedCells} 個は、値と型が計画どおりで、書式番号も元のまま</li>
      <li>対象外のセル ${s.untouchedCells} 個は元と同一。数式 ${s.formulaCells} 個は式が同一（保存されていた計算結果 ${s.formulaResultsCleared} 個だけを消去）</li>
      <li>行の属性・並び（${s.rowsChecked} 行）、結合・入力規則・保護などセル以外の部分は元と同一</li>
      <li>ファイル内の部品は増減なし（変更 ${s.parts.changed.length} ／ 同一 ${s.parts.same}）</li>
    </ul>
    <h3>確認用ファイルとして、Excelで開いて確認すること（自動照合では分かりません）</h3>
    <ul class="todo">
      <li>エラーや「修復」の表示が出ずに開ける</li>
      <li>合計などの数式が計算されている（出力直後のファイルには計算結果が入っていません）</li>
      <li>国側のエラーチェック欄、表示の崩れ、印刷範囲</li>
      <li>確認後、上書き保存する</li>
    </ul></section>`;
}

export { colName };
