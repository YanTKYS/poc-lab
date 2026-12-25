// 取り込みの画面：ファイルか貼り付け → シート・見出し・列の対応 → 変換結果の確認 → 取り込み
import { convert, guessHeader, guessHeaderRows, guessMapping, headerNames, targetLabel, TARGETS } from '../src/importer.js';
import { label, MAX_RECORDS } from '../src/model.js';
import { formatTime } from '../src/time.js';
import { decodeText, parseDelimited } from '../src/table.js';
import { readXlsx } from '../src/xlsx-read.js';
import { unpackXlsx } from './files.js';
import { $, $$, esc, openDialog, options } from './ui.js';

const LIMIT = 300; // 確認の表に一度に出す行数
const MAX_FILE = 50_000_000;
const SAMPLES = [['a-honbu.xlsx', '本部クロノロ'], ['b-joho.xlsx', '情報収集記録'], ['c-han-cp932.csv', '班の記録（CP932）'], ['d-system-utf8.csv', 'システム障害（UTF-8）']];

export async function readFile(file, encoding = 'auto') {
  if (file.size > MAX_FILE) throw new Error('ファイルが大きすぎます（上限50MB）');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (/\.xls$/i.test(file.name) || (bytes[0] === 0xd0 && bytes[1] === 0xcf) || (bytes[0] === 0x50 && bytes[1] === 0x4b)) return { name: file.name, sheets: readXlsx(unpackXlsx(bytes)) };
  const t = decodeText(bytes, encoding);
  const { rows, warnings } = parseDelimited(t.text);
  return { name: file.name, encoding: t.encoding, bytes, sheets: [{ name: '', rows: square(rows), merged: [], notes: warnings }] };
}
export function readPaste(text) {
  const { rows, warnings } = parseDelimited(text, text.includes('\t') ? '\t' : undefined);
  return { name: '貼り付け', sheets: [{ name: '', rows: square(rows), merged: [], notes: warnings }] };
}
function square(rows) {
  const w = rows.reduce((a, r) => Math.max(a, r.length), 0);
  return rows.map((r) => [...r, ...Array.from({ length: w - r.length }, () => ({ s: '' }))]);
}

/** 最初の画面。{ file } か { text } を返す。 */
export const askSource = () => openDialog(`<h2>Excel・CSVを取り込む</h2>
  <p>元のファイルは変更しません。取り込む前に、列の対応と変換の結果を確認できます。</p>
  <fieldset><legend>ファイルから</legend><button type="button" id="i-file" class="main">ファイルを選ぶ（.xlsx・.csv）</button>
  <p class="hint">練習用の架空ファイル：${SAMPLES.map(([f, t]) => `<a href="samples/${f}" download>${t}</a>`).join("、")}</p></fieldset>
  <fieldset><legend>表の貼り付けから</legend><p class="hint">Excelで見出しを含む範囲をコピーし、下の欄に貼り付けます。貼り付けでは、画面に表示されている文字がそのまま入ります。</p>
  <textarea id="i-text" rows="5" style="width:100%" aria-label="貼り付け欄"></textarea><div class="actions" style="margin-top:4px"><button type="button" id="i-paste">貼り付けた表を使う</button></div></fieldset>
  <div class="actions"><button type="button" data-close>やめる</button></div>`, { setup(d, close) {
  $('#i-file', d).onclick = () => close({ pick: true });
  $('#i-paste', d).onclick = () => { const t = $('#i-text', d).value; if (t.trim()) close({ text: t }); else $('#i-text', d).focus(); };
} });

