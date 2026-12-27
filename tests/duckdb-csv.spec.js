// 大容量CSV・Excel突合PoC：外部通信なしで、2つの計算方式の結果が、作るときに決めた正解と全行で一致する。
// データはすべて架空（duckdb-csv/tools/data.mjs）。
import { test as base, expect } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { detectDelimiter, inspect, parse, toUtf8 } from '../duckdb-csv/src/text.js';
import { suggest } from '../duckdb-csv/src/spec.js';
import { cp932, csv, make } from '../duckdb-csv/tools/data.mjs';
import { placeDuckdb } from '../duckdb-csv/tools/duckdb.mjs';

const APP = 'http://localhost:4173/poc-lab/duckdb-csv/';
const CODE = { 一致: 1, 値が違う: 2, 複数対応: 3, Aだけ: 4, Bだけ: 5, Aのキーが空欄: 6, Bのキーが空欄: 7 };
const ENGINES = [['duck', 'DuckDB'], ['plain', 'JavaScript']];

const test = base.extend({
  // 公開版には DuckDB-Wasm を入れない。両方式を比べるテストでは、比較用のビルド（DUCKDB=1）と同じ部品をここから渡す
  duckdb: [true, { option: true }],
  parts: [async ({}, use) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'duckdb-parts-'));
    await placeDuckdb(dir);
    await use(dir);
    await rm(dir, { recursive: true });
  }, { scope: 'worker' }],
  page: async ({ page, context, duckdb, parts }, use) => {
    const problems = [];
    // 配信元以外への通信は、ワーカーからのものも含めて、すべて遮断する
    await context.route((u) => !u.href.startsWith(APP) && u.protocol !== 'blob:', (r) => { problems.push(`外部への通信: ${r.request().url()}`); return r.abort(); });
    if (duckdb) {
      await context.route('**/duckdb-csv/vendor/engines.js', (r) => r.fulfill({ contentType: 'text/javascript', body: 'export const duckdb = true;' }));
      await context.route('**/duckdb-csv/vendor/duckdb.js', (r) => r.fulfill({ contentType: 'text/javascript', path: path.join(parts, 'duckdb.js') }));
      await context.route('**/duckdb-csv/vendor/duckdb-eh.bin', (r) => r.fulfill({ contentType: 'application/octet-stream', path: path.join(parts, 'duckdb-eh.bin') }));
    }
    page.on('pageerror', (e) => problems.push(e.message));
    await page.goto('duckdb-csv/');
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await use(page);
    expect(problems).toEqual([]);
    expect(await page.evaluate(async () => [localStorage.length, sessionStorage.length, (await indexedDB.databases()).length].join())).toBe('0,0,0');
  },
});
const status = (page) => page.locator('#status');
const file = (name, data) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(data) });
async function put(page, slot, name, data) {
  await page.setInputFiles(`#file${slot}`, file(name, data));
  await expect(status(page)).toContainText(`${slot}を読み込みました`, { timeout: 30_000 });
}
async function sample(page) {
  await page.click('#sample');
  await expect(status(page)).toContainText('Bを読み込みました', { timeout: 30_000 });
}
async function run(page) {
  await page.click('#run');
  await expect(status(page)).toContainText('計算が終わりました', { timeout: 30_000 });
}
async function save(page) {
  const wait = page.waitForEvent('download');
  await page.click('#save');
  const text = await readFile(await (await wait).path(), 'utf8');
  expect(text[0]).toBe('\ufeff');
  const rows = parse(text.slice(1), ',');
  await expect(status(page)).toContainText('CSVにしました');
  return rows;
}
const type = (page, slot, name, value) => page.locator(`[data-slot="${slot}"]`).getByLabel(`${name}の扱い`, { exact: true }).selectOption(value);

