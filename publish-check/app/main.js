// 画面：ファイルを1つずつ検査用の Worker に渡し、結果を並べる
import { ITEMS, KINDS } from '../src/items.js';
import { LIMITS } from '../src/limits.js';

const $ = (id) => document.getElementById(id);
const SAMPLES = ['xlsx-risk.xlsx', 'xlsx-clean.xlsx', 'docx-risk.docx', 'docx-clean.docx', 'pptx-risk.pptx', 'pptx-clean.pptx', 'pdf-risk.pdf', 'pdf-clean.pdf', 'photo-risk.jpg', 'photo-clean.jpg', 'locked.pdf', 'broken.docx'];
const el = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };

let worker;
let seconds = LIMITS.seconds;
// 動作確認用：?seconds=2 のように、時間の上限を短くできる
const short = Number(new URLSearchParams(location.search).get('seconds'));
if (short > 0) seconds = Math.min(short, seconds);
let cancel = null;

function start() {
  worker = new Worker(new URL('worker.js', import.meta.url), { type: 'module' });
  worker.ready = new Promise((ok, ng) => { worker.onmessage = () => ok(); worker.onerror = () => ng(new Error('検査のプログラムを読み込めません')); });
  worker.ready.catch(() => {});
}
function kill() { worker?.terminate(); worker = null; }

function inspect(file, progress) {
  if (!worker) start();
  const mine = worker;
  return new Promise((done) => {
    let timer;
    const end = (r) => { clearTimeout(timer); cancel = null; done(r); };
    const abort = (kind, message) => { kill(); end({ error: { kind, message } }); };
    cancel = () => abort('stopped', '中止しました'); // 部品を読み込んでいる間も中止できるように、先に用意する
    mine.ready.then(() => {
      if (mine !== worker) return;
      timer = setTimeout(() => abort('limit', `${seconds}秒で終わらなかったため、止めました`), seconds * 1000);
      mine.onmessage = ({ data }) => { if (data.progress) progress(data.progress); else end(data); };
      mine.onerror = (e) => { e.preventDefault(); abort('broken', '検査の途中で止まりました（ファイルが大きすぎるか、壊れている可能性）'); };
      mine.postMessage({ file });
    }, (e) => { if (mine === worker) abort('broken', e.message); });
  });
}

const FAIL = { broken: '解析失敗', encrypted: '暗号化', unsupported: '非対応', limit: '上限超過', stopped: '未検査' };
const badge = (cls, text) => el('span', { className: `badge ${cls}`, textContent: text });

/** 結果の区分。検査できない部分があるファイルは「該当なし」にしない */
export function verdict({ error, result }) {
  if (error) return [['stop', `検査できず：${FAIL[error.kind]}`]];
  const levels = new Set(result.findings.map((f) => ITEMS[f.item].level));
  const count = new Set(result.findings.filter((f) => ITEMS[f.item].level === 'check').map((f) => f.item)).size;
  const out = [];
  if (count) out.push(['check', `要確認 ${count}項目`]);
  if (result.gaps.length) out.push(['stop', '一部検査できず']);
  if (!out.length) out.push(levels.has('note') ? ['memo', '念のため確認'] : ['none', '該当なし']);
  return out;
}

