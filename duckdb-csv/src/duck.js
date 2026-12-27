// DuckDB-Wasm で計算する。外部へのアクセスと拡張機能の取得は、SQLを動かす前に止め、設定ごと変更できなくする。
import { BROWSER_RUNTIME, VoidLogger, createDuckDB } from '../vendor/duckdb.js';
import { toCsv } from './text.js';
import { BLANK, LEADING_ZERO, LIMITS, LONG_DIGITS, NUMERIC, tooMany } from './spec.js';

const str = (s) => `'${s.replaceAll("'", "''")}'`;
const FILES = ['A.csv', 'B.csv', 'out.csv'];
const LOCK = [
  `SET memory_limit='2GB'`,
  'SET autoinstall_known_extensions=false',
  'SET autoload_known_extensions=false',
  'SET allow_community_extensions=false',
  `SET allowed_paths=[${FILES.map(str).join(',')}]`,
  'SET enable_external_access=false',
  'SET lock_configuration=true',
];

/** WASM は「application/wasm」以外の種類で届くと、公式の処理がエラーも出さずに待ち続ける。自分で取得し、種類を付けて渡す */
async function fetchWasm(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`計算部品を読み込めませんでした（${res.status}）。サーバーで .bin の配信が許可されているか確かめてください`);
  const bytes = await res.arrayBuffer();
  if (new DataView(bytes).getUint32(0) !== 0x0061736d) throw new Error('計算部品の中身が正しくありません');
  return URL.createObjectURL(new Blob([bytes], { type: 'application/wasm' }));
}

const matches = (x, re) => `regexp_matches(${x}, ${str(re)})`;
const trimmed = (x) => `trim(${x}, ' 　')`;
// NUMERIC に合う値だけに使う。△▲−は「-」に、カンマ・空白・＋は取り除く。
// 38桁の小数への変換はWASMでは遅い（30万件で約1秒）ため、短い値は18桁で変換する。どちらも小数6桁で、結果は同じ
const digits = (x) => `translate(${x}, '△▲−,+ 　', '---')`;
const either = (x, then) => `case when length(${x}) <= 12 then ${then(`cast(${digits(x)} as decimal(18,6))`)} else ${then(`cast(${digits(x)} as decimal(38,6))`)} end`;
const units = (x) => either(x, (v) => `cast(${v} as decimal(38,6))`);
const unitsText = (x) => either(x, (v) => `cast(${v} as varchar)`);
const comparable = (x, asNumber, trim) => {
  const text = `'s' || ${trim ? trimmed(x) : x}`;
  return asNumber ? `case when ${matches(x, NUMERIC)} then 'n' || ${unitsText(x)} else ${text} end` : text;
};
const joined = (list) => list.map((x) => `cast(length(${x}) as varchar) || ':' || ${x}`).join(' || ');
const isBlank = (x) => matches(x, BLANK);
const keySql = (keys, trim) => `case when ${keys.map((k) => isBlank(k.x)).join(' or ')} then null else ${joined(keys.map((k) => `(${comparable(k.x, k.asNumber, trim)})`))} end`;
const plain = (x) => `regexp_replace(cast(${x} as varchar), '\\.?0+$', '')`;

export class DuckEngine {
  tables = {};

  static async create(url) {
    const main = await fetchWasm(url);
    const bundle = { mainModule: main, mainWorker: '' };
    const e = new DuckEngine();
    e.db = await createDuckDB({ mvp: bundle, eh: bundle }, new VoidLogger(), BROWSER_RUNTIME);
    await e.db.instantiate(() => {});
    URL.revokeObjectURL(main);
    e.db.open({ maximumThreads: 1 });
    e.conn = e.db.connect();
    for (const s of LOCK) e.conn.query(s);
    e.version = e.db.getVersion();
    return e;
  }

