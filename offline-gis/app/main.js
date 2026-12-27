import { unzipSync } from '../vendor/fflate.js';
import { DATUMS, label, TOKYO } from '../src/crs.js';
import { guessColumns, writeCsv } from '../src/csv.js';
import { judge, prepare, resultRows, STATES } from '../src/judge.js';
import { open, toPoints, toZones } from '../src/layer.js';
import { createMap } from './map.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const LIST = 500; // 一覧に出す件数の上限
const state = { zones: null, points: null, results: null, filter: null, note: '' };
let view = null;

function say(text, error = false) { $('message').textContent = text; $('message').classList.toggle('error', error); }

// ---- 背景地図 ----
const mode = { range: '背景地図：必要な部分だけを取り寄せています', whole: '背景地図：サーバーが部分取得に対応していないため、全体を読み込みました' };
try {
  view = createMap('map', {
    onMode: (m, size) => { $('map-state').textContent = mode[m] + (size ? `（${(size / 1e6).toFixed(1)}MB）` : ''); $('map-state').dataset.mode = m; },
    onError: (m, source) => { $('map-state').textContent = source === 'town' || /背景地図/.test(m) ? `背景地図を読み込めません。区域と地点の表示・判定は続けられます（${m}）` : `地図の表示でエラーがありました（${m}）`; $('map-state').dataset.mode = 'error'; },
    onPick: ({ points, zones }) => {
      if (points.length) pickPoint(points[0], false);
      else if (zones.length) pickZones(zones);
      else pickNothing();
    },
  });
} catch (e) {
  $('map').remove();
  $('map-state').textContent = 'この端末のブラウザでは地図を表示できません（WebGL2 が使えない設定です）。区域の判定とCSVの保存は、地図なしで使えます。';
  $('map-state').dataset.mode = 'none';
  console.info(e.message.slice(0, 200));
}

// ---- ファイルを開く ----
const kinds = { zones: '区域', points: '地点' };
function clearResults() {
  state.results = null; state.filter = null;
  $('save').disabled = true;
  $('judge').disabled = !(state.zones && state.points);
  if (state.points) view?.points(state.points.points);
  pickNothing(); showTable();
}
function drop(kind) { // 読み直しに失敗したとき、前のファイルの内容が残って取り違えるのを防ぐ
  state[kind] = null;
  $(`${kind}-form`).replaceChildren();
  view?.[kind]([]);
  clearResults();
}
async function load(kind, files, preset) {
  drop(kind);
  if (!files.length) return;
  try {
    say('読み込んでいます…');
    const list = await Promise.all(files.map(async (f) => ({ name: f.name, bytes: f.data ?? new Uint8Array(await f.arrayBuffer()) })));
    const src = open(list, unzipSync);
    if (kind === 'zones' && src.table) throw new Error('CSVは区域として読めません。GeoJSON か Shapefile を選んでください。');
    form(kind, src, preset);
  } catch (e) { drop(kind); say(`${kinds[kind]}のファイルを読み込めません。${e.message}`, true); }
}

