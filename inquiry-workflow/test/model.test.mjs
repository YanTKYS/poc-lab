import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as M from '../app/model.js';
import { applySampleAssignment, applySampleAnswers, applySampleSubmissions, rangeKeys } from '../app/sample.js';
import { readLayout, describeCandidates, describeCell } from '../src/xlsx-layout.mjs';
import { patch } from '../src/xlsx-patch.mjs';
import { verifyWriteBack, readAllCells } from '../src/xlsx-verify.mjs';
import { fflateZip as zip } from '../src/zip-fflate.mjs';

const rd = (p) => new Uint8Array(readFileSync(new URL(`../${p}`, import.meta.url)));
const answers = JSON.parse(readFileSync(new URL('../fixtures/answers.json', import.meta.url), 'utf8'));
const FIXTURES = readdirSync(new URL('../fixtures/', import.meta.url)).filter((f) => /^genpyo.*\.xlsx$/.test(f)).sort().map((f) => f.slice(0, -5));

function fresh(id = 'genpyo') {
  const bytes = rd(`fixtures/${id}.xlsx`);
  const layout = readLayout(zip.unzip(bytes));
  const state = M.registerSource(M.newState(), { title: '架空の照会', sourceName: `${id}.xlsx`, sourceB64: '', descriptions: describeCandidates(layout) });
  return { bytes, layout, state };
}

for (const id of FIXTURES) {
  test(`${id}: 入力セル候補は62個で、数式セルと結合セルの左上以外を含まない`, () => {
    const { layout, state } = fresh(id);
    assert.equal(Object.keys(state.items).length, 62);
    for (const s of layout.sheets) for (const ref of s.candidates.keys()) {
      assert.equal(s.cells.get(ref)?.isFormula ?? false, false, `${s.name}!${ref}`);
      assert.equal(s.covered.has(ref), false, `${s.name}!${ref}`);
    }
    assert.equal(layout.byName['記入要領'].candidates.size, 0);
  });

  test(`${id}: 見出し・型・選択肢の候補を原票から読み取る`, () => {
    const { state } = fresh(id);
    const it = (k) => state.items[k];
    assert.equal(it('取組状況!C5').label, '問1 オンライン申請に対応している手続の数 ／ 回答');
    assert.equal(it('施設別実績!D7').label, '西公民館 ／ 開館日数（日）');
    assert.equal(it('基本情報!D4').label, '団体コード（6桁）');
    assert.deepEqual([it('基本情報!D4').type, it('基本情報!D9').type, it('取組状況!C5').type, it('取組状況!C10').type, it('取組状況!C12').type, it('取組状況!D5').type], ['text', 'date', 'number', 'date', 'percent', 'text']);
    assert.deepEqual(it('取組状況!C6').options, ['導入済み', '導入予定', '未導入']);
    assert.deepEqual(it('取組状況!C11').options, ['実施済み', '実施予定', '未実施'], '別シートのセル範囲を参照するリスト');
    assert.deepEqual(it('取組状況!C5').rule, { integer: true, operator: 'greaterThanOrEqual', bound: 0 });
  });

  test(`${id}: 割当て→回答→提出→差戻し→再提出→集約→出力まで通り、原票の様式を保つ`, () => {
    const { bytes, state } = fresh(id);

    // 割当て：62項目を10回の一括割当て処理で（自課の6項目も明示的に割り当てる。入力セル数と処理の回数は別。ログには両方を区別して書く）
    assert.deepEqual(applySampleAssignment(state), { cells: 62, ranges: 10 });
    assert.equal(state.counters.assignOps, 10);
    assert.equal(M.unconfirmedItems(state).length, 0);
    const count = (d) => M.itemsOf(state, d).length;
    assert.deepEqual(['dx', 'shimin', 'zeimu', 'fukushi', 'kosodate', 'shisetsu'].map(count), [6, 10, 6, 15, 9, 21]);
    assert.equal(M.itemList(state).filter(M.isMulti).length, 2);

    // 回答部署：入力すると作成中、未入力があると提出できない
    assert.equal(M.deptStatus(state, 'shimin'), 'none');
    M.setAnswer(state, '取組状況!C5', 'shimin', '１２');
    assert.equal(M.deptStatus(state, 'shimin'), 'draft');
    assert.equal(M.submit(state, 'shimin').ok, false);
    applySampleAnswers(state, answers, ['shimin']);
    assert.equal(M.progress(state, 'shimin').missing.length, 0);
    assert.equal(M.submit(state, 'shimin', 1000).ok, true);
    assert.equal(M.deptStatus(state, 'shimin'), 'submitted');

    // とりまとめ：1項目を差戻し → 課の状態が差戻しになり、対応するまで再提出できない
    const rec = M.returnItem(state, '取組状況!C6', 'shimin', '開始年度を補足に記入してください', 2000);
    assert.equal(M.deptStatus(state, 'shimin'), 'returned');
    assert.equal(M.submit(state, 'shimin').ok, false);
    M.setAnswer(state, '取組状況!C6', 'shimin', '導入予定');
    assert.equal(M.submit(state, 'shimin', 3000).ok, true);
    assert.equal(M.deptStatus(state, 'shimin'), 'submitted');
    assert.deepEqual([rec.resolved, rec.before, rec.after, state.returns.length], [true, '導入済み', '導入予定', 1], '解消しても記録は残る');

    // 直さずに返答するだけでも解消できる
    M.returnItem(state, '取組状況!C5', 'shimin', '多すぎませんか', 4000);
    M.replyReturn(state, state.returns[1].id, '確認済み。12件で正しい');
    assert.equal(M.submit(state, 'shimin', 5000).ok, true);
    assert.equal(state.returns[1].after, state.returns[1].before);

    // 残りの課も提出。複数課項目は確定するまで書かれない
    applySampleSubmissions(state, answers, ['dx', 'zeimu', 'fukushi', 'kosodate', 'shisetsu']);
    let plan = M.outputPlan(state);
    assert.deepEqual(plan.pending.map((p) => p.item.key), ['取組状況!C16', '取組状況!C17']);
    const s16 = M.mergeSuggestion(state, state.items['取組状況!C16']);
    assert.deepEqual([s16.by, s16.raw], ['sum', '5']);
    M.setFinal(state, '取組状況!C16', s16.raw, s16.by);
    const s17 = M.mergeSuggestion(state, state.items['取組状況!C17']);
    assert.match(s17.raw, /^【市民課】窓口の混雑。\n【税務課】/);
    M.setFinal(state, '取組状況!C17', s17.raw, s17.by);

    // 出力：計画どおりに書き戻し、自動照合を通る
    plan = M.outputPlan(state);
    assert.equal(plan.pending.length, 0);
    assert.equal(plan.skippedOptional, 3, '任意の補足欄3つは空欄のまま');
    assert.equal(plan.writes.length, 59);
    const r = patch(bytes, plan.writes, zip);
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.deepEqual(verifyWriteBack(bytes, r.bytes, plan.writes, zip).problems, []);
    const cells = readAllCells(zip.unzip(r.bytes));
    assert.equal(cells['取組状況'].get('C12').value, 0.125, '％は 12.5 → 0.125');
    assert.equal(cells['取組状況'].get('C6').value, '導入予定', '差戻し後の値');
    assert.equal(cells['取組状況'].get('C16').value, 5);
    assert.equal(cells['基本情報'].get('D4').value, '012345', '先頭ゼロ');
    assert.equal(cells['施設別実績'].get('E11')?.kind ?? 'empty', 'empty', '数値項目の該当なしは空欄');
    assert.equal(cells['施設別実績'].get('C13').formula, 'SUM(C5:C12)');
  });
}

test('未提出の課の回答は書き出さない。割当て前の項目は担当未確認で、自課の担当にも含めない', () => {
  const { state } = fresh();
  assert.equal(M.itemsOf(state, 'dx').length, 0, '割当て前は自課の担当に含めない');
  assert.equal(M.unconfirmedItems(state).length, 62);
  applySampleAssignment(state);
  applySampleAnswers(state, answers);
  const plan = M.outputPlan(state);
  assert.equal(plan.writes.length, 0);
  assert.ok(plan.pending.every((p) => /未提出|確定値/.test(p.why)));
});

test('入力の解釈：全角数字・カンマ・％、入力規則、日付、選択肢、該当なし', () => {
  const { state } = fresh();
  const p = (key, raw) => M.parseAnswer(state.items[key], { raw, na: false });
  assert.deepEqual(p('施設別実績!C5', '１２，３４５'), { state: 'ok', value: 12345 });
  assert.equal(p('施設別実績!C5', '12,O00').state, 'error');
  assert.equal(p('取組状況!C5', '1.5').state, 'error', '整数の入力規則');
  assert.equal(p('取組状況!C5', '-1').state, 'error', '0以上の入力規則');
  assert.deepEqual(p('取組状況!C12', '12.5%'), { state: 'ok', value: 12.5 });
  assert.equal(p('取組状況!C10', '2026-02-30').state, 'error');
  assert.equal(p('取組状況!C6', 'その他').state, 'error');
  assert.equal(p('取組状況!D5', '  ').state, 'empty');
  assert.equal(M.parseAnswer(state.items['取組状況!D5'], { raw: '', na: true }).state, 'na');
});