  rows(sql) {
    return this.conn.query(sql).toArray().map((r) => Object.fromEntries(Object.entries(r.toJSON()).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v])));
  }

  #drop() { for (const t of ['ka', 'kb', 'ca', 'cb', 'r']) this.conn.query(`drop table if exists ${t}`); this.result = null; }

  /** bytes は inspect を通ったもの。すべて文字列として読み、読めた行数を inspect の結果と照合する */
  async load(slot, { bytes, delimiter, header, width, count, first }) {
    this.#drop();
    const cols = Array.from({ length: width }, (_, i) => `c${i}`);
    this.tables[slot] = { width };
    this.conn.query(`drop table if exists t${slot}`);
    this.db.registerFileBuffer(`${slot}.csv`, bytes);
    try {
      if (count) {
        this.conn.query(`create table t${slot} as select row_number() over () + ${first - 1} as n, * from read_csv('${slot}.csv', auto_detect=false, header=${header}, delim='${delimiter}', quote='"', escape='"', columns={${cols.map((c) => `'${c}':'VARCHAR'`).join(',')}}, force_not_null=[${cols.map(str).join(',')}], parallel=false)`);
      } else this.conn.query(`create table t${slot} (n bigint, ${cols.map((c) => `${c} varchar`).join(', ')})`);
    } finally { this.db.dropFile(`${slot}.csv`); }
    const got = this.rows(`select count(*) n from t${slot}`)[0].n;
    if (got !== count) throw new Error(`読み込んだ行数（${got}）が、ファイルの行数（${count}）と合いません。計算を中止しました`);
    if (!count) return cols.map(() => ({ filled: 0, numeric: 0, zero: 0, long: 0 }));
    const s = this.rows(`select ${cols.map((c) => `count(*) filter (not ${isBlank(c)}) as f_${c}, count(*) filter (${matches(c, NUMERIC)}) as n_${c}, count(*) filter (${matches(c, LEADING_ZERO)}) as z_${c}, count(*) filter (${matches(c, LONG_DIGITS)}) as l_${c}`).join(', ')} from t${slot}`)[0];
    return cols.map((c) => ({ filled: s[`f_${c}`], numeric: s[`n_${c}`], zero: s[`z_${c}`], long: s[`l_${c}`] }));
  }

  async match({ keys, compare, trim }) {
    this.#drop();
    const q = (s) => this.conn.query(s);
    for (const [s, k] of [['A', 'a'], ['B', 'b']]) {
      q(`create table k${k} as select n, ${keySql(keys.map((x) => ({ x: `c${x[k]}`, asNumber: x.asNumber })), trim)} as k from t${s}`);
      q(`create table c${k} as select k, count(*) as c from k${k} where k is not null group by k`);
    }
    const total = this.rows(`select (select coalesce(sum(coalesce(cb.c, 1)), 0) from ka left join cb using (k)) + (select count(*) from kb left join ca using (k) where ca.c is null) as n`)[0].n;
    if (Number(total) > LIMITS.maxPairs) throw tooMany(Number(total));
    const diff = compare.length ? `concat_ws('、', ${compare.map((c) => `case when x.c${c.a} = y.c${c.b} then null when ${comparable(`x.c${c.a}`, c.asNumber, trim)} <> ${comparable(`y.c${c.b}`, c.asNumber, trim)} then ${str(c.label)} end`).join(', ')})` : `''`;
    q(`create table r as select row_number() over () as o, * from (
      select case when k is null then 6 when bn is null then 4 when na > 1 or nb > 1 then 3 when d <> '' then 2 else 1 end as cat, an, bn, na, nb, d from (
        select ka.k, ka.n as an, kb.n as bn, ca.c as na, coalesce(cb.c, 0) as nb, case when kb.n is null then '' else ${diff} end as d
        from ka left join ca on ca.k = ka.k left join cb on cb.k = ka.k left join kb on kb.k = ka.k left join tA x on x.n = ka.n left join tB y on y.n = kb.n)
      union all
      select case when kb.k is null then 7 else 5 end, null, kb.n, 0, coalesce(cb.c, 0), '' from kb left join ca on ca.k = kb.k left join cb on cb.k = kb.k where ca.c is null
      order by an nulls last, bn)`);
    const counts = {};
    for (const r of this.rows('select cat, count(*) as rows, count(distinct an) as a, count(distinct bn) as b from r group by cat')) counts[r.cat] = { rows: r.rows, a: r.a, b: r.b };
    for (const t of ['ka', 'kb', 'ca', 'cb']) q(`drop table ${t}`);
    this.result = { op: 'match' };
    return { counts, total: Object.values(counts).reduce((n, c) => n + c.rows, 0) };
  }

  async duplicates({ keys, trim }) {
    this.#drop();
    this.conn.query(`create table ka as select n, ${keySql(keys.map((x) => ({ x: `c${x.a}`, asNumber: x.asNumber })), trim)} as k from tA`);
    this.conn.query(`create table r as with g as (select k, count(*) as c, row_number() over (order by min(n)) as g from ka where k is not null group by k having count(*) > 1)
      select row_number() over () as o, * from (select g.g, g.c, ka.n as an from ka join g using (k) order by g.g, ka.n)`);
    const s = this.rows('select (select count(*) from r) as total, (select count(distinct g) from r) as groups, (select count(*) from ka where k is null) as blanks')[0];
    this.conn.query('drop table ka');
    this.result = { op: 'duplicates' };
    return s;
  }

  async aggregate({ by, sums, trim }) {
    this.#drop();
    const key = by.length ? joined(by.map((c) => `(case when ${isBlank(`c${c.at}`)} then '' else ${comparable(`c${c.at}`, c.asNumber, trim)} end)`)) : `''`;
    const measures = `count(*) as n${sums.map((c, i) => `, coalesce(sum(case when ${matches(`c${c}`, NUMERIC)} then ${units(`c${c}`)} end), 0) as s${i}, count(*) filter (${isBlank(`c${c}`)}) as b${i}, count(*) filter (not ${isBlank(`c${c}`)} and not ${matches(`c${c}`, NUMERIC)}) as x${i}`).join('')}`;
    const show = `cast(n as varchar) as n${sums.map((_, i) => `, ${plain(`s${i}`)} as s${i}, cast(b${i} as varchar) as b${i}, cast(x${i} as varchar) as x${i}`).join('')}`;
    const firsts = by.map((c, i) => `, arg_min(c${c.at}, n) as f${i}`).join('');
    this.conn.query(`create table r as select row_number() over () as o, ${by.map((_, i) => `f${i}, `).join('')}${show} from (select ${measures}${firsts}, min(tA.n) as first from tA group by ${key} order by first)`);
    this.result = { op: 'aggregate', columns: ['n', ...sums.flatMap((_, i) => [`s${i}`, `b${i}`, `x${i}`])], by: by.map((_, i) => `f${i}`) };
    const all = this.rows(`select ${show} from (select ${measures} from tA)`)[0];
    return { all: this.result.columns.map((c) => all[c]), total: this.rows('select count(*) as n from r')[0].n };
  }

  /** 結果の表を取り出すSQLの部品。値はすべて文字列。先に結果の行を rows で絞ってから、元の値を付ける */
  #select(rows, labels) {
    const side = (t, alias, n) => [`cast(${n} as varchar)`, ...Array.from({ length: this.tables[t].width }, (_, i) => `${alias}.c${i}`)];
    const { op } = this.result;
    if (op === 'aggregate') return { cells: [...this.result.by, ...this.result.columns], from: `from (${rows}) r` };
    if (op === 'duplicates') return { cells: ['cast(r.g as varchar)', 'cast(r.c as varchar)', ...side('A', 'x', 'r.an')], from: `from (${rows}) r join tA x on x.n = r.an` };
    const label = labels ? `case r.cat ${Object.entries(labels).map(([k, v]) => `when ${Number(k)} then ${str(v)}`).join(' ')} end` : 'cast(r.cat as varchar)';
    const count = (n) => `case when r.cat < 6 then cast(${n} as varchar) end`;
    return { cells: [label, 'r.d', count('r.na'), count('r.nb'), ...side('A', 'x', 'r.an'), ...side('B', 'y', 'r.bn')], from: `from (${rows}) r left join tA x on x.n = r.an left join tB y on y.n = r.bn` };
  }

  async page({ cat, from, size }) {
    const { cells, from: source } = this.#select(`select * from r ${cat ? `where cat = ${Number(cat)}` : ''} order by o limit ${Number(size)} offset ${Number(from)}`);
    return this.rows(`select ${cells.map((c, i) => `coalesce(${c}, '') as v${i}`).join(', ')} ${source} order by r.o`).map((r) => cells.map((_, i) => r[`v${i}`]));
  }

  async csv({ cat, head, labels }) {
    const parts = [toCsv([head])];
    const last = this.rows('select coalesce(max(o), 0) as n from r')[0].n;
    const STEP = 100_000; // まとめて書くと、行数が増えるほど1行あたりが遅くなる
    for (let at = 0; at < last; at += STEP) {
      const { cells, from } = this.#select(`select * from r where o > ${at} and o <= ${at + STEP} ${cat ? `and cat = ${Number(cat)}` : ''}`, labels);
      this.conn.query(`copy (select ${cells.map((c, i) => `nullif(${c}, '') as v${i}`).join(', ')} ${from} order by r.o) to 'out.csv' (format csv, header false, delimiter ',', quote '"', escape '"')`);
      parts.push(new Blob([this.db.copyFileToBuffer('out.csv')]));
      this.db.dropFile('out.csv');
    }
    return new Blob(parts);
  }
}
