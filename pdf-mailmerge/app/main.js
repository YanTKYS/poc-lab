// 画面。様式PDF・CSV・枠の配置から、点検 → 出力 → 照合 → 保存 の順に進める。
import { Designer, fontkit, generate, measureTextHeight, text, textField } from '../vendor/pdfme.js';
import { zipSync } from '../vendor/fflate.js';
import { ENCODINGS, decode, parse, toTable } from '../src/csv.js';
import { FONTS, checkRecords, cleanSchemas, columnOf, fieldProblems, fileNames, fromTemplate, inputOf, nameFor, toCsv, toTemplate } from '../src/plan.js';
import { matchRecord } from '../src/verify.js';
import { draw, inspectForm, open } from './pdf.js';
import { SAMPLE_PATTERN, SAMPLE_SCHEMAS } from './sample.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const get = async (url) => { const r = await fetch(new URL(url, import.meta.url)); if (!r.ok) throw new Error(`読み込めません：${url}`); return new Uint8Array(await r.arrayBuffer()); };
const list = (id, items) => $(id).replaceChildren(...items.map((t) => (typeof t === 'string' ? el('li', { textContent: t }) : t)));
const say = (message, bad = false) => { $('status').textContent = message; $('status').classList.toggle('error', bad); };

const s = { form: null, csv: null, table: null, schemas: [], designer: null, checked: null, at: 0, busy: false, stop: false, report: null };
let fonts, parsed;
const cache = new Map();

// ---- 処理の順番：同時に2つ動かさない。失敗は必ず画面に出す ----
const CONTROLS = ['sample', 'form', 'csv', 'encoding', 'template', 'save-template', 'pattern', 'run-check', 'prev', 'next', 'skip', 'merged', 'zip', 'save-table'];
async function run(label, work) {
  if (s.busy) return;
  s.busy = true;
  for (const c of CONTROLS) $(c).disabled = true;
  $('place').inert = true;
  say(label);
  try { await work(); } catch (e) { console.warn(e); say(e instanceof Error ? e.message : String(e), true); }
  s.busy = false;
  for (const c of CONTROLS) $(c).disabled = false;
  $('place').inert = false;
  refreshOutput();
}

// ---- 1. ファイル ----
function stale() { // 点検の後に何かを変えたら、点検と出力をやり直させる
  if (s.checked) say('内容が変わりました。もう一度「全件を点検する」を押してください。');
  s.checked = null; s.report = null;
  $('summary').textContent = ''; $('result').hidden = true; $('output').hidden = true; $('done').textContent = ''; $('table-box').hidden = true; $('skip').checked = false;
}
function readCsv() {
  s.table = null;
  const { text: body, encoding } = decode(s.csv.bytes, $('encoding').value);
  s.table = { ...toTable(parse(body)), encoding };
}
function showFiles() {
  const items = [];
  if (s.form) {
    const { name, pages, warnings } = s.form;
    items.push(`様式：${name}（${pages.length}ページ、${pages.map((p) => `${Math.round(p.width)}×${Math.round(p.height)}mm`).filter((v, i, a) => a.indexOf(v) === i).join('・')}）`);
    items.push(...warnings.map((w) => el('li', { className: 'warn', textContent: `注意：${w}` })));
  }
  if (s.table) {
    const { records, columns, encoding, sep, blankLines } = s.table;
    items.push(`データ：${s.csv.name}（${records.length}件・${columns.length}列、${ENCODINGS[encoding]}、${sep === '\t' ? 'タブ' : 'カンマ'}区切り${blankLines ? `、空の行${blankLines}行を飛ばした` : ''}）`);
  }
  list('file-info', items);
}
function start({ schemas, pattern } = {}) {
  stale();
  showFiles();
  const ready = Boolean(s.form && s.table);
  $('place').hidden = $('check').hidden = !ready;
  if (!ready) return;
  if (schemas) s.schemas = cleanSchemas(schemas);
  if (s.schemas.length !== s.form.pages.length) s.schemas = s.form.pages.map(() => []);
  if (pattern !== undefined) $('pattern').value = pattern;
  if (!$('pattern').value) $('pattern').value = `{番号}_{${s.table.columns[0]}}`;
  $('columns').replaceChildren(...s.table.columns.map((c) => el('button', { type: 'button', textContent: `＋ ${c}`, onclick: () => addField(c) })));
  showDesigner();
  showFields();
}

