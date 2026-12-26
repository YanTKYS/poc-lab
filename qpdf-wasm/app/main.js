import { runQpdf } from './engine.js';
import { secure } from './secure.js';

const $ = (s) => document.querySelector(s);
const el = (tag, text, cls) => { const n = document.createElement(tag); n.textContent = text; if (cls) n.className = cls; return n; };
const bytes = (n) => (n < 1024 * 1024 ? `${Math.round(n / 1024).toLocaleString()} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
let url = null;
let turn = 0;

function clear() {
  if (url) URL.revokeObjectURL(url);
  url = null;
  $('#result').hidden = true;
  $('#save').removeAttribute('href');
  $('#save').hidden = true;
}
function status(text, error = false) { $('#status').textContent = text; $('#status').className = error ? 'error' : ''; }
async function source() {
  const picked = $('#file').files[0];
  if (picked) return { name: picked.name, data: new Uint8Array(await picked.arrayBuffer()) };
  const name = $('#sample').value;
  if (!name) throw new Error('PDFか見本を選んでください');
  const res = await fetch(`samples/${name}`);
  if (!res.ok) throw new Error('見本を読み込めませんでした');
  return { name, data: new Uint8Array(await res.arrayBuffer()) };
}

$('#form').onsubmit = async (e) => {
  e.preventDefault();
  clear();
  const mine = ++turn;
  const password = $('#password').value;
  $('#password').value = ''; // 使うのは1回だけ。画面にも残さない
  $('#make').disabled = true;
  try {
    const file = await source();
    const r = await secure(file.data, password, (name) => { if (mine === turn) status(`${name}…`); });
    if (mine !== turn) return;
    $('#rows').replaceChildren(...r.rows.map((x) => { const tr = el('tr', ''); tr.append(el('th', x.label), el('td', x.ok ? x.value : '確認できません', x.ok ? 'ok' : 'error')); return tr; }));
    $('#notes').replaceChildren(...r.notes.map((t) => el('li', t)));
    $('#detail').textContent = JSON.stringify(r.report, null, 2);
    $('#times').textContent = `処理時間：${Object.entries(r.times).map(([k, v]) => `${k} ${v}ミリ秒`).join('、')}`;
    $('#size').textContent = r.bytes ? `大きさ：元 ${bytes(file.data.length)} → 作成後 ${bytes(r.bytes.length)}` : '';
    $('#result').hidden = false;
    if (r.ok) {
      url = URL.createObjectURL(new Blob([r.bytes], { type: 'application/pdf' }));
      $('#save').href = url;
      $('#save').download = `${file.name.replace(/\.pdf$/i, '')}_権限設定.pdf`;
      $('#save').hidden = false;
      status('すべての項目を確認できました。');
    } else status('確認できない項目があるため、保存できません。', true);
  } catch (err) {
    if (mine === turn) status(`${err.message}。保存できるPDFはありません。`, true);
  } finally { $('#make').disabled = false; }
};
for (const id of ['#file', '#sample']) $(id).onchange = () => { turn += 1; if (id === '#file') $('#sample').value = ''; else $('#file').value = ''; clear(); status(''); };

// 起動時に読み込めるかと、中身の版を確かめる
runQpdf(['--version']).then((r) => { $('#version').textContent = r.stdout[0] ?? '不明'; }, (e) => { $('#version').textContent = '読み込めません'; status(`${e.message}。.wasm の配信設定を確認してください。`, true); })
  .finally(() => { document.body.dataset.ready = 'true'; });
