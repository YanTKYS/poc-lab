import { unzipSync, zipSync } from '../vendor/fflate.js';
import { makeZip, openWorkbook } from '../src/workbook.js';
import { blankDoc, importSheet, rangeProblem, toDoc } from '../src/import.js';
import { axesOf } from '../src/grid.js';
import { docSize, docSvg, objectSvg } from '../src/svg.js';
import { loadProject, saveProject } from '../src/project.js';
import { exportPatched } from '../src/export-patch.js';
import { exportNew } from '../src/export-new.js';
import { verifyExport } from '../src/verify.js';
import { createEditor } from './editor.js';

const $ = (id) => document.getElementById(id);
const zip = makeZip({ unzipSync, zipSync });
let opened = null; // 読み込み中のブック {wb, bytes, fileName}
let base = null; // 編集中のシートの読み取り結果
let dirty = false;

function message(text) {
  $('message').textContent = text ?? '';
  $('message').hidden = !text;
}
// 失敗したときは、今の画面のまま理由を出す
const attempt = (fn) => async (...args) => {
  message(null);
  try {
    await fn(...args);
  } catch (e) {
    message(/[ぁ-んァ-ヶ一-龠]/.test(e.message) ? e.message : `処理できませんでした（${e.message}）。`);
  }
};
function show(page) {
  for (const id of ['start', 'import', 'editor']) $(id).hidden = id !== page;
  $('to-start').hidden = page === 'start';
  document.body.classList.toggle('editing', page === 'editor');
}

const editor = createEditor({
  onChange: () => { dirty = true; $('result').replaceChildren(); message(null); },
  onMessage: message,
  rangeProblem: (g) => (base ? rangeProblem(base, g) : null),
});

function edit(doc) {
  editor.open(doc);
  dirty = false;
  const { source } = doc;
  $('file-name').textContent = source ? `${source.fileName} ／ ${source.sheetName}` : doc.title;
  $('export-patch').disabled = !source?.bytes;
  $('ghost-label').hidden = !base;
  $('ghost').checked = false;
  $('layer-ghost').innerHTML = '';
  $('include-source').checked = false;
  $('include-label').hidden = $('include-hint').hidden = !source?.bytes;
  $('result').replaceChildren();
  show('editor');
}

// ---- 読み込み ----
function openBook(bytes, fileName) {
  opened = { wb: openWorkbook(bytes, zip), bytes, fileName };
  $('show-hidden').checked = false;
  listSheets();
  if (!$('sheet').options.length) throw new Error('読み取れるシートがありません。');
  $('file-name').textContent = fileName;
  previewSheet();
  show('import');
}
function listSheets() {
  const current = $('sheet').value;
  const list = opened.wb.sheets.filter((s) => s.readable && (!s.hidden || $('show-hidden').checked));
  $('sheet').replaceChildren(...list.map((s) => new Option(s.hidden ? `${s.name}（非表示）` : s.name, s.name)));
  if (list.some((s) => s.name === current)) $('sheet').value = current;
  $('show-hidden').parentElement.hidden = !opened.wb.sheets.some((s) => s.hidden && s.readable);
}

function previewSheet() {
  base = null;
  $('preview').replaceChildren();
  $('start-edit').disabled = true;
  base = importSheet(opened.wb, $('sheet').value);
  $('start-edit').disabled = false;
  // 自前で組み立てたSVG（文字と色は検査・エスケープ済み）
  $('preview').innerHTML = docSvg(toDoc(base, [], { sheetName: $('sheet').value }));
  const axes = axesOf(base.sheet);
  const svg = $('preview').firstElementChild;
  for (const cand of base.candidates) {
    const { r1, c1, r2, c2 } = cand.range;
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    const attrs = {
      class: 'cand', x: axes.x.start(c1), y: axes.y.start(r1), width: axes.x.start(c2 + 1) - axes.x.start(c1), height: axes.y.start(r2 + 1) - axes.y.start(r1),
      tabindex: 0, role: 'checkbox', 'aria-checked': cand.on, 'aria-label': `${cand.ref} を部品にする`,
    };
    for (const [k, v] of Object.entries(attrs)) rect.setAttribute(k, v);
    const toggle = () => { cand.on = !cand.on; showCandidates(); };
    rect.addEventListener('click', toggle);
    rect.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); toggle(); } });
    cand.rect = rect;
    svg.append(rect);
  }
  const notes = base.notes.length ? base.notes : ['見つかりませんでした。'];
  $('notes').replaceChildren(...notes.map((text) => Object.assign(document.createElement('li'), { textContent: text })));
  $('candidate-help').hidden = $('candidate-buttons').hidden = !base.candidates.length;
  showCandidates();
}
function showCandidates() {
  for (const c of base.candidates) c.rect.setAttribute('aria-checked', c.on);
  const shapes = base.objects.filter((o) => !o.locked).length;
  $('candidate-count').textContent = `セルから ${base.candidates.filter((c) => c.on).length} 個（候補 ${base.candidates.length} 個）、図形・画像から ${shapes} 個`;
}
const setAll = (on) => { base.candidates.forEach((c) => { c.on = on; }); showCandidates(); };
$('all-on').addEventListener('click', () => setAll(true));
$('all-off').addEventListener('click', () => setAll(false));
$('sheet').addEventListener('change', attempt(previewSheet));
$('show-hidden').addEventListener('change', attempt(() => { const before = $('sheet').value; listSheets(); if ($('sheet').value !== before) previewSheet(); }));
$('start-edit').addEventListener('click', attempt(() => {
  const refs = base.candidates.filter((c) => c.on).map((c) => c.ref);
  edit(toDoc(base, refs, { fileName: opened.fileName, sheetName: $('sheet').value, bytes: opened.bytes }));
}));