const options = (list, value) => list.map(([v, t]) => el('option', { value: v, textContent: t, selected: String(v) === String(value) }));
const select = (name, list, value) => el('select', { name }, ...options(list, value));
/** 読み込んだファイルの座標系・列を確かめる欄。座標系が書かれていないファイルは、選ぶまで進めない */
function form(kind, src, preset = {}) {
  const box = $(`${kind}-form`), f = el('div', { className: 'form' });
  const row = (text, control) => { const id = `${kind}-${control.name}`; control.id = id; f.append(el('label', { htmlFor: id, textContent: text }), control); return control; };
  f.append(el('p', { textContent: `${src.name}（${src.rows.length.toLocaleString()}件）` }), ...src.notes.map((n) => el('p', { className: 'hint', textContent: n })));
  const locked = src.crs && !src.loose;
  const guess = src.table ? guessColumns(src.headers) : null;
  let datum, zone, north, east, name;
  if (locked) f.append(el('p', { textContent: `座標系：${label(src.crs)}` }));
  else {
    datum = row('測地系', select('datum', [['', '選んでください'], ...Object.entries(DATUMS), ['?', 'わからない']], preset.datum ?? src.crs?.datum ?? ''));
    zone = row('座標の形', select('zone', [['', '選んでください'], [0, '緯度経度（度）'], ...Array.from({ length: 19 }, (_, i) => [i + 1, `平面直角 ${i + 1}系（m）`])], preset.zone ?? src.crs?.zone ?? (guess && guess.north >= 0 && !guess.plane ? 0 : '')));
  }
  if (src.table) {
    const cols = [[-1, '選んでください'], ...src.headers.map((h, i) => [i, h || `（${i + 1}列目）`])];
    north = row('緯度・X（北）', select('north', cols, guess.north));
    east = row('経度・Y（東）', select('east', cols, guess.east));
    if (guess.plane) f.append(el('p', { className: 'hint warn', textContent: '測量の平面直角座標は、Xが北、Yが東の方向です。GISから書き出した x・y は逆（xが東）のことがあります。' }));
  }
  if (kind === 'zones') {
    const best = src.headers.findIndex((h) => /名/.test(h));
    name = row('区域名の列', select('name', src.headers.map((h, i) => [i, h]), best < 0 ? 0 : best));
  }
  const apply = () => {
    state[kind] = null; view?.[kind]([]); clearResults();
    try {
      let crs = src.crs;
      if (!locked) {
        if (!datum.value || zone.value === '') throw new Error('測地系と座標の形を選んでください。');
        if (datum.value === 'TOKYO') throw new Error(TOKYO);
        if (datum.value === '?') throw new Error('測地系がわからないままでは重ねられません（旧日本測地系だと約400mずれます）。データの作成元か説明書で確かめてください。');
        crs = { datum: datum.value, zone: +zone.value };
        if (crs.datum === 'WGS84' && crs.zone) throw new Error('平面直角座標系では、測地系に JGD2011 か JGD2000 を選んでください。');
      }
      if (src.table && (+north.value < 0 || +east.value < 0 || north.value === east.value)) throw new Error('緯度・Xと経度・Yの列を、別々に選んでください。');
      if (kind === 'zones') state.zones = toZones(src, crs, +name.value);
      else state.points = toPoints(src, crs, +north?.value, +east?.value);
      const bad = kind === 'points' ? state.points.points.filter((p) => p.problem).length : 0;
      view?.[kind](kind === 'zones' ? state.zones.zones : state.points.points);
      view?.fit(extent(kind));
      clearResults();
      say(`${kinds[kind]}を${kind === 'zones' ? state.zones.zones.length : state.points.points.length - bad}件重ねました（${label(crs)}）。${bad ? `\n座標を使えない地点が${bad}件あります。判定では「座標不明」になります。` : ''}${mixed()}${apart()}`);
    } catch (e) { say(`${kinds[kind]}を重ねられません。${e.message}`, true); }
  };
  f.append(el('button', { type: 'button', textContent: locked && kind === 'zones' ? '区域名の列を変えて重ね直す' : '地図に重ねる', onclick: apply }));
  box.replaceChildren(f);
  if (locked || src.loose || preset.apply) apply();
  else say('座標系と列を確かめて、「地図に重ねる」を押してください。');
}
const mixed = () => { const d = new Set([state.zones?.crs.datum, state.points?.crs.datum]); return d.has('JGD2000') && (d.has('JGD2011') || d.has('WGS84')) ? '\n区域と地点の測地系が違います（JGD2000とJGD2011など）。補正はしていません。2011年の地震で動いた東日本では、数mずれることがあります。' : ''; };

function extent(kind) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  const add = (x, y) => { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); };
  if (kind === 'zones') for (const z of state.zones.zones) for (const p of z.polygons) for (const [x, y] of p[0]) add(x, y);
  else for (const p of state.points.points) if (!p.problem) add(p.lon, p.lat);
  return b;
}
/** 区域の範囲に地点が1つもなければ、系番号や列の取り違えを疑う */
function apart() {
  if (!state.zones || !state.points) return '';
  const [w, s, e, n] = extent('zones');
  return state.points.points.some((p) => !p.problem && p.lon >= w && p.lon <= e && p.lat >= s && p.lat <= n) ? '' : '\n区域の範囲に入る地点が1つもありません。座標系（系の番号）や、X・Yの列の取り違えが疑われます。';
}

for (const kind of ['zones', 'points']) $(`${kind}-file`).addEventListener('change', (e) => load(kind, [...e.target.files]));
$('sample').addEventListener('click', async () => {
  try {
    const r = await fetch('samples/samples.zip');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const all = unzipSync(new Uint8Array(await r.arrayBuffer()));
    $('zones-file').value = ''; $('points-file').value = '';
    await load('zones', [{ name: 'zones.geojson', data: all['zones.geojson'] }]);
    await load('points', [{ name: 'points.csv', data: all['points.csv'] }], { datum: 'JGD2011', zone: 0, apply: true });
  } catch (e) { say(`見本を読み込めません（${e.message}）`, true); }
});