test('CSVの形：文字コード・区切りを見分け、崩れた行は番号を示して止める', async () => {
  const u8 = (s) => new TextEncoder().encode(s);
  const text = '番号,名\r\n001,"改\n行 ""x"""\r\n,①髙\r\n';
  for (const [bytes, encoding] of [[u8(text), 'utf-8'], [u8(`\ufeff${text}`), 'utf-8'], [cp932(text), 'shift_jis'], [Buffer.from(`\ufeff${text}`, 'utf16le'), 'utf-16le']]) {
    const r = await toUtf8(new Blob([bytes]));
    expect(r.encoding).toBe(encoding);
    expect(parse(new TextDecoder().decode(r.bytes), ',')).toEqual([['番号', '名'], ['001', '改\n行 "x"'], ['', '①髙']]);
    expect(inspect(r.bytes, ',')).toMatchObject({ rows: 3, columns: 2 });
  }
  await expect(toUtf8(new Blob([Uint8Array.of(0x81, 0x20, 0xff)]))).rejects.toThrow('文字コードが分かりません');
  expect(detectDelimiter(u8('a\tb,c\td\n'))).toBe('\t');
  expect(inspect(u8('a,b\n1,\n\n\n'), ',')).toEqual({ rows: 2, columns: 2, end: 7 });
  for (const [s, message] of [['a,b\n1,2\n3\n', '3行目の列数'], ['a,b\n\n1,2\n', '2行目が空行'], ['a,b\n1,"2\n', '2行目から始まる引用符'], ['a,b\n1,"2"3\n', '余分な文字'], ['a,b\n1,2"\n', '途中'], ['a,\0\n', 'NUL'], ['\n', 'データがありません']]) expect(() => inspect(u8(s), ','), s).toThrow(message);
});

test('列の扱いの案：番号・先頭ゼロ・長い桁は、数字だけでも文字列にする', () => {
  const s = (name, o = {}) => suggest({ name, filled: 3, numeric: 3, zero: 0, long: 0, ...o }).type;
  expect([s('金額'), s('金額', { zero: 1 }), s('金額', { long: 1 }), s('金額', { numeric: 2 }), s('金額', { filled: 0, numeric: 0 }), s('宛名番号'), s('区分コード'), s('職員ID')]).toEqual(['number', 'text', 'text', 'text', 'text', 'text', 'text', 'text']);
});

