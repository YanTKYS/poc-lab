// 相続関係説明図PoC。人物・関係の図示と情報の保持を確かめる（相続人の判定のテストではない）。内容はすべて架空。
// PowerPoint 実機・Windows の Edge/Chrome・閉域IIS での動作は対象外（inheritance-diagram/README.md を参照）。
import { test as base, expect } from '@playwright/test';
import { strFromU8, unzipSync } from 'fflate';
import { readFile } from 'node:fs/promises';
import { looksInvalid, parseDate } from '../inheritance-diagram/app/dates.js';
import { addCouple, addParent, addSibling, categories, check, newDoc, newPerson, parse, serialize } from '../inheritance-diagram/app/model.js';
import { SAMPLES } from '../inheritance-diagram/app/samples.js';
import { buildDiagram, buildPages, updatePositions } from '../inheritance-diagram/app/scene.js';

const BASE = 'http://localhost:4173/poc-lab/';
const test = base.extend({
  page: async ({ page }, use) => {
    const problems = [];
    page.on('request', (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(BASE)) problems.push(`外部・サブパス外: ${r.url()}`); });
    page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
    await page.goto('inheritance-diagram/');
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await use(page);
    // 入力内容をブラウザに残していない
    expect(await page.evaluate(async () => [localStorage.length, sessionStorage.length, (await indexedDB.databases()).length, document.cookie])).toEqual([0, 0, 0, '']);
    expect(problems).toEqual([]);
  },
});

const canvas = (page) => page.locator('#canvas');
const box = (page, name) => canvas(page).getByRole('button', { name, exact: true });
const saveTo = async (page, button) => {
  const wait = page.waitForEvent('download');
  await page.locator(button).click();
  const d = await wait;
  return { name: d.suggestedFilename(), path: await d.path(), data: await readFile(await d.path()) };
};
const openFile = (page, text, name = 'test.json') => page.locator('#file').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
const dialog = (page) => page.getByRole('dialog');
async function add(page, from, kind, name, { role = '', more = false, set = {} } = {}) {
  await page.locator('#people .pick', { hasText: from }).click();
  await page.locator('#right').getByRole('button', { name: kind }).click();
  await dialog(page).getByLabel('氏名・識別名（空欄可）').fill(name);
  await dialog(page).getByLabel('続柄（空欄可）').fill(role);
  for (const [k, v] of Object.entries(set)) await dialog(page).getByLabel(k).selectOption(v);
  await dialog(page).getByRole('button', { name: more ? '追加して続ける' : '追加', exact: true }).click();
}

// ---- 図の検査 -----------------------------------------------------------

const gap = (a1, a2, b1, b2) => Math.max(a1, b1) - Math.min(a2, b2);
const touch = (s, r, d) => gap(s.x1, s.x2, r.x1, r.x2) <= d && gap(s.y1, s.y2, r.y1, r.y2) <= d;
function audit(doc) {
  const g = buildDiagram(doc);
  const problems = g.overlaps.map(([a, b]) => `重なり ${a.name ?? a.lines} × ${b.name ?? b.lines}`);
  const boxes = g.items.filter((i) => i.t === 'box').map((b) => ({ ...b, x1: b.x, x2: b.x + b.w, y1: b.y, y2: b.y + b.h }));
  for (const r of g.lines) {
    // 線がひと続きで（交差での切れ目は9pxまで）、関係する全員だけにつながっている
    const seen = new Set([0]);
    for (const i of seen) r.segs.forEach((s, j) => { if (touch(r.segs[i], s, 13)) seen.add(j); });
    if (seen.size !== r.segs.length) problems.push(`線が途切れている ${r.name}`);
    const couple = r.type === 'child' && g.lines.find((x) => x !== r && x.id === r.id);
    if (couple && !r.segs.some((s) => couple.segs.some((c) => touch(s, c, 1)))) problems.push(`夫婦の線から出ていない ${r.name}`);
    const ends = couple ? r.ends.slice(2) : r.ends;
    for (const b of boxes) {
      const touches = r.segs.some((s) => touch(s, b, 0.6));
      if (touches !== ends.includes(b.id)) problems.push(`${touches ? '無関係の枠に接している' : '枠につながっていない'} ${r.name} / ${b.name}`);
    }
  }
  g.lines.forEach((a, i) => g.lines.slice(i + 1).forEach((b) => a.segs.forEach((s) => b.segs.forEach((t) => {
    const v = s.x1 === s.x2;
    if (v !== (t.x1 === t.x2)) return;
    const near = v ? Math.abs(s.x1 - t.x1) : Math.abs(s.y1 - t.y1);
    const len = v ? -gap(s.y1, s.y2, t.y1, t.y2) : -gap(s.x1, s.x2, t.x1, t.x2);
    if (near < 2.5 && len > 3) problems.push(`別の関係の線と重なる ${a.name} / ${b.name}`);
  }))));
  return problems;
}

