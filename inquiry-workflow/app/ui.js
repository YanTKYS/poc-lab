// 画面の部品（HTML文字列を作る小さな関数）。
import { colName, refOf } from '../lib/xlsx-layout.js';
import * as M from './model.js';
import { S } from './store.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
export const fmtTime = (t) => {
  if (!t) return '－';
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const fmtDeadline = (iso) => {
  if (!iso) return '未設定';
  const d = new Date(`${iso}T00:00:00`);
  const days = Math.ceil((d - new Date(new Date().toDateString())) / 86400000);
  const rest = days > 0 ? `あと${days}日` : days === 0 ? '本日' : `${-days}日超過`;
  return `${d.getMonth() + 1}/${d.getDate()}（${'日月火水木金土'[d.getDay()]}） ${rest}`;
};
export const statusBadge = (st) => `<span class="badge st-${st}">${M.STATUS[st]}</span>`;
/** 課の状態のバッジ。差戻しと追加回答待ちが重なっていれば両方を示す（判定は業務モデルの statusLabel）。 */
export const deptBadge = (state, dept) => `<span class="badge st-${M.deptStatus(state, dept)}">${esc(M.statusLabel(state, dept))}</span>`;

/** 項目の位置と見出し（「取組状況 C9 問4 …」）。 */
export const itemPlace = (it) => `${it.sheet} ${it.cell}　${it.label}`;

// ---- 照合の札（朝せりの札） ----------------------------------------------------
// 回答票（控え）と回答の確認（本票）の同じ位置に、項目の識別情報を属性名付きで繰り返す。
// 新しい符号・番号は作らない。既存の項目キー（シート名＋セル位置）と担当課だけを示す。
// セル位置だけでは別シートの同じ番地と区別できないため、シート名と必ず組にする。

/** 項目の札：シート名とセル位置の組（項目キーと同じ）。複数課の回答では dept で回答課（回答を特定する属性）を添える。 */
export function tagHtml(it, { dept } = {}) {
  const id = dept ? ` ${deptIdHtml(dept)}` : '';
  return `<span class="tag" data-tag="${esc(it.key)}"><span class="tag-key"><span class="tag-head"><span class="tag-attr">シート</span> <span class="tag-sheet">${esc(it.sheet)}</span></span> <span class="tag-cell"><span class="tag-attr">セル</span> <code class="tag-code">${esc(it.cell)}</code></span></span>${id}</span>`;
}

/** 複数課回答の1件を特定する回答課の印（札の行で共有キーを示し、内訳ではこちらで見分ける）。 */
export const deptIdHtml = (dept) => `<span class="tag-id"><span class="tag-attr">回答課</span> <b>${esc(M.deptName(dept))}</b></span>`;

/** 項目を担当課の短い名前で表す（色だけに頼らない）。担当未確認・自課担当・他課担当・複数課担当を区別する。 */
export function ownerChip(item) {
  if (!item.depts.length) return '<span class="chip c-none" title="担当未確認（どの課の回答対象でもありません）">未確認</span>';
  if (item.depts.length > 1) {
    const self = item.depts.includes(M.COORDINATOR);
    return `<span class="chip c-multi" title="${esc(item.depts.map(M.deptName).join('・'))}">複数${item.depts.length}課${self ? '（自課含む）' : ''}</span>`;
  }
  const d = M.DEPTS.find((x) => x.id === item.depts[0]);
  return `<span class="chip c-${d.id}">${esc(d.short)}</span>`;
}

/**
 * 原票の1シートを表として描く。見た目の再現ではなく、位置が分かることを目的にする。
 * @param {{state?:object, rows?:[number,number], highlight?:string, assign?:boolean}} opt
 */
export function gridHtml(sheet, opt = {}) {
  const { state, highlight, assign } = opt;
  const [r1, r2] = opt.rows ?? [1, sheet.maxRow];
  const cols = [];
  for (let c = 1; c <= sheet.maxCol; c++) cols.push(c);
  const width = (c) => Math.max(56, Math.min(300, Math.round((sheet.colWidths[c] ?? 9) * 7.2)));
  let html = `<table class="grid${assign ? ' assign' : ''}" data-sheet="${esc(sheet.name)}"><colgroup><col style="width:36px">${cols.map((c) => `<col style="width:${width(c)}px">`).join('')}</colgroup>`;
  html += `<thead><tr><th class="corner"${assign ? ' data-all="1" title="シート全体を選択"' : ''}></th>${cols.map((c) => `<th${assign ? ` data-colhead="${c}" title="列を選択"` : ''}>${colName(c)}</th>`).join('')}</tr></thead><tbody>`;
  for (let r = Math.max(1, r1); r <= Math.min(sheet.maxRow, r2); r++) {
    html += `<tr><th${assign ? ` data-rowhead="${r}" title="行を選択"` : ''}>${r}</th>`;
    for (const c of cols) {
      const ref = refOf(c, r);
      if (sheet.covered.has(ref)) continue;
      const m = sheet.merges.find((x) => x.topLeft === ref);
      const span = m ? `${m.c2 > m.c1 ? ` colspan="${m.c2 - m.c1 + 1}"` : ''}${m.r2 > m.r1 ? ` rowspan="${Math.min(m.r2, r2) - m.r1 + 1}"` : ''}` : '';
      const cell = sheet.cells.get(ref);
      const item = state?.items[M.keyOf(sheet.name, ref)];
      const cls = [];
      let body = '';
      let title = '';
      if (item) {
        cls.push('in', item.depts.length > 1 ? 'd-multi' : `d-${item.depts[0] ?? 'none'}`);
        // 担当課のチップと並べて、原票に元からある内容（「　年　月」等）も出す。割り当てても原票は書き換わらない
        const orig = cell?.display ?? '';
        body = ownerChip(item) + (item.optional ? '<span class="opt">任意</span>' : '') + (orig ? `<span class="orig">${esc(orig)}</span>` : '');
        title = `${item.label}（${M.TYPE_LABEL[item.type]}）${orig ? `／原票の内容：${orig}` : ''}`;
      } else if (cell?.isFormula) {
        cls.push('fx');
        body = '<span class="fxm">数式</span>';
        title = '数式セル（書き込み不可）';
      } else if (cell && cell.value != null && cell.value !== '') {
        body = esc(String(cell.value));
        title = String(cell.value);
      }
      if (ref === highlight) cls.push('hl');
      html += `<td data-ref="${ref}" data-c="${c}" data-r="${r}"${m ? ` data-c2="${m.c2}" data-r2="${m.r2}"` : ''}${span} class="${cls.join(' ')}" title="${esc(title)}">${body}</td>`;
    }
    html += '</tr>';
  }
  return `${html}</tbody></table>`;
}

export const legendHtml = () => `<p class="legend">
  ${M.DEPTS.map((d) => `<span class="chip c-${d.id}">${esc(d.short)}</span>`).join('')}
  <span class="chip c-multi">複数課</span>＝入力セル（「自課」＝${esc(M.deptName(M.COORDINATOR))}が回答）
  <span class="chip c-none">未確認</span>＝担当未確認（どの課にも依頼されません。受付開始前に担当を決めるか、入力不要にします）
  <span class="fxm">数式</span>＝数式セル（書き込まない）
  <span class="orig">原票の内容</span>＝原票に元からある文字・数値（割り当てても変わらず、回答がなければそのまま残ります）</p>`;

export const dialogHtml = (title, body, foot = '') => `<form method="dialog" class="dlg">
  <header><h2>${esc(title)}</h2><button type="button" class="link" data-act="close-dialog" aria-label="閉じる">閉じる ✕</button></header>
  <div class="dlg-body">${body}</div>${foot ? `<footer>${foot}</footer>` : ''}</form>`;

/** 保存の状態を表す文（失敗しているときは、保存済みと見せない）。 */
export function savedText() {
  if (S.ui.saveError) return '保存できていません（再読み込みすると入力が失われます）';
  return S.ui.savedAt ? `自動保存済み ${fmtTime(S.ui.savedAt)}` : '入力は自動で保存されます';
}

/** 回答1件を人が読める文字列にする。 */
export function answerText(state, item, dept) {
  return formatAnswer(item, M.answerOf(state, item.key, dept));
}

export function formatAnswer(item, answer) {
  const p = M.parseAnswer(item, answer);
  if (p.state === 'na') return '該当なし';
  if (p.state === 'empty') return '';
  if (p.state === 'error') return `${answer.raw}（誤り）`;
  return item.type === 'percent' ? `${p.value}％` : String(p.value);
}

// ---- 受け渡し（誰が何を受け取り、次に何をするか） ------------------------------------
// 既存の担当・提出状態・差戻し・追加回答・確定の判定（業務モデル）だけから表示する。件数・担当を推測しない。
const COORD_NAME = () => `${M.deptName(M.COORDINATOR)}（とりまとめ）`;

/**
 * 課とりまとめ部署の間の受け渡し。from＝渡す側、to＝受け取る側、what＝渡すもの、next＝次に確認すること（誰が・何を）。
 * done＝この課の受け渡しが済み、次の作業がない（矢印を出さない）。
 */
export function deptRelay(st, dept) {
  const name = M.deptName(dept) + (dept === M.COORDINATOR ? '（自課）' : '');
  const status = M.deptStatus(st, dept);
  const toCoord = (what, next) => ({ from: name, to: COORD_NAME(), what, next: { who: name, text: next }, done: false });
  const toDept = (what, next) => ({ from: COORD_NAME(), to: name, what, next: { who: name, text: next }, done: false });
  const returns = M.openReturns(st, dept).length;
  const added = M.additionalItems(st, dept).length;
  switch (status) {
    case 'none': return toCoord('担当項目の回答', '回答を入力して提出する');
    case 'draft': return toCoord('担当項目の回答（作成中）', '入力を終えて提出する');
    case 'returned': return toDept(`差戻し ${returns}件${added ? `・提出後に追加された ${added}項目` : ''}`, `差戻し${added ? 'と追加項目' : ''}に対応して再提出する`);
    case 'additional': return toDept(`提出後に追加された ${added}項目`, '追加された項目に回答して再提出する');
    case 'modified': return toCoord(`提出後の修正 ${M.unsentEdits(st, dept).length}件（未提出）`, '修正を再提出する');
    case 'resubmit': return toCoord('担当項目の回答（前回提出値を確認できない）', '回答を確認して再提出する');
    default: return { from: name, to: COORD_NAME(), what: '提出値', next: null, done: true };
  }
}

/** 一覧に添える「次に確認すること」（誰が・何を）。完了していれば次の作業がないことを示す。 */
export function nextCheckHtml(next, doneText = '次の作業なし') {
  if (!next) return `<span class="next-done">${esc(doneText)}</span>`;
  return `<span class="next-check"><b>${esc(next.who)}</b>：${esc(next.text)}</span>`;
}

/** 渡す側 → 受け取る側 と、次に確認すること。完了後は矢印を外す。DOMの順も渡す順にする。 */
export function relayHtml(r, { doneText = '受け渡し済み。次の作業はありません' } = {}) {
  return `<div class="relay${r.done ? ' done' : ''}" data-testid="relay">
    <div class="relay-from"><span class="relay-role">渡す側</span><b>${esc(r.from)}</b><small>${esc(r.what)}</small></div>
    ${r.done ? '' : '<span class="relay-arrow" aria-hidden="true"></span>'}
    <div class="relay-to"><span class="relay-role">受け取る側</span><b>${esc(r.to)}</b></div>
    <p class="relay-next">${r.done ? `<span class="next-done">${esc(doneText)}</span>` : `<span class="relay-role">次に確認</span>${nextCheckHtml(r.next)}`}</p>
  </div>`;
}
