// 当番・シフトの割当案PoC：計算の正しさ、違反の検査、解なし・時間切れ・中止の区別、CSV、手直しと再検査を確かめる。
// 氏名・日程はすべて架空。
import { test as base, expect } from '@playwright/test';
import loadHighs from 'highs';
import { readFile } from 'node:fs/promises';
import { check, reasonsAgainst, score } from '../shift-assign/src/check.js';
import { assignCsv, countCsv, decode, parse, readTable, slotsCsv, staffCsv } from '../shift-assign/src/csv.js';
import { countFacts } from '../shift-assign/src/diagnose.js';
import { parseDate, setMark, slotKey, unusedMarks, validate } from '../shift-assign/src/problem.js';
import { election, makeStaff, month, SAMPLES } from '../shift-assign/src/samples.js';
import { solve } from '../shift-assign/src/solve.js';
import { bruteForce, dense, tiny } from '../shift-assign/tools/problems.mjs';

const ORIGIN = 'http://localhost:4173';
const APP = `${ORIGIN}/poc-lab/shift-assign/`;
const highs = await loadHighs();

const test = base.extend({
  page: async ({ page }, use) => {
    const problems = [];
    page.on('request', (r) => { if (/^(https?|wss?):/.test(r.url()) && !r.url().startsWith(APP)) problems.push(`外部への通信: ${r.url()}`); });
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('dialog', (d) => d.accept());
    await page.addInitScript(() => { window.print = () => { window.printed = true; }; });
    await page.goto('shift-assign/');
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await use(page);
    expect(problems).toEqual([]);
    expect(await page.evaluate(async () => [localStorage.length, sessionStorage.length, document.cookie, (await indexedDB.databases()).length])).toEqual([0, 0, '', 0]);
  },
});
const sample = async (page, key) => { await page.selectOption('#sample', key); await page.click('#open-sample'); };
const run = async (page) => { await page.click('#solve'); await expect(page.locator('#stop')).toBeHidden({ timeout: 30_000 }); };
async function download(page, button) {
  const wait = page.waitForEvent('download');
  await page.click(button);
  const d = await wait;
  return { name: d.suggestedFilename(), rows: parse(decode(await readFile(await d.path()))) };
}
/** 問題を、画面と同じ2つのCSVと決まりの欄から入力する */
async function enter(page, p) {
  await page.click('#clear');
  await page.locator('#csv').evaluate((el) => { el.open = true; });
  await page.setInputFiles('#file', [{ name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from(staffCsv(p)) }, { name: 'b.csv', mimeType: 'text/csv', buffer: Buffer.from(slotsCsv(p)) }]);
  await expect(page.locator('#status')).toContainText('取り込みました');
  await page.fill('#gap', String(p.gap)); await page.locator('#gap').blur();
  await page.check(`[name="priority"][value="${p.priority}"]`);
}

test('小さい問題で、総当たりの正解と一致する（最適値・解なし）', () => {
  const seen = { optimal: 0, infeasible: 0 };
  for (let seed = 1; seed <= 80; seed++) {
    const p = tiny(seed);
    const best = bruteForce(p);
    const got = solve(highs, p);
    expect([seed, got.status]).toEqual([seed, best ? 'optimal' : 'infeasible']);
    if (best) expect([seed, ...(p.priority === 'wish' ? [got.score.wishes, got.score.squares] : [got.score.squares, got.score.wishes])]).toEqual([seed, ...best]);
    seen[got.status] += 1;
  }
  expect(Math.min(seen.optimal, seen.infeasible)).toBeGreaterThan(20);
});

test('30人×31日と100人規模で、違反がなく、優先の指定どおりになる', () => {
  for (const p of [month(), month(30, 77), election()]) {
    const [wish, even] = ['wish', 'even'].map((priority) => solve(highs, { ...p, priority }));
    for (const r of [wish, even]) { expect(r.status).toBe('optimal'); expect(check(p, r.assign).violations).toEqual([]); }
    expect(wish.score.wishes).toBeLessThanOrEqual(even.score.wishes);
    expect(even.score.squares).toBeLessThanOrEqual(wish.score.squares);
  }
  // 条件が同じ人どうしなら、回数の差は1回以内になる
  const flat = month(); flat.staff.forEach((s) => { s.exp = true; s.marks = {}; });
  expect(check(flat, solve(highs, flat).assign).spread).toBe(1);
});