test('見本5種を両方の向きで自動配置し、枠の重なり・線の誤接続・印刷での欠落がない', () => {
  for (const s of SAMPLES) for (const dir of ['LR', 'TB']) {
    const doc = s.make();
    doc.layout.dir = dir;
    updatePositions(doc, { structure: true });
    expect(audit(doc), `${s.name} ${dir}`).toEqual([]);
    for (const [paper, scale] of [['A4', 'auto'], ['A3', 'auto'], ['A4', 120]]) {
      Object.assign(doc.page, { paper, scale });
      const r = buildPages(doc);
      expect(r.placed, `${s.name} ${dir} ${paper} ${scale}`).toBe(r.total);
      const names = r.pages.flatMap((p) => p.objects).filter((o) => o.t === 'box' && o.id).map((o) => o.id);
      expect(new Set(names).size).toBe(doc.persons.length);
      if (scale === 'auto') expect(r.bodyPt).toBeGreaterThanOrEqual(6.99);
    }
  }
});

test('3回の婚姻・孫の養子・婿養子でも、線の誤接続がない', () => {
  for (const dir of ['LR', 'TB']) {
    const doc = newDoc();
    doc.layout.dir = dir;
    const P = (name) => newPerson(doc, { name }).id;
    const [r, w1, w2, w3, a, b, c, son, grand, f, m] = ['本人', '妻1', '妻2', '妻3', '子1', '子2', '子3', '婿', '孫', '父', '母'].map(P);
    [w1, w2, w3].forEach((w, i) => { addCouple(doc, r, w, i < 2 ? 'divorced' : 'married', `${i + 1}回目`); addParent(doc, r, [a, b, c][i]); addParent(doc, w, [a, b, c][i]); });
    addCouple(doc, c, son);
    [c, son].forEach((p) => addParent(doc, p, grand));
    addParent(doc, r, son, 'adoptive');
    addParent(doc, r, grand, 'adoptive');
    addCouple(doc, f, m);
    [f, m].forEach((p) => addParent(doc, p, r));
    updatePositions(doc, { structure: true });
    expect(audit(doc), dir).toEqual([]);
  }
});

test('日付の読み取りと、入力の食い違いの検出', () => {
  expect([parseDate('昭和64年1月7日'), parseDate('平成元年1月8日'), parseDate('R7.10.2'), parseDate('１９８９/１/８')]).toEqual([19890107, 19890108, 20251002, 19890108]);
  expect([looksInvalid('昭和64年1月8日'), looksInvalid('令和7年2月30日'), looksInvalid('昭和10年ごろ')]).toEqual([true, true, false]);
  const doc = newDoc();
  const p = newPerson(doc, { name: '架空 太郎', birth: '昭和20年1月1日', death: '昭和19年1月1日' });
  const c = newPerson(doc, { name: '架空 太郎', birth: '昭和10年1月1日' });
  expect(check(doc).map((x) => x.text).join()).toContain('被相続人とつながっていません');
  addParent(doc, p.id, c.id);
  const texts = check(doc).map((x) => x.text).join();
  for (const t of ['死亡日が出生日より前', '同じ氏名の人物が2人', 'より先か同じ日に生まれています']) expect(texts).toContain(t);
  expect(texts).not.toMatch(/相続人(です|になり)|持分|法定相続分/);
  expect(() => addParent(doc, c.id, p.id)).toThrow('子孫にあたる人');
});

