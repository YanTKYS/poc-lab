// 庁内照会PoC：割当て→回答→提出→差戻し→修正→集約→確認用Excel（ドラフト）出力を、画面の操作で一通り通す。
import { test as base, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { strToU8, strFromU8 } from 'fflate';
import { readWorkbook } from '../inquiry-workflow/src/ooxml.mjs';
import { patch } from '../inquiry-workflow/src/xlsx-patch.mjs';
import { verifyWriteBack, readAllCells } from '../inquiry-workflow/src/xlsx-verify.mjs';
import { fflateZip as zip } from '../inquiry-workflow/src/zip-fflate.mjs';

const ORIGIN = 'http://localhost:4173';
const BASE = `${ORIGIN}/poc-lab/`;

// 外部への通信はブロックして記録し、サブパス外や404の参照も検出する（pele.spec.js と同じ）
const test = base.extend({
  page: async ({ page }, use) => {
    const external = [];
    const failed = [];
    const pageErrors = [];
    await page.route((url) => url.origin !== ORIGIN && !url.protocol.startsWith('blob') && !url.protocol.startsWith('data'), (route) => {
      external.push(route.request().url());
      return route.abort();
    });
    page.on('response', (res) => {
      if (res.url().startsWith(ORIGIN) && (!res.url().startsWith(BASE) || res.status() >= 400)) failed.push(`${res.status()} ${res.url()}`);
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await use(page);
    expect(external, '外部への通信が発生した').toEqual([]);
    expect(failed, 'サブパス外または失敗したリクエストがある').toEqual([]);
    expect(pageErrors, '未捕捉の例外が発生した').toEqual([]);
  },
});

async function open(page) {
  await page.goto('inquiry-workflow/');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
}
const tab = (page, name) => page.locator('.tabs button', { hasText: name }).click();
const role = (page, name) => page.locator('button[data-role]', { hasText: name }).click();
async function pickDept(page, name) {
  await role(page, '回答部署');
  const sw = page.getByRole('button', { name: '課を切り替える' });
  if (await sw.isVisible()) await sw.click();
  await page.locator('.dept-pick button', { hasText: name }).click();
}
const field = (page, key) => page.locator(`[data-key="${key}"]`).first();
async function submitDept(page, label = '提出する') {
  await page.locator('[data-act=precheck]').click();
  await page.getByRole('button', { name: label, exact: true }).click();
  await expect(page.locator('.ans-head .badge')).toHaveText('提出済み');
}

async function printAnswers(page) {
  // 印刷ダイアログを開かず、ブラウザが印刷直前に発火するイベントを再現する。
  await page.evaluate(() => {
    window.print = () => window.dispatchEvent(new Event('beforeprint'));
  });
  await page.getByRole('button', { name: '回答一覧を印刷（課内確認用）' }).click();
  return page.locator('.print-only');
}

test('一連の操作：割当て→回答→提出→差戻し→再提出→集約→確認用Excel', async ({ page }) => {
  await open(page);
  await expect(page.locator('.banner')).toContainText('架空データ専用');

  // ---- 1. 原票の登録と割当て（とりまとめ部署） ----
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click();
  await expect(page.locator('.stat-row b').first()).toHaveText('62');
  await page.getByRole('tab', { name: /取組状況/ }).click();
  // ドラッグで C5:D8 を選んで市民課へ（8セルを1操作）
  const from = await page.locator('#assign-grid td[data-ref=C5]').boundingBox();
  const to = await page.locator('#assign-grid td[data-ref=D8]').boundingBox();
  await page.mouse.move(from.x + 5, from.y + 5);
  await page.mouse.down();
  await page.mouse.move(to.x + 5, to.y + 5, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('#sel-panel h2')).toContainText('C5:D8');
  await expect(page.locator('#sel-panel h2')).toContainText('入力セル 8個');
  await page.locator('#sel-panel button', { hasText: '市民課' }).click();
  await expect(page.locator('#assign-grid td[data-ref=C5] .chip')).toHaveText('市民');
  await expect(page.locator('#assign-grid td[data-ref=C19]')).toContainText('数式');
  await expect(page.getByTestId('assign-ops')).toHaveText('1');
  // 番地の入力でも選べる。表型（施設別実績）を範囲ごと施設管理課へ
  await page.getByRole('tab', { name: /施設別実績/ }).click();
  await page.fill('#range-input', 'C5:F9');
  await page.press('#range-input', 'Enter');
  await expect(page.locator('#sel-panel h2')).toContainText('入力セル 20個');
  await page.locator('#sel-panel button', { hasText: '施設管理課' }).click();
  await expect(page.getByTestId('assign-ops')).toHaveText('2');
  // 残りは設計資料の例どおりに（自課の基本情報を含む10範囲＝10回の一括割当て処理）
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  await expect(page.getByTestId('unconfirmed-count')).toHaveText('0');
  await expect(page.getByTestId('self-count')).toHaveText('6'); // 自課担当＝基本情報の6

  // ---- 2. 依頼（通知は送らない。文面をコピーするだけ） ----
  await tab(page, '② 依頼');
  await page.fill('#deadline', '2026-11-27');
  await page.locator('#deadline').dispatchEvent('change');
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
  const req = await page.locator('#request-text').inputValue();
  expect(req.split('\n')[0]).toBe('【デモ専用・実際の依頼として送付禁止】');
  expect(req).toContain('別の端末でリンクを開いても回答内容は共有されません');
  await expect(page.getByText('この文面は実際の依頼には使えません。')).toBeVisible();
  expect(req).toContain('庁内締切：2026年11月27日');
  expect(req).toContain('/poc-lab/inquiry-workflow/#answer');
  expect(req).toContain('・施設管理課：21項目');

  // ---- 3. 回答部署：市民課（自課の項目だけ。全角数字も受け付ける） ----
  await pickDept(page, '市民課');
  await expect(page.locator('.q')).toHaveCount(6);
  await expect(page.locator('.ans-meter')).toContainText('0 / 6');
  await field(page, '取組状況!C5').fill('１２');
  await field(page, '取組状況!C6').selectOption('導入済み');
  await field(page, '取組状況!C7').selectOption('導入予定');
  await field(page, '取組状況!C8').selectOption('未導入');
  await field(page, '取組状況!C16').fill('abc');
  await expect(page.locator('.field[data-field="取組状況!C16"] .msg')).toHaveText('数値で入力してください');
  await field(page, '取組状況!C16').fill('3');
  await field(page, '取組状況!C17').fill('窓口の混雑。');
  await expect(page.locator('#done-count')).toHaveText('6');
  await submitDept(page);
  await expect(await printAnswers(page)).toContainText('提出状態 提出済み');

  // ---- 施設管理課：Excelからの貼り付けで表にまとめて入力 ----
  await pickDept(page, '施設管理課');
  await expect(page.locator('table.tbl-in tbody tr')).toHaveCount(5);
  const tsv = ['12345\t300\t2400\t15800', '5120\t298\t610\t7200', '4870\t301\t0\t6900', '48211\t340\t21050\t32500', '152340\t285\t30455\t41000'].join('\n');
  await page.locator('table.tbl-in input').first().focus();
  await page.evaluate((text) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, tsv);
  const printedTable = await printAnswers(page);
  await expect(printedTable.locator('tr', { hasText: '施設別実績 F9' }).locator('td').last()).toHaveText('41000');
  await expect(field(page, '施設別実績!F9')).toHaveValue('41000');
  await field(page, '取組状況!C17').fill('予約システムが施設ごとに異なる。');
  await submitDept(page);

  // ---- 4. 進捗・差戻し（とりまとめ部署） ----
  await role(page, 'とりまとめ部署');
  await tab(page, '③ 進捗・集約');
  const progress = page.getByTestId('progress');
  await expect(progress.locator('tr', { hasText: '市民課' }).locator('.badge')).toHaveText('提出済み');
  await expect(progress.locator('tr', { hasText: '税務課' }).locator('.badge')).toHaveText('未着手');
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '回答例を入力して全課を提出済みにする' }).click();
  await expect(progress.locator('.badge', { hasText: '提出済み' })).toHaveCount(6);

  await page.selectOption('#filter', 'shimin');
  const row = page.getByTestId('review').locator('tr', { hasText: '問2 コンビニ交付の導入状況 ／ 回答' });
  await row.getByRole('button', { name: '差戻し' }).click();
  await page.fill('#return-reason', '開始予定の年度を確認してください');
  await page.getByRole('button', { name: '差し戻す', exact: true }).click();
  await expect(progress.locator('tr', { hasText: '市民課' }).locator('.badge')).toHaveText('差戻し');
  await expect(page.getByRole('button', { name: /差戻しの連絡文をコピー（1件）/ })).toBeVisible();

  // ---- 5. 回答部署で修正・再提出 → 解消し、記録は残る ----
  await pickDept(page, '市民課');
  await expect(page.locator('.returns')).toContainText('開始予定の年度を確認してください');
  await page.locator('[data-act=precheck]').click();
  await expect(page.locator('dialog')).toContainText('差戻しに未対応');
  await page.getByRole('button', { name: '入力に戻る' }).click();
  await page.locator('.returns [data-key="取組状況!C6"]').selectOption('導入予定');
  const printedReturn = await printAnswers(page);
  await expect(printedReturn).toContainText('提出状態 差戻し（再提出前の内容）');
  await expect(printedReturn.locator('tr', { hasText: '取組状況 C6' }).locator('td').last()).toHaveText('導入予定');
  await submitDept(page, '再提出する');
  await expect(page.locator('.returns')).toHaveCount(0);

  await role(page, 'とりまとめ部署');
  await page.selectOption('#filter', 'caution');
  const review = page.getByTestId('review');
  await expect(review).toContainText('差戻し後に修正あり（導入済み → 導入予定）');
  await expect(progress.locator('tr', { hasText: '市民課' }).locator('.badge')).toHaveText('提出済み');

  // ---- 6. 複数課項目の集約（候補を採用して確定） ----
  const multi16 = review.locator('tr', { hasText: '問12' });
  await multi16.getByRole('button', { name: /合計 3＋2＝5 を採用/ }).click();
  await multi16.getByRole('button', { name: 'この値で確定' }).click();
  const multi17 = page.getByTestId('review').locator('tr', { hasText: '問13' });
  await multi17.getByRole('button', { name: '各課の回答を連結して入れる' }).click();
  await multi17.getByRole('button', { name: 'この値で確定' }).click();
  await expect(page.getByTestId('review')).toHaveCount(1);
  await expect(page.getByTestId('review')).not.toContainText('確定値が未設定');

  // ---- 7. 確認用Excel（ドラフト）：出力前確認 → 出力 → 自動照合 ----
  await tab(page, '④ 確認用Excel');
  await expect(page.getByTestId('demo-notice')).toContainText('デモの確認用ファイルです。正式提出には使用しないでください。');
  await expect(page.getByTestId('demo-notice')).toContainText('提出先での受理は未確認');
  await expect(page.getByTestId('plan-pending')).toHaveText('0');
  const writes = await page.evaluate(() => window.__poc.M.outputPlan(window.__poc.S.state).writes);
  await expect(page.getByTestId('plan-writes')).toHaveText(String(writes.length));
  await expect(page.getByTestId('plan-summary')).toContainText(`書き込む ${writes.length}件／書き込まない 0件`);
  await page.getByRole('button', { name: '確認用Excelを出力する' }).click();
  await expect(page.getByTestId('export-result')).toContainText('問題なし');
  await expect(page.getByTestId('result-notice')).toContainText('デモの確認用ファイルです。正式提出には使用しないでください。');
  await expect(page.getByTestId('result-notice')).toContainText('Microsoft Excel実機での開封・再計算・保存、および提出先での受理は未確認');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#download').click()]);
  expect(dl.suggestedFilename()).toBe('genpyo_preview.xlsx');
  const out = new Uint8Array(await readFile(await dl.path()));

  // ブラウザが出した .xlsx を、Node 側でも照合する（原票は fixtures のもの）
  const orig = new Uint8Array(await readFile(new URL('../inquiry-workflow/fixtures/genpyo.xlsx', import.meta.url)));
  expect(verifyWriteBack(orig, out, writes, zip).problems).toEqual([]);
  expect(out).toEqual(patch(orig, writes, zip).bytes); // Node で同じ計画を書いた結果とバイト一致
  const cells = readAllCells(zip.unzip(out));
  expect(cells['取組状況'].get('C5').value).toBe(12);
  expect(cells['取組状況'].get('C6').value).toBe('導入予定');
  expect(cells['取組状況'].get('C16').value).toBe(5);
  expect(cells['取組状況'].get('C17').value).toMatch(/^【市民課】窓口の混雑。\n/);
  expect(cells['施設別実績'].get('F9').value).toBe(41000);
  expect(cells['施設別実績'].get('C13').formula).toBe('SUM(C5:C12)');
  expect(cells['基本情報'].get('D4').value).toBe('012345');
});

test('課内確認用の印刷は入力直後の回答を含み、絞り込み中も自課の全項目を出す', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click();
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  await tab(page, '② 依頼');
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
  await pickDept(page, '市民課');

  const status = page.locator('.ans-head .badge');
  await expect(status).toHaveText('未着手');
  const input = field(page, '取組状況!C5');
  await input.fill('12');
  await expect(status).toHaveText('作成中');
  const printed = await printAnswers(page);
  const printedValue = printed.locator('tr', { hasText: '取組状況 C5' }).locator('td').last();
  await expect(printedValue).toHaveText('12');
  await expect(printed.locator('h1')).toContainText('地域デジタル化取組状況調査（架空）　市民課');
  await expect(printed).toContainText(/作成日時 \d{4}年\d{1,2}月\d{1,2}日/);
  await expect(printed).toContainText('提出状態 作成中（未提出の内容）');

  await input.fill('15');
  await printAnswers(page);
  await expect(printedValue).toHaveText('15');

  await page.locator('#only-missing').check();
  await expect(input).toHaveCount(0);
  await printAnswers(page);
  await expect(printedValue).toHaveText('15');
  await expect(printed.locator('tbody td:first-child')).toHaveText(
    ['C5', 'D5', 'C6', 'D6', 'C7', 'D7', 'C8', 'D8', 'C16', 'C17'].map((cell) => `取組状況 ${cell}`),
  );
});

