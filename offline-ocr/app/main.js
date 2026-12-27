import { METHODS, recognize, stop } from './engines.js';
import { open, parsePages, turn } from './source.js';

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const state = { doc: null, results: new Map(), page: 1, running: false, turn: 0, preview: 0 };
const NAME = { wait: '待ち', run: '読み取り中', done: '読み取り済み', empty: '文字なし', fail: '失敗', stop: '中止', doubt: '要注意' };
const readable = (r) => r?.state === 'done' || r?.state === 'doubt';
const image = async (doc, n) => turn(await doc.render(n), Number($('#turn').value));

function status(text, error = false) { $('#status').textContent = text; $('#status').className = error ? 'error' : ''; }
const has = window.OCR_ENGINES ?? { ndl: false };
$('#method').replaceChildren(...Object.entries(METHODS).filter(([k]) => k !== 'ndl' || has.ndl).map(([k, m]) => el('option', { value: k, textContent: m.name })));

function draw() {
  const { doc, results, page, running } = state;
  $('#work').hidden = !doc;
  $('#start').disabled = running || !doc;
  $('#stop').hidden = !running;
  for (const id of ['#file', '#method', '#pages', '#turn']) $(id).disabled = running;
  if (!doc) return;
  $('#tabs').replaceChildren(...Array.from({ length: doc.pages }, (_, i) => {
    const r = results.get(i + 1);
    const b = el('button', { type: 'button', textContent: `${i + 1}${r ? `：${NAME[r.state]}` : ''}`, className: r?.state ?? '', onclick: () => { state.page = i + 1; draw(); preview(); } });
    b.setAttribute('aria-pressed', String(i + 1 === page));
    return b;
  }));
  const r = results.get(page);
  $('#page-title').textContent = `${page}ページ目${r ? `：${NAME[r.state]}` : '：まだ読み取っていません'}`;
  const notes = [];
  if (r?.error) notes.push(['error', `読み取れませんでした：${r.error}`]);
  if (r?.state === 'empty') notes.push(['warn', '文字が見つかりませんでした。白紙でなければ、画像の向きと方式を確かめてください。']);
  if (r?.state === 'stop') notes.push(['warn', 'このページは途中で中止しました。結果はありません。']);
  if (r?.state === 'doubt') notes.push(['error', '正しく読めていない疑いがあります。紙の向き・方式・画質を確かめて、読み取り直してください。']);
  if (r?.skew) notes.push(['', `傾き ${r.skew}度を直して読みました`]);
  if (r?.time) notes.push(['', `${METHODS[r.method].name}、${(r.time / 1000).toFixed(1)}秒`]);
  for (const t of r?.notes ?? []) notes.push(['warn', t]);
  if (r?.own) notes.push(['warn', `このページには、もともと文字が${r.own.toLocaleString()}字入っています。そちらをコピーしたほうが正確です。`]);
  $('#notes').replaceChildren(...notes.map(([c, t]) => el('li', { textContent: t, className: c })));
  const box = $('#text');
  if (box.dataset.page !== String(page) || box.value !== (r?.text ?? '')) box.value = r?.text ?? '';
  box.dataset.page = page;
  box.disabled = !readable(r);
  const texts = [...results.values()].filter(readable);
  $('#copy').disabled = !readable(r);
  $('#save').disabled = running || !texts.length;
}
async function preview() {
  const turn = (state.preview += 1);
  const { doc, page } = state;
  try {
    const b = await image(doc, page);
    if (turn !== state.preview || doc !== state.doc) { b.close(); return; }
    const c = $('#image');
    const k = Math.min(1, 1600 / Math.max(b.width, b.height));
    [c.width, c.height] = [Math.round(b.width * k), Math.round(b.height * k)];
    c.getContext('2d').drawImage(b, 0, 0, c.width, c.height);
    b.close();
  } catch (e) { if (turn === state.preview) { const c = $('#image'); c.width = 0; status(`${page}ページ目を表示できません：${e.message}`, true); } }
}
const unsaved = () => [...state.results.values()].some(readable) && !state.saved;