test('未確認の関係だけを根拠に、区分を付けたり、きょうだいの線を省いたりしない', () => {
  const doc = newDoc();
  const P = (name) => newPerson(doc, { name }).id;
  const [root, father, brother, child, grand, wife, wifeMother] = ['本人', '父', '弟', '子', '孫', '相手', '相手の母'].map(P);
  const links = [addParent(doc, father, root, 'unconfirmed'), addParent(doc, father, brother, 'unconfirmed'), addParent(doc, root, child, 'unconfirmed')];
  addParent(doc, child, grand);
  const couple = addCouple(doc, root, wife, 'unconfirmed');
  addParent(doc, wifeMother, wife);
  const cats = () => { const c = categories(doc); return [father, brother, child, grand, wife, wifeMother].map((id) => c[id]); };
  expect(cats()).toEqual(Array(6).fill('unconfirmed'));

  // 確認済みのきょうだい関係は、親が未確認でも線を引き、区分も付ける
  addSibling(doc, root, brother);
  updatePositions(doc, { structure: true });
  expect(cats()[1]).toBe('sibling');
  const sibling = () => buildDiagram(doc).lines.filter((l) => l.type === 'sibling').length;
  expect(sibling()).toBe(1);
  expect(audit(doc)).toEqual([]);

  links.forEach((l) => { l.kind = 'birth'; });
  couple.status = 'married';
  expect(cats()).toEqual(['ascendant', 'sibling', 'descendant', 'descendant', 'spouse', 'other']);
  expect(sibling()).toBe(0);
});

test('氏名の不明と未確認の関係が、保存・再読込・出力でも区別され、確認済みに変えられる', async ({ page }) => {
  await page.getByRole('button', { name: '人物を追加' }).click();
  await page.locator('#right').getByLabel('氏名・識別名', { exact: true }).fill('架空 一');
  await add(page, '架空 一', '配偶者等を追加', '架空 二美', { role: '妻', set: { 関係: 'unconfirmed' } });
  await add(page, '架空 一', '子を追加', '架空 三郎', { role: '長男', set: { もう一方の親: '', 親子の種類: 'unconfirmed' } });
  await page.getByLabel('氏名・識別名の状態').selectOption('unknown');

  const unsure = ['氏名不明（架空 三郎）', '長男［関係未確認］', '妻［関係未確認］', '親子関係未確認 架空 一'];
  const outputs = async () => {
    const svg = (await saveTo(page, '#svg')).data.toString();
    const pptx = strFromU8(unzipSync((await saveTo(page, '#pptx')).data)['ppt/slides/slide1.xml']);
    await page.getByRole('button', { name: '印刷イメージ' }).click();
    const print = await page.locator('#preview').textContent();
    await page.getByRole('button', { name: '編集', exact: true }).click();
    return [await canvas(page).textContent(), svg, pptx, print];
  };
  // SVG と印刷は枠の幅で折り返すので、タグを除いてつなげて比べる
  const flat = (s) => s.replace(/<[^>]*>/g, '').replace(/\s/g, '');
  for (const out of await outputs()) for (const t of unsure) expect(flat(out)).toContain(flat(t));
  const saved = (await saveTo(page, '#save')).data.toString();
  await page.reload();
  await openFile(page, saved);
  await expect(box(page, '氏名不明（架空 三郎）')).toBeVisible();
  for (const out of await outputs()) for (const t of unsure) expect(flat(out)).toContain(flat(t));

  // 確認できたら、通常の表示に戻る
  await page.locator('#people .pick', { hasText: '架空 三郎' }).click();
  await page.getByLabel('氏名・識別名の状態').selectOption('known');
  await page.locator('#right .rel', { hasText: '親：架空 一' }).getByLabel('関係の種類').selectOption('birth');
  await page.locator('#people .pick', { hasText: '架空 二美' }).click();
  await page.locator('#right .rel', { hasText: '配偶者等：架空 一' }).getByLabel('関係の種類').selectOption('married');
  for (const out of await outputs()) { expect(flat(out)).toContain('架空三郎'); expect(flat(out)).not.toMatch(/不明|未確認/); }
});