test('希望と均等がぶつかるときは、優先したほうを取る', () => {
  const p = { gap: 0, staff: makeStaff(2, () => ({})), slots: ['2027-05-06', '2027-05-07', '2027-05-10', '2027-05-11'].map((date) => ({ date, frame: '終日枠', need: 1, exp: 0 })) };
  p.slots.forEach((s) => setMark(p.staff[0], s.date, '*', 'w'));
  expect(solve(highs, { ...p, priority: 'wish' }).score).toEqual({ wishes: 0, squares: 16 });
  expect(solve(highs, { ...p, priority: 'even' }).score).toEqual({ wishes: 2, squares: 8 });
});

test('検査は、6種類の違反をそれぞれ見つける', () => {
  const p = { gap: 1, priority: 'wish', staff: makeStaff(4, (i) => ({ exp: i === 0, max: i === 3 ? 1 : null })), slots: ['2027-05-06', '2027-05-07', '2027-05-10'].flatMap((date) => ['午前', '午後'].map((frame) => ({ date, frame, need: 1, exp: 0 }))) };
  p.slots[0].exp = 1;
  setMark(p.staff[2], '2027-05-10', '午後', 'x');
  setMark(p.staff[1], '2027-05-10', '*', 'w');
  const make = (...ids) => new Map(p.slots.map((s, i) => [slotKey(s), ids[i]]));
  const rules = (a) => [...new Set(check(p, a).violations.map((v) => v.rule))].sort();
  const good = solve(highs, { ...p, staff: [...p.staff, ...makeStaff(6, (i) => ({ id: `t${i}`, name: `予備${i}` }))] });
  expect(good.status).toBe('optimal');
  expect(rules(make(['s2'], [], [], [], [], []))).toEqual(['exp', 'need']);
  expect(rules(make(['s1', 's2'], ['s2'], ['s3'], ['s4'], ['s1'], ['s2']))).toEqual(['day', 'need']);
  expect(rules(make(['s1'], ['s2'], ['s1'], ['s3'], ['s2'], ['s3']))).toEqual(['gap', 'unavailable']);
  expect(rules(make(['s1'], ['s4'], ['s2'], ['s3'], ['s4'], ['s1']))).toEqual(['max']);
  // 希望に反する割当は、違反ではなく別に数える
  const wish = check(p, make(['s1'], ['s4'], ['s2'], ['s3'], ['s2'], ['s1']));
  expect([wish.violations.length, wish.wishes.length, score(wish).wishes]).toEqual([0, 1, 1]);
  // 間隔は「あける日数」。5/7 の次は、1日あけるなら 5/9 から
  expect(reasonsAgainst(p, make(['s1'], ['s4'], [], [], [], []), 's1', '2027-05-07|午前').map((v) => v.rule)).toEqual(['gap']);
  expect(reasonsAgainst(p, make(['s1'], ['s4'], [], [], [], []), 's1', '2027-05-10|午前')).toEqual([]);
});