// ---- 2. 配置 ----
const template = () => ({ basePdf: s.form.bytes, schemas: structuredClone(s.schemas) });
function showDesigner(page = 0) {
  if (s.designer) return s.designer.updateTemplate(template(), { page });
  s.designer = new Designer({ domContainer: $('designer'), template: template(), options: { lang: 'ja', font: fonts }, plugins: { 文字の枠: textField } });
  s.designer.onChangeTemplate((t) => {
    const next = cleanSchemas(t.schemas);
    if (JSON.stringify(next) === JSON.stringify(s.schemas)) return;
    s.schemas = next;
    stale();
    showFields();
  });
}
function change(page, edit) {
  edit();
  s.schemas = cleanSchemas(s.schemas);
  stale();
  showDesigner(page);
  showFields();
}
const names = () => s.schemas.flat().map((f) => f.name);
function addField(column) {
  if (s.busy) return;
  const p = Math.min(s.designer.getPageCursor(), s.form.pages.length - 1);
  const size = s.form.pages[p];
  const width = Math.min(60, size.width), height = Math.min(8, size.height);
  const i = s.schemas[p].length;
  change(p, () => s.schemas[p].push({ name: nameFor(column, names()), position: { x: Math.min(20 + (i % 3) * 5, size.width - width), y: Math.min(20 + (i * 11) % 200, size.height - height) }, width, height }));
}
function showFields() {
  const { columns } = s.table;
  const placed = new Set();
  const rows = s.schemas.flatMap((fields, p) => fields.map((f, i) => {
    const column = columnOf(f.name, columns);
    if (column) placed.add(column);
    const select = el('select', { ariaLabel: `${f.name} に差し込む列` }, el('option', { value: '', textContent: '（選んでください）' }), ...columns.map((c) => el('option', { value: c, textContent: c })));
    select.value = column ?? '';
    select.onchange = () => change(p, () => { if (select.value) s.schemas[p][i].name = nameFor(select.value, names().filter((n) => n !== f.name)); });
    const remove = el('button', { type: 'button', textContent: '削除', onclick: () => change(p, () => s.schemas[p].splice(i, 1)) });
    return el('tr', {}, el('td', { textContent: p + 1 }), el('td', { textContent: f.name }), el('td', {}, select), el('td', {}, remove));
  }));
  $('fields').tBodies[0].replaceChildren(...rows);
  $('field-count').textContent = `（${rows.length}か所）`;
  list('field-problems', fieldProblems(s.schemas, columns, s.form.pages));
  const unused = columns.filter((c) => !placed.has(c));
  $('unused').textContent = unused.length ? `差し込んでいない列：${unused.join('、')}` : '';
}