test('空の状態から登録・作図し、修正、元に戻す・やり直しができる', async ({ page }) => {
  await page.getByRole('button', { name: '人物を追加' }).click();
  await page.locator('#right').getByLabel('氏名・識別名', { exact: true }).fill('架空 一');
  await add(page, '架空 一', '配偶者等を追加', '架空 二美', { role: '妻' });
  await add(page, '架空 一', '子を追加', '架空 三郎', { role: '長男', more: true });
  await expect(dialog(page).getByRole('status')).toContainText('架空 三郎 を追加しました');
  await dialog(page).getByLabel('氏名・識別名（空欄可）').fill('架空 四葉');
  await dialog(page).getByRole('button', { name: '追加', exact: true }).click();
  await add(page, '架空 三郎', '子を追加', '架空 五月', { role: '孫' });
  await add(page, '架空 一', 'きょうだいを追加', '架空 六郎', { role: '弟' });
  await page.locator('#people .pick', { hasText: '架空 一' }).click();
  await page.locator('#right').getByRole('button', { name: '父母を追加' }).click();
  await dialog(page).getByRole('button', { name: '追加', exact: true }).click();
  await expect(canvas(page).locator('[data-kind="box"]')).toHaveCount(8);

  // 未入力・未確認・不明・記載なしを区別して表示する
  await page.locator('#people .pick', { hasText: '架空 二美' }).click();
  await page.getByLabel('死亡の状態').selectOption('none');
  await page.locator('#right').getByRole('textbox', { name: '出生', exact: true }).fill('昭和20年ごろ');
  await page.getByLabel('出生の状態').selectOption('unconfirmed');
  await expect(box(page, '架空 二美')).toContainText('出生 昭和20年ごろ（未確認）死亡 記載なし');
  await page.getByLabel('死亡の状態').selectOption('unknown');
  await expect(box(page, '架空 二美')).toContainText('死亡 不明');
  await expect(box(page, '架空 四葉')).not.toContainText('出生');
  await page.locator('#settings').getByLabel('未入力の項目も示す').check();
  await expect(box(page, '架空 四葉')).toContainText('出生 （未入力）');

  // 続けて入力した文字は1回で戻る
  await page.locator('#right').getByRole('textbox', { name: '注記', exact: true }).pressSequentially('確認中');
  await expect(box(page, '架空 二美')).toContainText('※確認中');
  await page.locator('#undo').click();
  await expect(box(page, '架空 二美')).not.toContainText('※');
  await page.locator('#redo').click();
  await expect(box(page, '架空 二美')).toContainText('※確認中');
  // 関係の変更が線の種類と注記に反映される
  await page.locator('#right .rel', { hasText: '配偶者等：架空 一' }).getByLabel('関係の種類').selectOption('divorced');
  await expect(canvas(page).locator('[data-kind="label"]')).toHaveText('離婚');
});

test('手で動かすと線が追従し、内容の修正や人物の追加で配置が崩れず、保存・再読込で元どおりになる', async ({ page }) => {
  await page.locator('#sample').selectOption({ label: '見本2 再婚・養子' });
  const lines = () => canvas(page).locator('[data-kind="lines"]').evaluateAll((gs) => gs.map((g) => g.innerHTML).join());
  const before = await lines();
  const at = await box(page, '架空 美咲').boundingBox();
  await page.mouse.move(at.x + 40, at.y + 30);
  await page.mouse.down();
  await page.mouse.move(at.x + 200, at.y - 60, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('#layout-state')).toHaveText('手動で調整した配置');
  expect(await lines()).not.toBe(before);

  const doc1 = parse((await saveTo(page, '#save')).data.toString());
  await page.locator('#right').getByRole('textbox', { name: '注記', exact: true }).fill('住所は未確認');
  await add(page, '架空 美咲', '子を追加', '架空 蓮', { role: '孫' });
  const saved = await saveTo(page, '#save');
  const doc2 = parse(saved.data.toString());
  for (const [id, p] of Object.entries(doc1.layout.pos)) expect(doc2.layout.pos[id]).toEqual(p);
  expect(saved.name).toMatch(/^相続関係説明図_\d{8}-\d{4}\.json$/);

  const shown = await canvas(page).locator('svg').innerHTML();
  await page.reload();
  await expect(canvas(page)).toContainText('「人物を追加」で');
  await openFile(page, saved.data.toString());
  await expect(page.locator('#message')).toContainText('開きました');
  const plain = (s) => s.replace(/<rect[^>]*stroke="#0b57d0"[^>]*><\/rect>/g, '');
  expect(plain(await canvas(page).locator('svg').innerHTML())).toBe(plain(shown));
  expect(serialize(parse((await saveTo(page, '#save')).data.toString()))).toBe(serialize(doc2));
});

test('途中の人物を削除する前に、消える関係と、つながりを失う人物を示す', async ({ page }) => {
  await page.locator('#sample').selectOption({ label: '見本3 死亡した子とその子（複数世代）' });
  await page.locator('#people .pick', { hasText: '例示 誠' }).click();
  await page.locator('#right').getByRole('button', { name: '削除' }).click();
  await expect(dialog(page)).toContainText('実親子：例示 勝 → 例示 誠');
  await expect(dialog(page)).toContainText('例示 ひなた');
  await dialog(page).getByRole('button', { name: '削除する' }).click();
  await expect(page.locator('#checks')).toContainText('例示 ひなた：被相続人とつながっていません');
  await expect(box(page, '例示 ひなた')).toBeVisible();
  await page.locator('#undo').click();
  await expect(page.locator('#checks')).not.toContainText('つながっていません');
});