function show(file, r, ms) {
  const { error, result } = r;
  const badges = verdict(r);
  const body = el('div', { className: 'body' });
  if (error) {
    body.append(el('p', {}, el('strong', { textContent: error.message })), el('p', { textContent: error.kind === 'encrypted' ? 'パスワードを外したファイルで検査するか、作成したソフトで直接確認してください。' : 'このファイルは確認できていません。作成したソフトで直接確認してください。' }));
  } else {
    const kind = KINDS[result.kind];
    if (result.gaps.length) {
      body.append(el('h2', { textContent: '検査できなかった部分' }), el('div', { className: 'gaps' }, el('ul', {}, ...result.gaps.map((g) => el('li', { textContent: `${g.where}：${g.reason}（${g.items.length === kind.items.length ? 'すべての項目' : g.items.map((i) => ITEMS[i].label).join('、')}）` }))), el('p', { textContent: 'この部分は確認できていません。作成したソフトで直接確認してください。' })));
    }
    const found = kind.items.filter((i) => result.findings.some((f) => f.item === i)).sort((a, b) => (ITEMS[a].level === 'note') - (ITEMS[b].level === 'note'));
    if (found.length) {
      body.append(el('h2', { textContent: '見つかったもの' }), el('table', {}, el('thead', {}, el('tr', {}, ...['項目', '場所', '確認方法'].map((t) => el('th', { scope: 'col', textContent: t })))), el('tbody', {}, ...found.map((i) => {
        const row = el('tr', {}, el('th', { scope: 'row' }, ITEMS[i].label, ' ', ITEMS[i].level === 'check' ? badge('check', '要確認') : badge('memo', '念のため')), el('td', {}, el('ul', {}, ...result.findings.filter((f) => f.item === i).map((f) => el('li', { textContent: f.note ? `${f.where}：${f.note}` : f.where })))), el('td', { textContent: ITEMS[i].how }));
        row.dataset.item = i;
        return row;
      }))));
    }
    const failed = new Set(result.gaps.flatMap((g) => g.items));
    const none = kind.items.filter((i) => !found.includes(i) && !failed.has(i));
    if (none.length) body.append(el('h2', { textContent: '検査して該当がなかった項目' }), el('p', { textContent: none.map((i) => ITEMS[i].label).join('、') }));
  }
  const d = el('details', { open: badges.some(([c]) => c === 'check' || c === 'stop') }, el('summary', {}, ...badges.map(([c, t]) => badge(c, t)), el('span', { className: 'name', textContent: file.name }), el('span', { className: 'hint', textContent: `${result ? `${KINDS[result.kind].label}・` : ''}${(ms / 1000).toFixed(1)}秒` })), body);
  d.dataset.file = file.name;
  d.dataset.result = JSON.stringify({ status: badges.map(([c]) => c), error: error?.kind, items: result ? [...new Set(result.findings.map((f) => f.item))] : [], gaps: result?.gaps.length ?? 0, ms: Math.round(ms) });
  $('results').append(d);
}

let busy = false;
async function run(files) {
  if (busy || !files.length) return;
  busy = true;
  let stopped = false;
  for (const id of ['pick', 'sample']) $(id).disabled = true;
  $('results').replaceChildren();
  $('run').hidden = false;
  $('bar').max = files.length;
  $('stop').onclick = () => { stopped = true; cancel?.(); };
  let [check, stop] = [0, 0];
  for (const [i, file] of files.entries()) {
    $('bar').value = i;
    const say = (t = '') => { $('status').textContent = `検査中 ${i + 1}／${files.length}：${file.name} ${t}`; };
    say();
    const t = performance.now();
    const r = stopped ? { error: { kind: 'stopped', message: '中止しました' } } : await inspect(file, say);
    show(file, r, performance.now() - t);
    const v = verdict(r).map(([c]) => c);
    if (v.includes('check')) check += 1;
    if (v.includes('stop')) stop += 1;
  }
  $('run').hidden = true;
  $('status').textContent = `${files.length}件${stopped ? 'のうち、途中で中止しました' : 'の検査が終わりました'}。要確認 ${check}件、検査できなかった部分があるもの ${stop}件。`;
  for (const id of ['pick', 'sample']) $(id).disabled = false;
  busy = false;
}

$('pick').onclick = () => $('file').click();
$('file').onchange = () => { const files = [...$('file').files]; $('file').value = ''; run(files); };
$('sample').onclick = async () => {
  try {
    run(await Promise.all(SAMPLES.map(async (n) => { const r = await fetch(`samples/${n}`); if (!r.ok) throw new Error(); return new File([await r.blob()], n); })));
  } catch { $('status').textContent = '見本を読み込めませんでした。'; }
};
// 画面の外に落としても、ブラウザがファイルを開いて結果が消えないようにする
addEventListener('dragover', (e) => { e.preventDefault(); $('drop').classList.add('over'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) $('drop').classList.remove('over'); });
addEventListener('drop', (e) => { e.preventDefault(); $('drop').classList.remove('over'); run([...e.dataTransfer.files]); });
document.body.dataset.ready = 'true';