test('差戻し中の確認用Excelは課の前回提出値を出力し、再提出後に切り替わる', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click();
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  await tab(page, '② 依頼');
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
  await pickDept(page, '施設管理課');
  for (const input of await page.locator('.tbl-in input').all()) await input.fill('10');
  await field(page, '取組状況!C17').fill('確認用の回答');
  await submitDept(page);

  const cells = ['C5', 'D5'];
  const planRow = (cell) => page.getByTestId('plan-rows').locator('tr').filter({
    has: page.locator('td:nth-child(2)').filter({ hasText: new RegExp(`^${cell}$`) }),
  });
  async function expectExport(values) {
    await tab(page, '④ 確認用Excel');
    for (const [index, cell] of cells.entries()) {
      await expect(planRow(cell).locator('.ans')).toHaveText(String(values[index]));
    }
    await page.getByRole('button', { name: '確認用Excelを出力する' }).click();
    await expect(page.getByTestId('export-result')).toContainText('問題なし');
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#download').click()]);
    const book = readAllCells(zip.unzip(new Uint8Array(await readFile(await download.path()))));
    expect(cells.map((cell) => book['施設別実績'].get(cell).value)).toEqual(values);
  }

  await role(page, 'とりまとめ部署');
  await expectExport([10, 10]);
  await tab(page, '③ 進捗・集約');
  await page.selectOption('#filter', 'shisetsu');
  const reviewRow = (cell) => page.getByTestId('review').locator(`tr[data-item-row="施設別実績!${cell}"]`);
  await reviewRow('C5').getByRole('button', { name: '差戻し' }).click();
  await page.fill('#return-reason', '件数を確認してください');
  await page.getByRole('button', { name: '差し戻す', exact: true }).click();
  await pickDept(page, '施設管理課');
  await field(page, '施設別実績!C5').fill('11');
  await field(page, '施設別実績!D5').fill('12');
  const printed = await printAnswers(page);
  await expect(printed).toContainText('提出状態 差戻し（再提出前の内容）');
  await expect(printed.locator('tr', { hasText: '施設別実績 C5' }).locator('td').last()).toHaveText('11');
  await expect(printed.locator('tr', { hasText: '施設別実績 D5' }).locator('td').last()).toHaveText('12');

  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await tab(page, '③ 進捗・集約');
  await expect(page.getByTestId('progress').locator('tr', { hasText: '施設管理課' })).toContainText('再提出待ち');
  for (const [index, cell] of cells.entries()) {
    await expect(reviewRow(cell)).toContainText('前回提出値：10');
    await expect(reviewRow(cell)).toContainText(`編集中（前回と異なる）：${11 + index}`);
    await expect(reviewRow(cell).getByRole('button', { name: '編集' })).toHaveCount(0);
  }
  await expectExport([10, 10]);
  for (const cell of cells) await expect(planRow(cell)).toContainText('編集中の値と異なります');
  await pickDept(page, '施設管理課');
  await submitDept(page, '再提出する');
  await role(page, 'とりまとめ部署');
  await expectExport([11, 12]);

  // 旧形式の保存データに提出日時だけがある場合、値の出力は再提出まで保留する。
  await page.evaluate(() => {
    const key = 'inquiry-workflow-poc/v1';
    const state = JSON.parse(localStorage.getItem(key));
    delete state.submittedAnswers;
    localStorage.setItem(key, JSON.stringify(state));
  });
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await tab(page, '④ 確認用Excel');
  await expect(page.getByTestId('plan-writes')).toHaveText('0');
  await expect(page.getByText('施設管理課は前回提出値を確認できないため再提出が必要').first()).toBeVisible();
  await pickDept(page, '施設管理課');
  await expect(page.locator('.ans-head .badge')).toHaveText('再提出が必要');
  await expect(field(page, '施設別実績!C5')).toHaveValue('11');
  await submitDept(page, '再提出する');
  await role(page, 'とりまとめ部署');
  await expectExport([11, 12]);

  await tab(page, '③ 進捗・集約');
  await page.selectOption('#filter', 'shisetsu');
  await reviewRow('D5').getByRole('button', { name: '編集' }).click();
  await page.fill('#edit-value', '13');
  await page.getByRole('button', { name: '直す', exact: true }).click();
  await expect(reviewRow('D5')).toContainText('とりまとめ課が修正（12 → 13）');
  await expectExport([11, 13]);
  await pickDept(page, '施設管理課');
  await expect(field(page, '施設別実績!D5')).toHaveValue('13');
});

test('対象外のファイルは登録せず、理由を示す', async ({ page }) => {
  await open(page);
  await page.setInputFiles('#file', { name: 'old.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('これはxlsxではない') });
  await expect(page.locator('#app .alert.error')).toContainText('ZIPとして開けません');
  await expect(page.locator('.tabs')).toHaveCount(0);
});

test('入力はブラウザ内に保存され、再読み込みしても続きから始められる', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click();
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  await tab(page, '② 依頼');
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
  // 共通リンク（#answer）で開くと、回答部署の画面になる
  await page.goto('inquiry-workflow/#answer');
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.locator('.dept-pick button', { hasText: '税務課' }).click();
  await field(page, '取組状況!C9').selectOption('導入済み');
  await page.waitForTimeout(500); // 自動保存（0.3秒後）を待つ
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.locator('.dept-pick button', { hasText: '税務課' }).click();
  await expect(field(page, '取組状況!C9')).toHaveValue('導入済み');
  await expect(page.locator('.dept-pick')).toHaveCount(0);
});

test('番地の直接入力は、表示中のシートの範囲内だけ受け付ける', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click();
  await page.getByRole('tab', { name: /取組状況/ }).click();
  await page.fill('#range-input', 'A1:XFD1048576');
  await page.press('#range-input', 'Enter');
  await expect(page.locator('#toast')).toContainText('このシートの範囲外です（A1:D19 の中で指定してください）');
  await expect(page.locator('#sel-panel')).toContainText('範囲を選ぶと');
  await page.fill('#range-input', 'C5:D8');
  await page.press('#range-input', 'Enter');
  await expect(page.locator('#sel-panel h2')).toContainText('入力セル 8個');
});

test('ブラウザに保存できないときは「保存済み」と見せず、警告を出す', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click();
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  await tab(page, '② 依頼');
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
  await expect(page.locator('#save-alert')).toBeHidden();
  // 容量不足を再現する
  await page.evaluate(() => {
    window.__setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = () => { throw new DOMException('容量不足', 'QuotaExceededError'); };
  });
  await pickDept(page, '税務課');
  await field(page, '取組状況!C9').selectOption('導入済み');
  await expect(page.locator('#saved-at')).toHaveText('保存できていません（再読み込みすると入力が失われます）');
  await expect(page.locator('#save-alert')).toBeVisible();
  // 保存できるようになれば、表示も戻る
  await page.evaluate(() => { Storage.prototype.setItem = window.__setItem; });
  await field(page, '取組状況!C10').fill('2025-04-01');
  await expect(page.locator('#saved-at')).toContainText('自動保存済み');
  await expect(page.locator('#save-alert')).toBeHidden();
});