test('解なしのとき、確かな不足・足りない量・外すと成り立つ条件を分けて返し、割当は返さない', () => {
  const relaxed = (r) => Object.fromEntries(r.diagnosis.relaxed.map((q) => [q.rule, q.solvable]));
  const limited = month(); limited.staff.forEach((p) => { p.max = 2; });
  const a = solve(highs, limited);
  expect(a.status).toBe('infeasible'); expect(a.assign).toBeUndefined();
  expect(a.diagnosis.facts[0]).toBe('期間全体：職員が延べ80人必要ですが、上限・間隔・対応不可を守ると、多くても延べ60人です。');
  expect(a.diagnosis.shortage.need).toBe(20);
  expect(relaxed(a)).toEqual({ max: true, gap: false, exp: false, unavailable: false });
  // 数えるだけでは見つからない、組合せの不足（3つの枠に入れる人が2人だけ）
  const p = { gap: 0, priority: 'wish', staff: makeStaff(5, () => ({})), slots: ['A', 'B', 'C', 'D'].map((frame) => ({ date: '2027-07-01', frame, need: 1, exp: 0 })) };
  p.staff.slice(2).forEach((s) => ['A', 'B', 'C'].forEach((f) => setMark(s, '2027-07-01', f, 'x')));
  const b = solve(highs, p);
  expect([b.status, b.diagnosis.facts, b.diagnosis.shortage.need, b.diagnosis.shortage.exp, relaxed(b)]).toEqual(['infeasible', [], 1, 0, { unavailable: true }]);
  // 誰も入れない枠
  p.staff.forEach((s) => setMark(s, '2027-07-01', '*', 'x'));
  expect(solve(highs, p).status).toBe('infeasible');
  // 「確かな不足」と言ったものは、割り当てられる問題では出ない
  for (let seed = 1; seed <= 200; seed++) { const q = tiny(seed); if (countFacts(q).length) expect([seed, solve(highs, q).status]).toEqual([seed, 'infeasible']); }
});

test('時間切れを、案があるときとないときで区別し、案には違反がない', () => {
  const none = solve(highs, dense(471), 0.001);
  expect([none.status, none.assign]).toEqual(['timeout', undefined]);
  const some = solve(highs, dense(471), 2);
  expect(some.status).toBe('feasible');
  expect(check(dense(471), some.assign).violations).toEqual([]);
});

test('CSVは往復で変わらず、Shift_JISと貼り付けも読め、読めない欄があれば取り込まない', () => {
  const p = SAMPLES.counter.make();
  const staff = readTable(parse(staffCsv(p))); const slots = readTable(parse(slotsCsv(p)));
  expect(staff.staff).toEqual(p.staff.map(({ id, ...rest }) => rest));
  expect(slots.slots).toEqual(p.slots);
  // Excel が保存した CSV（Shift_JIS）：氏名,2027/5/6 ⏎ 青葉,×
  const sjis = new Uint8Array([0x8e, 0x81, 0x96, 0xbc, 0x2c, ...Buffer.from('2027/5/6\r\n'), 0x90, 0xc2, 0x97, 0x74, 0x2c, 0x81, 0x7e]);
  expect(readTable(parse(decode(sjis))).staff).toEqual([{ name: '青葉', exp: false, max: null, marks: { '2027-05-06': { '*': 'x' } } }]);
  expect(readTable(parse('氏名\t経験者\t2027/5/6\n青葉\t○\t×午前 △午後\n')).staff[0]).toEqual({ name: '青葉', exp: true, max: null, marks: { '2027-05-06': { 午前: 'x', 午後: 'w' } } });
  for (const [text, message] of [
    ['氏名,担当上限\n青葉,たくさん', '担当上限'], ['氏名,2027-05-06\n青葉,休み', '読めません'], ['氏名,2027-02-30\n青葉,×', '日付として'], ['名前\n青葉', '見出し'], ['日付,枠,必要人数\n2027-05-06,午前,', '人数'],
  ]) expect(readTable(parse(text)).errors.join()).toContain(message);
  expect(() => parse('氏名\n"青葉')).toThrow('閉じて');
  expect(parseDate('2027年5月6日')).toBe('2027-05-06');
  // 入力の誤り。CSVで数式になる氏名も受け付けない
  const bad = SAMPLES.counter.make();
  bad.staff[1].name = bad.staff[0].name; bad.staff[2].name = '=1+1'; bad.slots[0].exp = 5; bad.slots[1].need = NaN;
  expect(validate(bad)).toHaveLength(4);
  setMark(p.staff[0], '2027-05-06', '夜間', 'x');
  expect(unusedMarks(p)).toEqual(['青葉 一さん 5/6(木) ×夜間']);
});

