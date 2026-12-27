// 計算はすべてこのワーカーの中で行う。止めるときは、画面側がワーカーごと終了させる。
import { detectDelimiter, encodingLabel, inspect, parse, toCsv, toUtf8 } from '../src/text.js';
import { readXlsx } from '../src/xlsx.js';
import { CATEGORIES, suggest } from '../src/spec.js';

let engine;
let plan;
const tables = {};
const labels = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.label]));
const step = (text) => postMessage({ step: text });

/** 準備の後は、このワーカーから通信できないようにする（DuckDB の設定と二重に止める） */
function closeNetwork() {
  for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport', 'importScripts']) Object.defineProperty(self, k, { value: undefined, writable: false, configurable: false });
}

const actions = {
  async start({ kind }) {
    if (kind === 'duck') {
      step('計算部品（約36MB）を準備しています');
      const { DuckEngine } = await import('../src/duck.js');
      engine = await DuckEngine.create(new URL('../vendor/duckdb-eh.bin', import.meta.url).href);
    } else engine = new (await import('../src/plain.js')).PlainEngine();
    closeNetwork();
    return { version: engine.version ?? '' };
  },

  async load({ slot, file, options }) {
    const { header = true, encoding = 'auto', delimiter: wanted = 'auto', sheet } = options;
    delete tables[slot];
    step('ファイルを読んでいます');
    const zip = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    let info;
    let source;
    if (zip[0] === 0x50 && zip[1] === 0x4b) {
      const x = readXlsx(new Uint8Array(await file.arrayBuffer()), sheet);
      info = { kind: 'xlsx', sheets: x.sheets, sheet: x.sheet, notes: x.notes, columns: x.rows[0].length, rows: x.rows.length, first: x.first };
      source = engine.version ? { bytes: new TextEncoder().encode(toCsv(x.rows)), delimiter: ',' } : { rows: x.rows };
      info.head = x.rows.slice(0, 21);
    } else {
      const { bytes, encoding: used } = await toUtf8(file, encoding);
      const delimiter = wanted === 'auto' ? detectDelimiter(bytes) : wanted;
      step('行と列を確かめています');
      const { rows, columns, end } = inspect(bytes, delimiter);
      const body = bytes.subarray(0, end);
      info = { kind: 'text', encoding: encodingLabel(used), delimiter, notes: [], columns, rows, first: 1 };
      info.head = parse(new TextDecoder().decode(body.subarray(0, 2_000_000)), delimiter, 21);
      source = engine.version ? { bytes: body, delimiter } : { rows: parse(new TextDecoder().decode(body), delimiter) };
    }
    const skip = header ? 1 : 0;
    const first = info.first + skip; // 1件目のデータの行番号（引用符の中の改行は数えない）
    const count = info.rows - skip;
    const names = header ? info.head[0].map((n, i) => n.replace(/\s+/g, ' ').trim() || `（${i + 1}列目）`) : Array.from({ length: info.columns }, (_, i) => `${i + 1}列目`);
    if (new Set(names).size < names.length) names.forEach((n, i) => { if (names.indexOf(n) !== i) names[i] = `${n}（${i + 1}列目）`; });
    step('列の中身を調べています');
    const stats = await engine.load(slot, { ...source, rows: source.rows?.slice(skip), header, width: info.columns, count, first });
    const columns = names.map((name, i) => ({ name, ...stats[i], blank: count - stats[i].filled, suggested: suggest({ name, ...stats[i] }) }));
    tables[slot] = { names };
    return { ...info, count, columns, head: undefined, preview: info.head.slice(skip, skip + 5) };
  },

  /** op: match | duplicates | aggregate */
  async run({ op, args }) {
    step('計算しています');
    plan = null;
    const A = tables.A.names;
    const B = tables.B?.names;
    if (op === 'match') args.compare.forEach((c) => { c.label = A[c.a] === B[c.b] ? A[c.a] : `${A[c.a]}／${B[c.b]}`; });
    const result = await engine[op](args);
    const head = {
      match: () => ['判定', '違う列', 'Aの件数', 'Bの件数', 'Aの行', ...A.map((n) => `A:${n}`), 'Bの行', ...B.map((n) => `B:${n}`)],
      duplicates: () => ['グループ', '件数', '行', ...A],
      aggregate: () => [...args.by.map((c) => A[c.at]), '件数', ...args.sums.flatMap((c) => [`${A[c]}の合計`, `${A[c]}の空欄`, `${A[c]}の数値でない件数`])],
    }[op]();
    plan = { op, head };
    return { ...result, head };
  },

  async page({ cat, from, size }) {
    const rows = await engine.page({ cat, from, size });
    return { rows: plan.op === 'match' ? rows.map((r) => [labels[r[0]], ...r.slice(1)]) : rows };
  },

  async csv({ cat, bom = true }) {
    step('CSVを作っています');
    const blob = await engine.csv({ cat, head: plan.head, labels: plan.op === 'match' ? labels : null });
    return { blob: new Blob([...(bom ? ['\ufeff'] : []), blob], { type: 'text/csv' }) };
  },
};

onmessage = async ({ data: { id, action, ...args } }) => {
  try { postMessage({ id, value: await actions[action](args) }); } catch (e) { postMessage({ id, error: String(e?.message ?? e) }); }
};