test('該当なしの書き方：文章は文言または空欄、数値は空欄', () => {
  const { state } = fresh();
  applySampleAssignment(state); // 自課の担当は基本情報の6項目だけになる
  for (const k of ['基本情報!D5', '基本情報!D9']) M.setNA(state, k, 'dx', true);
  for (const it of M.itemsOf(state, 'dx')) if (M.parsed(state, it, 'dx').state === 'empty') M.setAnswer(state, it.key, 'dx', it.type === 'date' ? '2026-11-27' : '1');
  assert.equal(M.submit(state, 'dx').ok, true);
  const w = (key) => M.outputPlan(state).writes.find((x) => M.keyOf(x.sheet, x.cell) === key);
  assert.deepEqual(w('基本情報!D5'), { sheet: '基本情報', cell: 'D5', type: 'text', value: '該当なし' });
  assert.deepEqual(w('基本情報!D9'), { sheet: '基本情報', cell: 'D9', type: 'blank' });
  state.inquiry.naAsText = false;
  assert.deepEqual(w('基本情報!D5'), { sheet: '基本情報', cell: 'D5', type: 'blank' });
});

test('連絡文は共通リンクを含み、催促文は未提出の課だけを挙げる', () => {
  const { state } = fresh();
  applySampleAssignment(state);
  state.inquiry.deadline = '2026-11-27';
  applySampleSubmissions(state, answers, ['shimin', 'shisetsu']);
  const url = 'https://example.invalid/poc-lab/inquiry-workflow/#answer';
  assert.match(M.requestText(state, url), /庁内締切：2026年11月27日[\s\S]*#answer[\s\S]*・市民課：10項目/);
  // 依頼・催促・差戻しのどの文面も、冒頭がデモ専用・送付禁止の見出しで、別端末では共有されないと読み取れる
  const rem = M.reminderText(state, url);
  assert.deepEqual(rem.depts.map((d) => d.id), ['zeimu', 'fukushi', 'kosodate']);
  M.returnItem(state, '取組状況!C6', 'shimin', '確認してください');
  for (const text of [M.requestText(state, url), rem.text, M.returnText(state, 'shimin', url)]) {
    assert.equal(text.split('\n')[0], '【デモ専用・実際の依頼として送付禁止】');
    assert.match(text, /別の端末でリンクを開いても回答内容は共有されません/);
  }
  assert.match(M.returnText(state, 'shimin', url), /問2 コンビニ交付の導入状況 ／ 回答：確認してください/);
  assert.deepEqual(M.reminderText(state, url).depts.map((d) => d.id), ['zeimu', 'fukushi', 'kosodate'], '差戻し中の課は催促しない');
});

test('候補外のセルも、見出しを付けて項目に追加できる。範囲からキーを取り出せる', () => {
  const { layout, state } = fresh();
  M.removeItems(state, ['取組状況!D5']);
  assert.equal(rangeKeys(state, '取組状況', 'C5:D6').length, 3);
  const s = layout.byName['取組状況'];
  M.addItem(state, { ...describeCell(layout, '取組状況', 'D5', (r) => !!state.items[M.keyOf(s.name, r)]), reasons: ['manual'] });
  assert.equal(state.items['取組状況!D5'].label, '問1 オンライン申請に対応している手続の数 ／ 補足・自由記述');
});

test('複数課項目の確定値は、確定後に回答が変わる・提出が取り消されると使わない（再確定が必要）', () => {
  const { state } = fresh();
  applySampleAssignment(state);
  const key = '取組状況!C16';
  const item = state.items[key];
  // 未提出の課があるうちは確定できない
  applySampleSubmissions(state, answers, ['shimin']);
  assert.equal(M.setFinal(state, key, '5').ok, false);
  applySampleSubmissions(state, answers, ['dx', 'zeimu', 'fukushi', 'kosodate', 'shisetsu']);
  assert.equal(M.setFinal(state, key, '5', 'sum').ok, true);
  assert.equal(M.finalStatus(state, item), 'ok');
  assert.ok(M.outputPlan(state).writes.some((w) => w.cell === 'C16' && w.value === 5));

  // 市民課が提出を取り消す → 未提出の課があるので書き出さない
  M.withdraw(state, 'shimin');
  assert.equal(M.finalStatus(state, item), 'waiting');
  // 回答を 3→4 に直して再提出 → 確定値5は古いので書き出さない
  M.setAnswer(state, key, 'shimin', '4');
  assert.equal(M.submit(state, 'shimin').ok, true);
  assert.equal(M.finalStatus(state, item), 'stale');
  let plan = M.outputPlan(state);
  assert.equal(plan.writes.some((w) => w.cell === 'C16'), false);
  assert.match(plan.pending.find((p) => p.item.key === key).why, /再確認・再確定/);

  // 差戻し中も同じ（確定値は使わない）
  M.setFinal(state, key, '6');
  assert.equal(M.finalStatus(state, item), 'ok');
  M.returnItem(state, key, 'zeimu', '確認してください');
  assert.equal(M.finalStatus(state, item), 'waiting');
  assert.equal(M.mergeSuggestion(state, item), null);
  M.replyReturn(state, state.returns.at(-1).id, '2で正しい');
  M.submit(state, 'zeimu');
  assert.equal(M.finalStatus(state, item), 'ok', '回答が同じまま再提出されたら、確定値はそのまま使える');
  plan = M.outputPlan(state);
  assert.ok(plan.writes.some((w) => w.cell === 'C16' && w.value === 6));
});

test('差戻し中は課の前回提出値を使い、再提出失敗や再読み込みで変わらない', () => {
  const { state } = fresh();
  applySampleAssignment(state);
  const dept = 'shisetsu';
  const keys = ['施設別実績!C5', '施設別実績!D5'];
  const values = (st) => M.outputPlan(st).writes.filter((w) => keys.includes(M.keyOf(w.sheet, w.cell))).map((w) => w.value);
  applySampleAnswers(state, answers, [dept]);
  for (const key of keys) M.setAnswer(state, key, dept, '10');
  assert.deepEqual(values(state), [], '初回提出前');
  assert.equal(M.submit(state, dept, 1000).ok, true);
  assert.deepEqual(values(state), [10, 10]);
  M.returnItem(state, keys[0], dept, '内訳を確認してください');
  M.setAnswer(state, keys[0], dept, '11');
  M.setAnswer(state, keys[1], dept, '未確認');
  assert.equal(M.submit(state, dept, 2000).ok, false);
  assert.equal(state.submitted[dept], 1000);
  assert.deepEqual(values(state), [10, 10]);
  assert.equal(M.coordinatorEdit(state, keys[1], dept, '99').ok, false);
  M.setAnswer(state, keys[1], dept, '12');
  const restored = JSON.parse(JSON.stringify(state));
  assert.deepEqual(values(restored), [10, 10]);
  assert.deepEqual(M.outputPlan(restored).cautions.filter((c) => keys.includes(c.item.key)).map((c) => c.why.includes('編集中の値と異なります')), [true, true]);
  assert.equal(M.submit(restored, dept, 3000).ok, true);
  assert.deepEqual(values(restored), [11, 12]);
  assert.equal(M.withdraw(restored, dept), true);
  assert.deepEqual(values(restored), []);
  assert.equal(M.coordinatorEdit(restored, keys[0], dept, '99').ok, false);
});

test('とりまとめ課の軽微修正は1項目の採用値だけを更新し、提出値と修正履歴を残す', () => {
  const { state } = fresh();
  applySampleAssignment(state);
  applySampleSubmissions(state, answers, ['shimin', 'zeimu']);
  const key = '取組状況!C5';
  const multi = state.items['取組状況!C16'];
  M.setFinal(state, multi.key, '5');
  // 提出値と異なる下書きは、確定値・まとめ方の候補に使わない（再提出待ちになり、確定値は保留）
  M.setAnswer(state, multi.key, 'shimin', '100');
  assert.equal(M.deptStatus(state, 'shimin'), 'modified');
  assert.equal(M.submittedAnswerOf(state, multi.key, 'shimin').raw, '3');
  assert.equal(M.outputPlan(state).writes.some((w) => w.cell === 'C16' && w.value === 100), false);
  M.setAnswer(state, multi.key, 'shimin', '3');
  assert.equal(M.mergeSuggestion(state, multi).raw, '5');
  assert.equal(M.finalStatus(state, multi), 'ok');
  assert.equal(M.coordinatorEdit(state, key, 'shimin', '13', 2000).ok, true);
  assert.equal(state.submittedAnswers.shimin[key].answer.raw, '12');
  assert.equal(M.answerOf(state, key, 'shimin').raw, '13');
  assert.equal(M.outputPlan(state).writes.find((w) => w.cell === 'C5' && w.sheet === '取組状況').value, 13);
  assert.deepEqual(state.edits.at(-1), { key, dept: 'shimin', before: '12', after: '13', at: 2000 });
  assert.equal(M.submittedAnswerOf(state, multi.key, 'shimin').raw, '3');
  assert.equal(M.coordinatorEdit(state, multi.key, 'shimin', '4').ok, true);
  assert.equal(M.finalStatus(state, multi), 'stale');
  assert.equal(M.setFinal(state, multi.key, '6').ok, true);
  assert.equal(M.finalStatus(state, multi), 'ok');
  M.returnItem(state, '取組状況!C6', 'shimin', '確認してください');
  M.setAnswer(state, key, 'shimin', '15');
  assert.equal(M.outputPlan(state).rows.find((row) => row.item.key === key).shown, '13');
  assert.match(M.outputPlan(state).cautions.find((c) => c.item.key === key).why, /とりまとめ課の修正値を使用/);
});

test('旧保存データは回答と差戻しを保ち、再提出から出力できる', () => {
  const { state } = fresh();
  applySampleAssignment(state);
  applySampleSubmissions(state, answers, ['shimin', 'zeimu']);
  const key = '取組状況!C5';
  const record = M.returnItem(state, key, 'shimin', '件数を確認してください');
  M.setAnswer(state, key, 'shimin', '15');
  delete state.submittedAnswers;
  assert.deepEqual([M.deptStatus(state, 'shimin'), M.deptStatus(state, 'zeimu')], ['returned', 'resubmit']);
  const plan = M.outputPlan(state);
  assert.equal(plan.writes.length, 0);
  assert.match(plan.pending.find((p) => p.item.key === key).why, /再提出が必要/);
  assert.match(plan.pending.find((p) => p.item.key === '取組状況!C16').why, /再提出が必要/);
  assert.equal(M.answerOf(state, key, 'shimin').raw, '15');
  assert.equal(M.coordinatorEdit(state, key, 'shimin', '99').ok, false);
  assert.equal(M.submit(state, 'shimin').ok, true);
  assert.equal(record.resolved, true);
  assert.equal(M.submittedAnswerOf(state, key, 'shimin').raw, '15');
  assert.equal(M.deptStatus(state, 'zeimu'), 'resubmit');
  assert.equal(M.submit(state, 'zeimu').ok, true);
  assert.equal(M.deptStatus(state, 'zeimu'), 'submitted');
});

test('担当変更・入力対象除外・原票再登録で不要な提出値を取り除く', () => {
  const { state, layout } = fresh();
  applySampleAssignment(state);
  applySampleSubmissions(state, answers, ['shimin', 'zeimu', 'shisetsu']);
  const key = '取組状況!C5';
  const planForKey = () => M.outputPlan(state).pending.find((p) => p.item.key === key);
  M.assign(state, [key], ['zeimu']);
  assert.equal(M.submittedAnswerOf(state, key, 'shimin'), undefined);
  assert.match(planForKey().why, /追加回答待ち/);
  M.assign(state, [key], ['shimin']);
  assert.match(planForKey().why, /追加回答待ち/);
  assert.equal(M.submit(state, 'shimin').ok, true);
  M.removeItems(state, [key]);
  assert.equal(M.submittedAnswerOf(state, key, 'shimin'), undefined);
  M.removeItemsOutsideSheets(state, ['基本情報', '取組状況']);
  assert.equal(M.submittedAnswerOf(state, '施設別実績!C5', 'shisetsu'), undefined);
  M.registerSource(state, { title: '次の照会', sourceName: 'genpyo.xlsx', sourceB64: '', descriptions: describeCandidates(layout) });
  assert.deepEqual(state.submittedAnswers, {});
});

// ---- 受付開始後の担当変更（#30） ------------------------------------------------
function opened() {
  const ctx = fresh();
  applySampleAssignment(ctx.state);
  ctx.state.inquiry.opened = true;
  return ctx;
}
const writeOf = (state, key) => M.outputPlan(state).writes.find((w) => M.keyOf(w.sheet, w.cell) === key);
const pendingOf = (state, key) => M.outputPlan(state).pending.find((p) => p.item.key === key);

test('提出済みの課に必須項目を追加すると追加回答待ちになり、取消しなしで回答・再提出できる', () => {
  const { state } = opened();
  applySampleSubmissions(state, answers, ['dx', 'shimin'], 1000);
  const added = '基本情報!D4';
  assert.deepEqual([M.progress(state, 'shimin').done, M.progress(state, 'shimin').required], [6, 6]);
  const dxBefore = M.deptStatus(state, 'dx');
  M.assign(state, [added], ['shimin'], 2000);

  // 進捗は「追加回答待ち・必須6/7」。既存の回答・前回提出値・最終提出日時は残る
  assert.equal(M.deptStatus(state, 'shimin'), 'additional');
  assert.equal(M.statusLabel(state, 'shimin'), '追加回答待ち');
  assert.deepEqual([M.progress(state, 'shimin').done, M.progress(state, 'shimin').required], [6, 7]);
  assert.deepEqual(M.additionalItems(state, 'shimin').map((it) => it.key), [added]);
  assert.equal(state.submitted.shimin, 1000);
  assert.equal(M.submittedAnswerOf(state, '取組状況!C5', 'shimin').raw, '12');
  assert.equal(M.deptStatus(state, 'dx'), dxBefore, '担当が減っただけの課は状態が変わらない');

  // 変更の記録：影響した課・項目・再提出が必要な課が分かる
  const rec = state.changes.at(-1);
  const byDept = Object.fromEntries(rec.depts.map((d) => [d.dept, d]));
  assert.deepEqual(Object.keys(byDept).sort(), ['dx', 'shimin']);
  assert.deepEqual(byDept.shimin.added.map((r) => [r.sheet, r.cell]), [['基本情報', 'D4']]);
  assert.deepEqual([byDept.shimin.before, byDept.shimin.after, byDept.shimin.resubmit], ['提出済み', '追加回答待ち', true]);
  assert.deepEqual([byDept.dx.removed.map((r) => r.cell), byDept.dx.resubmit, byDept.dx.after], [['D4'], false, '提出済み']);

  // 確認用Excel：既存項目は前回提出値（注意付き）、追加項目は再提出まで書かない。直接修正もできない
  assert.equal(writeOf(state, '取組状況!C5').value, 12);
  assert.match(M.outputPlan(state).cautions.find((c) => c.item.key === '取組状況!C5').why, /再提出待ち（追加回答待ち）：前回提出値を使用/);
  assert.match(pendingOf(state, added).why, /追加回答待ち/);
  assert.equal(M.coordinatorEdit(state, '取組状況!C5', 'shimin', '99').ok, false);
  M.setAnswer(state, added, 'shimin', '999999');
  M.setAnswer(state, '取組状況!C5', 'shimin', '13');
  const reloaded = JSON.parse(JSON.stringify(state));
  for (const st of [state, reloaded]) {
    assert.equal(M.deptStatus(st, 'shimin'), 'additional');
    assert.equal(writeOf(st, added), undefined, '追加項目の下書きは出力しない');
    assert.equal(writeOf(st, '取組状況!C5').value, 12, '既存項目の修正も再提出までは下書き');
    assert.match(M.outputPlan(st).cautions.find((c) => c.item.key === '取組状況!C5').why, /編集中の値と異なります/);
  }

  // 未入力が残る間は再提出できない。再提出すると7/7の提出済みに戻る
  M.setAnswer(reloaded, added, 'shimin', '');
  assert.equal(M.submit(reloaded, 'shimin', 3000).ok, false);
  M.setAnswer(reloaded, added, 'shimin', '012345');
  assert.equal(M.submit(reloaded, 'shimin', 3000).ok, true);
  assert.equal(M.deptStatus(reloaded, 'shimin'), 'submitted');
  assert.deepEqual([M.progress(reloaded, 'shimin').done, M.progress(reloaded, 'shimin').required], [7, 7]);
  assert.equal(writeOf(reloaded, added).value, '012345');
  assert.equal(writeOf(reloaded, '取組状況!C5').value, 13);
});

test('同一内容の再割当て・影響のない課は状態が変わらず、担当が減っただけなら追加回答を求めない', () => {
  const { state } = opened();
  applySampleSubmissions(state, answers, ['shimin', 'zeimu'], 1000);
  const statuses = () => M.DEPTS.map((d) => M.deptStatus(state, d.id));
  const before = statuses();
  const changes = state.changes.length;
  M.assign(state, ['取組状況!C5', '取組状況!C6'], ['shimin']);
  M.assign(state, ['取組状況!C16'], ['zeimu', 'shimin']);
  assert.deepEqual(statuses(), before);
  assert.equal(state.changes.length, changes, '変化がなければ記録しない');

  // 市民課から外すだけ（担当未確認へ）。市民課は提出済みのまま、残りの提出値をそのまま使う
  M.assign(state, ['取組状況!C7'], []);
  assert.equal(M.deptStatus(state, 'shimin'), 'submitted');
  assert.equal(writeOf(state, '取組状況!C5').value, 12);
  assert.equal(state.changes.at(-1).depts.find((d) => d.dept === 'shimin').resubmit, false);
  // 必須→任意も追加回答を求めない
  M.setOptional(state, ['取組状況!C6'], true);
  assert.equal(M.deptStatus(state, 'shimin'), 'submitted');
});

test('別課への移管・再割当てで旧担当課の回答や以前の提出値を流用しない', () => {
  const { state } = opened();
  applySampleSubmissions(state, answers, ['shimin', 'zeimu'], 1000);
  const key = '取組状況!C5';
  M.assign(state, [key], ['zeimu']);
  assert.deepEqual([M.deptStatus(state, 'shimin'), M.deptStatus(state, 'zeimu')], ['submitted', 'additional']);
  assert.equal(M.answerOf(state, key, 'zeimu'), null, '市民課の回答を税務課の回答にしない');
  assert.equal(writeOf(state, key), undefined);
  assert.match(pendingOf(state, key).why, /追加回答待ち：税務課/);
  // 市民課に戻しても、以前の提出値は復活しない
  M.assign(state, [key], ['shimin']);
  assert.deepEqual([M.deptStatus(state, 'shimin'), M.deptStatus(state, 'zeimu')], ['additional', 'submitted']);
  assert.equal(M.submittedAnswerOf(state, key, 'shimin'), undefined);
  assert.equal(writeOf(state, key), undefined);
  assert.equal(M.submit(state, 'shimin').ok, true);
  assert.equal(writeOf(state, key).value, 12);
});

test('複数課項目の担当課構成が変わったら、全担当課の有効な提出値と確定し直しがそろうまで書き出さない', () => {
  const { state } = opened();
  applySampleSubmissions(state, answers, ['dx', 'shimin', 'zeimu', 'fukushi', 'kosodate', 'shisetsu'], 1000);
  const key = '取組状況!C16';
  const item = state.items[key];
  M.setFinal(state, key, '5');
  assert.equal(M.finalStatus(state, item), 'ok');
  M.assign(state, [key], ['shimin', 'zeimu', 'fukushi']);
  assert.equal(M.deptStatus(state, 'fukushi'), 'additional');
  assert.equal(M.finalStatus(state, item), 'waiting');
  assert.equal(writeOf(state, key), undefined);
  M.setAnswer(state, key, 'fukushi', '1');
  assert.equal(M.submit(state, 'fukushi').ok, true);
  assert.equal(M.finalStatus(state, item), 'stale', '担当課の構成が変わった確定値は、そのまま使わない');
  assert.equal(writeOf(state, key), undefined);
  // 元の2課に戻しても、古い確定値は無条件には使わない
  M.assign(state, [key], ['shimin', 'zeimu']);
  assert.equal(M.finalStatus(state, item), 'stale');
  assert.equal(M.setFinal(state, key, '5').ok, true);
  assert.equal(writeOf(state, key).value, 5);
  // 単独担当にしたら、その課の提出値を使う（確定値ではない）。外れた税務課の提出値は消える
  M.assign(state, [key], ['shimin']);
  assert.equal(writeOf(state, key).value, 3);
  assert.equal(M.submittedAnswerOf(state, key, 'zeimu'), undefined);
});

test('任意から必須への変更・任意項目の追加は回答が必要な状態に戻し、出力は原票を維持する', () => {
  const { state } = opened();
  applySampleSubmissions(state, answers, ['shimin'], 1000);
  const optionalKey = '取組状況!D7';
  assert.equal(M.parsed(state, state.items[optionalKey], 'shimin').state, 'empty');
  M.setOptional(state, [optionalKey], false);
  assert.equal(M.deptStatus(state, 'shimin'), 'additional');
  assert.deepEqual(M.additionalItems(state, 'shimin').map((it) => it.key), [optionalKey]);
  assert.deepEqual(state.changes.at(-1).depts[0].required.map((r) => r.cell), ['D7']);
  assert.match(pendingOf(state, optionalKey).why, /前回の提出が空欄/);
  assert.equal(M.submit(state, 'shimin').ok, false);
  M.setAnswer(state, optionalKey, 'shimin', '補足です');
  assert.equal(M.submit(state, 'shimin').ok, true);
  assert.equal(M.deptStatus(state, 'shimin'), 'submitted');

  // 追加した項目が任意でも、回答者による確認・再提出が必要。空欄のまま再提出できる
  M.assign(state, ['取組状況!D9'], ['shimin']);
  assert.equal(M.deptStatus(state, 'shimin'), 'additional');
  assert.equal(M.submit(state, 'shimin').ok, true);
  assert.equal(M.deptStatus(state, 'shimin'), 'submitted');
});

test('差戻し中の追加は差戻しを失わず、担当対象外になった差戻しは回答不要として解消し再提出を妨げない', () => {
  const { state } = opened();
  applySampleSubmissions(state, answers, ['shimin', 'zeimu'], 1000);
  const kept = M.returnItem(state, '取組状況!C6', 'shimin', '確認してください', 2000);
  const moved = M.returnItem(state, '取組状況!C7', 'shimin', 'こちらも確認してください', 2000);
  M.assign(state, ['基本情報!D4'], ['shimin'], 3000);
  assert.equal(M.deptStatus(state, 'shimin'), 'returned');
  assert.equal(M.statusLabel(state, 'shimin'), '差戻し・追加回答待ち');
  assert.match(M.outputPlan(state).cautions.find((c) => c.item.key === '取組状況!C5').why, /再提出待ち（差戻し・追加回答待ち）/);
  assert.match(M.returnText(state, 'shimin', 'u'), /提出後に追加された項目 1件[\s\S]*基本情報 D4/);

  // C7 を税務課へ移す → 市民課への C7 の差戻しは回答不要として解消（記録は区別して残る）
  M.assign(state, ['取組状況!C7'], ['zeimu'], 4000);
  assert.deepEqual([moved.resolved, moved.dropped, moved.resolvedAt], [true, 'unassigned', 4000]);
  assert.equal(kept.resolved, false);
  assert.deepEqual(M.openReturns(state, 'shimin').map((r) => r.id), [kept.id]);
  M.setAnswer(state, '基本情報!D4', 'shimin', '012345');
  assert.equal(M.submit(state, 'shimin').ok, false, '未対応の差戻しが残る間は提出できない');
  M.replyReturn(state, kept.id, '正しいです');
  assert.equal(M.submit(state, 'shimin', 5000).ok, true);
  assert.equal(M.deptStatus(state, 'shimin'), 'submitted');
  assert.equal(kept.resolvedAt, 5000);
  assert.equal(moved.resolvedAt, 4000, '回答不要として解消した記録は上書きしない');

  // 入力不要にした項目の差戻しも同じ。旧形式の記録（解消されていない差戻し）でも状態を妨げない
  const removed = M.returnItem(state, '取組状況!C8', 'shimin', '確認', 6000);
  M.removeItems(state, ['取組状況!C8'], 7000);
  assert.deepEqual([removed.resolved, removed.dropped], [true, 'removed']);
  const legacy = M.returnItem(state, '取組状況!C5', 'shimin', '確認', 8000);
  state.items['取組状況!C5'].depts = ['zeimu'];
  assert.equal(legacy.resolved, false);
  assert.equal(M.openReturns(state, 'shimin').length, 0);
  assert.notEqual(M.deptStatus(state, 'shimin'), 'returned');
});

test('旧保存形式（提出日時だけ）の再提出要求は、追加回答待ちより優先して維持する', () => {
  const { state } = opened();
  applySampleSubmissions(state, answers, ['shimin'], 1000);
  delete state.submittedAnswers;
  M.assign(state, ['基本情報!D4'], ['shimin']);
  assert.equal(M.deptStatus(state, 'shimin'), 'resubmit');
  assert.deepEqual(M.additionalItems(state, 'shimin'), []);
  assert.match(pendingOf(state, '取組状況!C5').why, /再提出が必要/);
});

test('催促文は追加回答待ちの課と追加された項目を含む', () => {
  const { state } = opened();
  applySampleSubmissions(state, answers, ['shimin', 'zeimu'], 1000);
  M.assign(state, ['基本情報!D4'], ['shimin']);
  const rem = M.reminderText(state, 'u');
  assert.ok(rem.depts.some((d) => d.id === 'shimin'));
  assert.ok(!rem.depts.some((d) => d.id === 'zeimu'));
  assert.match(rem.text, /・市民課：追加回答待ち（入力済み 6 \/ 7）　追加された項目 1件：基本情報 D4/);
});

test('最後の差戻し・追加の対象を担当から外しても、未提出の修正が残る課は再提出待ちを維持する', () => {
  for (const path of ['差戻し', '追加']) {
    const { state } = opened();
    applySampleSubmissions(state, answers, ['shimin', 'zeimu'], 1000);
    const a = '取組状況!C5';
    const b = path === '差戻し' ? '取組状況!C6' : '基本情報!D4';
    if (path === '差戻し') M.returnItem(state, b, 'shimin', '確認してください');
    else M.assign(state, [b], ['shimin']);
    M.setAnswer(state, a, 'shimin', '11');
    M.assign(state, [b], ['zeimu']);

    assert.equal(M.deptStatus(state, 'shimin'), 'modified', path);
    assert.deepEqual(M.additionalItems(state, 'shimin'), [], '追加項目として案内しない');
    assert.deepEqual(M.unsentEdits(state, 'shimin').map((it) => it.key), [a]);
    assert.equal(state.changes.at(-1).depts.find((d) => d.dept === 'shimin').resubmit, true);
    // 途中出力は前回提出値。下書きは捨てず、提出値にも昇格させない
    assert.equal(M.answerOf(state, a, 'shimin').raw, '11');
    assert.equal(M.submittedAnswerOf(state, a, 'shimin').raw, '12');
    assert.equal(writeOf(state, a).value, 12);
    assert.match(M.outputPlan(state).cautions.find((c) => c.item.key === a).why, /再提出待ち（提出後の修正が未提出）：前回提出値を使用（編集中の値と異なります）/);
    assert.equal(M.coordinatorEdit(state, a, 'shimin', '99').ok, false);
    // 取消しなしで再提出でき、提出値が更新される
    assert.equal(M.submit(state, 'shimin', 3000).ok, true);
    assert.equal(M.deptStatus(state, 'shimin'), 'submitted');
    assert.equal(writeOf(state, a).value, 11);
  }

  // 担当が減っただけで、残る項目の下書きが提出値と同じなら提出済みのまま
  const { state } = opened();
  applySampleSubmissions(state, answers, ['shimin', 'zeimu'], 1000);
  M.returnItem(state, '取組状況!C6', 'shimin', '確認してください');
  M.assign(state, ['取組状況!C6'], ['zeimu']);
  assert.equal(M.deptStatus(state, 'shimin'), 'submitted');
});

// ---- 複数課項目の合計候補（#32） ------------------------------------------------
test('割合の複数課項目は合計の候補を出さず、各課の値を確認して手入力で確定し出力できる', () => {
  const { state } = fresh();
  applySampleAssignment(state);
  const key = '取組状況!C12';
  const item = state.items[key];
  assert.equal(item.type, 'percent');
  M.assign(state, [key], ['fukushi', 'kosodate']);
  applySampleAnswers(state, answers, ['fukushi', 'kosodate']);
  M.setAnswer(state, key, 'fukushi', '80');
  M.setAnswer(state, key, 'kosodate', '60');
  M.submit(state, 'fukushi');
  M.submit(state, 'kosodate');
  assert.equal(M.mergeSuggestion(state, item), null, '80%＋60%＝140% の候補を出さない');
  assert.equal(M.setSummable(state, key, true).ok, false, '割合には単純合計の設定をできない');
  assert.equal(M.canSum(item), false);
  // 合計の確定方法を指定されても、候補がない以上は手入力として記録する
  assert.equal(M.setFinal(state, key, '70', 'sum').ok, true);
  assert.equal(state.finals[key].by, 'manual');
  assert.equal(M.finalStatus(state, item), 'ok');
  assert.equal(writeOf(state, key).value, 0.7);
});

test('数値の複数課項目は、単純合計できると設定したときだけ合計の候補を出し、設定は保存・復元される', () => {
  const { state } = fresh();
  for (const a of [{ k: '取組状況!C16', d: ['shimin', 'zeimu'] }]) M.assign(state, [a.k], a.d);
  const key = '取組状況!C16';
  M.setAnswer(state, key, 'shimin', '3');
  M.setAnswer(state, key, 'zeimu', '2');
  for (const d of ['shimin', 'zeimu']) for (const it of M.itemsOf(state, d)) if (it.key !== key) M.setAnswer(state, it.key, d, it.type === 'date' ? '2026-01-01' : it.options?.[0] ?? '1');
  assert.equal(M.submit(state, 'shimin').ok, true);
  assert.equal(M.submit(state, 'zeimu').ok, true);
  assert.equal(M.mergeSuggestion(state, state.items[key]), null, '未確認（初期値）は合計の候補を出さない');
  assert.equal(M.setSummable(state, key, true).ok, true);
  const restored = JSON.parse(JSON.stringify(state));
  const sug = M.mergeSuggestion(restored, restored.items[key]);
  assert.deepEqual([sug.by, sug.raw, sug.label], ['sum', '5', '合計 3＋2']);
  // 候補を採用しただけでは確定しない。採用後に書き換えた値は手入力として記録する
  assert.equal(restored.finals[key], undefined);
  M.setFinal(restored, key, '6', 'sum');
  assert.equal(restored.finals[key].by, 'manual');
  M.setFinal(restored, key, '5', 'sum');
  assert.equal(restored.finals[key].by, 'sum');
  assert.equal(writeOf(restored, key).value, 5);
});

test('例の割当ては問12を合計できる項目にする。該当なしの課は合計に含めないことを示す', () => {
  const { state } = opened();
  assert.equal(M.canSum(state.items['取組状況!C16']), true);
  assert.equal(M.canSum(state.items['取組状況!C17']), false);
  applySampleSubmissions(state, answers, ['dx', 'shimin', 'zeimu', 'fukushi', 'kosodate', 'shisetsu']);
  const key = '取組状況!C16';
  M.assign(state, [key], ['shimin', 'zeimu', 'fukushi']);
  M.setNA(state, key, 'fukushi', true);
  M.submit(state, 'fukushi');
  const sug = M.mergeSuggestion(state, state.items[key]);
  assert.deepEqual([sug.raw, sug.depts, sug.note], ['5', ['shimin', 'zeimu'], '福祉課（該当なし）は含めていません']);
  assert.match(M.mergeSuggestion(state, state.items['取組状況!C17']).raw, /^【市民課】/);
});

test('合計の設定がない・取り消した項目の合計確定値は再確認が必要で、再確定するまで出力しない', () => {
  const { state } = opened();
  applySampleSubmissions(state, answers, ['dx', 'shimin', 'zeimu', 'fukushi', 'kosodate', 'shisetsu']);
  const sumKey = '取組状況!C16';
  const textKey = '取組状況!C17';
  const sum = state.items[sumKey];
  M.setFinal(state, sumKey, '5', 'sum');
  M.setFinal(state, textKey, M.mergeSuggestion(state, state.items[textKey]).raw, 'concat');
  assert.deepEqual([M.finalStatus(state, sum), writeOf(state, sumKey).value], ['ok', 5]);

  // 旧保存形式（加算可否の設定がない）で合計確定していた値：値は残すが出力しない
  const legacy = JSON.parse(JSON.stringify(state));
  delete legacy.items[sumKey].summable;
  assert.equal(M.finalStatus(legacy, legacy.items[sumKey]), 'recheck');
  assert.equal(legacy.finals[sumKey].raw, '5');
  assert.equal(writeOf(legacy, sumKey), undefined);
  assert.match(pendingOf(legacy, sumKey).why, /単純合計できる項目として設定されていない/);
  assert.equal(M.finalStatus(legacy, legacy.items[textKey]), 'ok', '文章の連結確定は失わない');
  // 合計できると設定し直しても、確定し直すまでは使わない
  M.setSummable(legacy, sumKey, true);
  assert.equal(M.finalStatus(legacy, legacy.items[sumKey]), 'recheck');
  M.setFinal(legacy, sumKey, '5', 'sum');
  assert.deepEqual([M.finalStatus(legacy, legacy.items[sumKey]), writeOf(legacy, sumKey).value], ['ok', 5]);

  // 設定を取り消した場合も同じ。手動確定値は一律に取り消さない
  M.setSummable(state, sumKey, false);
  assert.equal(M.finalStatus(state, sum), 'recheck');
  assert.equal(M.mergeSuggestion(state, sum), null);
  M.setFinal(state, sumKey, '5');
  assert.deepEqual([state.finals[sumKey].by, M.finalStatus(state, sum), writeOf(state, sumKey).value], ['manual', 'ok', 5]);
  M.setSummable(state, sumKey, true);
  assert.equal(M.finalStatus(state, sum), 'ok', '手入力の確定値は設定の変更で失効しない');

  // 提出値がそろうまで確定しない・差戻し中は保留、のルールは維持
  M.returnItem(state, sumKey, 'zeimu', '確認してください');
  assert.equal(M.finalStatus(state, sum), 'waiting');
  assert.equal(M.mergeSuggestion(state, sum), null);
});

// ---- 担当未確認と自課担当（#34） ------------------------------------------------
test('新規の入力候補は担当未確認。自課担当は明示的に割り当て、未確認が残る間は受付を始めない', () => {
  const { state } = fresh();
  const all = Object.keys(state.items);
  assert.ok(M.itemList(state).every((it) => M.ownerKind(it) === 'unconfirmed'));
  assert.equal(M.openInquiry(state).ok, false);
  assert.match(M.openBlockers(state)[0], /担当未確認の項目が 62 件/);
  assert.equal(state.inquiry.opened, false);

  M.assign(state, ['基本情報!D4', '基本情報!D5'], ['dx']);
  assert.equal(M.ownerKind(state.items['基本情報!D4']), 'self');
  assert.deepEqual(M.itemsOf(state, 'dx').map((it) => it.key), ['基本情報!D4', '基本情報!D5']);
  M.assign(state, ['基本情報!D5'], []);
  assert.equal(M.ownerKind(state.items['基本情報!D5']), 'unconfirmed', '自課担当と担当未確認への戻しは別の操作');
  M.assign(state, ['取組状況!C16'], ['shimin', 'dx']);
  assert.equal(M.ownerKind(state.items['取組状況!C16']), 'multi');
  assert.ok(M.itemsOf(state, 'dx').some((it) => it.key === '取組状況!C16'), '自課を含む複数課項目は自課の担当にも数える');

  // 手動で追加した入力セルも担当未確認。任意項目も担当を決める（不要なら入力不要）
  applySampleAssignment(state);
  assert.equal(M.openBlockers(state).length, 0);
  M.setOptional(state, ['取組状況!D5'], true);
  M.assign(state, ['取組状況!D5'], []);
  assert.equal(M.openInquiry(state).ok, false, '任意項目でも担当未確認なら受付できない');
  M.removeItems(state, ['取組状況!D5']);
  M.addItem(state, { sheet: '取組状況', cell: 'E5', col: 5, row: 5, label: '追加', type: 'text' });
  assert.equal(M.ownerKind(state.items['取組状況!E5']), 'unconfirmed');
  assert.equal(M.openInquiry(state).ok, false);
  M.assign(state, ['取組状況!E5'], ['dx']);
  assert.equal(M.openInquiry(state).ok, true);
  assert.equal(state.inquiry.opened, true);
  assert.ok(all.length > 0);
});

test('受付開始後に担当未確認へ戻した項目は、回答・提出・集約・確認用Excelの対象にならず、再割当ては担当追加になる', () => {
  const { state } = opened();
  applySampleSubmissions(state, answers, ['dx', 'shimin', 'zeimu', 'fukushi', 'kosodate', 'shisetsu'], 1000);
  M.setFinal(state, '取組状況!C16', '5', 'sum');
  const single = '取組状況!C5';
  const multi = '取組状況!C16';
  M.assign(state, [single, multi], [], 2000);

  // どの課の担当にもならない。提出済みの課は、担当が減っただけなので提出済みのまま
  for (const d of M.DEPTS) assert.ok(!M.itemsOf(state, d.id).some((it) => [single, multi].includes(it.key)));
  assert.deepEqual([M.deptStatus(state, 'shimin'), M.deptStatus(state, 'zeimu')], ['submitted', 'submitted']);
  assert.deepEqual(state.changes.at(-1).unconfirmed.map((r) => r.cell), ['C5', 'C16']);
  // 集約でも「担当なし＝全課提出済み」としない。Excelには書かず、理由を示す
  assert.equal(M.allOwnersSubmitted(state, state.items[multi]), false);
  assert.equal(M.mergeSuggestion(state, state.items[multi]), null);
  assert.equal(M.setFinal(state, multi, '5').ok, false);
  for (const key of [single, multi]) {
    assert.equal(writeOf(state, key), undefined);
    assert.match(pendingOf(state, key).why, /^担当未確認/);
  }
  assert.ok(!M.reminderText(state, 'u').text.includes('取組状況 C5'));

  // 再び割り当てると担当の追加（#30）：以前の提出値は復活せず、追加回答待ち
  M.assign(state, [single], ['shimin'], 3000);
  assert.equal(M.deptStatus(state, 'shimin'), 'additional');
  assert.equal(M.submittedAnswerOf(state, single, 'shimin'), undefined);
  assert.equal(writeOf(state, single), undefined);
  M.assign(state, [multi], ['shimin', 'zeimu'], 3000);
  assert.notEqual(M.finalStatus(state, state.items[multi]), 'ok', '担当課の構成が変わった確定値はそのまま使わない');
});

test('旧形式の保存データ：受付開始済みは空の担当を自課担当に移行して回答・提出値を保ち、受付前は担当未確認のまま', () => {
  // 旧形式で受付開始済み：空の担当（＝自課）に回答・提出値・差戻しがある
  const { state } = opened();
  applySampleSubmissions(state, answers, ['dx', 'shimin'], 1000);
  const dxKeys = M.itemsOf(state, 'dx').map((it) => it.key);
  const ret = M.returnItem(state, '基本情報!D5', 'dx', '確認してください', 1500);
  const legacy = JSON.parse(JSON.stringify(state));
  delete legacy.ownerModel;
  delete legacy.ownerMigration;
  for (const k of dxKeys) legacy.items[k].depts = [];
  const before = { writes: M.outputPlan(state).writes, dx: M.submittedAnswerOf(state, '基本情報!D4', 'dx') };

  const moved = M.migrateOwners(legacy);
  assert.deepEqual(moved.sort(), [...dxKeys].sort());
  assert.deepEqual(legacy.ownerMigration.keys.sort(), [...dxKeys].sort());
  assert.ok(dxKeys.every((k) => M.ownerKind(legacy.items[k]) === 'self'));
  assert.equal(M.deptStatus(legacy, 'dx'), 'returned');
  assert.equal(legacy.returns.find((r) => r.id === ret.id).resolved, false, '差戻しを失わない');
  assert.deepEqual(M.submittedAnswerOf(legacy, '基本情報!D4', 'dx'), before.dx);
  assert.deepEqual(M.outputPlan(legacy).writes, before.writes);
  assert.equal(M.itemsOf(legacy, 'shimin').length, 10, '他課への明示的な割当ては維持');
  // 移行は1回だけ。新しい形式で担当未確認に戻した項目は、再読み込みで自課担当に変わらない
  M.assign(legacy, ['基本情報!D9'], []);
  const reloaded = JSON.parse(JSON.stringify(legacy));
  assert.deepEqual(M.migrateOwners(reloaded), []);
  assert.equal(M.ownerKind(reloaded.items['基本情報!D9']), 'unconfirmed');

  // 旧形式で受付前：空の担当は担当未確認として扱う
  const { state: draft } = fresh();
  applySampleAssignment(draft);
  for (const k of dxKeys) draft.items[k].depts = [];
  delete draft.ownerModel;
  assert.deepEqual(M.migrateOwners(draft), []);
  assert.equal(draft.ownerModel, M.OWNER_MODEL);
  assert.equal(M.unconfirmedItems(draft).length, 6);
  assert.equal(M.openInquiry(draft).ok, false);
});

// ---- 複数課項目の内訳から課ごとに差し戻す（#36） ---------------------------------
test('複数課項目は課ごとに差し戻せ、他の担当課の提出状態・提出値は変わらない。再提出後は確定し直すまで出力しない', () => {
  const { state } = opened();
  applySampleSubmissions(state, answers, ['dx', 'shimin', 'zeimu', 'fukushi', 'kosodate', 'shisetsu'], 1000);
  const key = '取組状況!C16';
  const item = state.items[key];
  M.setFinal(state, key, '5', 'sum');
  assert.equal(writeOf(state, key).value, 5);
  const zeimuAt = state.submitted.zeimu;

  // 市民課だけを差し戻す
  const rec = M.returnItem(state, key, 'shimin', '件数を確認してください', 2000);
  assert.ok(rec);
  assert.deepEqual([M.deptStatus(state, 'shimin'), M.deptStatus(state, 'zeimu')], ['returned', 'submitted']);
  assert.equal(state.submitted.zeimu, zeimuAt);
  assert.equal(M.submittedAnswerOf(state, key, 'zeimu').raw, '2');
  // 同じ課・項目の重複差戻しはしない。別の課への差戻しは妨げない
  assert.match(M.returnBlocker(state, key, 'shimin'), /すでに差戻し中/);
  assert.equal(M.returnItem(state, key, 'shimin', 'もう一度'), null);
  assert.equal(M.returnBlocker(state, key, 'zeimu'), '');

  // 修正途中の値は提出値にしない。確定値5は保留し、待っている課が分かる。単独担当項目は前回提出値のまま
  M.setAnswer(state, key, 'shimin', '4');
  M.setAnswer(state, '取組状況!C5', 'shimin', '99');
  assert.equal(M.submittedAnswerOf(state, key, 'shimin').raw, '3');
  assert.equal(M.finalStatus(state, item), 'waiting');
  assert.equal(writeOf(state, key), undefined);
  assert.equal(state.finals[key].raw, '5', '以前の確定値は残す');
  assert.match(pendingOf(state, key).why, /待っている課：市民課（この項目を差戻し中）/);
  assert.ok(!/税務課/.test(pendingOf(state, key).why));
  assert.equal(writeOf(state, '取組状況!C5').value, 12);
  assert.equal(M.mergeSuggestion(state, item), null);

  // 市民課の再提出だけで解消。合計候補は6。確定値5は再確定まで出力しない
  assert.equal(M.submit(state, 'shimin', 3000).ok, true);
  assert.deepEqual([rec.resolved, rec.before, rec.after], [true, '3', '4']);
  assert.equal(state.submitted.zeimu, zeimuAt, '税務課の再提出は不要');
  assert.equal(M.mergeSuggestion(state, item).raw, '6');
  assert.equal(M.finalStatus(state, item), 'stale');
  assert.equal(writeOf(state, key), undefined);
  assert.equal(M.setFinal(state, key, '6', 'sum').ok, true);
  assert.equal(writeOf(state, key).value, 6);
});

test('同じ複数課項目を別々の課に差し戻すと、理由・返答・解消は課ごとに独立する', () => {
  const { state } = opened();
  applySampleSubmissions(state, answers, ['dx', 'shimin', 'zeimu', 'fukushi', 'kosodate', 'shisetsu'], 1000);
  const key = '取組状況!C17';
  const item = state.items[key];
  M.setFinal(state, key, M.mergeSuggestion(state, item).raw, 'concat');
  const a = M.returnItem(state, key, 'shimin', '具体例を加えてください', 2000);
  const b = M.returnItem(state, key, 'zeimu', '数値の根拠を', 2000);
  assert.ok(a && b && a.id !== b.id);
  assert.deepEqual(M.waitingOwners(state, item).map((w) => w.dept), ['shimin', 'zeimu']);
  // 税務課は直さずに返答して再提出 → 税務課の差戻しだけ解消。市民課は差戻し中のまま
  M.replyReturn(state, b.id, 'この内容で正しいです');
  assert.equal(M.submit(state, 'zeimu', 3000).ok, true);
  assert.deepEqual([a.resolved, b.resolved, b.before === b.after], [false, true, true]);
  assert.equal(M.deptStatus(state, 'shimin'), 'returned');
  assert.equal(M.finalStatus(state, item), 'waiting');
  // 市民課も値を変えずに返答して再提出 → 既存の判定どおり確定値をそのまま使える（新たな強制再確定はしない）
  M.replyReturn(state, a.id, '確認済み');
  assert.equal(M.submit(state, 'shimin', 4000).ok, true);
  assert.equal(M.finalStatus(state, item), 'ok');
  assert.ok(writeOf(state, key));
  assert.deepEqual(M.returnsOf(state, key, 'shimin').map((r) => r.id), [a.id]);
});

test('提出値がない・担当外・担当未確認の課・項目は差し戻せない（任意で空欄の提出値は差し戻せる）', () => {
  const { state } = opened();
  applySampleSubmissions(state, answers, ['shimin'], 1000);
  const key = '取組状況!C16';
  assert.match(M.returnBlocker(state, key, 'zeimu'), /提出値がありません/, '税務課は未提出');
  assert.equal(M.returnItem(state, key, 'zeimu', '確認'), null);
  assert.match(M.returnBlocker(state, key, 'fukushi'), /担当ではありません/);
  assert.equal(M.returnBlocker(state, '取組状況!D7', 'shimin'), '', '任意で提出時に空欄だった項目');
  M.assign(state, ['基本情報!D4'], ['shimin']);
  assert.match(M.returnBlocker(state, '基本情報!D4', 'shimin'), /提出値がありません/, '追加直後');
  M.assign(state, ['取組状況!C5'], []);
  assert.match(M.returnBlocker(state, '取組状況!C5', 'shimin'), /担当未確認/);
  assert.equal(state.returns.length, 0);
});

// ---- Excel範囲貼り付けの反映結果と取り消し（#38） ---------------------------------
const facilityTable = (state) => ({ rows: [5, 6, 7, 8, 9], cols: [3, 4, 5, 6], list: M.itemsOf(state, 'shisetsu').filter((it) => it.sheet === '施設別実績') });
const raw = (state, key) => M.answerOf(state, key, 'shisetsu');
const FAC = (cell) => `施設別実績!${cell}`;

test('範囲貼り付け：右下に2×2を貼ると1セルだけ反映し、表外の3セルは飛ばして後ろの欄へずらさない。取り消しで元に戻る', () => {
  const { state } = opened();
  M.setAnswer(state, FAC('F9'), 'shisetsu', '41000');
  const before = JSON.stringify(state.answers);
  const res = M.pasteRange(state, 'shisetsu', facilityTable(state), 4, 3, [['1', '2'], ['3', '4']]);
  assert.deepEqual([res.total, res.applied, res.skipped, res.errors], [4, 1, { outside: 3, noField: 0, locked: 0, returned: 0 }, []]);
  assert.equal(raw(state, FAC('F9')).raw, '1');
  assert.equal(M.answerOf(state, FAC('E9'), 'shisetsu'), null, '飛ばした値を左・上の欄へずらさない');
  assert.equal(M.undoPaste(state, res.undo).ok, true);
  assert.equal(JSON.stringify(state.answers), before, '元の F9 の状態（値・更新時刻）に戻る');
});

test('範囲貼り付け：数値・空欄・該当なし・不正な値が混在しても位置どおりに入り、エラー件数と理由が分かり、取り消しで空欄・該当なしも復元する', () => {
  const { state } = opened();
  M.setAnswer(state, FAC('C5'), 'shisetsu', '1');
  M.setNA(state, FAC('D5'), 'shisetsu', true);
  M.setAnswer(state, FAC('F5'), 'shisetsu', '9');
  M.setAnswer(state, FAC('E6'), 'shisetsu', '8');
  const before = JSON.parse(JSON.stringify(state.answers));
  const res = M.pasteRange(state, 'shisetsu', facilityTable(state), 0, 0, [['１００', '-', '12,O00', ''], ['5', 'x', '', '7']]);
  assert.deepEqual([res.total, res.applied, res.errors.length], [8, 8, 2]);
  assert.deepEqual(res.errors.map((e) => [e.key, e.raw, e.error]), [[FAC('E5'), '12,O00', '数値で入力してください'], [FAC('D6'), 'x', '数値で入力してください']]);
  assert.deepEqual(['C5', 'D5', 'E5', 'F5', 'C6', 'D6', 'E6', 'F6'].map((c) => M.parsed(state, state.items[FAC(c)], 'shisetsu').state),
    ['ok', 'na', 'error', 'empty', 'ok', 'error', 'empty', 'ok']);
  assert.equal(raw(state, FAC('C5')).raw, '１００', '入力された文字は下書きにそのまま残す');
  assert.equal(M.progress(state, 'shisetsu').errors.length, 2, '提出前の検証でもエラーになる');
  assert.equal(M.submit(state, 'shisetsu').ok, false);
  // 取り消し：貼り付け前の値・該当なし・未入力に戻る
  assert.deepEqual(M.undoPaste(state, res.undo), { ok: true, restored: 8 });
  assert.deepEqual(JSON.parse(JSON.stringify(state.answers)), before);
  assert.equal(M.progress(state, 'shisetsu').errors.length, 0);
  // 全範囲の貼り付け（左上から5×4）も従来どおり入る
  const full = M.pasteRange(state, 'shisetsu', facilityTable(state), 0, 0, Array.from({ length: 5 }, (_, r) => Array.from({ length: 4 }, (_, c) => String(r * 10 + c))));
  assert.deepEqual([full.total, full.applied, full.errors.length], [20, 20, 0]);
  assert.equal(raw(state, FAC('F9')).raw, '43');
});

test('範囲貼り付け：入力欄がない位置・差戻し中の欄・提出済みでロック中の課は飛ばして理由を数え、前回提出値は変わらない', () => {
  const { state } = opened();
  applySampleSubmissions(state, answers, ['shisetsu'], 1000);
  const table = () => facilityTable(state);
  // 提出済み（ロック中）：何も反映しない。取り消しの記録も作らない
  const locked = M.pasteRange(state, 'shisetsu', table(), 0, 0, [['1', '2'], ['3', '4']]);
  assert.deepEqual([locked.applied, locked.skipped.locked, locked.undo], [0, 4, null]);

  // 差戻し中：差し戻した欄は飛ばす。差戻し中の課の他の欄には入る（下書き）
  M.returnItem(state, FAC('E7'), 'shisetsu', '確認してください', 2000);
  M.removeItems(state, [FAC('F7')]); // 入力欄のない位置（この準備のあとの提出値・出力を基準にする）
  const submittedBefore = JSON.stringify(state.submittedAnswers.shisetsu);
  const writesBefore = JSON.stringify(M.outputPlan(state).writes);
  const res = M.pasteRange(state, 'shisetsu', table(), 2, 2, [['1', '2', '3', '4']]); // E7（差戻し中）・F7（入力欄なし）・表外2セル
  assert.deepEqual([res.total, res.applied, res.skipped], [4, 0, { outside: 2, noField: 1, locked: 0, returned: 1 }]);
  const res2 = M.pasteRange(state, 'shisetsu', table(), 2, 0, [['10', '20', '30', '40']]);
  assert.deepEqual([res2.applied, res2.skipped.returned, res2.skipped.noField], [2, 1, 1]);
  assert.equal(raw(state, FAC('C7')).raw, '10');
  assert.equal(raw(state, FAC('D7')).raw, '20');
  assert.equal(raw(state, FAC('E7')).raw, String(answers.find((a) => a.sheet === '施設別実績' && a.cell === 'E7').value), '差戻し中の欄は変えない');
  // 提出値・確認用Excelへの採用値は、貼り付けでも取り消しでも変わらない
  const unchanged = () => {
    assert.equal(JSON.stringify(state.submittedAnswers.shisetsu), submittedBefore);
    assert.equal(JSON.stringify(M.outputPlan(state).writes), writesBefore);
  };
  unchanged();
  assert.equal(M.undoPaste(state, res2.undo).ok, true);
  assert.equal(raw(state, FAC('C7')).raw, String(answers.find((a) => a.sheet === '施設別実績' && a.cell === 'C7').value), '取り消しで貼り付け前の下書きに戻る');
  unchanged();
  assert.equal(res.undo, null, '何も反映しなかった貼り付けは取り消しの記録を作らない');
});

test('範囲貼り付けの取り消しは直前の1回だけ。その後の入力・提出・差戻し・担当変更があれば取り消せず、後から入れた値を上書きしない', () => {
  const setup = () => {
    const { state } = opened();
    const res = M.pasteRange(state, 'shisetsu', facilityTable(state), 0, 0, [['1', '2'], ['3', '4']]);
    return { state, res };
  };
  // 貼り付けた欄を後から直した → 取り消せず、直した値は残る
  let { state, res } = setup();
  M.setAnswer(state, FAC('D6'), 'shisetsu', '99');
  assert.equal(M.undoPaste(state, res.undo).ok, false);
  assert.equal(raw(state, FAC('D6')).raw, '99');
  assert.equal(raw(state, FAC('C5')).raw, '1', '何も戻さない');
  // 提出された → 取り消せない
  ({ state, res } = setup());
  applySampleAnswers(state, answers, ['shisetsu']);
  M.pasteRange(state, 'shisetsu', facilityTable(state), 0, 0, [['1']]);
  res = M.pasteRange(state, 'shisetsu', facilityTable(state), 0, 0, [['7']]);
  assert.equal(M.submit(state, 'shisetsu', 1000).ok, true);
  assert.equal(M.undoPaste(state, res.undo).ok, false);
  assert.equal(raw(state, FAC('C5')).raw, '7');
  // 担当変更・別の照会 → 取り消せない
  ({ state, res } = setup());
  M.assign(state, [FAC('C5')], ['zeimu']);
  assert.equal(M.undoPaste(state, res.undo).ok, false);
  ({ state, res } = setup());
  state.inquiry = { ...state.inquiry };
  assert.equal(M.undoPaste(state, res.undo).ok, false);
  // 同じ記録で2回は取り消せない（1回目で値が戻るため）
  ({ state, res } = setup());
  assert.equal(M.undoPaste(state, res.undo).ok, true);
  M.setAnswer(state, FAC('C5'), 'shisetsu', '5');
  assert.equal(M.undoPaste(state, res.undo).ok, false);
  assert.equal(raw(state, FAC('C5')).raw, '5');
});

test('貼り付け自体で「再提出待ち」から「提出済み」に戻っても、直後なら取り消せる。提出値は変わらず、後続の操作では取り消せない', () => {
  const { state } = opened();
  applySampleSubmissions(state, answers, ['shisetsu'], 1000);
  // 1項目を差し戻し、別の項目の下書きを直し、差戻し対象を他課へ移す → 未提出の修正だけが残り「再提出待ち」
  M.returnItem(state, FAC('E7'), 'shisetsu', '確認してください', 2000);
  M.setAnswer(state, FAC('D5'), 'shisetsu', '999');
  M.assign(state, [FAC('E7')], ['zeimu'], 3000);
  assert.equal(M.deptStatus(state, 'shisetsu'), 'modified');
  const submittedAfterSetup = JSON.stringify(state.submittedAnswers.shisetsu);

  // 前回提出時と同じ値（300）を貼り付けると、未提出の修正がなくなり、貼り付け自体で「提出済み」に戻る
  const res = M.pasteRange(state, 'shisetsu', facilityTable(state), 0, 1, [['300']]);
  assert.equal(res.applied, 1);
  assert.equal(M.deptStatus(state, 'shisetsu'), 'submitted');
  assert.deepEqual(M.undoPaste(state, res.undo), { ok: true, restored: 1 });
  assert.equal(raw(state, FAC('D5')).raw, '999');
  assert.equal(M.deptStatus(state, 'shisetsu'), 'modified');
  assert.equal(JSON.stringify(state.submittedAnswers.shisetsu), submittedAfterSetup, '提出値は変わらない');

  // 貼り付け直後に別の操作（入力・提出・取消し）があれば、状態が同じに見えても取り消せない
  for (const act of [
    (st) => M.setAnswer(st, FAC('C5'), 'shisetsu', '1'),
    (st) => { M.submit(st, 'shisetsu', 9000); },
    (st) => { M.withdraw(st, 'shisetsu'); },
  ]) {
    const copy = JSON.parse(JSON.stringify(state));
    copy.inquiry.opened = true;
    const r = M.pasteRange(copy, 'shisetsu', facilityTable(copy), 0, 1, [['300']]);
    assert.equal(M.deptStatus(copy, 'shisetsu'), 'submitted');
    act(copy);
    assert.equal(M.undoPaste(copy, r.undo).ok, false);
  }
});

// ---- 出力前確認から確認・修正先への移動（Issue #40） ----
test('出力前確認の書き込まない項目・注意に、理由の文面によらない移動先（fix）が付く', () => {
  const { state } = fresh();
  applySampleAssignment(state);
  M.assign(state, ['基本情報!D4'], []); // 担当未確認
  const fixOf = (list, key) => M.outputPlan(state)[list].find((x) => x.item.key === key)?.fix;
  assert.deepEqual(fixOf('pending', '基本情報!D4'), { kind: 'unconfirmed' });
  assert.deepEqual(fixOf('pending', '取組状況!C5'), { kind: 'waiting', depts: ['shimin'] }, '未提出の単独担当項目は、その課');
  M.assign(state, ['基本情報!D4'], ['dx']);
  M.openInquiry(state);
  // 問12（複数課）：未提出の課だけを待つ。全課提出後は確定値の確認へ
  applySampleSubmissions(state, answers, ['shimin']);
  assert.deepEqual(fixOf('pending', '取組状況!C16'), { kind: 'waiting', depts: ['zeimu'] });
  applySampleSubmissions(state, answers, ['zeimu']);
  assert.deepEqual(fixOf('pending', '取組状況!C16'), { kind: 'final' });
  // 差戻し中の単独担当項目：前回提出値を使う注意は、その課の進捗と回答の確認へ
  M.returnItem(state, '取組状況!C5', 'shimin', '確認してください');
  assert.deepEqual(fixOf('cautions', '取組状況!C5'), { kind: 'waiting', depts: ['shimin'], answer: true });
  // 複数課項目で市民課だけ差し戻すと、市民課だけを待つ
  M.returnItem(state, '取組状況!C16', 'shimin', '窓口数を確認');
  assert.deepEqual(fixOf('pending', '取組状況!C16'), { kind: 'waiting', depts: ['shimin'] });
});