test('違反のある案は、CSVの該当する行に残る', () => {
  const p = SAMPLES.counter.make();
  const { assign } = solve(highs, p);
  const [first] = assign.keys();
  assign.set(first, []);
  const result = check(p, assign);
  const rows = parse(assignCsv(p, assign, result, '手直し')); const counts = parse(countCsv(p, assign, result, '手直し'));
  const at = rows[0].indexOf('検査結果');
  expect(rows.slice(1).map((r) => r[at].startsWith('違反あり'))).toEqual(p.slots.map((s) => slotKey(s) === first));
  expect(counts.slice(1).reduce((a, r) => a + Number(r[3]), 0)).toBe(70);
});

test('見本から案を作り、手で直すと検査し直し、違反をCSVと画面に残し、元に戻せる', async ({ page }) => {
  await run(page);
  await expect(page.locator('#status')).toContainText('最適な案ができました');
  await expect(page.locator('#state')).toHaveText('この案：最適な案');
  await expect(page.locator('#summary dd').first()).toHaveText('0件');
  const good = await download(page, '#save-assign');
  expect(good.name).toBe('割当案_確定前.csv');
  expect(good.rows).toHaveLength(37);
  // 経験者を外す
  await page.locator('#by-slot button').first().click();
  await page.locator('#editor-list li', { hasText: '（経）' }).locator('input:checked').first().uncheck();
  await expect(page.locator('#editor-state')).toContainText('1人足りません');
  await page.click('#editor-close');
  await expect(page.locator('#state')).toContainText('違反あり2件・手直しした案（最適かどうかは未確認）');
  await expect(page.locator('#problems')).toContainText('【経験者】');
  const bad = await download(page, '#save-assign');
  expect(bad.name).toBe('割当案_確定前_違反あり.csv');
  expect(bad.rows[1].join()).toContain('違反あり');
  await page.click('#print');
  expect(await page.evaluate(() => window.printed)).toBe(true);
  await page.click('#undo');
  await expect(page.locator('#state')).toHaveText('この案：最適な案');
});

test('条件を変えると、前の案を新しい条件で検査し、最適とは表示しない', async ({ page }) => {
  await run(page);
  await page.fill('#gap', '3'); await page.locator('#gap').blur();
  await expect(page.locator('#state')).toContainText('条件を変える前に作った案');
  await expect(page.locator('#problems')).toContainText('【間隔】');
  // 入力に誤りがある間は、検査できないので出力もさせない
  await page.locator('#staff .name').first().fill('');
  await page.locator('#staff .name').first().blur();
  await expect(page.locator('#errors')).toContainText('氏名が空です');
  await expect(page.locator('#solve')).toBeDisabled();
  await expect(page.locator('#save-assign')).toBeDisabled();
  await expect(page.locator('#by-slot')).toBeHidden();
  // 元の条件に戻せば、最適な案に戻る
  await page.locator('#staff .name').first().fill('青葉 一');
  await page.fill('#gap', '0'); await page.locator('#gap').blur();
  await expect(page.locator('#state')).toHaveText('この案：最適な案');
  // 担当者を一覧から除くと、足りない枠が違反になる
  await page.locator('#staff [data-remove]').first().click();
  await expect(page.locator('#problems')).toContainText('【必要人数】');
});

test('割り当てられないときは、案を出さずに理由を示す', async ({ page }) => {
  await sample(page, 'impossible');
  await run(page);
  await expect(page.locator('#status')).toContainText('割り当てられません');
  await expect(page.locator('#result')).toBeHidden();
  await expect(page.locator('#why')).toContainText('5/12(水) 午前：経験者が1人必要ですが、入れるのは0人です。');
  await expect(page.locator('#why')).toContainText('職員が最低でも延べ2人');
  await expect(page.locator('#why')).toContainText('原因の場所とは限りません');
  // 印を消し、上限を上げると割り当てられる
  await page.check('[name="mark"][value=""]');
  while (await page.locator('#staff td.mark.x').count()) await page.locator('#staff td.mark.x button').first().click();
  await page.fill('#all-max', '5'); await page.click('#set-max');
  await run(page);
  await expect(page.locator('#state')).toHaveText('この案：最適な案');
});