for (const [engine, label] of ENGINES) {
  test(`突合：全行が正解と一致し、元の値を保ってCSVに出る（${label}）`, async ({ page }) => {
    const d = make(1000);
    await page.selectOption('#engine', engine);
    await sample(page);
    await expect(page.locator('[data-info="A"]')).toContainText('1,000件・8列　Shift_JIS');
    await expect(page.locator('[data-info="B"]')).toContainText('1,001件・5列　UTF-8');
    await expect(page.locator('[data-pairs="keys"] select').first()).toHaveValue('0');
    await type(page, 'A', '金額', 'number');
    await type(page, 'B', '金額', 'number');
    await page.click('[data-add="same"]');
    await page.locator('[data-pairs="compare"] button', { hasText: '外す' }).last().click(); // 備考は比べない
    await run(page);
    await expect(page.locator('#check')).toContainText('検算：AもBも');
    const [head, ...rows] = await save(page);
    expect(head).toEqual(['判定', '違う列', 'Aの件数', 'Bの件数', 'Aの行', ...d.headA.map((n) => `A:${n}`), 'Bの行', ...d.headB.map((n) => `B:${n}`)]);
    // 同じキーの「2対1」「2対2」は、氏名・金額が片方の行としか合わないが、判定は「複数対応」のまま
    expect(rows.map((r) => [CODE[r[0]], r[4], r[13]].join('|')).sort()).toEqual(d.truth);
    for (const r of rows) {
      if (r[4]) expect(r.slice(5, 13)).toEqual(d.a[r[4] - 2]);
      if (r[13]) expect(r.slice(14)).toEqual(d.b[r[13] - 2]);
    }
    expect(rows.filter((r) => r[0] === '値が違う').map((r) => r[1])).toEqual(Array(10).fill('金額'));
    expect(rows.filter((r) => r[0] === '複数対応').map((r) => `${r[2]}対${r[3]}`).sort()).toEqual(['1対2', '1対2', '1対2', '1対2', '2対1', '2対1', '2対2', '2対2', '2対2', '2対2']);
    // 判定で絞って、2ページ目まで見て、絞ったまま保存する
    await page.selectOption('#cat', '1');
    await expect(page.locator('#place')).toContainText('1〜100行 ／ 978行');
    await page.click('#next');
    await expect(page.locator('#place')).toContainText('101〜200行');
    expect((await page.locator('#rows tbody tr').first().locator('td').allInnerTexts()).slice(0, 5)).toEqual(rows.filter((r) => r[0] === '一致')[100].slice(0, 5));
    expect((await save(page)).slice(1)).toEqual(rows.filter((r) => r[0] === '一致'));
  });

  test(`重複と集計：正解と一致し、空欄・数値でない値を隠さない（${label}）`, async ({ page }) => {
    const d = make(1000);
    await page.selectOption('#engine', engine);
    await put(page, 'A', 'b.tsv', csv(d.headB, d.b, '\t'));
    await page.click('[value="duplicates"]');
    await page.locator('[data-checks="dup"]').getByLabel('宛名番号').check();
    await run(page);
    await expect(page.locator('#summary')).toContainText('重複しているキー 3種類、6行　キーが空欄の1行は対象外です');
    const dup = (await save(page)).slice(1);
    const count = Map.groupBy(d.b.map((r, i) => [r[0], i + 2]).filter(([k]) => k), ([k]) => k);
    expect(dup.map((r) => Number(r[2])).sort((x, y) => x - y)).toEqual([...count.values()].filter((g) => g.length > 1).flat().map(([, i]) => i).sort((x, y) => x - y));

    await put(page, 'A', 'a.csv', cp932(csv(d.headA, d.a)));
    await page.click('[value="aggregate"]');
    await type(page, 'A', '金額', 'number');
    await page.locator('[data-checks="by"]').getByLabel('区分コード').check();
    await page.locator('[data-checks="sums"]').getByLabel('金額').check();
    await run(page);
    await expect(page.locator('#summary')).toContainText('数値でない値は、合計に入っていません');
    const show = (t) => { const v = t < 0n ? -t : t; return `${t < 0n ? '-' : ''}${v / 10n}${v % 10n ? `.${v % 10n}` : ''}`; };
    const got = await save(page);
    expect(got[0]).toEqual(['区分コード', '件数', '金額の合計', '金額の空欄', '金額の数値でない件数']);
    expect(got.slice(1).sort()).toEqual(Object.entries(d.sums).map(([k, g]) => [k, g.n, show(g.tenths), g.blank, g.bad].map(String)).sort());
  });

  test(`値を変えない：先頭ゼロ・長い桁・空欄・引用符の中の改行・見出しなし（${label}）`, async ({ page }) => {
    const rows = [['0001', '12345678901234567890', '', 'a\nb', ' 前後 '], ['1', '12345678901234567891', '1,200', '"', 'NULL'], ['01', '1e5', '1200.0', 'x,y', '=1+1'], ['', '', '', '', '']];
    await page.selectOption('#engine', engine);
    await page.locator('[data-slot="A"]').getByLabel('1行目は見出し').uncheck();
    await put(page, 'A', 'a.csv', rows.map((r) => r.map((v) => `"${v.replaceAll('"', '""')}"`).join(',')).join('\n'));
    await page.click('[value="aggregate"]');
    for (const c of ['1列目', '2列目', '3列目', '4列目', '5列目']) await page.locator('[data-checks="by"]').getByLabel(c).check();
    await run(page);
    expect((await save(page)).slice(1)).toEqual(rows.map((r) => [...r, '1']));
    // 「数値」にしたときだけ、1,200 と 1200.0、0001 と 1 と 01 を同じとみなす
    for (const c of ['1列目', '3列目']) await type(page, 'A', c, 'number');
    for (const c of ['2列目', '4列目', '5列目']) await page.locator('[data-checks="by"]').getByLabel(c).uncheck();
    await run(page);
    expect((await save(page)).slice(1)).toEqual([['0001', '', '1'], ['1', '1,200', '2'], ['', '', '1']]);
    // 桁の多い金額と小数も、丸めずに合計する。数値と読めない形は数える
    await put(page, 'A', 'n.csv', '額\n"9,999,999,999,999,999.1"\n0.000001\n△1\n ＋5\n+0.9\n1e5\n-123456789012345678901234\n');
    await type(page, 'A', '1列目', 'number');
    await page.locator('[data-checks="sums"]').getByLabel('1列目').check();
    await run(page);
    expect((await save(page)).slice(1)).toEqual([['8', '-123456779012345678901234.999999', '0', '3']]);
  });

  test(`多すぎる組合せは計算せずに止め、続けて使える（${label}）`, async ({ page }) => {
    await page.selectOption('#engine', engine);
    const many = `k,v\n${'x,1\n'.repeat(1500)}`;
    await put(page, 'A', 'a.csv', many);
    await put(page, 'B', 'b.csv', many);
    await page.click('#run');
    await expect(status(page)).toContainText('結果が2,250,000行になるため、計算せずに止めました');
    await expect(page.locator('#result')).toBeHidden();
    await put(page, 'B', 'b.csv', 'k,v\nx,1\n');
    await run(page);
    await expect(page.locator('#place')).toContainText('1,500行');
  });

  test(`Excel：先頭ゼロの文字列・日付・表示だけのゼロ・長い桁の注意を扱う（${label}）`, async ({ page }) => {
    await page.selectOption('#engine', engine);
    const c = (r, v, a = '') => `<c r="${r}"${a}>${v}</c>`;
    const s = (r, t) => c(r, `<is><t>${t}</t></is>`, ' t="inlineStr"');
    const book = zipSync(Object.fromEntries(Object.entries({
      'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="控え" sheetId="1" state="hidden" r:id="rId1"/><sheet name="一覧" sheetId="2" r:id="rId2"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
      'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="0000000"/><numFmt numFmtId="165" formatCode="ggge&quot;年&quot;m&quot;月&quot;d&quot;日&quot;"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>',
      'xl/sharedStrings.xml': '<sst><si><t>番号</t></si><si><r><t>氏</t></r><r><t>名</t></r><rPh sb="0" eb="2"><t>シメイ</t></rPh></si></sst>',
      'xl/worksheets/sheet1.xml': `<worksheet><sheetData><row r="1">${s('A1', '控え')}</row></sheetData></worksheet>`,
      'xl/worksheets/sheet2.xml': `<worksheet><sheetData><row r="1">${c('A1', '<v>0</v>', ' t="s"')}${c('B1', '<v>1</v>', ' t="s"')}${s('C1', '額')}${s('D1', '日')}${s('E1', '長い数')}</row>
        <row r="2">${s('A2', '0012')}${s('B2', '架空 &amp; 花子')}${c('C2', '<f>1+1</f><v>0.30000000000000004</v>')}${c('D2', '<v>46113</v>', ' s="2"')}${c('E2', '<v>1.2345678901234567E+19</v>')}</row>
        <row r="3" hidden="1">${c('A3', '<v>12</v>', ' s="1"')}${c('C3', '<v>1000000</v>')}</row></sheetData></worksheet>`,
    }).map(([k, v]) => [k, strToU8(v)])));
    await put(page, 'A', 'a.xlsx', book);
    const slot = page.locator('[data-slot="A"]');
    await expect(slot).toContainText('2件・5列');
    await expect(slot).toContainText('下の桁が失われています');
    await expect(slot).toContainText('非表示の行1行も対象に含みます');
    await page.click('[value="aggregate"]');
    for (const n of ['番号', '氏名', '額', '日', '長い数']) await page.locator('[data-checks="by"]').getByLabel(n, { exact: true }).check();
    await run(page);
    expect((await save(page)).slice(1)).toEqual([['0012', '架空 & 花子', '0.3', '2026-04-01', '12345678901234600000', '1'], ['0000012', '', '1000000', '', '', '1']]);
    await slot.locator('[data-option="sheet"]').selectOption('控え');
    await expect(slot).toContainText('0件・1列');
    await page.setInputFiles('#fileA', file('b.xlsx', 'PK壊れたファイル'));
    await expect(status(page)).toContainText('Excelブック（.xlsx）として読めませんでした');
  });

  test(`停止：計算を捨てて止まり、同じ設定のまま、もう一度計算できる（${label}）`, async ({ page }) => {
    await page.selectOption('#engine', engine);
    const d = make(20_000);
    await put(page, 'A', 'a.csv', csv(d.headA, d.a));
    await put(page, 'B', 'b.csv', csv(d.headB, d.b));
    await type(page, 'A', '更新日', 'number'); // 案から変えた扱いは、停止しても残る
    // 外から順に押すと、速い方式では押す前に計算が終わることがある。始めた直後に、画面の中で押す
    expect(await page.evaluate(async () => {
      document.querySelector('#run').click();
      await new Promise((f) => { setTimeout(f, 0); });
      const running = !document.querySelector('#stop').hidden;
      document.querySelector('#stop').click();
      return running;
    })).toBe(true);
    await expect(status(page)).toContainText('停止しました。結果はありません');
    await expect(page.locator('#result')).toBeHidden();
    await run(page);
    await expect(page.locator('#check')).toContainText('検算：AもBも');
    await expect(page.locator('[data-slot="A"]').getByLabel('更新日の扱い')).toHaveValue('number');
    const rows = (await save(page)).slice(1);
    // 比べる列がないので「値が違う」は「一致」になる
    expect(rows.map((r) => [CODE[r[0]], r[4], r[13]].join('|')).sort()).toEqual(d.truth.map((t) => t.replace(/^2/, '1')).sort());
  });
}

