// 訂正・取消、事案、設定、履歴、出力の画面
import { addCase, FIELD, FIELDS, IMPORTANCE, OPTION_KEYS, PRESETS, removeCase, REVISABLE, updateCase, updateInfo, updateSettings, VERIFY } from '../src/model.js';
import { laneNames } from '../src/diagram.js';
import { now } from '../src/time.js';
import { $, $$, esc, fieldInput, openDialog, options, readTime, timeInput } from './ui.js';

const TAIL = (ok, danger) => `<p class="error" id="d-error" role="alert"></p><div class="actions"><button type="button" data-close>やめる</button><button type="button" id="d-ok" class="${danger ? 'danger' : 'main'}">${ok}</button></div>`;

/** 業務上の訂正・取消。{ type, values, reason, by, at } を返す。 */
export const askRevision = (p, e, type) => openDialog(`<h2>${e.id} の${type === 'cancel' ? '取消' : '訂正'}を記録</h2>
  <p class="hint">${type === 'cancel' ? '誤報だったときなどに使います。記録は消えず、「取消」と表示します。' : '続報や再確認で、事実や数値が変わったときに使います。元の内容も残ります。'}入力ミスを直すだけなら、右の欄で直接直してください。</p>
  <div class="row">${timeInput('at', now(), '訂正を記録した日時')}<label class="f grow"><span>${type === 'cancel' ? '取り消した人・部署' : '訂正した人・部署'}</span><input type="text" id="r-by" maxlength="200"></label></div>
  <label class="f"><span>理由</span><textarea id="r-reason" rows="2" maxlength="32000"></textarea></label>
  ${type === 'cancel' ? '' : `<fieldset><legend>訂正後の内容（変わった項目だけ直す）</legend>${REVISABLE.map((k) => fieldInput(p, k, e.rec[k], { prefix: 'r' })).join('')}</fieldset>`}
  ${TAIL(type === 'cancel' ? '取消を記録' : '訂正を記録', type === 'cancel')}`, { setup(d, close) {
  $('#d-ok', d).onclick = () => {
    const values = {};
    if (type === 'correct') for (const k of REVISABLE) values[k] = FIELD[k].type === 'time' ? readTime(d, k, e.rec[k]).value : $(`[data-k="${k}"]`, d).value.trim();
    close({ type, values, reason: $('#r-reason', d).value.trim(), by: $('#r-by', d).value.trim(), at: readTime(d, 'at').value });
  };
} });

/** 事案の一覧。変更は apply(新しいデータ) で1つずつ反映する。 */
export function caseDialog(get, apply, focus = '') {
  return openDialog('<div id="c-root"></div>', { wide: true, setup(d) {
    const root = $('#c-root', d);
    const draw = () => {
      const p = get();
      root.innerHTML = `<h2>事案</h2><p class="hint">事案の状況は、ここで選んだ内容をそのまま表示します。記録の本文からは判定しません。</p>
        <table class="plain" style="width:100%"><thead><tr><th>ID</th><th>名前</th><th>状況</th><th>メモ</th><th>記録</th><th></th></tr></thead><tbody>
        ${p.cases.map((c) => `<tr data-c="${c.id}"><td>${c.id}</td><td><input type="text" data-v="name" value="${esc(c.name)}" maxlength="200" aria-label="名前"></td><td><input type="text" data-v="status" value="${esc(c.status)}" list="list-caseStatus" maxlength="100" aria-label="状況"></td><td><input type="text" data-v="note" value="${esc(c.note)}" size="36" maxlength="2000" aria-label="メモ"></td><td>${p.records.filter((r) => r.caseId === c.id).length}件</td><td><button type="button" class="small danger" data-del="${c.id}">削除</button></td></tr>`).join('') || '<tr><td colspan="6">まだありません。</td></tr>'}</tbody></table>
        <div class="row"><label class="f grow"><span>新しい事案の名前</span><input type="text" id="c-name" maxlength="200" placeholder="例 道路冠水（○○橋付近）"></label><label class="f"><span>状況</span><input type="text" id="c-status" list="list-caseStatus" maxlength="100"></label><button type="button" id="c-add">追加</button></div>
        <p class="error" id="d-error" role="alert"></p><div class="actions"><button type="button" class="main" data-close>閉じる</button></div>`;
      const run = (fn) => { try { apply(fn(get())); draw(); } catch (e) { $('#d-error', root).textContent = e.message; } };
      for (const i of $$('[data-v]', root)) i.onchange = () => { try { apply(updateCase(get(), i.closest('tr').dataset.c, { [i.dataset.v]: i.value.trim() })); $('#d-error', root).textContent = ''; } catch (e) { $('#d-error', root).textContent = e.message; draw(); } };
      for (const b of $$('[data-del]', root)) b.onclick = () => { const c = get().cases.find((x) => x.id === b.dataset.del); if (confirm(`事案「${c.name}」を削除しますか？\n記録は消えません。この事案の記録は未分類になります。`)) run((q) => removeCase(q, c.id)); };
      $('#c-add', root).onclick = () => run((q) => addCase(q, { name: $('#c-name', root).value, status: $('#c-status', root).value.trim() }).project);
      if (focus) { $(`[data-c="${focus}"] [data-v="status"]`, root)?.focus(); focus = ''; }
    };
    draw();
  } });
}