test('時間切れと中止を区別し、中止したあとも続けて使える', async ({ page }) => {
  await run(page);
  await enter(page, dense(471));
  await page.locator('#limit').evaluate((el) => { el.insertAdjacentHTML('beforeend', '<option value="0.001">短い</option><option value="2">途中</option>'); });
  await page.selectOption('#limit', '0.001');
  await run(page);
  await expect(page.locator('#status')).toContainText('時間内に案が見つかりませんでした');
  await expect(page.locator('#result')).toBeHidden();
  await page.selectOption('#limit', '2');
  await run(page);
  await expect(page.locator('#status')).toContainText('時間切れのため、途中までに見つかった案');
  await expect(page.locator('#state')).toContainText('最適かどうかは未確認');
  await expect(page.locator('#summary dd').first()).toHaveText('0件');
  await page.selectOption('#limit', '60');
  await page.click('#solve');
  await expect(page.locator('#inputs')).toHaveAttribute('disabled', '');
  await page.waitForTimeout(300);
  await page.click('#stop');
  await expect(page.locator('#status')).toHaveText('中止しました。前の案はそのまま残しています。');
  await sample(page, 'counter');
  await run(page);
  await expect(page.locator('#state')).toHaveText('この案：最適な案');
});

test('計算部品を読み込めないときは理由を示し、直れば続けられる', async ({ page }) => {
  let broken = true;
  await page.route('**/vendor/highs.bin', (r) => (broken ? r.fulfill({ status: 404 }) : r.continue()));
  await run(page);
  await expect(page.locator('#status')).toContainText('割り当てられないという意味ではありません');
  await expect(page.locator('#status')).toContainText('HTTP 404');
  broken = false;
  await run(page);
  await expect(page.locator('#state')).toHaveText('この案：最適な案');
});

test('空から、日程の一括作成と氏名の貼り付けで入力できる。誤ったCSVでは何も変わらない', async ({ page }) => {
  await page.click('#clear');
  await page.fill('#from', '2027-06-01'); await page.fill('#to', '2027-06-14');
  await page.uncheck('#weekdays [value="土"]'); await page.uncheck('#weekdays [value="日"]');
  await page.click('#make-days');
  await expect(page.locator('#slots tbody tr')).toHaveCount(10);
  await page.fill('#names', '青葉 一\n赤松 一\n浅黄 一\n石積 一\n<b>泉川</b>');
  await page.click('#add-staff');
  await expect(page.locator('#staff tbody tr')).toHaveCount(5);
  await page.locator('#staff [data-field="exp"]').first().check();
  await page.locator('#staff [data-field="exp"]').nth(1).check();
  await page.locator('#staff td.mark button').first().click();
  await expect(page.locator('#staff td.mark button').first()).toHaveText('×');
  await run(page);
  await expect(page.locator('#state')).toHaveText('この案：最適な案');
  await expect(page.locator('#by-staff')).toContainText('<b>泉川</b>');
  await page.locator('#csv').evaluate((el) => { el.open = true; });
  await page.fill('#paste', '氏名\t2027/6/1\n別の人\t休み');
  await page.click('#read-paste');
  await expect(page.locator('#status')).toContainText('何も変えていません');
  await expect(page.locator('#staff tbody tr')).toHaveCount(5);
  await expect(page.locator('#state')).toHaveText('この案：最適な案');
});

test('ライセンスを配置し、検証用の道具は公開しない', async ({ request }) => {
  for (const f of ['highs', 'emscripten', 'llvm']) expect((await request.get(`${APP}vendor/licenses/${f}-LICENSE.txt`)).status()).toBe(200);
  expect(await (await request.get(`${APP}vendor/licenses/NOTICE.txt`)).text()).toContain('Orson Peters');
  for (const f of ['tools/measure.mjs', 'README.md', 'licenses/NOTICE.txt']) expect((await request.get(APP + f)).status()).toBe(404);
});