// ---- 3. 点検 ----
async function check() {
  stale();
  const { records, columns } = s.table;
  const problems = fieldProblems(s.schemas, columns, s.form.pages);
  if (problems.length) throw new Error(`先に、枠の問題を直してください。\n${problems.join('\n')}`);
  const pattern = $('pattern').value;
  const files = fileNames(records, columns, pattern);
  $('pattern-problem').textContent = files.problem;
  const has = (font, c) => parsed[font].hasGlyphForCodePoint(c.codePointAt(0));
  const heightOf = (f, value) => measureTextHeight({ value, schema: f, font: fonts, _cache: cache });
  const results = await checkRecords(records, s.schemas, columns, { has, heightOf });
  const rows = records.map((record, i) => ({ record, ...results[i], file: files.names[i] ?? { name: '', errors: [files.problem], notes: [] } }));
  s.checked = { rows, schemas: structuredClone(s.schemas), columns, filesOk: !files.problem };
  const n = (f) => rows.filter(f).length;
  const bad = n((r) => r.errors.length), badFile = n((r) => !r.errors.length && r.file.errors.length);
  $('summary').textContent = `${rows.length}件：エラー ${bad}件、ファイル名のエラー ${files.problem ? '（設定の誤り）' : `${badFile}件`}、注意 ${n((r) => r.notes.length || r.file.notes.length)}件、空欄あり ${n((r) => r.blanks.length)}件`;
  $('result').hidden = $('output').hidden = false;
  showRows();
  const firstBad = rows.findIndex((r) => r.errors.length || r.file.errors.length);
  await preview(Math.max(0, firstBad));
  say(bad || badFile || files.problem ? '点検しました。エラーのある行があります。内容を確かめてください。' : '点検しました。エラーはありません。プレビューで位置と内容を確かめてください。', Boolean(bad || badFile || files.problem));
}
function describe(r) {
  const file = s.checked.filesOk ? r.file.errors : [];
  const lines = [...[...r.errors, ...file].map((t) => el('div', { className: 'error', textContent: t })), ...[...r.notes, ...r.file.notes].map((t) => el('div', { className: 'warn', textContent: t }))];
  if (r.blanks.length) lines.push(el('div', { textContent: `空欄：${r.blanks.join('、')}` }));
  const state = r.errors.length ? 'エラー' : file.length ? 'ファイル名のエラー' : r.notes.length || r.file.notes.length ? '注意' : r.blanks.length ? '空欄あり' : '問題なし';
  return { state, lines };
}
function showRows() {
  $('rows').tBodies[0].replaceChildren(...s.checked.rows.flatMap((r, i) => {
    const { state, lines } = describe(r);
    if ($('only').checked && state === '問題なし') return [];
    const tr = el('tr', { onclick: () => run('表示しています…', async () => { await preview(i); say(`データ${r.record.no}を表示しました。`); }) },
      el('td', {}, el('button', { type: 'button', textContent: r.record.no, ariaLabel: `データ${r.record.no}を表示` })), el('td', { textContent: r.record.line }), el('td', { textContent: state }), el('td', {}, ...lines), el('td', { textContent: r.file.name }));
    tr.dataset.i = i;
    return [tr];
  }));
}
const make = (rows) => generate({ template: { basePdf: s.form.bytes, schemas: s.checked.schemas }, inputs: rows.map((r) => inputOf(r.record, s.checked.schemas, s.checked.columns)), plugins: { text }, options: { font: fonts, lang: 'ja' } });

// 出力と同じ処理で1件だけ作り、できたPDFを描く
async function preview(i) {
  const { rows } = s.checked;
  s.at = i;
  const { record } = rows[i];
  const doc = await open(await make([rows[i]]));
  try {
    const canvases = [];
    for (let n = 1; n <= doc.numPages; n++) { const c = el('canvas', { ariaLabel: `データ${record.no}の${n}ページ` }); await draw(doc, n, c, 1000); canvases.push(c); }
    $('pages').replaceChildren(...canvases);
  } finally { doc.destroy(); }
  $('which').textContent = `データ${record.no}（全${rows.length}件・CSVの${record.line}行目）`;
  $('values').replaceChildren(...Object.entries(record.values).flatMap(([k, v]) => [el('dt', { textContent: k }), el('dd', { textContent: v === '' ? '（空欄）' : v })]));
  for (const tr of $('rows').tBodies[0].rows) tr.classList.toggle('now', Number(tr.dataset.i) === i);
}
const step = (d) => run('表示しています…', async () => { const n = s.checked.rows.length; await preview((s.at + d + n) % n); say(`データ${s.checked.rows[s.at].record.no}を表示しました。`); });