$('#file').onchange = async (e) => {
  const [file] = e.target.files;
  if (!file) return;
  if (unsaved() && !confirm('保存していない結果があります。別のファイルを開きますか？')) { e.target.value = ''; return; }
  state.doc?.close();
  Object.assign(state, { doc: null, results: new Map(), page: 1 });
  status('開いています…');
  draw();
  try {
    state.doc = await open(file);
    status(`${file.name}（${state.doc.pages}ページ）を開きました。方式とページを選び、「読み取る」を押してください。`);
    draw();
    await preview();
  } catch (err) { status(`${file.name} を開けません：${err.message}`, true); draw(); }
};
$('#start').onclick = async () => {
  let pages;
  try { pages = parsePages($('#pages').value, state.doc.pages); } catch (e) { status(e.message, true); return; }
  const redo = pages.filter((n) => state.results.get(n)?.edited);
  if (redo.length && !confirm(`${redo.join('、')}ページ目には直した結果があります。読み取り直すと消えます。続けますか？`)) return;
  const { doc } = state;
  const method = $('#method').value;
  const mine = (state.turn += 1);
  state.running = true;
  state.saved = false;
  for (const n of pages) state.results.set(n, { state: 'wait' });
  state.page = pages[0];
  draw();
  preview();
  for (const [i, n] of pages.entries()) {
    if (mine !== state.turn) break;
    state.results.set(n, { state: 'run' });
    draw();
    const t = performance.now();
    const step = (s, rate) => { if (mine === state.turn) { status(`${pages.length}ページ中 ${i + 1}ページ目（文書の${n}ページ）：${s}${rate ? ` ${Math.round(rate * 100)}%` : ''}`); $('#bar').value = (i + (rate || 0)) / pages.length; } };
    try {
      step('ページを画像にしています', 0);
      const own = (await doc.text(n)).replace(/\s/g, '').length;
      const bitmap = await image(doc, n);
      if (mine !== state.turn) { bitmap.close(); break; } // 画像にしている間に中止された
      const r = await recognize(bitmap, method, step);
      if (mine !== state.turn) break;
      state.results.set(n, { ...r, state: !r.text.trim() ? 'empty' : r.doubtful ? 'doubt' : 'done', method, own, time: performance.now() - t });
    } catch (e) {
      if (e.stopped || mine !== state.turn) break;
      state.results.set(n, { state: 'fail', error: e.message, method });
    }
    draw();
  }
  if (mine !== state.turn) return;
  state.running = false;
  const count = (s) => pages.filter((n) => state.results.get(n).state === s);
  const [ok, bad, none, odd] = ['done', 'fail', 'empty', 'doubt'].map(count);
  status(`${pages.length}ページのうち ${ok.length}ページを読み取りました。${odd.length ? `読めていない疑い ${odd.join('、')}ページ。` : ''}${bad.length ? `失敗 ${bad.join('、')}ページ。` : ''}${none.length ? `文字なし ${none.join('、')}ページ。` : ''}誤読があるため、必ず元の画像と見比べてください。`, bad.length + odd.length > 0);
  $('#bar').value = 1;
  draw();
};
$('#stop').onclick = () => {
  state.turn += 1;
  state.running = false;
  stop();
  const left = [...state.results].filter(([, r]) => r.state === 'run' || r.state === 'wait').map(([n]) => n);
  for (const n of left) state.results.set(n, { state: 'stop' });
  status(`中止しました。読み取っていないページ：${left.join('、')}。もう一度「読み取る」を押すと、やり直せます。`);
  draw();
};
$('#text').oninput = (e) => { const r = state.results.get(state.page); if (r) { r.text = e.target.value; r.edited = true; state.saved = false; } };
$('#copy').onclick = async () => {
  const box = $('#text');
  // HTTP では navigator.clipboard が使えないため、選択してコピーする
  box.focus();
  box.select();
  const ok = document.execCommand('copy');
  status(ok ? `${state.page}ページ目をコピーしました` : 'コピーできませんでした。Ctrl+C でコピーしてください', !ok);
};
$('#save').onclick = () => {
  const { doc, results } = state;
  const parts = [`※ OCRで読み取った文章です。誤読があります。元の文書と見比べてください。`, `元のファイル：${doc.name}`];
  for (let n = 1; n <= doc.pages; n++) { const r = results.get(n); parts.push(`\n===== ${n}ページ =====`, readable(r) ? `${r.state === 'doubt' ? '（要注意：正しく読めていない疑いがあります）\n' : ''}${r.text}` : `（${r ? NAME[r.state] : '読み取っていません'}${r?.error ? `：${r.error}` : ''}）`); }
  const url = URL.createObjectURL(new Blob([`\ufeff${parts.join('\n').replace(/\n/g, '\r\n')}\r\n`], { type: 'text/plain;charset=utf-8' }));
  el('a', { href: url, download: `${doc.name.replace(/\.[^.]+$/, '')}_OCR.txt` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  state.saved = true;
  status('テキストを保存しました（UTF-8）。読み取れなかったページは、その旨を書いてあります。');
};
$('#turn').onchange = () => { if (state.doc) preview(); };
$('#zoom').onchange = (e) => { $('#image').className = e.target.checked ? 'full' : ''; };
window.addEventListener('beforeunload', (e) => { if (unsaved()) e.preventDefault(); });
draw();
document.body.dataset.ready = 'true';