const OPTION_NAMES = { caseStatus: '事案の状況' };
export function settingsDialog(p) {
  let s = structuredClone(p.settings);
  return openDialog('<div id="s-root"></div>', { wide: true, setup(d, close) {
    const root = $('#s-root', d);
    const read = () => {
      const val = (sel) => $(sel, root).value.trim();
      s = {
        labels: Object.fromEntries(FIELDS.map((f) => [f.key, val(`[data-l="${f.key}"]`)]).filter(([k, v]) => v && v !== FIELD[k].label)),
        hidden: $$('[data-h]', root).filter((c) => !c.checked).map((c) => c.dataset.h),
        importance: Object.fromEntries(IMPORTANCE.map((k) => [k, val(`#s-i-${k}`) || s.importance[k]])),
        verify: Object.fromEntries(VERIFY.map((k) => [k, val(`#s-v-${k}`) || s.verify[k]])),
        options: Object.fromEntries(OPTION_KEYS.map((k) => [k, [...new Set($(`#s-o-${k}`, root).value.split('\n').map((x) => x.trim()).filter(Boolean))]])),
      };
    };
    const info = { ...p.info };
    const draw = () => {
      const fixed = ['occurred', 'title', 'body', 'dept', 'caseId', 'verify']; // 画面の基本に使うので、隠せない
      root.innerHTML = `<h2>設定</h2>
        <div class="row"><label class="f grow"><span>題名（画面と出力の見出し）</span><input type="text" id="s-title" value="${esc(info.title)}" maxlength="200"></label></div>
        <label class="f"><span>説明（Word資料の先頭に入る）</span><textarea id="s-note" rows="2" maxlength="2000">${esc(info.note)}</textarea></label>
        <div class="row"><span>業務に合わせた名前と選択肢の組：</span>${Object.entries(PRESETS).map(([k, v]) => `<button type="button" class="small" data-preset="${k}">${esc(v.name)}</button>`).join('')}<span class="hint">記録の内容は変わりません。</span></div>
        <fieldset><legend>項目の名前と表示</legend><p class="hint">外した項目は入力欄に出しません。入力済みの内容は残り、出力にも入ります。</p><div class="grid">${FIELDS.map((f) => `<label class="f"><span><input type="checkbox" data-h="${f.key}"${s.hidden.includes(f.key) ? '' : ' checked'}${fixed.includes(f.key) ? ' disabled' : ''} aria-label="${esc(f.label)}を使う"> ${esc(f.label)}</span><input type="text" data-l="${f.key}" value="${esc(s.labels[f.key] ?? f.label)}" maxlength="40"></label>`).join('')}</div></fieldset>
        <fieldset><legend>選択肢（1行に1つ）</legend><div class="grid">${OPTION_KEYS.map((k) => `<label class="f"><span>${esc(OPTION_NAMES[k] ?? s.labels[k] ?? FIELD[k].label)}</span><textarea id="s-o-${k}" rows="6">${esc(s.options[k].join('\n'))}</textarea></label>`).join('')}</div></fieldset>
        <fieldset><legend>区分の名前</legend><p class="hint">見た目が変わる区分なので、数は変えられません。</p><div class="grid">${IMPORTANCE.map((k, i) => `<label class="f"><span>重要度${i + 1}${i ? '' : '（強調する）'}</span><input type="text" id="s-i-${k}" value="${esc(s.importance[k])}" maxlength="20"></label>`).join('')}${VERIFY.map((k) => `<label class="f"><span>確認状況${k === 'no' ? '（破線で示す）' : ''}</span><input type="text" id="s-v-${k}" value="${esc(s.verify[k])}" maxlength="20"></label>`).join('')}</div></fieldset>
        ${TAIL('反映する')}`;
      for (const b of $$('[data-preset]', root)) b.onclick = () => { info.title = $('#s-title', root).value; info.note = $('#s-note', root).value; s = structuredClone(PRESETS[b.dataset.preset].settings); draw(); };
      $('#d-ok', root).onclick = () => { read(); close(updateSettings(updateInfo(p, { title: $('#s-title', root).value.trim(), note: $('#s-note', root).value.trim() }), s)); };
    };
    draw();
  } });
}