/** 対応付けと確認の画面。取り込むなら { file, sheet, rows, excluded } を返す。 */
export function askMapping(source, project) {
  let src = source;
  let si = src.sheets.findIndex((s) => !s.hidden && guessHeader(s.rows) >= 0);
  if (si < 0) si = Math.max(0, src.sheets.findIndex((s) => !s.hidden && s.rows.length));
  let opt;
  let result;
  const off = new Set(); // 取り込まない行
  let only = false;
  const lab = (k) => label(project, k);
  const reset = () => {
    const sheet = src.sheets[si];
    const h = guessHeaderRows(sheet, guessHeader(sheet.rows));
    const names = headerNames(sheet, h.row, h.count);
    opt = { header: h.row, headerCount: h.count, map: guessMapping(names), year: opt?.year ?? '', carry: false, firstDate: '', midnight: false, extras: true };
    off.clear();
  };
  reset();

  const rawTable = (sheet) => {
    const rows = sheet.rows.slice(0, Math.max(12, opt.header + opt.headerCount + 4));
    return `<div class="scroll" style="max-height:20vh"><table class="plain"><tbody>${rows.map((r, y) => `<tr${y >= opt.header && y < opt.header + opt.headerCount ? ' class="headrow"' : ''}><th scope="row">${y + 1}</th>${r.slice(0, 40).map((c) => `<td>${esc(c.s.slice(0, 80))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  };

  return openDialog('<div id="m-root"></div>', { wide: true, setup(d, close) {
    const root = $('#m-root', d);
    const draw = () => {
      const sheet = src.sheets[si];
      const names = headerNames(sheet, opt.header, opt.headerCount);
      const cols = names.map((n, x) => [String(x), `${x + 1}列目：${(n || '（見出しなし）').slice(0, 24)}`]);
      result = convert(sheet, opt, project);
      const { rows, excluded, unmapped } = result;
      const take = rows.filter((r) => !off.has(r.row));
      const warn = rows.filter((r) => r.notes.length);
      const dup = rows.filter((r) => r.dups.length);
      const noDate = rows.filter((r) => !r.values.occurred.d).length;
      const noTime = rows.filter((r) => r.values.occurred.d && !r.values.occurred.t).length;
      const newCases = new Set(take.map((r) => r.caseName).filter((n) => n && !project.cases.some((c) => c.name === n || c.id === n)));
      const list = only ? rows.filter((r) => r.notes.length || r.dups.length) : rows;
      const shownKeys = TARGETS.map((t) => t.key).filter((k) => k in opt.map || (k === 'note' && opt.extras && unmapped.length)).map((k) => k.split('.')[0]).filter((k, i, a) => a.indexOf(k) === i);
      const value = (r, k) => (k === 'case' ? r.caseName : k === 'srcNo' ? r.no : typeof r.values[k] === 'object' ? formatTime(r.values[k]) : ['importance', 'verify'].includes(k) ? project.settings[k][r.values[k]] ?? '' : r.values[k]);
      const reasons = Object.entries(excluded.reduce((a, x) => ({ ...a, [x.reason]: (a[x.reason] ?? 0) + 1 }), {}));
      const at = $('#m-preview', root)?.scrollTop ?? 0;
      const top = d.scrollTop;
      root.innerHTML = `<h2>取り込みの確認：${esc(src.name)}</h2>
        <div class="row">
          ${src.sheets.length > 1 ? `<label>シート <select id="m-sheet">${options(src.sheets.map((s, i) => [String(i), `${s.name}${s.hidden ? '（非表示）' : ''}`]), String(si))}</select></label>` : ''}
          ${src.bytes ? `<label>文字コード <select id="m-enc">${options([['auto', `自動（${src.encoding}）`], ['utf-8', 'UTF-8'], ['shift_jis', 'CP932（Shift_JIS）']], src.choice ?? 'auto')}</select></label>` : ''}
          <label>見出しの行 <input type="number" id="m-head" min="0" max="${sheet.rows.length}" value="${opt.headerCount ? opt.header + 1 : 0}" style="width:5em"></label>
          <label>見出しの段数 <select id="m-count">${options([['0', '見出しなし'], ['1', '1段'], ['2', '2段'], ['3', '3段']], String(opt.headerCount))}</select></label>
          <span class="hint">青い行が見出しです。</span>
        </div>
        ${sheet.notes.map((n) => `<p class="warn">・${esc(n)}</p>`).join('')}
        ${rawTable(sheet)}
        <fieldset><legend>列の対応</legend><div class="grid">${TARGETS.map((t) => `<label class="f"><span>${esc(targetLabel(t.key, lab))}</span><select data-map="${t.key}">${options([['', '－'], ...cols], t.key in opt.map ? String(opt.map[t.key]) : '')}</select></label>`).join('')}</div>
          <p class="hint">日付と時刻が1つの列にあるときは「日付・日時」だけを選びます。</p>
          ${unmapped.length ? `<label class="check"><input type="checkbox" id="m-extras"${opt.extras ? ' checked' : ''}> 対応付けていない列を「列名：値」の形で備考に入れる（${esc(unmapped.join('、').slice(0, 120))}）</label>${opt.extras ? '' : '<p class="warn">この列の内容は取り込まれません。</p>'}` : ''}</fieldset>
        <fieldset><legend>日時の読み方</legend><div class="row">
          <label>年の書かれていない日付は <input type="number" id="m-year" min="1900" max="2100" value="${opt.year}" placeholder="不明のまま" style="width:7.5em"> 年とする</label></div><div class="row">
          <label class="check"><input type="checkbox" id="m-carry"${opt.carry ? ' checked' : ''}> 発生日が空の行は、上の行の日付を使う</label>
          ${opt.carry ? `<label>最初の日付 <input type="date" id="m-first" value="${opt.firstDate}"></label><label class="check"><input type="checkbox" id="m-midnight"${opt.midnight ? ' checked' : ''}> 時刻が上の行より12時間以上戻ったら、翌日とする${result.backwards ? `（該当 ${result.backwards}か所）` : ''}</label>` : ''}</div>
          <p class="hint">指定しない限り、書かれていない日付や時刻は補いません。「不明」として取り込みます。</p></fieldset>
        <fieldset><legend>変換の結果</legend>
          <p><b>${rows.length}行</b>を記録にします（うち取り込む ${take.length}行）。除外 ${excluded.length}行${reasons.length ? `：${esc(reasons.map(([k, n]) => `${k} ${n}`).join('、'))}` : ''}</p>
          <p>${noDate ? `<span class="warn">発生日が不明 ${noDate}行</span>　` : ''}${noTime ? `<span class="warn">発生時刻が不明 ${noTime}行</span>　` : ''}${warn.length ? `<span class="warn">確認が必要な行 ${warn.length}行</span>　` : ''}${newCases.size ? `新しく作る事案 ${newCases.size}件` : ''}</p>
          ${dup.length ? `<p class="warn">重複の候補が${dup.length}行あります（日時と、件名または内容が同じ）。自動では除きません。<button type="button" id="m-dup" class="small">重複の候補をまとめて外す</button></p>` : ''}
          <label class="check"><input type="checkbox" id="m-only"${only ? ' checked' : ''}> 確認が必要な行・重複の候補だけを表示</label>
          <div class="scroll" id="m-preview"><table class="plain"><thead><tr><th>取り込む</th><th>元の行</th>${shownKeys.map((k) => `<th>${esc(k === 'case' ? '事案' : k === 'srcNo' ? '元の番号' : lab(k))}</th>`).join('')}<th>確認</th></tr></thead><tbody>
          ${list.slice(0, LIMIT).map((r) => `<tr class="${[r.dups.length && 'dup', off.has(r.row) && 'off'].filter(Boolean).join(' ')}"><td><input type="checkbox" data-row="${r.row}" aria-label="${r.row}行目を取り込む"${off.has(r.row) ? '' : ' checked'}></td><td>${r.row}</td>${shownKeys.map((k) => `<td>${esc(value(r, k))}</td>`).join('')}<td>${esc([...r.notes, r.dups.length ? `重複の候補：${r.dups.join('、')}` : ''].filter(Boolean).join('\n'))}</td></tr>`).join('')}</tbody></table></div>
          ${list.length > LIMIT ? `<p class="hint">先頭の${LIMIT}行を表示しています（全${list.length}行）。表示していない行も取り込みます。</p>` : ''}
          ${excluded.length ? `<details><summary>除外した行（${excluded.length}行）</summary><div class="scroll" style="max-height:20vh"><table class="plain"><tbody>${excluded.slice(0, 1000).map((x) => `<tr><td>${x.row}行目</td><td>${esc(x.reason)}</td><td>${esc(x.text)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
        </fieldset>
        <div class="actions"><button type="button" data-close>やめる</button><button type="button" id="m-go" class="main"${take.length ? '' : ' disabled'}>${take.length}件を取り込む</button></div>`;
      $('#m-preview', root).scrollTop = at;
      d.scrollTop = top;
      bind(sheet);
    };
    const bind = (sheet) => {
      const on = (sel, fn) => { const n = $(sel, root); if (n) n.onchange = (e) => { fn(e.target); draw(); }; };
      const remap = () => { opt.map = guessMapping(headerNames(sheet, opt.header, opt.headerCount)); off.clear(); };
      on('#m-sheet', (t) => { si = Number(t.value); reset(); });
      const enc = $('#m-enc', root);
      if (enc) enc.onchange = async () => { const choice = enc.value; src = { ...(await readFile(new File([src.bytes], src.name), choice)), choice }; reset(); draw(); };
      on('#m-head', (t) => { const v = Math.floor(Number(t.value)); if (v > 0) { opt.header = Math.min(v, sheet.rows.length) - 1; opt.headerCount ||= 1; } else { opt.header = 0; opt.headerCount = 0; } remap(); });
      on('#m-count', (t) => { opt.headerCount = Number(t.value); if (!opt.headerCount) opt.header = 0; remap(); });
      for (const s of $$('[data-map]', root)) s.onchange = () => { if (s.value === '') delete opt.map[s.dataset.map]; else opt.map[s.dataset.map] = Number(s.value); draw(); };
      on('#m-extras', (t) => { opt.extras = t.checked; });
      on('#m-year', (t) => { const y = Number(t.value); opt.year = y >= 1900 && y <= 2100 ? String(y) : ''; });
      on('#m-carry', (t) => { opt.carry = t.checked; });
      on('#m-first', (t) => { opt.firstDate = t.value; });
      on('#m-midnight', (t) => { opt.midnight = t.checked; });
      on('#m-only', (t) => { only = t.checked; });
      for (const c of $$('[data-row]', root)) c.onchange = () => { const n = Number(c.dataset.row); if (c.checked) off.delete(n); else off.add(n); draw(); };
      const dup = $('#m-dup', root);
      if (dup) dup.onclick = () => { for (const r of result.rows) if (r.dups.length) off.add(r.row); draw(); };
      $('#m-go', root).onclick = () => {
        const rows = result.rows.filter((r) => !off.has(r.row));
        if (project.records.length + rows.length > MAX_RECORDS) { alert(`記録は${MAX_RECORDS}件までです`); return; }
        close({ file: src.name, sheet: sheet.name, rows, excluded: [...result.excluded, ...result.rows.filter((r) => off.has(r.row)).map((r) => ({ row: r.row, reason: '利用者が外した行', text: [formatTime(r.values.occurred), r.values.title, r.values.body].filter(Boolean).join(' ').slice(0, 200) }))].sort((a, b) => a.row - b.row), notes: rows.filter((r) => r.notes.length).length });
      };
    };
    draw();
  } });
}