test('計算部品が届かないときは、待ち続けずに理由を示す。JavaScript方式では使える', async ({ page, context }) => {
  await context.route('**/duckdb-eh.bin', (r) => r.fulfill({ status: 404, body: '' }));
  await page.selectOption('#engine', 'duck');
  await page.click('#sample');
  await expect(status(page)).toContainText('計算部品を読み込めませんでした（404）');
  await page.selectOption('#engine', 'plain');
  await sample(page);
  await run(page);
});

test('メモリーが足りないときは、結果を出さずに止まり、新しい状態でやり直せる', async ({ page, context }) => {
  const source = await readFile(new URL('../duckdb-csv/src/duck.js', import.meta.url), 'utf8');
  let limit = '8MB';
  await context.route('**/src/duck.js', (r) => r.fulfill({ contentType: 'text/javascript', body: source.replace(`memory_limit='2GB'`, `memory_limit='${limit}'`) }));
  const d = make(20_000);
  await page.selectOption('#engine', 'duck');
  await page.setInputFiles('#fileA', file('a.csv', csv(d.headA, d.a)));
  await expect(status(page)).toContainText('メモリーが足りないため、止めました。結果はありません', { timeout: 30_000 });
  await expect(page.locator('#work')).toBeHidden();
  limit = '2GB';
  await put(page, 'A', 'a.csv', csv(d.headA, d.a));
  await put(page, 'B', 'b.csv', csv(d.headB, d.b));
  await run(page);
  await expect(page.locator('#check')).toContainText('検算：AもBも');
});