test('未提出・未回答が残っていても確認用Excelを出力でき、件数と注意が表示される', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click();
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  await tab(page, '② 依頼');
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
  // 自課（デジタル推進課）の6項目だけ回答・提出し、ほかの課は未提出のままにする
  await page.evaluate(() => {
    const { S, M } = window.__poc;
    for (const it of M.itemsOf(S.state, 'dx')) M.setAnswer(S.state, it.key, 'dx', it.type === 'date' ? '2026-11-27' : '架空');
    M.submit(S.state, 'dx');
  });
  await tab(page, '④ 確認用Excel');
  await expect(page.getByTestId('plan-writes')).toHaveText('6');
  // 全62項目＝書き込む6＋書き込まない45＋任意で空欄11
  await expect(page.getByTestId('plan-pending')).toHaveText('45');
  await expect(page.getByTestId('plan-summary')).toContainText('書き込む 6件／書き込まない 45件（未提出・未回答・未確定など）／注意 0件');
  await expect(page.getByTestId('plan-summary')).toContainText('任意項目で空欄の 11件は、別に数えています');
  await expect(page.getByTestId('plan-summary')).toContainText('「書き込まない項目」と「注意」を確認してください');
  await page.getByRole('button', { name: '確認用Excelを出力する' }).click(); // 未提出があっても出力できる
  await expect(page.getByTestId('export-result')).toContainText('問題なし');
  await expect(page.getByTestId('result-notice')).toContainText('正式提出には使用しないでください');
});

test('フッターに、操作の記録は評価用であり回答データの復元・引継ぎには使えない旨を表示する', async ({ page }) => {
  await open(page);
  await expect(page.locator('#log-note')).toContainText('評価用の操作ログです。回答データの書き出し・復元・部署間の引継ぎには使えません');
});

// ---- コピーの成否（Issue #20）：クリップボードに入ったときだけ成功と表示・記録する ----
const copiedLogs = (page) => page.evaluate(() => window.__poc.S.state.log.filter((l) => l.action.endsWith('をコピー')).map((l) => l.action));

async function openRequestScreen(page) {
  await open(page);
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click();
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  await tab(page, '② 依頼');
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
}

test('コピー成功：成功のメッセージを出し、「コピーした」記録を残す。クリップボードAPIが拒否されても旧方式で入れば成功', async ({ page }) => {
  await openRequestScreen(page);
  // Clipboard API が成功する場合
  await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
  await page.getByRole('button', { name: '依頼文をコピー' }).click();
  await expect(page.locator('#toast')).toContainText('コピーしました（デモ専用の文面です');
  expect((await page.evaluate(() => window.__copied)).split('\n')[0]).toBe('【デモ専用・実際の依頼として送付禁止】');
  expect(await copiedLogs(page)).toEqual(['依頼文をコピー']);
  // Clipboard API は拒否されるが、旧方式（execCommand）で入る場合も成功
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error('denied'));
    document.execCommand = (cmd) => cmd === 'copy';
  });
  await page.getByRole('button', { name: '依頼文をコピー' }).click();
  await expect(page.locator('#toast')).toContainText('コピーしました');
  await expect(page.locator('dialog')).toBeHidden();
  expect(await copiedLogs(page)).toEqual(['依頼文をコピー', '依頼文をコピー']);
});

test('コピー失敗：成功と表示せず記録も残さず、文面を表示して手動コピーを案内する（依頼・催促・差戻しの3種類）', async ({ page }) => {
  await openRequestScreen(page);
  // 両方の方式が失敗する
  await page.evaluate(() => {
    navigator.clipboard.writeText = () => Promise.reject(new Error('denied'));
    document.execCommand = () => false;
  });
  const failed = async (button, firstLines) => {
    await button.click();
    await expect(page.locator('dialog')).toContainText('コピーできませんでした');
    await expect(page.locator('dialog')).toContainText('手動で選択してコピーしてください');
    await expect(page.locator('#toast')).not.toContainText('コピーしました');
    const shown = await page.locator('#manual-copy').inputValue();
    expect(shown.split('\n')[0]).toBe('【デモ専用・実際の依頼として送付禁止】');
    expect(shown).toContain(firstLines);
    await page.getByRole('button', { name: '閉じる' }).last().click();
    await expect(page.locator('dialog')).toBeHidden();
  };
  await failed(page.getByRole('button', { name: '依頼文をコピー' }), '関係各課 御中');
  // 催促文（進捗画面。文面が画面に出ていないので、失敗時に表示される）
  await tab(page, '③ 進捗・集約');
  await failed(page.getByRole('button', { name: /催促文をコピー/ }), '回答がまだ提出されていません');
  // 差戻しの連絡文：施設管理課まで提出させ、1項目を差し戻す
  await page.evaluate(() => {
    const { S, M } = window.__poc;
    for (const it of M.itemsOf(S.state, 'shisetsu')) M.setAnswer(S.state, it.key, 'shisetsu', it.type === 'text' ? '架空' : '1');
    M.submit(S.state, 'shisetsu');
    M.returnItem(S.state, '施設別実績!C5', 'shisetsu', '確認してください');
  });
  await tab(page, '② 依頼');
  await tab(page, '③ 進捗・集約');
  await failed(page.getByRole('button', { name: /差戻しの連絡文をコピー/ }), '確認してください');
  expect(await copiedLogs(page)).toEqual([]); // 失敗したコピーは1件も記録しない
});

// ---- デモ割当てのログ（Issue #20）：入力セル数・範囲数・人の操作回数を混同しない ----
test('デモ割当てのログは「62セル・10範囲」と記録し、「62操作」とは書かない', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click();
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  await expect(page.getByTestId('assign-ops')).toHaveText('10'); // 割当て処理（回）
  const actions = await page.evaluate(() => window.__poc.S.state.log.map((l) => l.action));
  expect(actions.at(-1)).toBe('例の割当てを適用（62セル・10範囲）');
  expect(actions.join('\n')).not.toContain('62操作');
});