const picked = (id, fn) => $(id).addEventListener('change', attempt(async (e) => {
  const [file] = e.target.files;
  if (!file) return;
  try { await fn(file); } finally { e.target.value = ''; }
}));
picked('open-xlsx', async (file) => {
  if (file.size > 20e6) throw new Error('ファイルが大きすぎます（上限 20MB）。');
  openBook(new Uint8Array(await file.arrayBuffer()), file.name);
});
picked('open-json', async (file) => {
  if (file.size > 100e6) throw new Error('ファイルが大きすぎます（上限 100MB）。');
  const doc = loadProject(await file.text());
  base = doc.source?.bytes ? importSheet(openWorkbook(doc.source.bytes, zip), doc.source.sheetName) : null;
  edit(doc);
});
for (const b of document.querySelectorAll('[data-sample]')) {
  b.addEventListener('click', attempt(async () => {
    const res = await fetch(`samples/${b.dataset.sample}.xlsx`);
    if (!res.ok) throw new Error('見本を読み込めませんでした。');
    openBook(new Uint8Array(await res.arrayBuffer()), `見本_${b.textContent}.xlsx`);
  }));
}
$('new-doc').addEventListener('click', () => { message(null); base = null; edit(blankDoc()); });
$('to-start').addEventListener('click', () => {
  if (dirty && !window.confirm('保存していない変更があります。最初の画面へ戻ると失われます。戻りますか？')) return;
  dirty = false;
  $('file-name').textContent = '';
  message(null);
  show('start');
});
window.addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });

$('ghost').addEventListener('change', () => {
  if (!$('ghost').checked) { $('layer-ghost').innerHTML = ''; return; }
  const original = toDoc(base, editor.doc.taken, null);
  $('layer-ghost').innerHTML = original.objects.map((o) => objectSvg(o, original.images)).join('');
});

// ---- 出力 ----
function download(data, name, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
const fileBase = () => (editor.doc.source?.fileName.replace(/\.xlsx$/i, '') ?? editor.doc.title).replace(/[\\/:*?"<>|]/g, '_') || '配置図';
const line = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text, className: cls ?? '' });

function showResult(title, { report, verified }) {
  const { checked, problems, unchecked, omitted } = verified;
  const counts = [['変更なし', report.kept], ['書き換え', report.edited], ['セルのまま移動', report.cellsMoved], ['セルから図形に変更', report.toShape], ['追加', report.added], ['削除', report.deleted]].filter(([, n]) => n);
  const list = document.createElement('ul');
  list.append(...report.warnings.map((w) => line('li', w)), ...problems.slice(0, 10).map((p) => line('li', `${p.name}：${p.wrong}が一致しません。`)));
  $('result').replaceChildren(
    line('p', `${title}を出力しました。`),
    line('p', problems.length ? `読み直した結果、画面と一致しないものが${problems.length}件あります（照合した部品 ${checked}個）。` : `読み直して照合した部品 ${checked}個は、位置・大きさ・回転・文字・色が画面と一致しました。`, problems.length ? 'ng' : 'ok'),
    ...(unchecked ? [line('p', `照合していない要素が${unchecked}個あります（グラフ・非表示の図形など。元のまま残しています）。`)] : []),
    ...(omitted ? [line('p', `出力に含めていない要素が${omitted}個あります。`, 'ng')] : []),
    line('p', counts.map(([k, n]) => `${k} ${n}個`).join('、')), list,
    line('p', '背景のセル、重なり順、ほかのシートは照合していません。Excelで開いて、表示を確認してから使ってください。'),
  );
  $('result').scrollIntoView({ block: 'nearest' });
}
const xlsx = (id, title, suffix, run) => $(id).addEventListener('click', attempt(() => {
  const out = run(editor.doc, zip);
  const verified = verifyExport(editor.doc, out, zip);
  download(out.bytes, `${fileBase()}_${suffix}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  showResult(title, { ...out, verified });
}));
xlsx('export-patch', '元のブックに反映したExcel', '配置変更', exportPatched);
xlsx('export-new', '新しいブックのExcel', '新規', exportNew);

$('save-json').addEventListener('click', attempt(() => {
  const include = $('include-source').checked;
  download(saveProject(editor.doc, include), `${fileBase()}_編集データ.json`, 'application/json');
  dirty = false;
  const { source } = editor.doc;
  $('result').replaceChildren(
    line('p', '編集データを保存しました。', 'ok'),
    ...(source?.bytes ? [line('p', include ? '元のブック全体（ほかのシート・非表示シートを含む）が入っています。渡す相手に注意してください。' : '元のブックは入っていません。このデータを開き直すと、元のExcelには反映できません。')] : []),
  );
}));
$('export-svg').addEventListener('click', attempt(() => {
  download(docSvg(editor.doc), `${fileBase()}.svg`, 'image/svg+xml');
  $('result').replaceChildren(line('p', 'SVGを出力しました。', 'ok'));
}));
$('export-png').addEventListener('click', attempt(async () => {
  const { w, h } = docSize(editor.doc);
  const scale = Math.min(2, 8000 / Math.max(w, h));
  const url = URL.createObjectURL(new Blob([docSvg(editor.doc)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(w * scale), height: Math.round(h * scale) });
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/png'); });
    if (!blob) throw new Error('画像が大きすぎて作れませんでした。');
    download(blob, `${fileBase()}.png`, 'image/png');
    $('result').replaceChildren(line('p', 'PNGを出力しました。', 'ok'));
  } finally {
    URL.revokeObjectURL(url);
  }
}));

document.body.dataset.ready = 'true';