test('SVG・PNG・PPTX に全員が出て、図に出さない項目は含まれない', async ({ page }) => {
  await page.locator('#sample').selectOption({ label: '見本1 配偶者と子' });
  const names = ['見本 太郎', '見本 花子', '見本 一郎', '試験 さくら', '見本 二郎'];
  const svg = (await saveTo(page, '#svg')).data.toString();
  const pptx = unzipSync((await saveTo(page, '#pptx')).data);
  const slide = strFromU8(pptx['ppt/slides/slide1.xml']);
  for (const n of names) { expect(svg).toContain(n); expect(slide).toContain(n); }
  // 住所・本籍は初期設定では出さない
  for (const out of [svg, ...Object.values(pptx).map((b) => strFromU8(b))]) expect(out).not.toContain('架空県');
  // 画像の貼り付けではなく、文字入りの図形と線
  expect(Object.keys(pptx).some((f) => /media/.test(f))).toBe(false);
  expect(slide.match(/<p:sp>/g).length).toBeGreaterThan(5);
  expect(slide).toContain('name="婚姻 見本 太郎 ― 見本 花子"');
  expect(await page.evaluate((x) => new DOMParser().parseFromString(x, 'application/xml').querySelector('parsererror'), slide)).toBeNull();
  const png = (await saveTo(page, '#png')).data;
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  expect(png.readUInt32BE(16)).toBeGreaterThan(1000);

  await page.locator('#settings').getByLabel('住所').check();
  expect((await saveTo(page, '#svg')).data.toString()).toContain('最後の住所 架空県');
});

test('A4・A3 の印刷で、用紙の大きさと枚数がイメージどおりになる', async ({ page }) => {
  await page.locator('#sample').selectOption({ label: '見本5 人数が多い・長い文字' });
  await page.getByRole('button', { name: '印刷イメージ' }).click();
  for (const [paper, side, size] of [['A4', 'portrait', [595, 842]], ['A3', 'landscape', [1191, 842]]]) {
    await page.locator('#paper').selectOption(paper);
    await page.locator('#orientation').selectOption(side);
    const count = await page.locator('#preview svg').count();
    await expect(page.locator('#page-info')).toContainText(`${paper}${side === 'portrait' ? '縦' : '横'}・${count}枚`);
    const pdf = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString('latin1');
    const boxes = [...pdf.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(boxes).toHaveLength(count);
    for (const b of boxes) { expect(Math.abs(b[0] - size[0])).toBeLessThan(2); expect(Math.abs(b[1] - size[1])).toBeLessThan(2); }
  }
});

test('タグを含む文字は文字のまま表示し、壊れたファイルは開かない', async ({ page }) => {
  await page.locator('#sample').selectOption({ label: '見本1 配偶者と子' });
  const good = JSON.parse((await saveTo(page, '#save')).data.toString());
  const evil = '<img src=x onerror="window.hacked=1">&\u0001';
  const bad = structuredClone(good);
  bad.persons[0].name = evil;
  bad.title = '</text><script>window.hacked=1</script>';
  bad.persons[0].unknownField = 'x';
  await openFile(page, JSON.stringify(bad));
  await expect(box(page, '<img src=x onerror="window.hacked=1">&')).toBeVisible();
  const slide = strFromU8(unzipSync((await saveTo(page, '#pptx')).data)['ppt/slides/slide1.xml']);
  expect(slide).toContain('&lt;script&gt;');
  expect(await page.evaluate(() => [window.hacked, document.querySelector('#app img')])).toEqual([undefined, null]);
  expect(JSON.parse((await saveTo(page, '#save')).data.toString()).persons[0].unknownField).toBeUndefined();

  const cyclic = structuredClone(good);
  cyclic.parentLinks.push({ id: 'l900', parent: cyclic.persons[2].id, child: cyclic.persons[0].id, kind: 'birth', note: '' });
  const missing = structuredClone(good);
  missing.couples[0].b = 'p999';
  for (const [text, message] of [['{', '読み取れません'], ['{"a":1}', '保存ファイルではありません'], [JSON.stringify({ ...good, version: 99 }), '対応していません'], [JSON.stringify(cyclic), '子孫にあたる人'], [JSON.stringify(missing), '壊れています']]) {
    await openFile(page, text);
    await expect(page.locator('#message')).toContainText(message);
    await expect(canvas(page).locator('[data-kind="box"]')).toHaveCount(5);
  }
});