// ---- 非表示シート（Issue #22）：回答・割当ての対象にせず、確認用Excelには元のまま残す ----
/** 架空の原票の workbook.xml の <sheet state> だけを書き換えた .xlsx を作る（検証用の一時的なXML変更）。 */
async function workbookWithStates(states) {
  const files = zip.unzip(new Uint8Array(await readFile(new URL('../inquiry-workflow/fixtures/genpyo.xlsx', import.meta.url))));
  let wb = strFromU8(files['xl/workbook.xml']);
  for (const [name, state] of Object.entries(states)) {
    const tag = new RegExp(`<sheet\\b[^>]*\\bname="${name}"[^>]*>`).exec(wb)[0];
    wb = wb.replace(tag, tag.replace(/\sstate="[^"]*"/, '').replace(/(\sr:id=)/, ` state="${state}"$1`));
  }
  files['xl/workbook.xml'] = strToU8(wb);
  return zip.zip(files);
}
const sheetStates = (bytes) => Object.fromEntries(readWorkbook(zip.unzip(bytes)).sheets.map((x) => [x.name, x.state]));

test('非表示シート（hidden・veryHidden）は割当て・回答の対象にならず、出力した確認用Excelに元の状態・内容のまま残る', async ({ page }) => {
  const hiddenBook = await workbookWithStates({ 施設別実績: 'hidden', 記入要領: 'veryHidden' });
  await open(page);
  await page.setInputFiles('#file', { name: 'hidden-demo.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(hiddenBook) });

  // 割当て画面：表示シートだけがタブに出る。対象外のシートが案内される。入力セル候補は 62−32＝30
  await expect(page.locator('.sheet-tabs [role=tab]')).toHaveCount(2);
  await expect(page.locator('.sheet-tabs')).not.toContainText('施設別実績');
  await expect(page.locator('.sheet-tabs')).not.toContainText('記入要領');
  await expect(page.getByTestId('hidden-note')).toContainText('非表示のシートは、回答・割当ての対象にしていません');
  await expect(page.getByTestId('hidden-note')).toContainText('「施設別実績」（非表示）');
  await expect(page.getByTestId('hidden-note')).toContainText('「記入要領」（非表示 veryHidden）');
  await expect(page.locator('.stat-row b').first()).toHaveText('30');
  // 表示シートの入力候補は従来どおり（問7の選択肢は、veryHidden にした記入要領のセルを参照している）
  await page.getByRole('tab', { name: /取組状況/ }).click();
  await expect(page.locator('#assign-grid td[data-ref=C11] .chip')).toBeVisible();

  // 回答画面：非表示シートの項目は出ない。veryHidden のシートにある選択肢は使える
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  await tab(page, '② 依頼');
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
  await pickDept(page, '福祉課');
  await expect(page.locator('.sheet-sec h2')).toHaveText(['取組状況']);
  await expect(page.locator('table.tbl-in')).toHaveCount(0);
  await expect(field(page, '取組状況!C11').locator('option')).toHaveText(['選んでください', '実施済み', '実施予定', '未実施']);
  const printed = await printAnswers(page);
  await expect(printed.locator('tbody tr')).not.toHaveCount(0);
  await expect(printed).not.toContainText(/施設別実績|記入要領/);

  // 残りをデモ用ショートカットで提出済みにし、複数課項目を確定して出力
  await role(page, 'とりまとめ部署');
  await tab(page, '③ 進捗・集約');
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '回答例を入力して全課を提出済みにする' }).click();
  await expect(page.getByTestId('progress').locator('.badge', { hasText: '提出済み' })).toHaveCount(6); // 回答例の読み込みを待つ
  await page.evaluate(() => {
    const { S, M } = window.__poc;
    for (const key of ['取組状況!C16', '取組状況!C17']) {
      const sug = M.mergeSuggestion(S.state, S.state.items[key]);
      M.setFinal(S.state, key, sug.raw, sug.by);
    }
  });
  await tab(page, '④ 確認用Excel');
  await expect(page.getByTestId('hidden-note')).toContainText('これらのシートも内容・数式・書式・表示状態を変えずに残ります');
  await expect(page.getByTestId('plan-pending')).toHaveText('0');
  const writes = await page.evaluate(() => window.__poc.M.outputPlan(window.__poc.S.state).writes);
  expect(writes.length).toBe(30 - 3); // 任意で空欄の補足3つ（D5〜D15 のうち回答のない欄）は書かない
  expect(writes.every((w) => w.sheet !== '施設別実績')).toBe(true);
  await page.getByRole('button', { name: '確認用Excelを出力する' }).click();
  await expect(page.getByTestId('export-result')).toContainText('問題なし');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#download').click()]);
  const out = new Uint8Array(await readFile(await dl.path()));

  // 出力：表示状態は元のまま、非表示シートの部品は1バイトも変わらない。ブラウザの出力を Node 側でも照合する
  expect(sheetStates(out)).toEqual({ 記入要領: 'veryHidden', 基本情報: 'visible', 取組状況: 'visible', 施設別実績: 'hidden' });
  const before = zip.unzip(hiddenBook);
  const after = zip.unzip(out);
  const pathOf = (name) => readWorkbook(before).sheets.find((x) => x.name === name).path;
  for (const name of ['施設別実績', '記入要領']) expect(after[pathOf(name)], `${name} が変わった`).toEqual(before[pathOf(name)]);
  expect(verifyWriteBack(hiddenBook, out, writes, zip).problems).toEqual([]);
  expect(readAllCells(after)['取組状況'].get('C5').value).toBe(12);
});

test('すべてのシートが非表示の原票は登録しない', async ({ page }) => {
  const book = await workbookWithStates({ 記入要領: 'hidden', 基本情報: 'hidden', 取組状況: 'veryHidden', 施設別実績: 'hidden' });
  await open(page);
  await page.setInputFiles('#file', { name: 'all-hidden.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(book) });
  await expect(page.locator('#app .alert.error')).toContainText('表示されているシートがありません');
  await expect(page.locator('.tabs')).toHaveCount(0);
});

test('非表示シートの対応前に登録した状態を読み込むと、非表示シートの項目を対象から外す', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click(); // 全シート表示で62項目（以前の版と同じ状態）
  await expect(page.locator('.stat-row b').first()).toHaveText('62');
  const hiddenB64 = Buffer.from(await workbookWithStates({ 施設別実績: 'hidden' })).toString('base64');
  // 保存済みの状態の原票だけを「施設別実績が非表示」のものに入れ替える（項目は以前のまま）
  await page.evaluate((b64) => {
    const key = 'inquiry-workflow-poc/v1';
    const st = JSON.parse(localStorage.getItem(key));
    st.inquiry.sourceB64 = b64;
    localStorage.setItem(key, JSON.stringify(st));
  }, hiddenB64);
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#toast')).toContainText('非表示シートにあった 32項目を、回答・割当ての対象から外しました');
  await expect(page.locator('.stat-row b').first()).toHaveText('30');
  await expect(page.locator('.sheet-tabs [role=tab]')).toHaveCount(3); // 記入要領・基本情報・取組状況
  await expect(page.locator('.sheet-tabs')).not.toContainText('施設別実績');
});

// ---- 原票に元からある内容（Issue #23）：割当て・回答の画面で見え、回答がなければ出力でも原票のまま残る ----
test('原票の既存文字（ひな形・記入例）：割当て前後も表示が失われず、回答部署で参照でき、未回答なら原票のまま、回答したときだけ書き換わる', async ({ page }) => {
  const orig = new Uint8Array(await readFile(new URL('../inquiry-workflow/fixtures/genpyo.xlsx', import.meta.url)));
  // 架空の原票の入力セルに、ひな形文字・記入例を入れる（C10＝日付欄、D7＝任意の補足欄、施設別実績C5＝数値の表の欄）
  const book = patch(orig, [
    { sheet: '取組状況', cell: 'C10', type: 'text', value: '　年　月' },
    { sheet: '取組状況', cell: 'D7', type: 'text', value: '（補足を記入）' },
    { sheet: '施設別実績', cell: 'C5', type: 'number', value: 99 },
  ], zip).bytes;
  const origText = (ref) => page.locator(`#assign-grid td[data-ref=${ref}] .orig`).textContent();

  await open(page);
  await page.setInputFiles('#file', { name: 'template.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(book) });
  await page.getByRole('tab', { name: /取組状況/ }).click();

  // 1. 割当て前（担当未確認）も後も、担当課の表示と原票の内容の両方が分かる
  await expect(page.locator('#assign-grid td[data-ref=C10] .chip')).toHaveText('未確認');
  expect(await origText('C10')).toBe('　年　月');
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  await expect(page.locator('#assign-grid td[data-ref=C10] .chip')).toHaveText('税務'); // 割り当てた
  expect(await origText('C10')).toBe('　年　月'); // 原票の内容は消えない
  expect(await origText('D7')).toBe('（補足を記入）');
  await page.fill('#range-input', 'C10');
  await page.press('#range-input', 'Enter');
  await expect(page.getByTestId('sel-orig')).toContainText('割り当てても変わりません');
  expect(await page.getByTestId('sel-orig').locator('.orig').textContent()).toBe('　年　月');

  // 2. 回答部署：原票の記入例／既存値を参照できるが、入力欄には入らず、入力済みにも数えない
  await tab(page, '② 依頼');
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
  await pickDept(page, '税務課');
  const c10 = page.locator('.field[data-field="取組状況!C10"]');
  await expect(c10.getByTestId('orig-ref')).toContainText('原票の記入例／既存値');
  expect(await c10.locator('.orig-val').textContent()).toBe('　年　月');
  await expect(field(page, '取組状況!C10')).toHaveValue('');
  await expect(page.locator('#done-count')).toHaveText('0');
  // 必須が未回答なので提出できない（原票の文字は回答にならない）
  await page.locator('[data-act=precheck]').click();
  await expect(page.locator('dialog')).toContainText('未入力');
  await expect(page.getByRole('button', { name: '提出する', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '入力に戻る' }).click();
  // 数値の表：原票の既存値は、欄の薄い文字（placeholder）で参照でき、値にはならない
  await pickDept(page, '施設管理課');
  const f5 = field(page, '施設別実績!C5');
  await expect(f5).toHaveAttribute('placeholder', '99');
  await expect(f5).toHaveValue('');
  await expect(page.getByTestId('orig-hint')).toContainText('薄い文字');

  // 3. 残りを回答例で提出（C10 には回答例の日付が入る。D7 には回答例がない）→ 確認用Excelを出力
  await role(page, 'とりまとめ部署');
  await tab(page, '③ 進捗・集約');
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '回答例を入力して全課を提出済みにする' }).click();
  await expect(page.getByTestId('progress').locator('.badge', { hasText: '提出済み' })).toHaveCount(6);
  await page.evaluate(() => {
    const { S, M } = window.__poc;
    for (const key of ['取組状況!C16', '取組状況!C17']) {
      const sug = M.mergeSuggestion(S.state, S.state.items[key]);
      M.setFinal(S.state, key, sug.raw, sug.by);
    }
  });
  await tab(page, '④ 確認用Excel');
  const writes = await page.evaluate(() => window.__poc.M.outputPlan(window.__poc.S.state).writes);
  expect(writes.some((w) => w.sheet === '取組状況' && w.cell === 'D7')).toBe(false); // 未回答の任意項目は書かない
  await page.getByRole('button', { name: '確認用Excelを出力する' }).click();
  await expect(page.getByTestId('export-result')).toContainText('問題なし');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#download').click()]);
  const out = new Uint8Array(await readFile(await dl.path()));
  expect(verifyWriteBack(book, out, writes, zip).problems).toEqual([]);
  const cells = readAllCells(zip.unzip(out));
  expect(cells['取組状況'].get('D7').value).toBe('（補足を記入）'); // 未回答 → 原票のまま
  expect(typeof cells['取組状況'].get('C10').value).toBe('number'); // 回答（日付）で置き換わった。ひな形文字は残らない
  expect(cells['施設別実績'].get('C5').value).toBe(12345); // 回答（99の記入例は置き換わった）
});

test('出力前確認：書き込まない項目に、原票のまま残る内容を表示する', async ({ page }) => {
  const orig = new Uint8Array(await readFile(new URL('../inquiry-workflow/fixtures/genpyo.xlsx', import.meta.url)));
  const book = patch(orig, [{ sheet: '取組状況', cell: 'C10', type: 'text', value: '　年　月' }], zip).bytes;
  await open(page);
  await page.setInputFiles('#file', { name: 'template.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from(book) });
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  await tab(page, '④ 確認用Excel');
  const row = page.locator('tr', { hasText: '問6 申告の電子化を開始した日' });
  await expect(row).toContainText('税務課が未提出');
  expect(await row.locator('.orig').textContent()).toBe('　年　月');
  await expect(page.locator('th', { hasText: '原票の内容（そのまま残る）' })).toBeVisible();
});

test('受付開始後に提出済みの課へ必須項目を追加すると、追加回答待ちになり取消しなしで再提出できる', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click();
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  await tab(page, '② 依頼');
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
  await tab(page, '③ 進捗・集約');
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '回答例を入力して全課を提出済みにする' }).click();
  const shiminRow = page.getByTestId('progress').locator('tr', { hasText: '市民課' });
  await expect(shiminRow).toContainText('提出済み');
  await expect(shiminRow).toContainText('6 / 6');
  const zeimuBefore = await page.getByTestId('progress').locator('tr', { hasText: '税務課' }).textContent();

  // 自課の必須項目（基本情報 D4）を市民課に割り当てる
  await tab(page, '① 割当て');
  await page.locator('.sheet-tabs button', { hasText: '基本情報' }).click();
  await page.fill('#range-input', 'D4');
  await page.getByRole('button', { name: '選択', exact: true }).click();
  await page.locator('#sel-panel').getByRole('button', { name: '市民課', exact: true }).click();
  const change = page.getByTestId('last-change');
  await expect(change).toContainText('市民課');
  await expect(change).toContainText('追加 1項目：基本情報 D4');
  await expect(change).toContainText('再提出が必要');
  await expect(change).toContainText('提出済み → 追加回答待ち');
  await expect(change).toContainText('デジタル推進課');
  await expect(change).toContainText('状態は変わりません（提出済み）');

  await tab(page, '③ 進捗・集約');
  await expect(shiminRow.locator('.badge')).toHaveText('追加回答待ち');
  await expect(shiminRow).toContainText('6 / 7');
  await expect(shiminRow).toContainText('基本情報 D4');
  await expect(page.getByTestId('progress').locator('tr', { hasText: '税務課' })).toHaveText(zeimuBefore);
  await expect(page.getByRole('button', { name: /催促文をコピー/ })).toContainText('市民課');
  await expect(page.getByTestId('changes')).toContainText('基本情報 D4');

  // 回答画面：提出取消しなしで入力でき、追加項目が分かる。既存の回答は残る
  await pickDept(page, '市民課');
  await expect(page.locator('.ans-head .badge')).toHaveText('追加回答待ち');
  await expect(page.getByTestId('additional')).toContainText('基本情報 D4');
  await expect(page.getByRole('button', { name: '提出を取り消して修正する' })).toHaveCount(0);
  await expect(field(page, '取組状況!C5')).toHaveValue('12');
  await expect(field(page, '取組状況!C5')).toBeEnabled();
  await expect(field(page, '基本情報!D4')).toBeEnabled();
  await expect(page.locator('#done-count')).toHaveText('6');
  await field(page, '基本情報!D4').fill('099999');
  const printed = await printAnswers(page);
  await expect(printed).toContainText('提出状態 追加回答待ち（再提出前の内容）');
  await expect(printed).toContainText('前回提出');

  // 再提出までは追加項目の下書きを確認用Excelに出さない（再読み込みしても同じ）
  await role(page, 'とりまとめ部署');
  await tab(page, '④ 確認用Excel');
  const pendingRow = page.locator('table.tbl tr', { hasText: '基本情報 D4' }).first();
  await expect(pendingRow).toContainText('追加回答待ち');
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await tab(page, '④ 確認用Excel');
  await expect(pendingRow).toContainText('追加回答待ち');
  await expect(page.getByTestId('plan-rows')).not.toContainText('099999');
  await expect(page.getByTestId('plan-rows').locator('tr', { hasText: '問1 オンライン申請' }).first()).toContainText('再提出待ち（追加回答待ち）');

  await pickDept(page, '市民課');
  await expect(field(page, '基本情報!D4')).toHaveValue('099999');
  await submitDept(page, '再提出する');
  await expect(page.locator('#done-count')).toHaveText('7');
  await role(page, 'とりまとめ部署');
  await tab(page, '③ 進捗・集約');
  await expect(shiminRow.locator('.badge')).toHaveText('提出済み');
  await expect(shiminRow).toContainText('7 / 7');
  await tab(page, '④ 確認用Excel');
  await expect(page.getByTestId('plan-rows').locator('tr', { hasText: '099999' })).toContainText('市民課');
  await page.getByRole('button', { name: '確認用Excelを出力する' }).click();
  await expect(page.getByTestId('export-result')).toContainText('問題なし');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#download').click()]);
  const book = readAllCells(zip.unzip(new Uint8Array(await readFile(await download.path()))));
  expect(book['基本情報'].get('D4').value).toBe('099999');
});

test('複数課項目の合計候補は、単純合計できると設定した数値だけに出し、割合は手入力で確定する', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click();
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  // 割合の項目（取組状況 C12）を福祉課・子育て支援課の複数課項目にする
  await page.locator('.sheet-tabs button', { hasText: '取組状況' }).click();
  await page.fill('#range-input', 'C12');
  await page.getByRole('button', { name: '選択', exact: true }).click();
  await page.locator('summary', { hasText: '複数課で回答する項目にする' }).click();
  for (const d of ['fukushi', 'kosodate']) await page.locator(`input[name=multi][value=${d}]`).check();
  await page.getByRole('button', { name: '選んだ課に割り当てる' }).click();
  await tab(page, '② 依頼');
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
  await tab(page, '③ 進捗・集約');
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '回答例を入力して全課を提出済みにする' }).click();
  await page.selectOption('#filter', 'all');

  const review = page.getByTestId('review');
  const percent = review.locator('tr[data-item-row="取組状況!C12"]');
  await expect(percent.locator('.parts')).toContainText('福祉課');
  await expect(percent.locator('.parts')).toContainText('子育て支援課');
  await expect(percent.getByRole('button', { name: /合計/ })).toHaveCount(0);
  await expect(percent.locator('[data-summable]')).toHaveCount(0);
  await expect(percent.getByTestId('merge-guide')).toContainText('分母・分子や算出根拠を確認し、確定値を入力してください');
  await percent.locator('[data-final]').fill('12.5');
  await percent.getByRole('button', { name: 'この値で確定' }).click();
  await expect(percent).toContainText('確定済み（手入力）');

  // 問12（例の割当てで合計できると設定済み）は 3＋2＝5 の候補を出す。設定を外すと候補は消え、再読み込み後も維持する
  const multi16 = () => page.getByTestId('review').locator('tr', { hasText: '問12' });
  await expect(multi16().locator('[data-summable]')).toBeChecked();
  await expect(multi16().getByRole('button', { name: /合計 3＋2＝5 を採用/ })).toBeVisible();
  await multi16().locator('[data-summable]').uncheck();
  await expect(multi16().getByRole('button', { name: /合計/ })).toHaveCount(0);
  await expect(multi16().getByTestId('merge-guide')).toContainText('合計できるか未確認');
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await tab(page, '③ 進捗・集約');
  await page.selectOption('#filter', 'all');
  await expect(multi16().locator('[data-summable]')).not.toBeChecked();
  await multi16().locator('[data-summable]').check();
  await multi16().getByRole('button', { name: /合計 3＋2＝5 を採用/ }).click();
  await multi16().getByRole('button', { name: 'この値で確定' }).click();
  await expect(multi16()).toContainText('確定済み（合計の候補）');
  // 合計で確定したあとに設定を外すと、確定値は残るが再確認が必要になり、出力しない
  await multi16().locator('[data-summable]').uncheck();
  await expect(multi16()).toContainText('前回の確定値（合計の候補。いまは使いません）');
  await expect(multi16()).toContainText('再確認');

  await tab(page, '④ 確認用Excel');
  await expect(page.getByTestId('plan-rows').locator('tr', { hasText: '問8 オンライン手続の利用率 ／ 回答' })).toContainText('12.5％');
  await expect(page.locator('table.tbl tr', { hasText: '取組状況 C16' }).first()).toContainText('単純合計できる項目として設定されていない');
});

