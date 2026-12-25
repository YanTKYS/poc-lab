// 家族・支援関係図PoC：入力→自動配置→編集→保存・再読込→出力を、ブラウザの操作で確かめる。データはすべて架空。
import { test as base, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { unzipSync, strFromU8 } from 'fflate';
import { addChild, addChildOf, addHousehold, addLink, addOrg, addPartner, addPerson, addUnion, ageOf, emptyDoc, parse, remove, serialize, setMember } from '../family-support-diagram/model.js';
import { arrange, familyLines, personRect } from '../family-support-diagram/layout.js';
import { buildScene, buildSheet } from '../family-support-diagram/scene.js';
import { overlaps } from '../family-support-diagram/geometry.js';
import { SAMPLES } from '../family-support-diagram/samples.js';

const BASE = 'http://localhost:4173/poc-lab/';
const test = base.extend({
  page: async ({ page }, use) => {
    const problems = [];
    page.on('request', (r) => { if (/^https?:/.test(r.url()) && !r.url().startsWith(`${BASE}family-support-diagram/`)) problems.push(`範囲外の通信: ${r.url()}`); });
    page.on('response', (r) => { if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`); });
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
    page.on('dialog', (d) => d.accept());
    await page.goto('family-support-diagram/');
    await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
    await use(page);
    expect(problems).toEqual([]);
    expect(await page.evaluate(async () => [localStorage.length, sessionStorage.length, document.cookie, (await indexedDB.databases()).length])).toEqual([0, 0, '', 0]);
  },
});

const button = (page, name) => page.getByRole('button', { name, exact: true });
const node = (page, id) => page.locator(`#world g[data-id="${id}"]:not(.halo)`).first();
async function download(page, click) {
  const wait = page.waitForEvent('download');
  await click();
  const file = await wait;
  return { name: file.suggestedFilename(), body: await readFile(await file.path()) };
}
const saved = async (page) => JSON.parse((await download(page, () => button(page, '保存').click())).body.toString('utf8'));
const symbol = (page, id) => node(page, id).locator('rect, ellipse, path:not([stroke=transparent])').first();
async function pick(page, id) {
  const b = await symbol(page, id).boundingBox();
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
}
async function drag(page, id, dx, dy) {
  const b = await symbol(page, id).boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2 + dy, { steps: 5 });
  await page.mouse.up();
}

// ---- データと配置 ----
const people = (doc) => doc.people.map((p) => ({ p, rect: personRect(doc, p, doc.pos.family[p.id], false) }));
/** 記号と文字が重ならず、婚姻線・親子線の端が正しい人物の記号に付いていること。 */
function checkFamily(doc) {
  const rects = people(doc);
  rects.forEach((a, i) => rects.slice(0, i).forEach((b) => expect(overlaps(a.rect, b.rect), `${a.p.name}と${b.p.name}の重なり`).toBe(false)));
  const lines = familyLines(doc, doc.pos.family);
  expect(lines.unions).toHaveLength(doc.unions.length);
  expect(lines.children).toHaveLength(doc.parentage.length);
  for (const v of lines.unions) expect([v.x1, v.x2].sort((a, b) => a - b)).toEqual([doc.pos.family[v.u.a].x, doc.pos.family[v.u.b].x].sort((a, b) => a - b));
  for (const { c, points } of lines.children) {
    const at = doc.pos.family[c.child];
    expect(Math.abs(points.at(-1).x - at.x)).toBeLessThanOrEqual(15);
    expect(points.at(-1).y).toBe(at.y - 22);
    const u = lines.unions.find((v) => v.u.id === c.union);
    if (u) { expect(points[0].y).toBe(u.bar); expect(points[0].x).toBeGreaterThan(u.x1); expect(points[0].x).toBeLessThan(u.x2); }
  }
}

test('サンプルの家族を、重なりや誤接続なく自動配置する', () => {
  for (const { make } of Object.values(SAMPLES)) checkFamily(make());
  const doc = SAMPLES.blended.make();
  const at = (name) => doc.pos.family[doc.people.find((p) => p.name === name).id];
  expect(at('曽祖母').y).toBeLessThan(at('祖母').y);
  expect(at('祖母').y).toBeLessThan(at('母').y);
  expect(at('前夫').y).toBe(at('母').y);
  expect(at('母').y).toBeLessThan(at('長女').y);
  // きょうだいは年長者を左、前の配偶者は左
  expect(at('長男').x).toBeLessThan(at('長女').x);
  expect(at('母').x).toBeLessThan(at('叔母').x);
  expect(at('前夫').x).toBeLessThan(at('母').x);
});

test('3回の婚姻、片親のみ、実親と養親の両方、きょうだい8人も配置できる', () => {
  const doc = emptyDoc();
  const p = (name, gender) => addPerson(doc, { name, gender }).id;
  const a = p('A', 'male');
  const us = ['B', 'C', 'D'].map((n, i) => addUnion(doc, a, p(n, 'female'), { status: i < 2 ? 'divorced' : 'current' }).id);
  us.forEach((u, i) => { for (let k = 0; k < [2, 1, 8][i]; k++) addChild(doc, p(`${i}-${k}`, 'unknown'), { union: u }); });
  addChild(doc, p('片親の子', 'female'), { parent: a });
  const foster = addUnion(doc, p('E', 'male'), p('F', 'female')).id;
  addChild(doc, doc.people.find((v) => v.name === '1-0').id, { union: foster }, 'adopted');
  arrange(doc);
  checkFamily(doc);
  expect(() => addChild(doc, a, { union: us[0] })).toThrow('本人や子孫');
  expect(() => addUnion(doc, doc.unions[0].b, a)).toThrow('登録済み');
});

test('人物や婚姻を消しても、残る親子関係は失われない', () => {
  const doc = emptyDoc();
  const m = addPerson(doc, { gender: 'female' }).id;
  const f = addPartner(doc, m).id;
  const k = addChildOf(doc, m).id;
  addHousehold(doc, [m, k]);
  addLink(doc, addOrg(doc).id, f);
  arrange(doc);
  const before = serialize(doc);
  remove(doc, f);
  expect(doc.parentage).toMatchObject([{ child: k, parent: m, union: '' }]);
  expect([doc.unions.length, doc.links.length, doc.pos.family[f]]).toEqual([0, 0, undefined]);
  const other = parse(before);
  remove(other, other.unions[0].id);
  expect(other.parentage.map((c) => c.parent).sort()).toEqual([m, f].sort());
});

test('同居の囲みは構成員だけを含み、エコマップの全要素が図に出る', () => {
  const inside = (p, loops) => loops.reduce((n, pts) => n + pts.filter((a, i) => { const b = pts[(i + 1) % pts.length]; return (a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x; }).length, 0) % 2 === 1;
  for (const { make } of Object.values(SAMPLES)) {
    const doc = make();
    const scene = buildScene(doc, 'genogram');
    for (const h of doc.households) {
      const loops = scene.groups.find((g) => g.id === h.id).hit;
      for (const p of doc.people) expect(inside(doc.pos.family[p.id], loops), `${h.label} ${p.name}`).toBe(h.members.includes(p.id));
    }
  }
  const doc = SAMPLES.support.make();
  for (const view of ['ecomap', 'combined']) {
    const { groups, hidden } = buildScene(doc, view);
    const ids = new Set(groups.map((g) => g.id));
    for (const v of [...doc.people, ...doc.orgs, ...doc.links]) expect(ids.has(v.id), `${view} ${v.id}`).toBe(true);
    expect(hidden).toEqual([]);
  }
  // 用紙からはみ出さない
  for (const view of ['genogram', 'ecomap', 'combined']) for (const paper of ['a4l', 'a4p', 'a3l']) {
    const s = buildSheet({ ...doc, paper }, view);
    for (const g of s.groups) for (const i of g.items) for (const q of i.pts || [i, { x: i.x + (i.w || 0), y: i.y + (i.h || 0) }]) {
      expect(q.x).toBeGreaterThan(30); expect(q.x).toBeLessThan(s.w - 30); expect(q.y).toBeGreaterThan(30); expect(q.y).toBeLessThan(s.h - 30);
    }
  }
});

/** 支援関係は、図に描かれるか、描けないことを警告するかのどちらかになる。 */
function drawnLinks(doc, view) {
  arrange(doc);
  const s = buildSheet(doc, view);
  const drawn = doc.links.filter((l) => s.groups.some((g) => g.id === l.id)).length;
  expect(drawn + s.warnings.filter((w) => w.includes('支援関係の線は')).length).toBe(doc.links.length);
  return { drawn, warnings: s.warnings };
}

test('世帯が空でも重複していても、描けない支援関係を黙って欠落させない', () => {
  const doc = emptyDoc();
  const a = addPerson(doc, { name: '甲さん', focus: true }).id;
  const h = addHousehold(doc, [a], '甲の世帯').id;
  const school = addOrg(doc, { name: '架空の学校' }).id;
  addLink(doc, school, h);
  // 線のある世帯は空にできず、データも変わらない
  const before = serialize(doc);
  expect(() => setMember(doc, h, a, false)).toThrow('最後の構成員は外せません');
  expect(() => remove(doc, a)).toThrow('最後の構成員は外せません');
  expect(serialize(doc)).toBe(before);
  expect(() => addLink(doc, school, addHousehold(doc, [], '空の世帯').id)).toThrow('構成員のいない世帯');
  // 線を消せば外せる
  const free = parse(before);
  remove(free, free.links[0].id);
  setMember(free, h, a, false);
  expect(free.households[0].members).toEqual([]);

  // 以前に保存した「空の世帯への線」は、捨てずに読み込んで警告する
  const old = JSON.parse(before);
  old.households[0].members = [];
  const loaded = parse(JSON.stringify(old));
  expect(loaded.links).toHaveLength(1);
  for (const view of ['ecomap', 'combined']) {
    const { drawn, warnings } = drawnLinks(loaded, view);
    expect(drawn).toBe(0);
    expect(warnings[0]).toMatch(/「架空の学校」と「甲の世帯」の支援関係の線は、「甲の世帯」に構成員がいないため/);
  }

  // 同じ人だけの世帯が2つ：エコマップでは後の世帯の円を描けない
  const twin = parse(before);
  const second = addHousehold(twin, [a], '乙の世帯').id;
  addLink(twin, school, second);
  expect(drawnLinks(twin, 'ecomap')).toMatchObject({ drawn: 1, warnings: [expect.stringContaining('全員ほかの世帯の円に入っている')] });
  expect(drawnLinks(twin, 'combined')).toEqual({ drawn: 2, warnings: [] });
  // 一部だけ重複：線は描かれ、円に入らない人を知らせる
  setMember(twin, second, addPerson(twin, { name: '乙さん' }).id, true);
  expect(drawnLinks(twin, 'ecomap')).toEqual({ drawn: 2, warnings: ['甲さんは「乙の世帯」にも登録されていますが、この図では「甲の世帯」の円だけに描いています。'] });
  expect(drawnLinks(parse(serialize(twin)), 'ecomap').drawn).toBe(2);
});

test('年齢は生年月日と作成日から計算し、不正な保存ファイルは理由を示して拒否する', () => {
  const doc = { ...emptyDoc(), date: '2026-04-01' };
  const age = (birth, more = {}) => ageOf(doc, { age: '', deceased: false, ...more, birth });
  expect([age('2015-04-01'), age('H27.4.2'), age('平成27年4月1日'), age('H27'), age('不明'), age('S40.1.1', { deceased: true }), age('H27.4.1', { age: '5か月' })]).toEqual(['11', '10', '11', '', '', '', '5か月']);
  const good = JSON.parse(serialize(SAMPLES.blended.make()));
  expect(parse(JSON.stringify(good))).toEqual(good);
  const broken = (fn) => { const d = structuredClone(good); fn(d); return () => parse(JSON.stringify(d)); };
  expect(() => parse('x')).toThrow('JSONとして読めない');
  expect(broken((d) => { d.format = 'other'; })).toThrow('このツールで保存したファイルではありません');
  expect(broken((d) => { d.version = 2; })).toThrow('対応していない');
  expect(broken((d) => { d.unions[0].a = 'p999'; })).toThrow('参照先');
  expect(broken((d) => { d.people[1].id = d.people[0].id; })).toThrow('ID');
  expect(broken((d) => { d.people[0].gender = '__proto__'; })).toThrow('性別等');
  expect(broken((d) => { d.pos.family.p1 = { x: 'a', y: 0 }; })).toThrow('位置');
});

// ---- 画面 ----
test('入力→自動配置→手動調整→保存・再読込で、内容と位置が保たれる', async ({ page }) => {
  await button(page, '人物を追加').click();
  await page.getByLabel('氏名または識別名（任意）').fill('本人');
  await page.getByLabel('年齢（任意）').fill('9');
  await button(page, '父母').click();
  await page.getByLabel('氏名または識別名（任意）').fill('父');
  await pick(page, 'p1');
  await button(page, 'きょうだい').click();
  await page.getByLabel('氏名または識別名（任意）').fill('妹');
  await button(page, 'この人の世帯を新しく作る').click();
  await page.getByLabel('本人', { exact: true }).check();
  let doc = await saved(page);
  expect(doc.people.map((p) => p.name)).toEqual(['本人', '父', '', '妹']);
  expect(doc.parentage.map((c) => c.union)).toEqual([doc.unions[0].id, doc.unions[0].id]);
  expect(doc.households[0].members).toEqual(['p6', 'p1']);
  checkFamily(doc);

  // 動かした後は、文字の修正でも人物の追加でも、ほかの人物が動かない
  await drag(page, 'p2', -90, -30);
  const moved = await saved(page);
  expect(moved.pos.family.p2).not.toEqual(doc.pos.family.p2);
  expect(moved.auto.family).toBe(false);
  await page.getByLabel('注記（任意）').fill('長い注記を後から追加しました');
  await button(page, 'きょうだい').click(); // 父の親2人ときょうだい1人が増える
  doc = await saved(page);
  expect(doc.people).toHaveLength(7);
  for (const id of Object.keys(moved.pos.family)) expect(doc.pos.family[id]).toEqual(moved.pos.family[id]);
  checkFamily(doc);

  // 線は人物に追従する
  const line = () => page.locator(`#world g[data-id="${doc.unions[0].id}"] path[stroke-width="1.6"]`).first().getAttribute('d');
  const d = await line();
  await drag(page, 'p2', -40, 0);
  expect(await line()).not.toBe(d);
  await button(page, '元に戻す').click();
  expect(await line()).toBe(d);
  await button(page, 'やり直す').click();
  expect(await line()).not.toBe(d);
  await button(page, '元に戻す').click();

  const file = await download(page, () => button(page, '保存').click());
  expect(file.name).toMatch(/^家族支援関係図_\d{8}_\d{4}\.json$/);
  await button(page, '新規').click();
  await expect(page.locator('#world g')).toHaveCount(0);
  await page.locator('#file').setInputFiles({ name: 'a.json', mimeType: 'application/json', buffer: file.body });
  await expect(page.locator('#status')).toContainText('ファイルを開きました');
  expect(await saved(page)).toEqual(JSON.parse(file.body));
});

test('支援関係を追加・変更し、3種類の図で人物を入力し直さずに使える', async ({ page }) => {
  await page.locator('#sample').selectOption('support');
  await expect(page.locator('#world g[data-kind=org]:not(.halo)')).toHaveCount(8);
  await button(page, '関係機関・関係者を追加').click();
  await page.getByLabel('名称').fill('放課後クラブ');
  await page.getByLabel('つなぐ相手').selectOption({ label: '長女' });
  await button(page, '線を追加').click();
  await page.getByLabel('線の種類').selectOption({ label: 'ストレス・葛藤のある関係' });
  await page.getByLabel('働きかけの方向').selectOption('both');
  await page.getByLabel('線に添える文字').fill('調整中');
  const doc = await saved(page);
  expect(doc.links.at(-1)).toMatchObject({ from: doc.orgs.at(-1).id, to: doc.people.find((p) => p.name === '長女').id, type: 'conflict', arrow: 'both', label: '調整中' });
  await expect(page.locator('#world')).toContainText('調整中');
  await expect(page.locator('#legend')).toContainText('ストレス・葛藤のある関係');
  await button(page, '組合せ').click();
  await expect(page.locator('#world g[data-kind=org]:not(.halo)')).toHaveCount(9);
  await expect(page.locator('#world g[data-kind=union]')).toHaveCount(1);
  await button(page, 'ジェノグラム').click();
  await expect(page.locator('#world g[data-kind=org]')).toHaveCount(0);
  await expect(page.locator('#world g[data-kind=person]')).toHaveCount(5);
  // Deleteキーは、図を操作しているときだけ人物を消す
  await pick(page, 'p2');
  await page.getByLabel('年齢（任意）').press('Delete');
  await expect(page.locator('#world g[data-kind=person]:not(.halo)')).toHaveCount(5);
  await pick(page, 'p2');
  await page.keyboard.press('Delete');
  await expect(page.locator('#world g[data-kind=person]:not(.halo)')).toHaveCount(4);
  await button(page, '元に戻す').click();
  await expect(page.locator('#world g[data-kind=person]:not(.halo)')).toHaveCount(5);
});

test('描けない支援関係を、画面と出力プレビューに示し、線が消える操作は理由を示して止める', async ({ page }) => {
  await button(page, '人物を追加').click();
  await page.getByLabel('氏名または識別名（任意）').fill('甲さん');
  await button(page, 'この人の世帯を新しく作る').click();
  await page.getByLabel('世帯の名前（任意）').fill('甲の世帯');
  await button(page, '関係機関・関係者を追加してつなぐ').click();
  await page.getByLabel('名称').fill('架空の学校');
  await button(page, 'エコマップ').click();
  await expect(page.locator('#world g[data-kind=link]')).toHaveCount(1);
  await pick(page, 'p1');
  await page.getByLabel('甲の世帯', { exact: true }).click();
  await expect(page.locator('#status')).toContainText('最後の構成員は外せません');
  await expect(page.getByLabel('甲の世帯', { exact: true })).toBeChecked();
  await button(page, '人物を削除').click();
  await expect(page.locator('#status')).toContainText('最後の構成員は外せません');
  const doc = await saved(page);
  expect([doc.people.length, doc.links.length, doc.households[0].members.length]).toEqual([1, 1, 1]);
  await expect(page.locator('#omitted')).toBeHidden();

  doc.households[0].members = [];
  await page.locator('#file').setInputFiles({ name: 'a.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc)) });
  await expect(page.locator('#omitted')).toContainText('「甲の世帯」に構成員がいない');
  await button(page, '印刷・出力').click();
  await expect(page.locator('#warning')).toContainText('この図に描かれていません');
  await button(page, '閉じる').click();
  // 画面の案内どおり構成員を加えると、線が描かれて警告が消える
  await pick(page, 'p1');
  await page.getByLabel('甲の世帯', { exact: true }).check();
  await expect(page.locator('#omitted')).toBeHidden();
  await expect(page.locator('#world g[data-kind=link]')).toHaveCount(1);
});

test('入力や読込データの文字を、HTMLとして解釈しない', async ({ page }) => {
  const evil = '<img src=x onerror="window.hacked=1"><script>window.hacked=1</script>&"\'';
  const doc = SAMPLES.support.make();
  doc.title = evil; doc.memo = evil;
  doc.people[0].name = evil; doc.orgs[0].name = evil; doc.links[0].label = evil; doc.households[0].label = evil;
  await page.locator('#file').setInputFiles({ name: 'a.json', mimeType: 'application/json', buffer: Buffer.from(serialize(doc)) });
  await expect(page.locator('#world')).toContainText('onerror');
  await pick(page, 'p1');
  await button(page, '印刷・出力').click();
  const svg = (await download(page, () => button(page, 'SVG').click())).body.toString('utf8');
  expect(svg).toContain('&lt;img');
  expect(svg).not.toContain('<img');
  const pptx = unzipSync((await download(page, () => button(page, 'PowerPoint').click())).body);
  expect(await page.evaluate((x) => new DOMParser().parseFromString(x, 'application/xml').querySelectorAll('parsererror').length, strFromU8(pptx['ppt/slides/slide1.xml']))).toBe(0);
  expect(await page.evaluate(() => [window.hacked, document.querySelectorAll('img').length])).toEqual([undefined, 0]);
});

test('PNG・SVG・PDF・編集可能なPPTXを、選んだ用紙で出力する', async ({ page }) => {
  await page.locator('#sample').selectOption('support');
  await button(page, '印刷・出力').click();
  await expect(page.locator('#preview svg')).toBeVisible();
  const png = await download(page, () => button(page, 'PNG').click());
  expect(png.name).toMatch(/^エコマップ_\d{8}_\d{4}\.png$/);
  expect([png.body.readUInt32BE(16), png.body.readUInt32BE(20)]).toEqual([3368, 2381]);
  await page.getByLabel('用紙').selectOption('a4p');
  const svg = (await download(page, () => button(page, 'SVG').click())).body.toString('utf8');
  expect(svg).toContain('width="210mm" height="297mm"');
  expect(svg).toContain('まちなかクリニック');

  const files = unzipSync((await download(page, () => button(page, 'PowerPoint').click())).body);
  const slide = strFromU8(files['ppt/slides/slide1.xml']);
  expect(Object.keys(files).filter((f) => /media|\.png/.test(f))).toEqual([]);
  expect(slide).not.toContain('<p:pic>');
  expect(slide).toContain('<a:t>まちなかクリニック</a:t>');
  const ids = [...slide.matchAll(/<p:cNvPr id="(\d+)"/g)].map((m) => m[1]);
  expect(new Set(ids).size).toBe(ids.length);
  const ends = [...slide.matchAll(/<a:(?:stCxn|endCxn) id="(\d+)"/g)].map((m) => m[1]);
  expect(ends).toHaveLength(20); // 10本の支援関係の両端が、図形に接続されている
  for (const id of ends) expect(ids).toContain(id);

  // 印刷（PDF保存）：選んだ用紙で1ページに収まる
  await page.evaluate(() => { window.print = () => { window.printed = true; }; });
  await button(page, '印刷・PDF保存').click();
  expect(await page.evaluate(() => window.printed)).toBe(true);
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
  const [, w, h] = /\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/.exec(pdf);
  expect(Math.abs(Number(w) - 595.3)).toBeLessThan(1.5);
  expect(Math.abs(Number(h) - 841.9)).toBeLessThan(1.5);
});