// ---- 判定と結果 ----
$('judge').addEventListener('click', () => {
  const t = $('tolerance');
  if (t.value === '' || !t.checkValidity()) { say('境界からの距離は、0〜500の整数で入れてください。', true); return; }
  if (apart() && !confirm(`${apart().trim()}\n\nこのまま判定しますか？`)) return;
  const start = performance.now(), zones = prepare(state.zones.zones);
  state.results = state.points.points.map((p) => judge(p, zones, +t.value));
  state.note = `区域：${state.zones.name}（${label(state.zones.crs)}）、地点：${state.points.name}（${state.points.basis}）、境界付近：${t.value}m以内`;
  document.body.dataset.judged = Math.round(performance.now() - start);
  view?.points(state.points.points, state.results);
  state.filter = null; $('save').disabled = false;
  pickNothing(); showTable();
  const n = state.results.filter((r) => r.state !== '該当').length;
  say(`${state.results.length.toLocaleString()}件を判定しました。${n ? `「該当」以外の${n.toLocaleString()}件は、一覧で確かめてください。` : ''}${mixed()}`);
});
$('tolerance').addEventListener('input', () => { if (state.results) { clearResults(); say('距離を変えたため、前の結果を消しました。もう一度判定してください。'); } });
$('save').addEventListener('click', () => {
  const a = el('a', { href: URL.createObjectURL(new Blob([writeCsv(resultRows(state.points, state.results, state.note))], { type: 'text/csv' })), download: `${state.points.name.replace(/\.[^.]+$/, '')}_区域判定.csv` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
});

const mark = (s) => el('span', { className: `mark s${STATES.indexOf(s)}` });
function showTable() {
  const { points, results } = state;
  $('result').hidden = !points;
  if (!points) return;
  const filters = results ? [[null, results.length], ...STATES.map((s) => [s, results.filter((r) => r.state === s).length])] : [];
  $('filter').replaceChildren(...filters.map(([s, n]) => { const b = el('button', { type: 'button', onclick: () => { state.filter = s; showTable(); } }, ...(s ? [mark(s)] : []), `${s ?? 'すべて'} ${n.toLocaleString()}`); b.setAttribute('aria-pressed', state.filter === s); return b; }));
  const rows = points.rows.map((_, i) => i).filter((i) => !state.filter || results[i].state === state.filter);
  const head = [...(results ? ['判定', '区域名', '境界まで(m)', '確認すること'] : ['座標']), ...points.headers];
  $('table').replaceChildren(
    el('thead', {}, el('tr', {}, ...head.map((h) => el('th', { textContent: h })))),
    el('tbody', {}, ...rows.slice(0, LIST).map((i) => {
      const r = results?.[i], p = points.points[i];
      const cells = r ? [el('td', {}, mark(r.state), r.state), ...[r.near.length ? r.near.join('／') : r.inside.join('／'), r.distance === null ? '' : r.distance.toFixed(1), r.reason].map((t) => el('td', { textContent: t }))] : [el('td', { textContent: p.problem ?? '読めた' })];
      const tr = el('tr', { tabIndex: 0, onclick: () => pickPoint(i, true), onkeydown: (e) => { if (e.key === 'Enter') pickPoint(i, true); } }, ...cells, ...points.rows[i].map((v) => el('td', { textContent: v })));
      tr.dataset.i = i;
      return tr;
    })));
  $('more').textContent = rows.length > LIST ? `先頭の${LIST}件を表示しています（全${rows.length.toLocaleString()}件）。保存するCSVには全件が入ります。` : '';
}

// ---- 選択と属性 ----
function info(title, pairs) {
  $('info').hidden = false;
  $('info-title').textContent = title;
  $('attributes').replaceChildren(...pairs.map(([k, v]) => el('tr', {}, el('th', { textContent: k }), el('td', { textContent: v }))));
}
function pickNothing() { $('info').hidden = true; view?.pick({}); document.querySelector('#table tr.on')?.classList.remove('on'); }
function pickPoint(i, move) {
  const { points, results } = state, p = points.points[i], r = results?.[i];
  pickNothing();
  const tr = document.querySelector(`#table tr[data-i="${i}"]`);
  tr?.classList.add('on');
  if (!move) tr?.scrollIntoView({ block: 'nearest' });
  info('地点', [...(r ? [['判定', r.state], ['区域名', r.inside.join('／')], ...(r.near.length ? [['境界付近の区域', r.near.join('／')]] : [])] : []), ...points.headers.map((h, k) => [h, points.rows[i][k] ?? ''])]);
  if (!p.problem) view?.pick({ point: p }, move);
}
function pickZones(list) {
  pickNothing();
  info(list.length > 1 ? `区域（${list.length}つ重なっています）` : '区域', list.flatMap((i) => state.zones.headers.map((h, k) => [h, state.zones.rows[i][k]])));
  view.pick({ zone: state.zones.zones[list[0]] });
}

globalThis.poc = view; // 自動テスト・測定用
document.body.dataset.ready = 'true';