// ---- 担当未確認と自課担当（Issue #34） ----
test('担当未確認が残る間は受付を始められず、一覧から原票のセルを開いて自課担当などに決めると始められる', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click();
  await expect(page.getByTestId('unconfirmed-count')).toHaveText('62');
  await expect(page.getByTestId('self-count')).toHaveText('0');
  await expect(page.locator('.sheet-tabs [role=tab]', { hasText: '基本情報' })).toContainText('未確認6');

  // 例の割当て（自課の基本情報を含む）の後、基本情報 D9 だけ担当未確認に戻す
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  await expect(page.getByTestId('self-count')).toHaveText('6');
  await page.locator('.sheet-tabs [role=tab]', { hasText: '基本情報' }).click();
  await expect(page.locator('#assign-grid td[data-ref=D9] .chip')).toHaveText('自課');
  await page.fill('#range-input', 'D9');
  await page.getByRole('button', { name: '選択', exact: true }).click();
  await page.locator('#sel-panel').getByRole('button', { name: '担当未確認に戻す' }).click();
  await expect(page.locator('#assign-grid td[data-ref=D9] .chip')).toHaveText('未確認');
  await expect(page.getByTestId('self-count')).toHaveText('5');
  await expect(page.getByTestId('unconfirmed')).toContainText('基本情報 D9');

  // ② 依頼：受付ボタンは押せず、理由と一覧が出る。処理側でも判定する
  await tab(page, '② 依頼');
  await expect(page.getByTestId('request-unconfirmed')).toHaveText('1');
  await expect(page.getByTestId('request-counts').locator('tr', { hasText: 'デジタル推進課' })).toContainText('5');
  await expect(page.getByRole('button', { name: '回答の受付を始める' })).toBeDisabled();
  await expect(page.getByTestId('open-blockers')).toContainText('まだ受付を始められません');
  await page.evaluate(() => { document.querySelector('[data-act=open]').disabled = false; });
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
  await expect(page.locator('#toast')).toContainText('まだ受付を始められません');
  expect(await page.evaluate(() => window.__poc.S.state.inquiry.opened)).toBe(false);

  // 一覧から原票の該当セルを選んだ状態で割当て画面へ移り、自課担当にする
  await page.getByTestId('unconfirmed-list').getByRole('button', { name: /基本情報 D9/ }).click();
  await expect(page.locator('.sheet-tabs [role=tab][aria-selected=true]')).toContainText('基本情報');
  await expect(page.locator('#sel-panel h2')).toContainText('基本情報 D9');
  await expect(page.locator('#assign-grid td[data-ref=D9]')).toHaveClass(/sel/);
  await page.locator('#sel-panel').getByRole('button', { name: /自課（デジタル推進課）が回答する/ }).click();
  await expect(page.getByTestId('unconfirmed-count')).toHaveText('0');
  await expect(page.getByTestId('self-count')).toHaveText('6');
  await tab(page, '② 依頼');
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
  await expect(page.locator('#request-text')).toBeVisible();

  // 受付開始後に担当未確認へ戻すと、回答・進捗・出力の対象から外れ、理由が表示される。再読み込み後も未確認のまま
  await tab(page, '① 割当て');
  await page.locator('.sheet-tabs [role=tab]', { hasText: '取組状況' }).click();
  await page.fill('#range-input', 'C5');
  await page.getByRole('button', { name: '選択', exact: true }).click();
  await page.locator('#sel-panel').getByRole('button', { name: '担当未確認に戻す' }).click();
  await expect(page.getByTestId('last-change')).toContainText('担当未確認');
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('unconfirmed-count')).toHaveText('1');
  await tab(page, '③ 進捗・集約');
  await expect(page.getByTestId('progress-unconfirmed')).toContainText('取組状況 C5');
  await expect(page.getByTestId('progress').locator('tr', { hasText: '市民課' })).toContainText('0 / 5');
  await tab(page, '④ 確認用Excel');
  await expect(page.locator('table.tbl tr', { hasText: '取組状況 C5' }).first()).toContainText('担当未確認');
  await pickDept(page, '市民課');
  await expect(field(page, '取組状況!C5')).toHaveCount(0);
});