export const historyDialog = (p) => openDialog(`<h2>履歴</h2>
  <p class="warn">この端末での編集の控えです。<strong>改ざんを防ぐ仕組みはなく、監査証跡としては使えません。</strong>時刻は端末の時計によるもので、「元に戻す」で取り消した操作は残りません。</p>
  <h3>編集</h3><div class="scroll"><table class="plain"><thead><tr><th>日時</th><th>操作</th><th>対象</th><th>内容</th></tr></thead><tbody>${p.log.slice(-1000).reverse().map((g) => `<tr><td>${esc(g.at)}</td><td>${esc(g.op)}</td><td>${esc(g.ids.slice(0, 20).join('、'))}${g.ids.length > 20 ? `ほか（計${g.ids.length}件）` : ''}</td><td>${esc(g.detail)}</td></tr>`).join('') || '<tr><td>ありません</td></tr>'}</tbody></table></div>${p.log.length > 1000 ? `<p class="hint">新しい1,000件を表示しています（全${p.log.length}件は作業ファイルに残ります）。</p>` : ''}
  <h3>取り込み</h3>${p.imports.map((m) => `<details><summary>${m.id}　${esc(m.at)}　${esc(m.file)}${m.sheet ? `／${esc(m.sheet)}` : ''}　${m.count}件、除外${m.excluded.length}行</summary><table class="plain"><tbody>${m.excluded.map((x) => `<tr><td>${x.row}行目</td><td>${esc(x.reason)}</td><td>${esc(x.text)}</td></tr>`).join('')}</tbody></table></details>`).join('') || '<p>ありません</p>'}
  <div class="actions"><button type="button" class="main" data-close>閉じる</button></div>`, { wide: true });

/** 図の列の順番 */
export function laneDialog(p, view, sel) {
  let names = laneNames(p, view, sel);
  return openDialog('<div id="l-root"></div>', { setup(d, close) {
    const root = $('#l-root', d);
    const draw = () => {
      root.innerHTML = `<h2>列の順番</h2><table class="plain"><tbody>${names.map((n, i) => `<tr><td>${esc(n || '（未入力）')}</td><td><button type="button" class="small" data-up="${i}" aria-label="${esc(n)}を前へ"${i ? '' : ' disabled'}>↑</button> <button type="button" class="small" data-down="${i}" aria-label="${esc(n)}を後ろへ"${i < names.length - 1 ? '' : ' disabled'}>↓</button></td></tr>`).join('')}</tbody></table>${TAIL('反映する')}`;
      const move = (i, j) => { [names[i], names[j]] = [names[j], names[i]]; draw(); };
      for (const b of $$('[data-up]', root)) b.onclick = () => move(+b.dataset.up, +b.dataset.up - 1);
      for (const b of $$('[data-down]', root)) b.onclick = () => move(+b.dataset.down, +b.dataset.down + 1);
      $('#d-ok', root).onclick = () => close(names);
    };
    draw();
  } });
}

const PAPER_NAMES = [['A4-landscape', 'A4 横'], ['A4-portrait', 'A4 縦'], ['A3-landscape', 'A3 横'], ['A3-portrait', 'A3 縦']];
/** 出力の選択。{ kind, paper } を返す。plan(paper) は図のページ数などを返す。 */
export const outputDialog = (view, lines, plan) => openDialog(`<h2>出力・印刷</h2>
  <p>いま画面で選んでいる条件で出力します。条件と件数は、出力したものにも載ります。</p>
  <ul class="hint">${lines.map((t) => `<li>${esc(t)}</li>`).join('')}<li>訂正前の内容：${view.before ? '含める' : '含めない（Excel・Wordの「訂正・取消」の表には載ります）'}</li></ul>
  <label>用紙 <select id="o-paper">${options(PAPER_NAMES, view.paper)}</select></label>
  <div class="out">
  <fieldset><legend>一覧・資料</legend>
    <div class="row"><button type="button" data-out="xlsx">Excel（一覧・事案別・全項目）</button></div>
    <div class="row"><button type="button" data-out="handover">Word（引継ぎ資料）</button><button type="button" data-out="review">Word（事後検証資料）</button></div>
    <div class="row"><button type="button" data-out="print-list">印刷・PDF（時系列一覧）</button><button type="button" data-out="print-cases">印刷・PDF（事案別）</button></div>
  </fieldset>
  <fieldset><legend>対応経過図（<span id="o-plan"></span>）</legend>
    <div class="row"><button type="button" data-out="pptx">PowerPoint（編集できる図形）</button><button type="button" data-out="print-diagram">印刷・PDF</button></div>
    <div class="row"><button type="button" data-out="png">PNG</button><button type="button" data-out="svg">SVG</button></div>
    <p class="hint" id="o-cut"></p>
  </fieldset></div>
  <p class="hint">出力したファイルを直しても、このツールの記録や、ほかの出力には反映されません。直すときは記録を直し、出力し直してください。出力したファイルには個人情報や非公開の情報が残ります。取扱いに注意してください。</p>
  <div class="actions"><button type="button" data-close>閉じる</button></div>`, { setup(d, close) {
  const paper = $('#o-paper', d);
  const show = () => { const r = plan(paper.value); $('#o-plan', d).textContent = `${r.pages}ページ`; $('#o-cut', d).textContent = r.cut ? `本文を省略した札が${r.cut}件あります。${r.appendix ? '省略した本文は、最後のページに全文を載せます。' : '全文は載りません（図の設定で変えられます）。'}` : ''; };
  paper.onchange = show;
  show();
  for (const b of $$('[data-out]', d)) b.onclick = () => close({ kind: b.dataset.out, paper: paper.value });
} });