// ---- 4. 出力 ----
const reasons = (r, mode) => (mode === 'zip' ? [...r.errors, ...r.file.errors] : r.errors);
function refreshOutput() {
  if (!s.checked) return;
  const { rows, filesOk } = s.checked;
  const count = (mode) => rows.filter((r) => reasons(r, mode).length).length;
  const pages = s.form.pages.length;
  const skip = $('skip').checked;
  const plan = (mode, label, id) => {
    const bad = count(mode), ok = rows.length - bad;
    const can = ok > 0 && (bad === 0 || skip) && (mode !== 'zip' || filesOk);
    $(id).textContent = `${label}：対象 ${ok}件${mode === 'zip' ? `（${ok}ファイル）` : `（${ok * pages}ページ）`}${bad ? `、エラーのため出力できない行 ${bad}件` : ''}`;
    $(mode).disabled = s.busy || !can;
  };
  plan('merged', 'まとめて出力', 'plan-merged');
  plan('zip', '1件ずつ出力', 'plan-zip');
  const bad = Math.max(count('merged'), count('zip'));
  $('skip-box').hidden = !bad;
  $('skip-text').textContent = 'エラーのある行を除いて出力する（除いた行と理由は、対応表に残ります）';
}
function save(name, data, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
function tableCsv(mode, done) {
  const { rows } = s.checked;
  return toCsv([['データの番号', 'CSVの行', '結果', mode === 'zip' ? 'ファイル名' : 'PDFのページ', '備考'], ...rows.map((r) => {
    const where = done.get(r);
    return [r.record.no, r.record.line, where ? '出力（照合一致）' : '出力していない', where ?? '', (where ? [...r.notes, ...(mode === 'zip' ? r.file.notes : []), ...(r.blanks.length ? [`空欄：${r.blanks.join('・')}`] : [])] : reasons(r, mode)).join(' / ')];
  })]);
}
const checkStop = () => { if (s.stop) throw new Error('中止しました。ファイルは保存していません。'); };
async function output(mode) {
  const pages = s.form.pages.length;
  const { rows, schemas, columns } = s.checked;
  const targets = rows.filter((r) => !reasons(r, mode).length);
  if (!targets.length || (targets.length !== rows.length && !$('skip').checked)) return;
  s.stop = false; s.report = null;
  $('done').textContent = ''; $('table-box').hidden = true; $('stop').hidden = $('bar').hidden = false; $('bar').value = 0;
  const began = performance.now();
  const done = new Map();
  const verify = async (doc, first, r) => {
    const bad = await matchRecord(doc, first, s.form.texts, schemas, inputOf(r.record, schemas, columns));
    if (bad.length) throw new Error(`データ${r.record.no}の${bad.join('・')}ページで、できたPDFの文字がCSVの値と一致しません。ファイルは保存していません。`);
  };
  const base = s.form.name.replace(/\.pdf$/i, '');
  try {
    let bytes, made;
    if (mode === 'merged') {
      bytes = await make(targets);
      made = performance.now();
      const doc = await open(bytes);
      try {
        if (doc.numPages !== targets.length * pages) throw new Error(`ページ数が合いません（予定 ${targets.length * pages}、実際 ${doc.numPages}）。ファイルは保存していません。`);
        for (const [i, r] of targets.entries()) {
          checkStop();
          await verify(doc, i * pages + 1, r);
          done.set(r, pages === 1 ? `${i + 1}` : `${i * pages + 1}～${(i + 1) * pages}`);
          $('bar').value = (i + 1) / targets.length;
        }
      } finally { doc.destroy(); }
    } else {
      const files = {};
      for (const [i, r] of targets.entries()) {
        checkStop();
        const pdf = await make([r]);
        const doc = await open(pdf);
        try {
          if (doc.numPages !== pages) throw new Error(`データ${r.record.no}のページ数が合いません。ファイルは保存していません。`);
          await verify(doc, 1, r);
        } finally { doc.destroy(); }
        files[r.file.name] = pdf;
        done.set(r, r.file.name);
        $('bar').value = (i + 1) / targets.length;
        say(`作成と照合をしています…（${i + 1} / ${targets.length}件）`);
      }
      if (Object.keys(files).length !== targets.length) throw new Error('ファイルの数が合いません。ファイルは保存していません。');
      files['_対応表.csv'] = new TextEncoder().encode(tableCsv(mode, done));
      bytes = zipSync(files, { level: 0 });
    }
    checkStop();
    s.report = { mode, done, base };
    const left = rows.length - targets.length;
    const ms = performance.now() - began;
    $('done').textContent = `${targets.length}件・${targets.length * pages}ページを出力し、全件でPDFの文字とCSVの値が一致しました。${left ? `エラーのある${left}件は出力していません。` : ''}（${(ms / 1000).toFixed(1)}秒、${(bytes.length / 1024 / 1024).toFixed(2)}MB）`;
    Object.assign(document.body.dataset, { ms: Math.round(ms), makeMs: made ? Math.round(made - began) : '', bytes: bytes.length });
    $('table-box').hidden = false;
    save(mode === 'zip' ? `${base}_差込_${targets.length}件.zip` : `${base}_差込_${targets.length}件.pdf`, bytes, mode === 'zip' ? 'application/zip' : 'application/pdf');
    say(left ? `出力しました。${left}件は出力していません。対応表で確かめてください。` : '出力しました。発送や交付の前に、必ず人が確認してください。');
  } finally { $('stop').hidden = $('bar').hidden = true; }
}

// ---- 操作 ----
const bytesOf = async (file) => new Uint8Array(await file.arrayBuffer());
const pickFile = (id, label, work) => { $(id).onchange = () => { const [file] = $(id).files; if (file) run(label, () => work(file)).then(() => { $(id).value = ''; }); }; };
const guide = () => (s.form && s.table ? '列のボタンで枠を置き、「全件を点検する」を押してください。' : s.form ? '次に、データ（CSV・TSV）を選んでください。' : '次に、様式のPDFを選んでください。');

pickFile('form', '様式を調べています…', async (file) => {
  const form = await inspectForm(file.name, await bytesOf(file)); // 失敗したら、前の様式をそのまま残す
  const same = s.form && JSON.stringify(s.form.pages) === JSON.stringify(form.pages);
  const had = names().length;
  if (had && !confirm(same ? `様式を「${form.name}」に替えます。今の枠はそのまま使います。位置が合うかを必ず確かめてください。` : `様式を「${form.name}」に替えます。ページ数か大きさが違うため、今の枠はすべて消えます。`)) return say('様式は替えていません。');
  s.form = form;
  start(same ? {} : { schemas: form.pages.map(() => []) });
  say(guide());
});
pickFile('csv', 'データを読み込んでいます…', async (file) => {
  s.csv = { name: file.name, bytes: await bytesOf(file) };
  try { readCsv(); } finally { start(); }
  say(guide());
});
$('encoding').onchange = () => { if (s.csv) run('データを読み直しています…', async () => { try { readCsv(); } finally { start(); } say(guide()); }); };
pickFile('template', '配置を読み込んでいます…', async (file) => {
  const t = fromTemplate(new TextDecoder().decode(await bytesOf(file)));
  const size = (pages) => pages.map((p) => `${Math.round(p.width)}×${Math.round(p.height)}`).join();
  if (size(t.form.pages) !== size(s.form.pages)) throw new Error(`配置を作ったときの様式（${t.form.name}）と、ページ数か大きさが違います。読み込みを中止しました。`);
  if (t.form.sha256 !== s.form.sha256 && !confirm(`配置を作ったときの様式（${t.form.name}）と、今の様式（${s.form.name}）は中身が違います。位置がずれるおそれがあります。このまま読み込みますか。`)) return say('配置は読み込んでいません。');
  start(t);
  say('配置を読み込みました。「全件を点検する」を押してください。');
});
$('sample').onclick = () => run('見本を読み込んでいます…', async () => {
  if (names().length && !confirm('見本を読み込むと、今の枠は消えます。')) return say('見本は読み込んでいません。');
  s.form = await inspectForm('form.pdf', await get('../samples/form.pdf'));
  s.csv = { name: 'data-cp932.csv', bytes: await get('../samples/data-cp932.csv') };
  $('encoding').value = '';
  readCsv();
  start({ schemas: SAMPLE_SCHEMAS, pattern: SAMPLE_PATTERN });
  say('架空の見本を読み込みました。「全件を点検する」を押してください。');
});
$('save-template').onclick = () => {
  save(`${s.form.name.replace(/\.pdf$/i, '')}_配置.json`, JSON.stringify(toTemplate({ form: s.form, schemas: s.schemas, pattern: $('pattern').value }), null, 2), 'application/json');
  say('配置を保存しました。');
};
$('pattern').oninput = () => { stale(); $('pattern-problem').textContent = ''; };
$('run-check').onclick = () => run('全件を点検しています…', check);
$('only').onchange = () => { showRows(); };
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
$('skip').onchange = refreshOutput;
$('merged').onclick = () => run('作成と照合をしています…', () => output('merged'));
$('zip').onclick = () => run('作成と照合をしています…', () => output('zip'));
$('stop').onclick = () => { s.stop = true; };
$('save-table').onclick = () => { const { mode, done, base } = s.report; save(`${base}_対応表.csv`, tableCsv(mode, done), 'text/csv'); };

run('準備しています…', async () => {
  const [gothic, mincho] = await Promise.all([get('../vendor/fonts/gothic.ttf'), get('../vendor/fonts/mincho.ttf')]);
  fonts = { [FONTS[0]]: { data: gothic, fallback: true }, [FONTS[1]]: { data: mincho } };
  parsed = Object.fromEntries(Object.entries(fonts).map(([k, f]) => [k, fontkit.create(f.data)]));
  document.body.dataset.ready = 'true';
  say('様式のPDFとCSVを選ぶか、「架空の見本で試す」を押してください。');
});