test('旧形式で受付開始済みの保存データは、空の担当を自課担当に移行し、回答・提出値を保つ', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click();
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  await tab(page, '② 依頼');
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
  await tab(page, '③ 進捗・集約');
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '回答例を入力して全課を提出済みにする' }).click();
  await expect(page.getByTestId('progress').locator('tr', { hasText: 'デジタル推進課' }).locator('.badge')).toHaveText('提出済み');
  // 旧形式に戻す：担当の持ち方の版を消し、自課の項目を空の担当にする
  await page.evaluate(() => {
    const key = 'inquiry-workflow-poc/v1';
    const st = JSON.parse(localStorage.getItem(key));
    delete st.ownerModel;
    delete st.ownerMigration;
    for (const it of Object.values(st.items)) if (it.depts.length === 1 && it.depts[0] === 'dx') it.depts = [];
    localStorage.setItem(key, JSON.stringify(st));
  });
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('owner-migration')).toContainText('6項目を自課担当として移行しました');
  await expect(page.getByTestId('unconfirmed-count')).toHaveText('0');
  await expect(page.getByTestId('self-count')).toHaveText('6');
  await tab(page, '③ 進捗・集約');
  const dx = page.getByTestId('progress').locator('tr', { hasText: 'デジタル推進課' });
  await expect(dx.locator('.badge')).toHaveText('提出済み');
  await expect(dx).toContainText('6 / 6');
  await tab(page, '④ 確認用Excel');
  await expect(page.getByTestId('plan-rows').locator('tr', { hasText: '団体コード' })).toContainText('012345');
  // 案内を閉じても、再読み込みで移行し直さない
  await tab(page, '① 割当て');
  await page.getByRole('button', { name: '確認した（この案内を閉じる）' }).click();
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.getByTestId('owner-migration')).toHaveCount(0);
  expect(await page.evaluate(() => window.__poc.S.state.ownerModel)).toBe(2);
});

// ---- 複数課項目の内訳から課ごとに差し戻す（Issue #36） ----
test('複数課項目（問12）の内訳から市民課だけを差し戻し、再提出後に確定し直して出力する', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click();
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  await tab(page, '② 依頼');
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
  await tab(page, '③ 進捗・集約');
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '回答例を入力して全課を提出済みにする' }).click();
  await page.selectOption('#filter', 'all');
  const multi16 = () => page.getByTestId('review').locator('tr', { hasText: '問12' });
  const part = (dept) => multi16().locator(`li[data-part=${dept}]`);
  await multi16().getByRole('button', { name: /合計 3＋2＝5 を採用/ }).click();
  await multi16().getByRole('button', { name: 'この値で確定' }).click();
  await expect(multi16()).toContainText('確定済み');
  const zeimuRow = page.getByTestId('progress').locator('tr', { hasText: '税務課' });
  const zeimuBefore = await zeimuRow.textContent();

  // 1. 市民課の内訳からだけ差し戻す（対象の項目・課をダイアログで示す。やめると何も変わらない）
  await part('shimin').getByRole('button', { name: 'この課に差し戻す' }).click();
  await expect(page.locator('#dlg')).toContainText('取組状況 C16');
  await expect(page.getByTestId('return-dept')).toHaveText('市民課');
  await expect(page.getByTestId('return-scope')).toContainText('税務課の提出値・提出状態は変わりません');
  await page.getByRole('button', { name: 'やめる' }).click();
  expect(await page.evaluate(() => window.__poc.S.state.returns.length)).toBe(0);
  await part('shimin').getByRole('button', { name: 'この課に差し戻す' }).click();
  await page.fill('#return-reason', '窓口数を再確認してください');
  await page.getByRole('button', { name: '差し戻す', exact: true }).click();
  await expect(part('shimin')).toContainText('差戻し中（未解消）：窓口数を再確認してください');
  await expect(part('shimin').getByRole('button', { name: 'この課に差し戻す' })).toHaveCount(0);
  await expect(part('zeimu')).not.toContainText('差戻し');
  await expect(part('zeimu').getByRole('button', { name: 'この課に差し戻す' })).toBeVisible();
  await expect(page.getByTestId('progress').locator('tr', { hasText: '市民課' }).locator('.badge')).toHaveText('差戻し');
  await expect(zeimuRow).toHaveText(zeimuBefore);

  // 2. 市民課が4に直しても、再提出までは提出値3。確定値5は出力を保留し、待っている課が分かる
  await pickDept(page, '市民課');
  const returned = page.locator('.returns');
  await expect(returned).toContainText('窓口数を再確認してください');
  await returned.locator('[data-key="取組状況!C16"]').fill('4');
  await field(page, '取組状況!C5').fill('99');
  await role(page, 'とりまとめ部署');
  await tab(page, '④ 確認用Excel');
  await expect(page.locator('table.tbl tr', { hasText: '取組状況 C16' }).first()).toContainText('待っている課：市民課（この項目を差戻し中）');
  await expect(page.getByTestId('plan-rows').locator('tr', { hasText: '問1 オンライン申請に対応している手続の数 ／ 回答' })).toContainText('12');

  // 3. 市民課の再提出で合計候補は6。確定値5は再確定まで出力せず、6で確定し直すと出力する
  await pickDept(page, '市民課');
  await submitDept(page, '再提出する');
  await role(page, 'とりまとめ部署');
  await tab(page, '③ 進捗・集約');
  await page.selectOption('#filter', 'all');
  await expect(zeimuRow.locator('.badge')).toHaveText('提出済み');
  await expect(multi16()).toHaveAttribute('data-final-status', 'stale');
  await expect(part('shimin')).toContainText('再提出で修正（3 → 4）');
  await part('shimin').locator('summary', { hasText: '履歴' }).click();
  await expect(part('shimin').locator('.hist')).toContainText('窓口数を再確認してください');
  await multi16().getByRole('button', { name: /合計 4＋2＝6 を採用/ }).click();
  await multi16().getByRole('button', { name: 'この値で確定し直す' }).click();
  await tab(page, '④ 確認用Excel');
  await expect(page.getByTestId('plan-rows').locator('tr', { hasText: '問12' })).toContainText('6');
});

// ---- Excel範囲貼り付けの反映結果・エラー・取り消し（Issue #38） ----
async function pasteText(page, text) {
  await page.evaluate((t) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, text);
}
async function openFacilityTable(page) {
  await open(page);
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click();
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  await tab(page, '② 依頼');
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
  await pickDept(page, '施設管理課');
}

test('範囲貼り付け：右下F9に2×2を貼ると「4セル中1セル反映・3セルは表外」と表の近くに出て、取り消しで元に戻る', async ({ page }) => {
  await openFacilityTable(page);
  await field(page, '施設別実績!F9').fill('41000');
  await field(page, '施設別実績!F9').focus();
  await pasteText(page, '1\t2\n3\t4');
  await expect(field(page, '施設別実績!F9')).toHaveValue('1');
  await expect(field(page, '施設別実績!E9')).toHaveValue('');
  const result = page.getByTestId('paste-result');
  await expect(result.getByTestId('paste-summary')).toHaveText('貼り付け結果：4セル中1セル反映・3セルは表の外');
  await expect(page.locator('#toast')).toContainText('4セル中1セル反映');
  // 結果は表の近く（表の直後の領域）にあり、取り消しボタンが出る
  await expect(page.locator('.tbl-in-wrap + .tbl-errors + .paste-result')).toContainText('直前の貼り付けを取り消す');
  await result.getByRole('button', { name: '直前の貼り付けを取り消す' }).click();
  await expect(field(page, '施設別実績!F9')).toHaveValue('41000');
  await expect(result).toContainText('直前の貼り付けを取り消しました');
  await expect(page.locator('#done-count')).toHaveText('1');
  // 取り消し後の印刷・再読み込み後の保存値が一致する
  const printed = await printAnswers(page);
  await expect(printed.locator('tr', { hasText: '施設別実績 F9' }).locator('td').last()).toHaveText('41000');
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await pickDept(page, '施設管理課');
  await expect(field(page, '施設別実績!F9')).toHaveValue('41000');
  await expect(page.getByTestId('paste-result')).toHaveCount(0);
});

test('範囲貼り付け：数値・空欄・該当なし・不正な値の混在で、エラー件数と理由が表の近くに出て、直すと更新され、取り消しで以前の値を復元する', async ({ page }) => {
  await openFacilityTable(page);
  await field(page, '施設別実績!C5').fill('1');
  await field(page, '施設別実績!D5').fill('-');
  await field(page, '施設別実績!F5').fill('9');
  await field(page, '施設別実績!C5').focus();
  await pasteText(page, '100\t-\t12,O00\t\n5\tx\t\t7');
  const summary = page.getByTestId('paste-result').getByTestId('paste-summary');
  await expect(summary).toHaveText('貼り付け結果：8セル中8セル反映（うち入力エラー2セル）');
  await expect(page.getByTestId('paste-result')).toContainText('反映したセル数に含みます');
  await expect(field(page, '施設別実績!C5')).toHaveValue('100');
  await expect(field(page, '施設別実績!D5')).toHaveValue('-');
  await expect(field(page, '施設別実績!E5')).toHaveValue('12,O00');
  await expect(field(page, '施設別実績!F5')).toHaveValue('');
  await expect(field(page, '施設別実績!D6')).toHaveValue('x');
  await expect(field(page, '施設別実績!F6')).toHaveValue('7');
  // エラーの理由は、表の下の一覧に対象欄への移動付きで出る
  const errors = page.getByTestId('tbl-errors');
  await expect(errors).toContainText('入力に誤りのある欄 2件');
  await expect(errors).toContainText('値「12,O00」は数値で入力してください');
  await expect(errors).toContainText('値「x」は数値で入力してください');
  await errors.getByRole('button', { name: /施設別実績 E5/ }).click();
  await expect(field(page, '施設別実績!E5')).toBeFocused();
  // 手入力で直すと、一覧の理由・件数が更新される
  await field(page, '施設別実績!E5').fill('1200');
  await expect(errors).toContainText('入力に誤りのある欄 1件');
  await expect(errors).not.toContainText('12,O00');
  await field(page, '施設別実績!D6').fill('300');
  await expect(errors).toHaveText('');
  // 入力・修正のあとは、古い貼り付けは取り消せない
  await expect(page.getByTestId('paste-result')).toContainText('取り消せません');
  await expect(page.getByTestId('paste-result').getByRole('button', { name: '直前の貼り付けを取り消す' })).toHaveCount(0);
  // もう一度貼り付けて取り消すと、直前の状態（空欄・該当なしを含む）に戻る
  await field(page, '施設別実績!C5').focus();
  await pasteText(page, '7\t8\t9\t10');
  await page.getByTestId('paste-result').getByRole('button', { name: '直前の貼り付けを取り消す' }).click();
  await expect(field(page, '施設別実績!C5')).toHaveValue('100');
  await expect(field(page, '施設別実績!D5')).toHaveValue('-');
  await expect(field(page, '施設別実績!E5')).toHaveValue('1200');
  await expect(field(page, '施設別実績!F5')).toHaveValue('');
});