test('DuckDB：SQLからも、許可した3つの名前以外のファイル・HTTP・拡張機能・設定変更を拒む', async ({ page }) => {
  await page.goto('duckdb-csv/src/spec.js'); // 画面のCSPがない場所で、DuckDB の設定だけの効き目を見る
  const got = await page.evaluate(async (app) => {
    const { DuckEngine } = await import(`${app}src/duck.js`);
    const e = await DuckEngine.create(`${app}vendor/duckdb-eh.bin`);
    e.db.registerFileBuffer('other.csv', new TextEncoder().encode('a\n1\n'));
    const t = (sql) => { try { e.conn.query(sql); return '通った'; } catch (x) { return x.message; } };
    return [e.version, ...["select * from read_csv('other.csv')", "select * from 'http://localhost:4173/poc-lab/index.html'", "select * from sniff_csv('other.csv')", "copy (select 1) to 'other2.csv'", "attach 'https://example.com/x.db'", 'load httpfs', "select * from read_json('A.csv')", 'set enable_external_access=true', "set allowed_paths=['other.csv']"].map(t)];
  }, APP);
  expect(got[0]).toBe('v1.4.3');
  for (const m of got.slice(1)) expect(m).toMatch(/disabled (by|through) configuration|configuration has been locked|not in the catalog|does not exist|Cannot change/);
});

test.describe('公開版', () => {
  test.use({ duckdb: false });
  test('DuckDB-Wasm を含まず、JavaScript方式だけで見本を計算できる', async ({ page, request }) => {
    test.skip(process.env.DUCKDB === '1', '比較用のビルドでは対象外');
    for (const f of ['duckdb.js', 'duckdb-eh.bin', 'licenses/duckdb.txt']) expect((await request.get(`${APP}vendor/${f}`)).status(), f).toBe(404);
    expect((await request.get(`${APP}vendor/licenses/fflate.txt`)).status()).toBe(200);
    await expect(page.locator('#engines')).toBeHidden();
    await expect(page.locator('#more-licenses')).toBeHidden();
    await sample(page);
    await run(page);
    await expect(page.locator('#check')).toContainText('検算：AもBも');
  });
});
