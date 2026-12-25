// クロノロジー・対応経過図PoC：取り込み → 追記 → 事案 → 訂正 → 絞り込み → 出力 → 保存・再読込 と、出力の中身を確かめる。
// 記録はすべて架空。
import { test as base, expect } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as M from '../chronology/src/model.js';
import * as Q from '../chronology/src/query.js';
import * as I from '../chronology/src/importer.js';
import { layoutDiagram, PAPERS } from '../chronology/src/diagram.js';
import { buildDocx } from '../chronology/src/docx.js';
import { buildXlsx } from '../chronology/src/xlsx.js';
import { bulk, SAMPLES } from '../chronology/src/samples.js';
import { decodeText, parseDelimited } from '../chronology/src/table.js';
import { formatTime, fromInputs, fromSerial, parseTimeCell, parseTimeText, timeValue } from '../chronology/src/time.js';
import { formatKind, readXlsx } from '../chronology/src/xlsx-read.js';
import { parseXml } from '../chronology/src/xml.js';

const ORIGIN = 'http://localhost:4173';
const APP = `${ORIGIN}/poc-lab/chronology/`;
const file = (name) => new URL(`../chronology/samples/${name}`, import.meta.url);
const rain = () => SAMPLES[0].make();

const test = base.extend({
  page: async ({ page }, use) => {
    const problems = [];
    page.on('request', (r) => { if (/^(https?|wss?):/.test(r.url()) && !r.url().startsWith(APP)) problems.push(`外部への通信: ${r.url()}`); });
    page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
    page.on('dialog', (d) => d.accept());
    await page.addInitScript(() => { window.print = () => { window.printed = (window.printed ?? 0) + 1; }; });
    await page.goto('chronology/');
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await use(page);
    expect(problems).toEqual([]);
    expect(await page.evaluate(async () => [localStorage.length, sessionStorage.length, document.cookie, (await indexedDB.databases()).length])).toEqual([0, 0, '', 0]);
  },
});
const sample = async (page, key = 'rain') => { await page.selectOption('#sample', key); await expect(page.locator('#message')).toContainText('見本を開きました'); };
async function downloaded(page, action) {
  const wait = page.waitForEvent('download');
  await action();
  const d = await wait;
  return { name: d.suggestedFilename(), bytes: new Uint8Array(await readFile(await d.path())) };
}
async function output(page, kind, paper = 'A4-landscape') {
  await page.click('#output');
  await page.selectOption('#o-paper', paper);
  return downloaded(page, () => page.click(`[data-out="${kind}"]`));
}
const texts = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}(?: [^>]*)?>([^<]*)</${tag}>`, 'g'))].map((m) => m[1]);
const importFile = async (page, name) => { await page.click('#import'); await page.setInputFiles('#file-import', typeof name === 'string' ? fileURLToPath(file(name)) : name); await expect(page.locator('#m-go')).toBeVisible(); };
const doc = (page) => downloaded(page, () => page.click('#save')).then((f) => JSON.parse(strFromU8(f.bytes)));

/** ファイルを、画面の初期設定と同じ推測で変換する */
async function convert(name, opt = {}, sheetName) {
  const bytes = new Uint8Array(await readFile(file(name)));
  let sheet;
  if (name.endsWith('.xlsx')) { const all = readXlsx(unzipSync(bytes)); sheet = all.find((s) => s.name === sheetName) ?? all[0]; } else sheet = { name: '', merged: [], notes: [], rows: parseDelimited(decodeText(bytes).text).rows };
  const h = I.guessHeaderRows(sheet, I.guessHeader(sheet.rows));
  const map = I.guessMapping(I.headerNames(sheet, h.row, h.count));
  return { sheet, map, ...I.convert(sheet, { header: h.row, headerCount: h.count, map, year: '', carry: false, firstDate: '', midnight: false, extras: true, ...opt }, M.newProject()) };
}

test('日時の読み取り：和暦・24時超え・概数を読み、書かれていない部分は補わない', () => {
  const read = (s, o) => { const v = parseTimeText(s, o); return [v.d, v.t, v.a, v.x]; };
  expect(read('令和8年10月12日 15時20分')).toEqual(['2026-10-12', '15:20', false, '']);
  expect(read('R8.10.12 9:05')).toEqual(['2026-10-12', '09:05', false, '']);
  expect(read('2026/10/12（月） 午後3時半頃')).toEqual(['2026-10-12', '15:30', true, '']);
  expect(read('2026-10-12T08:30:15')).toEqual(['2026-10-12', '08:30:15', false, '']);
  expect(read('2026/12/31 24:30')).toEqual(['2027-01-01', '00:30', false, '2026/12/31 24:30']);
  expect(read('10月12日')).toEqual(['', '', false, '10月12日']);
  expect(read('10/12 15:20', { year: '2026' })).toEqual(['2026-10-12', '15:20', false, '']);
  expect(read('10月12日～14日', { year: '2026' })).toEqual(['', '', false, '10月12日～14日']);
  expect(read('2026/10/12 夕方')).toEqual(['2026-10-12', '', false, '2026/10/12 夕方']);
  expect(read('随時')).toEqual(['', '', false, '随時']);
  expect(read('2026/2/30')).toEqual(['', '', false, '2026/2/30']);
  expect(read('平成31年5月1日')).toEqual(['', '', false, '平成31年5月1日']);
  expect(read('1520', { role: 'time' })).toEqual(['', '15:20', false, '']);
  expect(read('25:99')).toEqual(['', '', false, '25:99']);
  expect(fromInputs('2026-10-12', '24:10').value).toEqual({ d: '2026-10-13', t: '00:10', a: false, x: '' });
  expect(fromInputs('2026-10-12', '夕方').value).toEqual({ d: '2026-10-12', t: '', a: false, x: '夕方' });
  // Excel の日付シリアル（1900年と1904年の基準）と、表示形式の見分け
  expect(fromSerial(46307.638888888889)).toEqual({ d: '2026-10-12', t: '15:20' });
  expect(fromSerial(46307 - 1462, true).d).toBe('2026-10-12');
  expect([['yyyy/m/d h:mm', 'datetime'], ['[$-411]ggge"年"m"月"d"日"', 'date'], ['h:mm;@', 'time'], ['[h]:mm', 'time'], ['0.00', undefined], ['"日"0', undefined]].map(([c]) => formatKind(200, c))).toEqual(['datetime', 'date', 'time', 'time', undefined, undefined]);
  expect(parseTimeCell({ s: '', n: 46307, k: 'datetime' }).notes.join()).toContain('0:00');
});

test('様式の違うファイルの取り込み：見出し・結合・日付またぎ・CP932 と、除外行の理由', async () => {
  const time = (r, k = 'occurred') => formatTime(r.values[k]);
  const a = await convert('a-honbu.xlsx');
  expect(a.map).toEqual({ srcNo: 0, 'occurred.d': 1, 'occurred.t': 2, source: 3, to: 4, body: 5, action: 6, dept: 7 });
  expect(a.rows).toHaveLength(10);
  expect(a.excluded.map((x) => [x.row, x.reason])).toEqual([[1, '見出しより上の行'], [2, '見出しより上の行'], [4, '見出し'], [9, '空の行'], [12, '繰り返しの見出し']]);
  expect(time(a.rows[5])).toBe('2026/10/12 時刻不明');
  expect(time(a.rows[6])).toBe('日付不明 23:55'); // 結合の外で日付が空の行は、指定しなければ不明のまま
  const carried = await convert('a-honbu.xlsx', { carry: true });
  expect(carried.rows.slice(6, 8).map((r) => time(r))).toEqual(['2026/10/12 23:55', '2026/10/13 0:20']);
  expect(carried.rows[6].notes.join()).toContain('上の行の2026/10/12');
  expect(a.rows[9].values.body).toContain('\n');

  const b = await convert('b-joho.xlsx', {}, '記録');
  expect(b.names.slice(0, 5)).toEqual(['番号', '発生／月日', '発生／時刻', '受信／月日', '受信／時刻']);
  expect(b.rows.map((r) => [r.no, time(r), time(r, 'received')])).toEqual([
    ['甲-1', '2026/10/12 14:55頃', '2026/10/12 15:05'], ['甲-2', '2026/10/12 17:40', '2026/10/12 19:55'],
    ['甲-3', '2026/10/12 時刻不明（原文：夕方）', '2026/10/12 20:30'], ['甲-4', '2026/10/13 0:30（原文：24:30）', '2026/10/13 0:35'],
    ['甲-5', '日時不明（原文：令和8年10月12日～13日 随時）', '2026/10/13 9:00'], ['甲-6', '', '2026/10/13 15:10']]);
  expect(b.rows.map((r) => r.values.verify)).toEqual(['no', 'no', 'no', 'yes', 'yes', '']);
  expect(b.rows[5].values.note).toBe('確認：要現地確認\n天候：晴'); // 区分に合わない値と、対応付けていない列は備考に残す
  expect(b.rows[1].caseName).toBe('土砂崩れ');

  const c = await convert('c-han-cp932.csv');
  expect(time(c.rows[0])).toBe('日付不明 13:35（原文：10/12 13:35）');
  const c2 = await convert('c-han-cp932.csv', { year: '2026' });
  expect(c2.rows.map((r) => time(r))).toEqual(['2026/10/12 13:35', '2026/10/12 15:24', '2026/10/12 18:18', '2026/10/12 22:41', '2026/10/13 5:52']);
  expect(c2.rows[1].values).toMatchObject({ body: '市道ひばり線で冠水を確認。\n①延長約80m\n②深さ約30cm', action: '両側に職員を配置し、"通行止め"とした', note: '写真㈱あおぞら測量' });
  expect(c2.rows[4].values.action).toContain('髙橋組');
  const d = await convert('d-system-utf8.csv');
  expect(d.rows.map((r) => [time(r), r.values.place, r.values.importance])[0]).toEqual(['2026/06/08 8:32', '認証サーバー', 'high']);
});

test('公開されている様式の列名を、対応付けの推測で読める', () => {
  const guess = (names) => Object.fromEntries(Object.entries(I.guessMapping(names)).map(([k, x]) => [names[x], k]));
  // 山ノ内町のマニュアルにある長野県防災情報システムの入力項目
  expect(guess(['受信日時', '件名', '発信元', '手段', '情報内容', '重要度', '区分', '対処状況'])).toEqual({ 受信日時: 'received.d', 件名: 'title', 発信元: 'source', 手段: 'method', 情報内容: 'body', 重要度: 'importance', 区分: 'category', 対処状況: 'status' });
  // 青森市の情報収集カード
  expect(guess(['管理番号', '受信時刻', '情報提供元', '受信者', '手段', '重要度', '区分', '内容', '位置情報', '処置担当部署', '処置（結果）'])).toEqual({ 管理番号: 'srcNo', 受信時刻: 'received.t', 情報提供元: 'source', 受信者: 'to', 手段: 'method', 重要度: 'importance', 区分: 'category', 内容: 'body', 位置情報: 'place', 処置担当部署: 'dept', '処置（結果）': 'action' });
  // 厚生労働省サイト掲載の様式と、国土交通省の指針の例
  expect(guess(['時刻', '発', '受', '内容'])).toEqual({ 時刻: 'occurred.t', 発: 'source', 受: 'to', 内容: 'body' });
  expect(guess(['いつ', '誰が', '誰に', '何を（どのような行動・対応を、誰・どこに対して）', '実施のキッカケ', '備考'])).toMatchObject({ いつ: 'occurred.d', 誰が: 'source', 誰に: 'to' });
});

test('日付のない記録：時刻が戻っても、指定しない限り翌日にしない', () => {
  const rows = [['時刻', '内容'], ['10月12日'], ['23:50', 'あ'], ['0:10', 'い'], ['0:20', 'う']].map((r) => [...r, '', ''].slice(0, 2).map((s) => ({ s })));
  const run = (o) => I.convert({ rows, merged: [] }, { header: 0, headerCount: 1, map: { 'occurred.t': 0, body: 1 }, year: '2026', carry: true, firstDate: '', midnight: false, extras: true, ...o }, M.newProject());
  const dates = (r) => r.rows.map((x) => x.values.occurred.d);
  const plain = run({ carry: false });
  expect([dates(plain), plain.excluded.at(-1).reason]).toEqual([['', '', ''], '日付だけの行']);
  const kept = run({});
  expect([dates(kept), kept.backwards, kept.excluded.at(-1).reason]).toEqual([['2026-10-12', '2026-10-12', '2026-10-12'], 1, '日付の見出し（下の行の日付に使用）']);
  expect(kept.rows[1].notes.join()).toContain('翌日の可能性');
  expect(dates(run({ midnight: true }))).toEqual(['2026-10-12', '2026-10-13', '2026-10-13']);
});

test('並べ替えと絞り込み：基準の日時がない記録を他の日時で補わず、除外件数を数える', () => {
  const p = rain();
  const view = Q.defaultView();
  const ids = (v) => Q.select(p, v).rows.map((e) => e.id);
  const all = ids(view);
  expect(all).toHaveLength(32);
  expect(all.slice(3, 6)).toEqual(['R0004', 'R0005', 'R0006']); // 同じ15:20は登録順
  expect(all.indexOf('R0016')).toBe(all.indexOf('R0020') - 1); // 時刻不明は、その日の最後
  expect(all.at(-1)).toBe('R0030'); // 日付不明は末尾
  const received = ids({ ...view, axis: 'received' });
  expect(received.indexOf('R0012')).toBeGreaterThan(received.indexOf('R0013')); // 遅れて届いた通報
  expect(received.slice(-8)).toContain('R0002'); // 受信日時がない記録
  expect(ids({ ...view, desc: true }).at(-1)).toBe('R0030');
  const one = Q.select(p, { ...view, filter: { ...view.filter, from: '2026-10-12', to: '2026-10-12', undated: false } });
  expect([one.rows.length, one.excluded, one.undated]).toEqual([19, 13, 1]);
  const none = Q.select(p, { ...view, hideCancelled: true, filter: { ...view.filter, caseId: Q.NONE } });
  expect([none.rows.length, none.excluded, none.cancelled]).toEqual([12, 20, 1]);
  // 訂正前の内容でも検索できる
  expect(ids({ ...view, filter: { ...view.filter, text: '約230戸' } })).toEqual(['R0013']);
});

/** 図のページから、記録ごとに置いた文を取り出す */
function placed(pages) {
  const out = new Map();
  for (const g of pages) for (const o of g.objects) if (o.id) out.set(o.id, [...(out.get(o.id) ?? []), ...o.paras.flatMap((q) => q.src)]);
  return out;
}
test('対応経過図：向き・間隔・用紙を変えても、全件・全文が入り、時刻順で、重ならない', () => {
  let p = rain();
  const long = Array.from({ length: 260 }, (_, i) => `【${i + 1}】長い本文が途中で欠けないことを確かめるための文です。`).join('');
  p = M.addRecord(p, { occurred: timeValue({ d: '2026-10-13', t: '09:10' }), dept: '土木課', title: '長文', body: long }).project;
  for (const orient of ['v', 'h']) {
    for (const scale of ['even', 'real']) {
      for (const paper of Object.keys(PAPERS)) {
        const view = Q.defaultView();
        Object.assign(view.diagram, { orient, scale });
        const sel = Q.select(p, view);
        const d = layoutDiagram(p, view, sel, { page: paper, title: '題名', lines: ['条件'] });
        const name = `${orient} ${scale} ${paper}`;
        const got = placed(d.pages);
        expect([...got.keys()].sort(), name).toEqual(sel.rows.map((e) => e.id).sort());
        for (const e of sel.rows) expect(got.get(e.id).join('').replaceAll('\n', ''), `${name} ${e.id}`).toContain(e.rec.body.replaceAll('\n', ''));
        const main = orient === 'v' ? ['y', 'h', 'x'] : ['x', 'w', 'y'];
        for (const g of d.pages) {
          const cards = g.objects.filter((o) => o.id);
          for (const o of g.objects) if (o.w !== undefined) expect(o.x >= 0 && o.y >= 0 && o.x + o.w <= g.w + 1 && o.y + o.h <= g.h + 1, `${name} ${o.name} が紙の中にある`).toBe(true);
          for (const [i, a] of cards.entries()) {
            const height = a.paras.reduce((s, q) => s + q.lines.length * q.size * 1.35, 0) + 12;
            expect(height, `${name} ${a.id} の文が枠に収まる`).toBeLessThanOrEqual(a.h + 0.5);
            for (const b of cards.slice(i + 1)) if (a[main[2]] === b[main[2]]) expect(a[main[0]] + a[main[1]] <= b[main[0]] || b[main[0]] + b[main[1]] <= a[main[0]], `${name} ${a.id}と${b.id}`).toBe(true);
          }
          if (scale === 'even') { const at = cards.filter((o) => !o.more).map((o) => o[main[0]]); expect(at, name).toEqual([...at].sort((x, y) => x - y)); }
        }
      }
    }
  }
});

test('対応経過図：実時間比例の間隔、空白の圧縮、関連線、省略した本文の付録', () => {
  let p = M.newProject();
  for (const [d, t, dept] of [['2026-10-12', '10:00', 'A'], ['2026-10-12', '11:00', 'B'], ['2026-10-12', '11:30', 'C'], ['2026-10-12', '20:00', 'A']]) p = M.addRecord(p, { occurred: timeValue({ d, t }), dept, title: t, body: '本文'.repeat(60) }).project;
  const view = Q.defaultView();
  Object.assign(view.diagram, { scale: 'real', pxPerHour: 160 });
  const draw = (v, q = p) => layoutDiagram(q, v, Q.select(q, v), { page: 'A3-portrait', title: '題名', lines: [] });
  const d = draw(view);
  const y = (id) => d.pages[0].objects.find((o) => o.id === id).y;
  expect(y('R0002') - y('R0001')).toBeCloseTo(160);
  expect(y('R0003') - y('R0002')).toBeCloseTo(80);
  expect(d.pages[0].objects.filter((o) => o.name === '縮めた空白').map((o) => o.paras[0].lines[0])).toEqual(['〜 8時間30分 記録なし（縮めて表示） 〜']);
  // 線は、利用者が指定した関連だけ
  const arrows = (q) => draw(view, q).pages.flatMap((g) => g.objects).filter((o) => o.arrow).map((o) => o.name);
  expect(arrows(p)).toEqual([]);
  expect(arrows(M.addLink(p, 'R0001', 'R0003', '依頼'))).toEqual(['関連 R0001→R0003（依頼）']);
  // 件名だけにすると、省いた全文が最後のページに付く
  view.diagram.text = 'title';
  const cut = draw(view);
  expect(cut.cut).toHaveLength(4);
  const full = cut.pages.filter((g) => g.appendix).flatMap((g) => g.objects).filter((o) => o.name === '全文').flatMap((o) => o.lines).join('');
  expect(full.split('本文'.repeat(60)).length - 1).toBe(4);
});

test('訂正・取消：元の記録を変えずに残し、誤入力の修正とは分ける', () => {
  let p = M.addRecord(M.newProject(), { body: '230戸が停電', title: '停電' }).project;
  p = M.updateRecord(p, 'R0001', { title: '停電の発生' });
  p = M.addRevision(p, 'R0001', { type: 'correct', values: { body: '320戸が停電', title: '停電の発生' }, reason: '続報' }).project;
  p = M.addRevision(p, 'R0001', { type: 'correct', values: { body: '310戸が停電' }, reason: '再確認' }).project;
  const e = M.entryOf(p, 'R0001');
  expect([p.records[0].body, e.rec.body, e.revs.map((v) => v.changes.body.from), Object.keys(e.revs[0].changes)]).toEqual(['230戸が停電', '310戸が停電', ['230戸が停電', '320戸が停電'], ['body']]);
  expect(M.updateRecord(p, 'R0001', { body: '上書き' })).toBe(p); // 訂正済みの項目は、通常の修正では変えられない
  expect(() => M.removeRecord(p, 'R0001')).toThrow('削除できません');
  expect(() => M.removeRevision(p, 'T001')).toThrow('最後');
  p = M.addRevision(p, 'R0001', { type: 'cancel', reason: '誤報' }).project;
  expect(() => M.addRevision(p, 'R0001', { type: 'correct', values: { body: 'x' } })).toThrow('取り消した');
  expect(p.records).toHaveLength(1);
  // 削除した番号は、保存して開き直しても再利用しない
  let q = M.addRecord(M.addRecord(M.newProject(), { body: 'a' }).project, { body: 'b' }).project;
  q = M.loadProject(JSON.parse(JSON.stringify(M.removeRecord(q, 'R0002')))).project;
  expect(M.addRecord(q, { body: 'c' }).id).toBe('R0003');
});

test('作業ファイルの検査：壊れた参照や不正なIDを受け付けない', () => {
  const src = JSON.parse(JSON.stringify(rain()));
  expect(M.loadProject(src)).toEqual({ project: rain(), warnings: [] });
  expect(() => M.loadProject({ format: 'x' })).toThrow('作業ファイルではありません');
  expect(() => M.loadProject({ ...src, version: 99 })).toThrow('版');
  expect(() => M.loadProject({ ...src, records: [{ id: 'R0001"><img>' }] })).toThrow('ID');
  expect(() => M.loadProject({ ...src, records: [src.records[0], src.records[0]] })).toThrow('重複');
  const r = M.loadProject({ ...src, records: [{ id: 'R0001', occurred: { d: '2026-99-99', t: '9:9' }, title: 5, importance: 'x', caseId: 'J999' }] });
  expect(r.project.records[0]).toMatchObject({ title: '', importance: '', caseId: '', occurred: { d: '', t: '' } });
  expect(r.warnings.length).toBe(3);
  expect(Q.loadView({ paper: '"></style>', diagram: { orient: 'x', pxPerHour: 1e9 } })).toEqual(Q.defaultView());
});

test('入力・修正・元に戻す：空欄のまま追加でき、記録日時には追加した時刻が入る', async ({ page }) => {
  await page.click('#quick button[type="submit"]');
  await expect(page.locator('#message')).toContainText('件名か内容');
  await page.fill('#quick [data-time="occurred"] [data-part="d"]', '2026-10-12');
  await page.fill('#quick [data-time="occurred"] [data-part="t"]', '1520頃');
  await page.fill('#quick [data-k="body"]', '=1+1 <img src=x onerror=alert(1)>');
  await page.fill('#quick [data-k="dept"]', '土木課');
  await page.press('#quick [data-k="body"]', 'Control+Enter');
  await expect(page.locator('tr[data-id="R0001"]')).toContainText('<img src=x onerror=alert(1)>');
  // 時刻として読めないものは、時刻不明とし、原文を残す
  await expect(page.locator('tr[data-id="R0001"]')).toContainText('原文：1520頃');
  await expect(page.locator('#quick [data-k="dept"]')).toHaveValue('土木課');
  await expect(page.locator('#quick [data-k="body"]')).toHaveValue('');
  await page.fill('#quick [data-k="body"]', '2件目');
  await page.click('#quick button[type="submit"]');
  await page.click('[data-open="R0001"]');
  await page.fill('#pane [data-time="occurred"] [data-part="t"]', '15:20頃');
  await page.press('#pane [data-time="occurred"] [data-part="t"]', 'Tab');
  await expect(page.locator('tr[data-id="R0001"] .time-main')).toHaveText('15:20頃');
  await page.fill('#pane [data-k="title"]', '冠水');
  await page.click('#pane h2');
  await expect(page.locator('tr[data-id="R0001"] .t-title')).toHaveText('冠水');
  await page.click('#undo');
  await expect(page.locator('tr[data-id="R0001"] .t-title')).toHaveCount(0);
  await page.click('#redo');
  await page.click('#p-delete');
  await page.click('#yes');
  await expect(page.locator('tr[data-id]')).toHaveCount(1);
  await page.click('#undo');
  await expect(page.locator('tr[data-id]')).toHaveCount(2);
  const p = await doc(page);
  expect(p.records[0].occurred).toEqual({ d: '2026-10-12', t: '15:20', a: true, x: '' });
  expect(p.records[0].recorded.d).toMatch(/^\d{4}-/);
  expect(p.records[1].occurred.t).toBe('');
  await page.click('#history');
  await expect(page.locator('#dialog')).toContainText('監査証跡としては使えません');
  await expect(page.locator('#dialog')).toContainText('件名：「」→「冠水」');
});

test('取り込みの画面：重複の候補を知らせ、勝手に除かず、元に戻せる', async ({ page }) => {
  await importFile(page, 'a-honbu.xlsx');
  await expect(page.locator('#dialog')).toContainText('発生日が不明 1行');
  await page.check('#m-carry');
  await expect(page.locator('#dialog')).not.toContainText('発生日が不明');
  await page.click('#m-go');
  await expect(page.locator('#message')).toContainText('10件を取り込みました（R0001〜R0010）。除外5行');
  await importFile(page, 'a-honbu.xlsx');
  await page.check('#m-carry');
  await expect(page.locator('#dialog')).toContainText('重複の候補が10行');
  await expect(page.locator('#m-go')).toHaveText('10件を取り込む');
  await page.uncheck('[data-row="5"]');
  await expect(page.locator('#m-go')).toHaveText('9件を取り込む');
  await page.click('#m-go');
  await expect(page.locator('tr[data-id]')).toHaveCount(19);
  await page.click('#undo');
  await expect(page.locator('tr[data-id]')).toHaveCount(10);
  await page.click('#history');
  await expect(page.locator('#dialog')).toContainText('10件、除外5行');
  await page.click('#dialog [data-close]');
  // シートと2段の見出しは自動で選ばれ、事案の列から事案を作る
  await importFile(page, 'b-joho.xlsx');
  await expect(page.locator('#m-sheet')).toHaveValue('1');
  await expect(page.locator('#dialog')).toContainText('新しく作る事案 3件');
  await page.click('#m-go');
  await importFile(page, 'c-han-cp932.csv');
  await expect(page.locator('#m-enc')).toContainText('自動（CP932');
  await page.fill('#m-year', '2026');
  await page.press('#m-year', 'Tab');
  await expect(page.locator('#m-preview')).toContainText('2026/10/12 13:35');
  await page.click('#m-go');
  await expect(page.locator('tr[data-id]')).toHaveCount(21);
  // 貼り付けと、練習用ファイル
  await page.click('#import');
  await expect(page.locator('#dialog a[download]')).toHaveCount(4);
  expect((await downloaded(page, () => page.click('#dialog a[href="samples/a-honbu.xlsx"]'))).bytes.length).toBeGreaterThan(5000);
  await page.fill('#i-text', '日時\t内容\n2026/10/14 9:00\t"1行目\n2行目"\n2026/10/14 9:05\t=SUM(A1)');
  await page.click('#i-paste');
  await page.click('#m-go');
  await expect(page.locator('#message')).toContainText('2件を取り込みました（R0022〜R0023）');
  const p = await doc(page);
  expect(p.records[21].body).toBe('1行目\n2行目');
  expect(p.records[10].src).toEqual({ imp: 'I2', row: 3, no: '甲-1' });
  expect(p.cases.map((c) => c.name)).toEqual(['道路冠水', '土砂崩れ', '避難所開設']);
});

test('読めないファイルは理由を示し、今の内容を保つ', async ({ page }) => {
  await sample(page);
  for (const [name, bytes, text] of [['a.xls', [0xd0, 0xcf, 0x11, 0xe0], '.xls'], ['a.xlsx', [0x50, 0x4b, 3, 4, 0, 0], 'Excelブック']]) {
    await page.setInputFiles('#file-import', { name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
    await expect(page.locator('#message')).toContainText(text);
  }
  await page.setInputFiles('#file-open', { name: 'a.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"x"}') });
  await expect(page.locator('#message')).toContainText('作業ファイルではありません');
  await expect(page.locator('tr[data-id]')).toHaveCount(32);
});

test('事案・関連・訂正を画面で付け、3つの表示に反映する', async ({ page }) => {
  await sample(page);
  await page.check('[data-pick="R0001"]');
  await page.check('[data-pick="R0008"]');
  await page.fill('#pk-name', '気象情報');
  await page.click('#pk-new');
  await expect(page.locator('#message')).toHaveText('2件を J005 気象情報 に関連付けました');
  await page.click('[data-open="R0001"]');
  await page.selectOption('#p-link', 'R0008');
  await page.click('#p-link-add');
  await page.click('#p-correct');
  await page.fill('#dialog [data-k="body"]', '市北部に大雨警報が発表された。');
  await page.fill('#r-reason', '対象地域の誤り');
  await page.click('#d-ok');
  await expect(page.locator('#pane')).toContainText('訂正 T004');
  await expect(page.locator('#pane [data-k="body"]')).toBeDisabled();
  await expect(page.locator('tr[data-id="R0001"]')).not.toContainText('市内全域');
  await page.check('#before');
  await expect(page.locator('tr[data-id="R0001"]')).toContainText('内容「市内全域に大雨警報（土砂災害）が発表された。」→「市北部に大雨警報が発表された。」');
  await page.click('[data-tab="cases"]');
  await expect(page.locator('.case')).toHaveCount(6);
  await expect(page.locator('.case').nth(4)).toContainText('J005');
  await expect(page.locator('.case').last()).toContainText('未分類');
  await page.click('[data-case="J005"]');
  await page.fill('[data-c="J005"] [data-v="status"]', '終息');
  await page.press('[data-c="J005"] [data-v="status"]', 'Tab');
  await page.click('#dialog .actions [data-close]');
  await expect(page.locator('.case').nth(4)).toContainText('事案の状況：終息');
  await page.click('[data-tab="diagram"]');
  await expect(page.locator('#view svg g[data-id]')).toHaveCount(32);
  await expect(page.locator('#view svg path[marker-end]')).toHaveCount(7);
  await page.uncheck('#d-links');
  await expect(page.locator('#view svg path[marker-end]')).toHaveCount(0);
  await page.selectOption('#d-text', 'title');
  await expect(page.locator('#diagram-tools')).toContainText('本文を省略した札');
  await page.selectOption('#d-lane', 'category');
  await expect(page.locator('#view svg').last()).toContainText('気象・警報');
});

test('大画面表示：操作欄を隠し、札を押すと全文が見える', async ({ page }) => {
  await sample(page);
  await page.click('[data-tab="diagram"]');
  await page.selectOption('#d-text', 'title');
  await page.click('#present');
  await expect(page.locator('#quick')).toBeHidden();
  await expect(page.locator('#count')).toContainText('32件を表示（全32件）');
  await page.locator('#view svg g[data-id="R0013"]').click();
  await expect(page.locator('#dialog')).toContainText('約230戸が停電');
  await page.click('#dialog [data-close]');
  await page.click('#present-end');
  await expect(page.locator('#quick')).toBeVisible();
});

test('保存と再読込で、記録・関連・訂正・表示の設定が戻る', async ({ page }) => {
  await sample(page);
  await page.selectOption('#axis', 'received');
  await page.selectOption('#f-dept', '土木課');
  await page.click('[data-tab="diagram"]');
  await page.selectOption('#d-scale', 'real');
  await page.click('#settings');
  await page.fill('[data-l="dept"]', '担当班');
  await page.uncheck('[data-h="persons"]');
  await page.click('#d-ok');
  const f = await downloaded(page, () => page.click('#save'));
  await page.click('#new');
  await expect(page.locator('#view')).toContainText('記録がありません');
  await page.setInputFiles('#file-open', { name: f.name, mimeType: 'application/json', buffer: Buffer.from(f.bytes) });
  await expect(page.locator('#axis')).toHaveValue('received');
  await expect(page.locator('#f-dept')).toHaveValue('土木課');
  await expect(page.locator('#d-scale')).toHaveValue('real');
  await expect(page.locator('#filter')).toContainText('担当班');
  await expect(page.locator('#quick [data-k="persons"]')).toHaveCount(0);
  expect((await downloaded(page, () => page.click('#save'))).bytes).toEqual(f.bytes);
});

test('Excel：日時・ID・事案・本文・訂正が対応し、文字は数式にならず、取り込み直せる', async ({ page }) => {
  await sample(page);
  await page.fill('#quick [data-k="body"]', '=HYPERLINK("http://example.com","x")');
  await page.click('#quick button[type="submit"]');
  const { name, bytes } = await output(page, 'xlsx');
  expect(name).toMatch(/_一覧\.xlsx$/);
  const zip = unzipSync(bytes);
  for (const [n, b] of Object.entries(zip)) { parseXml(strFromU8(b)); expect(strFromU8(b), n).not.toMatch(/<f[ >]/); }
  expect(strFromU8(zip['xl/styles.xml'])).not.toContain('aaa'); // 曜日の形式は、LibreOffice で違う日付に見える
  const sheets = Object.fromEntries(readXlsx(zip).map((s) => [s.name, s.rows]));
  expect(Object.keys(sheets)).toEqual(['時系列一覧', '事案別一覧', '全項目', '事案', '訂正・取消', '関連']);
  const p = rain();
  const table = (rows) => { const h = rows.findIndex((r) => r.some((c) => c.s === '記録ID')); return rows.slice(h + 1).map((r) => Object.fromEntries(rows[h].map((c, i) => [c.s, r[i]]))); };
  const all = table(sheets['全項目']);
  expect(all).toHaveLength(33);
  for (const e of M.entries(p)) {
    const r = all.find((x) => x['記録ID'].s === e.id);
    expect([r['発生日'].s.replaceAll('/', '-'), r['発生時刻'].s.padStart(e.rec.occurred.t ? 5 : 0, '0'), r['受信時刻'].s.padStart(e.rec.received.t ? 5 : 0, '0'), r['件名'].s, r['内容'].s, r['対応内容'].s, r['事案ID'].s, r['対応状況'].s]).toEqual([e.rec.occurred.d, e.rec.occurred.t, e.rec.received.t, e.rec.title, e.rec.body, e.rec.action, e.rec.caseId, e.rec.status]);
    if (e.rec.occurred.d) expect(r['発生日'].k).toBe('date'); // 文字ではなく、Excel の日付・時刻
    if (e.rec.occurred.t) expect(r['発生時刻'].k).toBe('time');
  }
  expect(all.find((r) => r['記録ID'].s === 'R0003')['日時の補足'].s).toBe('発生：14:55頃');
  expect(all.find((r) => r['記録ID'].s === 'R0033')['内容'].s).toBe('=HYPERLINK("http://example.com","x")');
  for (const n of ['時系列一覧', '事案別一覧']) expect(table(sheets[n]).map((r) => r['記録ID'].s).sort()).toEqual(all.map((r) => r['記録ID'].s).sort());
  expect(sheets['訂正・取消'].flat().map((c) => c.s)).toContain('内容「約230戸が停電。原因は調査中。復旧の見込みは立っていない。」→「約320戸が停電。原因は調査中。復旧の見込みは立っていない。」');
  expect(sheets['時系列一覧'].slice(0, 5).map((r) => r[0].s).join('\n')).toMatch(/日時の基準：発生日時（古い順）[\s\S]*絞り込み：なし[\s\S]*33件を表示（全33件、除外0件）[\s\S]*反映されません/);
  // 出力したExcelを取り込み直す
  await page.click('#new');
  await page.click('#yes');
  await importFile(page, { name: 'r.xlsx', mimeType: 'application/zip', buffer: Buffer.from(bytes) });
  await page.selectOption('#m-sheet', { label: '全項目' });
  await page.click('#m-go');
  const again = (await doc(page)).records;
  expect(again).toHaveLength(33);
  for (const r of again.filter((x) => x.src.no !== 'R0033')) { const e = M.entryOf(p, r.src.no); for (const k of ['title', 'body', 'action', 'source', 'to', 'dept', 'importance', 'verify', 'status']) expect(r[k], `${r.src.no} ${k}`).toBe(e.rec[k]); expect([r.occurred.d, r.occurred.t]).toEqual([e.rec.occurred.d, e.rec.occurred.t]); }
});

test('Word・PowerPoint：絞り込んだ全件・全文が入り、条件と除外件数が載る', async ({ page }) => {
  await sample(page);
  await page.selectOption('#f-caseId', 'J003');
  await page.check('#before');
  await expect(page.locator('#count')).toContainText('5件を表示（全32件、除外27件）');
  const p = rain();
  const inCase = M.entries(p).filter((e) => e.rec.caseId === 'J003');
  for (const kind of ['handover', 'review']) {
    const { bytes } = await output(page, kind, 'A3-portrait');
    const zip = unzipSync(bytes);
    for (const b of Object.values(zip)) parseXml(strFromU8(b));
    const xml = strFromU8(zip['word/document.xml']);
    const t = texts(xml, 'w:t').join('');
    for (const e of inCase) { const times = t.split(e.rec.body.replaceAll('\n', '')).length - 1; expect(times, e.id).toBeGreaterThanOrEqual(2); }
    expect(t).not.toContain('ひばり橋付近で道路冠水');
    expect(t).toContain('絞り込み：事案＝J003 土砂崩れ（やまびこ地区）');
    expect(t).toContain('5件を表示（全32件、除外27件）');
    // 引継ぎ資料には、対応が済んでいない記録を別に載せる
    if (kind === 'handover') expect(t).toContain('対応が済んでいない記録（3件）');
    expect(t).toContain(kind === 'review' ? 'やっておけばよかったこと' : '引き継ぐこと');
    expect(xml).toContain('<w:pgSz w:w="16838" w:h="23811"/>');
    expect(xml).toContain('<w:tblHeader/>');
  }
  await page.click('#f-clear');
  const { bytes } = await output(page, 'pptx', 'A3-landscape');
  const zip = unzipSync(bytes);
  for (const b of Object.values(zip)) parseXml(strFromU8(b));
  const slides = Object.keys(zip).filter((n) => /slides\/slide\d+\.xml$/.test(n)).map((n) => strFromU8(zip[n]));
  expect(Object.keys(zip).some((n) => n.includes('media'))).toBe(false); // 画像ではなく、文字と図形
  for (const e of M.entries(p)) {
    const s = slides.filter((x) => x.includes(`name="${e.id}"`));
    expect(s, e.id).toHaveLength(1);
    const card = new RegExp(`<p:sp><p:nvSpPr><p:cNvPr id="\\d+" name="${e.id}"/>[\\s\\S]*?</p:sp>`).exec(s[0])[0];
    expect(texts(card, 'a:t').join(''), e.id).toContain(e.rec.body.replaceAll('\n', ''));
  }
  expect(slides.join('')).toContain('<a:tailEnd type="triangle"/>');
  for (const s of slides) { const ids = [...s.matchAll(/<p:cNvPr id="(\d+)"/g)].map((m) => m[1]); expect(new Set(ids).size).toBe(ids.length); }
});

test('引継ぎ資料：独自の対応状況・未入力・確認状況の未入力を、済んだ記録や確認済みと混同しない', () => {
  let p = M.newProject();
  const rows = [['未対応', 'no'], ['対応要', 'yes'], ['確認待ち', 'yes'], ['調査中', ''], ['', ''], ['完了', 'yes'], ['対応不要', ''], ['済', 'no'], ['調査中', 'no']];
  for (const [i, [status, verify]] of rows.entries()) p = M.addRecord(p, { title: `件名${i + 1}`, body: `本文${i + 1}`, status, verify }).project;
  p = M.addRevision(p, 'R0009', { type: 'cancel', reason: '誤報' }).project;
  const view = Q.defaultView();
  const xml = buildDocx(p, view, Q.select(p, view), { title: '題名', at: timeValue({ d: '2026-10-12', t: '10:00' }), kind: 'handover' })['word/document.xml'];
  // 見出し（番号付き）ごとに、載っている記録IDを集める
  const sections = Object.fromEntries(xml.split('<w:pStyle w:val="1"/>').slice(1).map((s) => { const [name, ...rest] = texts(s, 'w:t'); return [name.replace(/^\d+．/, ''), rest.filter((t) => /^R\d{4}$/.test(t))]; }));
  expect(sections).toMatchObject({
    '対応が済んでいない記録（2件）': ['R0001', 'R0002'],
    '対応状況の要確認（3件）': ['R0003', 'R0004', 'R0005'],
    '未確認の記録（2件）': ['R0001', 'R0008'],
    '確認状況が未入力の記録（3件）': ['R0004', 'R0005', 'R0007'],
  });
  expect(xml).toContain('未入力 1件を含む');
  expect(sections['時系列一覧']).toHaveLength(9);
});

test('絞り込みで除外が0件でも、記録のない対象外の事案を出力しない', () => {
  let p = M.addCase(M.newProject(), { name: '事案A' }).project;
  p = M.addCase(p, { name: '範囲外事案名', status: '範囲外状況', note: '範囲外メモ' }).project;
  p = M.addRecord(p, { occurred: timeValue({ d: '2026-10-12', t: '10:00' }), title: '件名', dept: '土木課', caseId: 'J001' }).project;
  const outputs = (view) => {
    const sel = Q.select(p, view);
    expect(sel.excluded).toBe(0);
    const opt = { title: '題名', at: timeValue({ d: '2026-10-12', t: '11:00' }) };
    return [buildXlsx(p, view, sel, opt).files, ...['handover', 'review'].map((kind) => buildDocx(p, view, sel, { ...opt, kind }))].map((f) => Object.values(f).join('\n'));
  };
  const base = Q.defaultView();
  for (const f of [{ caseId: 'J001' }, { dept: '土木課' }, { text: '件名' }, { from: '2026-10-12' }, { to: '2026-10-12' }]) {
    for (const s of outputs({ ...base, filter: { ...base.filter, ...f } })) { expect(s, JSON.stringify(f)).not.toContain('範囲外'); expect(s).toContain('事案A'); }
  }
  for (const s of outputs({ ...base, hideCancelled: true })) expect(s).not.toContain('範囲外');
  for (const s of outputs(base)) expect(s).toContain('範囲外メモ'); // 絞り込まなければ、記録のない事案も載る
});

test('絞り込んだ出力と表示に、対象外の事案・メモ・関連先の内容を含めない', async ({ page }) => {
  let p = M.newProject();
  p = { ...p, info: { title: '道路の資料', note: '' } };
  p = M.addCase(p, { name: '道路冠水', status: '対応中', note: '道路のメモ' }).project;
  p = M.addCase(p, { name: '範囲外事案名', status: '範囲外状況', note: '範囲外メモ' }).project;
  const at = (t) => timeValue({ d: '2026-10-12', t });
  p = M.addRecord(p, { occurred: at('10:00'), title: '冠水', body: '冠水の本文', caseId: 'J001', dept: '土木課', status: '対応中' }).project;
  p = M.addRecord(p, { occurred: at('10:10'), title: '範囲外件名', body: '範囲外本文', caseId: 'J002', dept: '範囲外部署' }).project;
  p = M.addRecord(p, { occurred: at('10:20'), title: '解消', body: '解消の本文', caseId: 'J001', dept: '土木課', status: '完了' }).project;
  for (const [a, b, t] of [['R0001', 'R0002', '範囲外説明1'], ['R0002', 'R0003', '範囲外説明2'], ['R0001', 'R0003', '経過']]) p = M.addLink(p, a, b, t);
  const work = { name: 'a.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(p)) };
  await page.setInputFiles('#file-open', work);
  await page.selectOption('#f-caseId', 'J001');
  await page.check('#before');
  const all = (bytes) => Object.values(unzipSync(bytes)).map((b) => strFromU8(b)).join('\n');
  const got = {};
  for (const kind of ['xlsx', 'handover', 'review', 'pptx']) got[kind] = all((await output(page, kind)).bytes);
  got.svg = strFromU8((await output(page, 'svg')).bytes);
  for (const kind of ['print-list', 'print-cases', 'print-diagram']) {
    await page.click('#output');
    await page.click(`[data-out="${kind}"]`);
    await expect(page.locator('#print')).toContainText('道路の資料');
    got[kind] = await page.locator('#print').innerHTML();
  }
  for (const tab of ['list', 'cases', 'diagram']) { await page.click(`[data-tab="${tab}"]`); got[tab] = await page.locator('#view').innerHTML(); }
  for (const [kind, s] of Object.entries(got)) {
    expect(s, kind).not.toMatch(/範囲外(事案名|状況|メモ|件名|本文|部署|説明)/);
    expect(s, kind).toContain('表示範囲外の記録'); // 関連があることは示す
    expect(s, kind).toContain('経過'); // 範囲内どうしの関連はそのまま
  }
  // 元のデータは変えない。絞り込まなければ、関連先も事案もすべて載る
  await page.click('#f-clear');
  const saved = await doc(page);
  expect([saved.cases, saved.links, saved.records]).toEqual([p.cases, p.links, p.records]);
  for (const kind of ['xlsx', 'handover']) { const s = all((await output(page, kind)).bytes); for (const t of ['範囲外事案名', '範囲外メモ', '範囲外説明1']) expect(s, kind).toContain(t); }
});

test('SVG・PNG と印刷：ページ数が合い、白紙や欠けがない', async ({ page }) => {
  await sample(page);
  const pages = Number(await page.click('#output').then(() => page.locator('#o-plan').textContent()).then((t) => t.replace('ページ', '')));
  await page.click('#dialog [data-close]');
  const svg = unzipSync((await output(page, 'svg')).bytes);
  expect(Object.keys(svg)).toHaveLength(pages);
  const all = Object.values(svg).map((b) => { parseXml(strFromU8(b)); return strFromU8(b); }).join('');
  for (const r of rain().records) expect(all).toContain(`<title>${formatTime(r.occurred)} ${r.id}`.slice(0, 30));
  const png = Object.values(unzipSync((await output(page, 'png')).bytes));
  expect(png).toHaveLength(pages);
  expect([...png[0].slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
  expect(new DataView(png[0].buffer, png[0].byteOffset).getUint32(16)).toBe(PAPERS['A4-landscape'][0] * 2);

  const print = async (kind, paper) => {
    const n = await page.evaluate(() => window.printed ?? 0);
    await page.click('#output');
    await page.selectOption('#o-paper', paper);
    const plan = Number((await page.locator('#o-plan').textContent()).replace('ページ', ''));
    await page.click(`[data-out="${kind}"]`);
    await expect.poll(() => page.evaluate(() => window.printed ?? 0)).toBe(n + 1);
    const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
    const box = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(pdf);
    return { plan, count: (pdf.match(/\/Type \/Page\b/g) ?? []).length, size: box.slice(1).map((v) => Math.round((Number(v) * 25.4) / 72)) };
  };
  for (const [paper, size] of [['A4-landscape', [297, 210]], ['A4-portrait', [210, 297]], ['A3-landscape', [420, 297]], ['A3-portrait', [297, 420]]]) {
    const r = await print('print-diagram', paper);
    expect([r.count, r.size], paper).toEqual([r.plan, size]);
  }
  expect((await print('print-list', 'A4-portrait')).size).toEqual([210, 297]);
  await expect(page.locator('#print tr[data-id]')).toHaveCount(32);
  await expect(page.locator('#print')).toContainText('32件を表示（全32件、除外0件）');
  await print('print-cases', 'A3-landscape');
  await expect(page.locator('#print tr[data-id]')).toHaveCount(32);
});

test('1,000件でも、表示・検索・切替・出力ができ、件数が合う', async ({ page }) => {
  await sample(page, '1000');
  await expect(page.locator('tr[data-id]')).toHaveCount(1000);
  await page.fill('#f-text', '（999）');
  await page.press('#f-text', 'Enter');
  await expect(page.locator('tr[data-id]')).toHaveCount(1);
  await page.click('#f-clear');
  await page.click('[data-tab="diagram"]');
  await expect(page.locator('#view svg g[data-id]')).toHaveCount(1000);
  const zip = unzipSync((await output(page, 'pptx', 'A3-portrait')).bytes);
  const names = new Set(Object.entries(zip).filter(([n]) => /slides\/slide\d+\.xml$/.test(n)).flatMap(([, b]) => [...strFromU8(b).matchAll(/name="(R\d{4})(?:（\d+／\d+）)?"/g)].map((m) => m[1])));
  expect(names.size).toBe(1000);
  const d = layoutDiagram(bulk(1000), Q.defaultView(), Q.select(bulk(1000), Q.defaultView()), { page: 'A4-landscape', title: '', lines: [] });
  expect(d.pages.length).toBeGreaterThan(50); // 1枚に押し込めない
});