test('範囲貼り付け：「未入力・誤りだけ表示」中は反映せず案内する。差戻し中の欄は飛ばし、提出後は取り消せない', async ({ page }) => {
  await openFacilityTable(page);
  await field(page, '施設別実績!C5').fill('1');
  await field(page, '施設別実績!C5').focus();
  await page.locator('#only-missing').check();
  await page.locator('table.tbl-in input').first().focus();
  await pasteText(page, '7\t8\n9\t10');
  await expect(page.getByTestId('paste-result')).toContainText('貼り付けは反映していません');
  await expect(page.getByTestId('paste-result')).toContainText('すべての項目を表示');
  expect(await page.evaluate(() => Object.keys(window.__poc.S.state.answers).length)).toBe(1);
  await page.getByRole('button', { name: 'すべての項目を表示する' }).click();
  await expect(page.locator('#only-missing')).not.toBeChecked();

  // 全項目を入力して提出 → とりまとめ課が1欄を差し戻す
  for (const input of await page.locator('.tbl-in input').all()) await input.fill('10');
  await field(page, '取組状況!C17').fill('回答');
  await submitDept(page);
  await role(page, 'とりまとめ部署');
  await tab(page, '③ 進捗・集約');
  await page.selectOption('#filter', 'shisetsu');
  await page.getByTestId('review').locator('tr[data-item-row="施設別実績!D6"]').getByRole('button', { name: '差戻し' }).click();
  await page.fill('#return-reason', '確認してください');
  await page.getByRole('button', { name: '差し戻す', exact: true }).click();
  await pickDept(page, '施設管理課');
  // 差戻し中の課：差戻しの欄は飛ばし、ほかの欄は下書きとして入る。提出値は変わらない
  await field(page, '施設別実績!C6').focus();
  await pasteText(page, '21\t22\t23');
  await expect(page.getByTestId('paste-summary')).toHaveText('貼り付け結果：3セル中2セル反映・1セルは差戻し中のため入力できません（差戻しの欄で修正してください）');
  await expect(field(page, '施設別実績!C6')).toHaveValue('21');
  await expect(field(page, '施設別実績!E6')).toHaveValue('23');
  await role(page, 'とりまとめ部署');
  await tab(page, '④ 確認用Excel');
  await expect(page.getByTestId('plan-rows').locator('tr', { hasText: '施設別実績' }).filter({ has: page.locator('td:nth-child(2)', { hasText: /^C6$/ }) }).locator('.ans')).toHaveText('10');
  // 再提出すると、直前の貼り付けは取り消せない
  await pickDept(page, '施設管理課');
  await expect(page.getByTestId('paste-result')).toHaveCount(0); // 課の切替で結果は消える
  await field(page, '施設別実績!C6').focus();
  await pasteText(page, '31\t32\t33');
  await expect(page.getByTestId('paste-result').getByRole('button', { name: '直前の貼り付けを取り消す' })).toBeVisible();
  await page.locator('.returns [data-key="施設別実績!D6"]').fill('55'); // 差戻された欄は上の「差戻し」の欄で直す
  await expect(page.getByTestId('paste-result').getByRole('button', { name: '直前の貼り付けを取り消す' })).toHaveCount(0); // 入力で取り消せなくなる
  await field(page, '施設別実績!C6').focus();
  await pasteText(page, '41\t42\t43');
  await expect(page.getByTestId('paste-result').getByRole('button', { name: '直前の貼り付けを取り消す' })).toBeVisible();
  await page.getByRole('button', { name: '再提出前の確認へ →' }).click();
  await page.getByRole('button', { name: '再提出する', exact: true }).click();
  await expect(page.locator('.ans-head .badge')).toHaveText('提出済み');
  await expect(page.getByTestId('paste-result').getByRole('button', { name: '直前の貼り付けを取り消す' })).toHaveCount(0);
  expect(await page.evaluate(() => window.__poc.S.ui.pasteUndo)).toBeNull();
});

// ---- 出力前確認から確認・修正先へ移動し、戻って残件を確認する（Issue #40） ----
async function openedWithSample(page) {
  await open(page);
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click();
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  await tab(page, '② 依頼');
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
}
const pendingRow = (page, pos) => page.getByTestId('plan-pending-list').locator('tr', { hasText: pos });

test('出力前確認：問12の確定欄へ移動して確定し、戻ると書き込まない一覧から消えて件数が更新される。差戻し中の課だけを示す', async ({ page }) => {
  await openedWithSample(page);
  await tab(page, '③ 進捗・集約');
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '回答例を入力して全課を提出済みにする' }).click();
  await page.selectOption('#filter', 'fukushi'); // 問12（市民課・税務課）が隠れる絞り込み
  await tab(page, '④ 確認用Excel');
  const before = Number(await page.getByTestId('plan-pending').textContent());

  // 1. 確定値が未設定 → ③の該当確定欄へ（絞り込みは「すべて」に切り替わる）。移動だけでは確定しない
  await pendingRow(page, '取組状況 C16').getByRole('button', { name: '確定値を確認' }).click();
  await expect(page.locator('.tabs [aria-current=step]')).toHaveText('③ 進捗・集約');
  await expect(page.locator('#filter')).toHaveValue('all');
  await expect(page.locator('[data-final="取組状況!C16"]')).toBeFocused();
  await expect(page.locator('tr.nav-target')).toHaveAttribute('data-item-row', '取組状況!C16');
  expect(await page.evaluate(() => window.__poc.S.state.finals['取組状況!C16'])).toBeUndefined();
  const multi16 = page.getByTestId('review').locator('tr', { hasText: '問12' });
  await multi16.getByRole('button', { name: /合計 3＋2＝5 を採用/ }).click();
  await multi16.getByRole('button', { name: 'この値で確定' }).click();
  await page.getByTestId('back-to-output').click();
  await expect(page.locator('.tabs [aria-current=step]')).toHaveText('④ 確認用Excel（ドラフト）');
  await expect(page.getByTestId('plan-pending')).toHaveText(String(before - 1));
  await expect(pendingRow(page, '取組状況 C16')).toHaveCount(0);
  await expect(page.getByTestId('back-note')).toContainText('取組状況 C16 は解消し、書き込む項目になりました');
  await expect(page.getByTestId('back-to-output')).toHaveCount(0);

  // 2. 市民課だけ差し戻すと、問12は市民課の進捗だけを示す。修正せずに戻ると残件のまま
  await tab(page, '③ 進捗・集約');
  await multi16.locator('li[data-part=shimin]').getByRole('button', { name: 'この課に差し戻す' }).click();
  await page.fill('#return-reason', '窓口数を再確認してください');
  await page.getByRole('button', { name: '差し戻す', exact: true }).click();
  await tab(page, '④ 確認用Excel');
  const row16 = pendingRow(page, '取組状況 C16');
  await expect(row16.getByRole('button', { name: '市民課の進捗を確認' })).toBeVisible();
  await expect(row16.getByRole('button', { name: '税務課の進捗を確認' })).toHaveCount(0);
  await expect(row16.getByRole('button', { name: '内訳を確認' })).toBeVisible();
  await row16.getByRole('button', { name: '市民課の進捗を確認' }).click();
  await expect(page.locator('[data-dept-row=shimin]')).toBeFocused();
  await expect(page.locator('[data-dept-row=shimin] .badge')).toHaveText('差戻し');
  await page.getByTestId('back-to-output').click();
  await expect(page.getByTestId('back-note')).toContainText('取組状況 C16 はまだ書き込まない項目に残っています');
  await expect(page.getByTestId('back-note')).toContainText('市民課（この項目を差戻し中）');
  await expect(pendingRow(page, '取組状況 C16')).toBeFocused();

  // 4. 「注意」（差戻し中の市民課の前回提出値を使う項目）からも、回答の確認へ移動できる
  const caution = page.getByTestId('plan-cautions-list').locator('li', { hasText: '取組状況 C5' });
  await caution.getByRole('button', { name: '回答を確認' }).click();
  await expect(page.locator('tr.nav-target')).toHaveAttribute('data-item-row', '取組状況!C5');
  await expect(page.locator('tr.nav-target')).toBeFocused();
  await page.getByTestId('back-to-output').click();
  await expect(page.getByTestId('plan-cautions-list').locator('li', { hasText: '取組状況 C5' })).toBeFocused();
  await expect(page.getByTestId('back-note')).toContainText('取組状況 C5 は書き込みますが、注意が残っています');

  // 任意で前回提出が空欄の項目（取組状況 D7）は、注意に載っても書き込まない。戻ったときの案内も原票維持と示す
  const optional = page.getByTestId('plan-cautions-list').locator('li', { hasText: '取組状況 D7' });
  await expect(optional).toContainText('前回提出が空欄のため原票を維持');
  await optional.getByRole('button', { name: '回答を確認' }).click();
  await page.getByTestId('back-to-output').click();
  await expect(page.getByTestId('back-note')).toContainText('取組状況 D7 は原票を維持します（書き込みません）が、注意が残っています');
  await expect(page.getByTestId('plan-rows').locator('tr', { hasText: '取組状況' }).filter({ has: page.locator('td', { hasText: /^D7$/ }) })).toHaveCount(0);
});

test('出力前確認：受付前は②依頼へ、担当未確認は①の該当セルへ移動し、担当を決めて戻っても未提出の残件は解消扱いにならない', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click();
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  // 受付前：③では操作できないため、②依頼へ案内する
  await tab(page, '④ 確認用Excel');
  await pendingRow(page, '取組状況 C5').getByRole('button', { name: '② 依頼で受付を始める' }).click();
  await expect(page.locator('.tabs [aria-current=step]')).toHaveText('② 依頼');
  await expect(page.getByRole('button', { name: '回答の受付を始める' })).toBeFocused();
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
  await expect(page.getByTestId('back-to-output')).toBeVisible();
  await page.getByTestId('back-to-output').click();
  await expect(pendingRow(page, '取組状況 C5').getByRole('button', { name: '市民課の進捗を確認' })).toBeVisible();

  // 受付開始後に基本情報 D9 を担当未確認に戻す
  await tab(page, '① 割当て');
  await page.locator('.sheet-tabs [role=tab]', { hasText: '基本情報' }).click();
  await page.fill('#range-input', 'D9');
  await page.getByRole('button', { name: '選択', exact: true }).click();
  await page.locator('#sel-panel').getByRole('button', { name: '担当未確認に戻す' }).click();
  await tab(page, '④ 確認用Excel');
  const before = await page.getByTestId('plan-pending').textContent();
  await expect(pendingRow(page, '基本情報 D9')).toContainText('担当未確認');

  // 3. 担当未確認 → ①の該当シート・セルを選んだ状態で開く。自課担当にして戻ると、理由が「未提出」に変わり件数は同じ
  await pendingRow(page, '基本情報 D9').getByRole('button', { name: '担当を決める' }).click();
  await expect(page.locator('#sel-panel h2')).toContainText('選択中：基本情報 D9');
  await expect(page.locator('#assign-grid td.sel[data-ref=D9]')).toHaveCount(1);
  await page.locator('#sel-panel').getByRole('button', { name: /自課（デジタル推進課）が回答する/ }).click();
  await page.getByTestId('back-to-output').click();
  await expect(page.getByTestId('plan-pending')).toHaveText(before);
  await expect(page.getByTestId('back-note')).toContainText('基本情報 D9 はまだ書き込まない項目に残っています');
  await expect(page.getByTestId('back-note')).toContainText('デジタル推進課が未提出');

  // 自課の進捗 → 自課の回答へ移っても、出力前確認へ戻れる
  await pendingRow(page, '基本情報 D9').getByRole('button', { name: 'デジタル推進課（自課）の進捗を確認' }).click();
  await expect(page.locator('[data-dept-row=dx]')).toBeFocused();
  await page.locator('[data-dept-row=dx]').getByRole('button', { name: '自課の回答を入力する' }).click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'answer');
  await page.getByTestId('back-to-output').click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'coordinator');
  await expect(page.locator('.tabs [aria-current=step]')).toHaveText('④ 確認用Excel（ドラフト）');
  await expect(pendingRow(page, '基本情報 D9')).toBeFocused();
});

// ---- 受け渡しの表示（Issue #41：独立適用検証） ----
test('受け渡し：提出・確定・差戻しの前後で、渡す側・受け取る側・次に確認することが既存の状態どおりに変わる', async ({ page }) => {
  await openedWithSample(page);
  await tab(page, '③ 進捗・集約');
  const next = (dept) => page.locator(`[data-dept-row=${dept}] [data-testid=next-check]`);
  await expect(next('shimin')).toHaveText('市民課：回答を入力して提出する');
  await pickDept(page, '市民課');
  const relay = page.locator('.relay-sec [data-testid=relay]');
  await expect(relay.locator('.relay-from')).toContainText('市民課');
  await expect(relay.locator('.relay-to')).toContainText('デジタル推進課（とりまとめ）');
  await expect(relay.locator('.relay-arrow')).toHaveCount(1);

  // 全課提出後：課の次の作業はなく矢印を外す。問12は、とりまとめ部署が確定する
  await role(page, 'とりまとめ部署');
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '回答例を入力して全課を提出済みにする' }).click();
  await expect(next('shimin')).toHaveText('提出済み・この課の次の作業なし');
  await page.selectOption('#filter', 'all');
  const multi16 = page.getByTestId('review').locator('tr', { hasText: '問12' });
  await expect(multi16.getByTestId('multi-next')).toHaveText('次に確認デジタル推進課（とりまとめ）：各課の提出値を確認して確定値を確定する');
  // 未反映の入力（候補の採用だけ）では、確定済みの表示にしない
  await multi16.getByRole('button', { name: /合計 3＋2＝5 を採用/ }).click();
  await expect(multi16.getByTestId('multi-next')).toContainText('確定値を確定する');
  await multi16.getByRole('button', { name: 'この値で確定' }).click();
  await expect(multi16.getByTestId('multi-next')).toHaveText('確定済み。次の作業はありません');
  await expect(multi16.locator('.relay-arrow')).toHaveCount(0);

  // 市民課だけ差し戻すと、とりまとめ部署 → 市民課 の受け渡しになり、問12は市民課を待つ
  await multi16.locator('li[data-part=shimin]').getByRole('button', { name: 'この課に差し戻す' }).click();
  await page.fill('#return-reason', '窓口数を再確認してください');
  await page.getByRole('button', { name: '差し戻す', exact: true }).click();
  await expect(next('shimin')).toHaveText('市民課：差戻しに対応して再提出する');
  await expect(next('zeimu')).toHaveText('提出済み・この課の次の作業なし');
  await expect(multi16.getByTestId('multi-next')).toHaveText('次に確認市民課：有効な提出値を渡す（提出・再提出）');
  await pickDept(page, '市民課');
  await expect(relay.locator('.relay-from')).toContainText('デジタル推進課（とりまとめ）差戻し 1件');
  await expect(relay.locator('.relay-to')).toContainText('市民課');
  await page.locator('.returns [data-key="取組状況!C16"]').fill('4');
  await submitDept(page, '再提出する');
  await expect(relay.locator('.relay-arrow')).toHaveCount(0);
  await expect(relay).toContainText('提出済み。この課の次の作業はありません');
});

test('照合の札：同じセル位置の別シート・複数課の回答を、シート名・セル位置と回答課で見分ける（回答票と回答の確認で同じ札）', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click();
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).first().click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  await tab(page, '② 依頼');
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
  await tab(page, '③ 進捗・集約');
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '回答例を入力して全課を提出済みにする' }).click();
  await page.selectOption('#filter', 'all');
  const review = page.getByTestId('review');
  // 同じ C5 でも、シート名と組にした札で別の項目として残る（セル位置だけで同一としない）
  const c5 = review.locator('[data-tag$="!C5"]');
  await expect(c5).toHaveCount(2);
  await expect(review.locator('tr[data-item-row="取組状況!C5"] .tag')).toHaveText('シート 取組状況 セル C5');
  await expect(review.locator('tr[data-item-row="施設別実績!C5"] .tag')).toHaveText('シート 施設別実績 セル C5');
  // 複数課の項目：共有の札は1つ、内訳の各回答は回答課で特定する（全課の回答が残る）
  const multi17 = review.locator('tr[data-item-row="取組状況!C17"]');
  await expect(multi17.locator('td.pos .tag')).toHaveText('シート 取組状況 セル C17');
  await expect(multi17.locator('li[data-part] .tag-id')).toHaveText(['回答課 市民課', '回答課 税務課', '回答課 福祉課', '回答課 子育て支援課', '回答課 施設管理課']);
  // 課で絞り込んでも他課の回答は消えず、絞り込んだ課の回答に印と文字が付く
  await page.selectOption('#filter', 'zeimu');
  await expect(multi17.locator('li[data-part]')).toHaveCount(5);
  await expect(multi17.locator('li.part-match')).toHaveCount(1);
  await expect(multi17.locator('li[data-part=zeimu]')).toContainText('絞り込み中の課');
  await expect(review.locator('tr[data-item-row="取組状況!C5"]')).toHaveCount(0);
  // 回答票（控え）にも同じ札。複数課の項目には回答課を添え、単独担当の項目には添えない
  await pickDept(page, '税務課');
  await expect(page.locator('.field[data-field="取組状況!C17"] .field-tag .tag')).toHaveText('シート 取組状況 セル C17 回答課 税務課');
  await expect(page.locator('.field[data-field="取組状況!C9"] .field-tag .tag')).toHaveText('シート 取組状況 セル C9');
});

test('③進捗の入力済み（必須）の棒は全課共通の目盛りで描き、必須項目のない課は算出不可と示す', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '架空の原票を読み込む' }).click();
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '例の割当てを適用する' }).click();
  // 税務課の必須項目（C9:C10・C16:C17）をすべて任意にする → 税務課の必須は0件
  await page.getByRole('tab', { name: /取組状況/ }).click();
  for (const range of ['C9:C10', 'C16:C17']) {
    await page.fill('#range-input', range);
    await page.press('#range-input', 'Enter');
    await page.locator('#sel-panel').getByRole('button', { name: '任意項目にする' }).click();
  }
  await tab(page, '② 依頼');
  await page.getByRole('button', { name: '回答の受付を始める' }).click();
  await tab(page, '③ 進捗・集約');
  const progress = page.getByTestId('progress');

  // 各課の枠＝必須項目数、塗り＝入力済みを、同じ上限（必須項目数の最大）に対する長さで描く
  const lanes = async () => progress.locator('tr[data-dept-row]').evaluateAll((rows) => rows.map((tr) => {
    const cell = tr.querySelector('.lane-cell');
    const [done, required] = cell.firstChild.textContent.split('/').map((s) => Number(s.trim()));
    const w = (sel) => cell.querySelector(sel)?.getBoundingClientRect().width;
    return { dept: tr.dataset.deptRow, done, required, track: w('.lane-track'), req: w('.lane-req'), fill: w('.lane-done'), text: cell.textContent };
  }));
  const check = async () => {
    const all = await lanes();
    const max = Math.max(...all.map((l) => l.required));
    await expect(progress.locator('.lane-axis')).toContainText(`${max}件`);
    for (const l of all) {
      if (!l.required) {
        expect(l.track, `${l.dept}は棒を出さない`).toBeUndefined();
        expect(l.text).toContain('必須項目なし（割合は算出不可）');
        continue;
      }
      expect(l.text).toContain(`目盛り 0〜${max}件（全課共通）`);
      expect(Math.abs(l.req - (l.track - 2) * l.required / max), `${l.dept}の枠`).toBeLessThan(1.5);
      expect(Math.abs(l.fill - (l.track - 2) * l.done / max), `${l.dept}の塗り`).toBeLessThan(1.5);
    }
    return all;
  };
  const opened = await check();
  expect(opened.find((l) => l.dept === 'zeimu')).toMatchObject({ done: 0, required: 0 });
  expect(opened.every((l) => l.done === 0)).toBe(true);

  // 提出・提出取消し後の入力の変更に追従する
  await page.locator('summary', { hasText: 'デモ用ショートカット' }).click();
  await page.getByRole('button', { name: '回答例を入力して全課を提出済みにする' }).click();
  await expect(progress.locator('.badge', { hasText: '提出済み' })).toHaveCount(6);
  const submitted = await check();
  expect(submitted.filter((l) => l.required).every((l) => l.done === l.required)).toBe(true);

  await pickDept(page, '福祉課');
  await page.getByRole('button', { name: '提出を取り消して修正する' }).click();
  await field(page, '取組状況!C11').selectOption('');
  await role(page, 'とりまとめ部署');
  const fukushi = (await check()).find((l) => l.dept === 'fukushi');
  expect(fukushi.done).toBe(fukushi.required - 1);
});
