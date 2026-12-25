// samples/ の架空サンプルを作り直す。先に npm run build と npm run serve をしておく。
//   node field-photo-report/tools/make-samples.mjs [http://localhost:4173/poc-lab/]
import { chromium } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { withExif } from './exif-fixture.mjs';

const base = process.argv[2] ?? 'http://localhost:4173/poc-lab/';
const out = new URL('../samples/', import.meta.url);
const draw = await readFile(new URL('./draw.js', import.meta.url), 'utf8');

const SETS = {
  road: {
    info: { title: '市道みほん1号線 路面損傷状況（架空）', site: 'みほん市架空町1丁目地内', date: '2026-04-10', author: '道路維持担当（架空）' },
    plans: [['road-plan.png', '交差点付近', 'roadPlan', []]],
    photos: [
      ['street', 1600, 1200, '交差点西側', '起点側から見た全景', '', [0, 25, 80, 90, 28]],
      ['crack', 1600, 1200, '交差点西側', '舗装のひび割れ（延長 約3m）\n幅は最大で5mm程度', '次回点検時に再計測', [0, 64, 77, 90, 24]],
      ['pothole', 1600, 1200, '交差点西側', '路面の穴（約40cm×30cm、深さ約4cm）', '応急処置済み', [0, 72, 94, 35, 24]],
      ['pothole', 1200, 1600, '交差点西側', '路面の穴を近くから撮影', '', [2, 0, 0, 5, 24]],
      ['curb', 1600, 1200, '見本公民館前', '縁石のずれ（2個分）', '', [0, 172, 76, 45, 18]],
      ['gutter', 1600, 1200, 'みほん公園前', '側溝のふたの欠け', '通行の支障なし', [0, 185, 88, 160, 20]],
      ['street', 1200, 1600, 'みほん2号線', '北側から見た全景', '', null],
    ],
    shapes: [['damage', 84, 72, 26, 12, '舗装のひび割れ・穴'], ['damage', 180, 60, 18, 9, '縁石のずれ'], ['damage', 183, 96, 18, 9, '側溝ふたの欠け']],
    legend: { x: 140, y: 140.5 }, north: { x: 250, y: 22, angle: 0 }, perPage: 3,
  },
  facility: {
    info: { title: '見本集会所 修繕箇所（架空）', site: 'みほん市架空町2丁目', date: '2026-05-15', author: '施設管理担当（架空）' },
    plans: [['facility-plan-1f.png', '1階', 'floorPlan', [1]], ['facility-plan-2f.png', '2階', 'floorPlan', [2]]],
    photos: [
      ['room', 1600, 1200, '1階 集会室', '室内の全景', '', ['1階', 70, 80, 300, 30]],
      ['wall', 1600, 1200, '1階 集会室', '壁のひび割れ', '雨天時の漏水なし', ['1階', 30, 60, 0, 16]],
      ['door', 1200, 1600, '1階 和室', '出入口の戸の下部が破損', '', ['1階', 92, 95, 90, 16]],
      ['leak', 1600, 1200, '2階 会議室1', '天井の雨漏りの跡', '要詳細調査', ['2階', 45, 60, 20, 20]],
      ['window', 1600, 1200, '2階 会議室2', '窓ガラスのひび', '飛散防止フィルムで仮養生', ['2階', 130, 55, 60, 20]],
      ['floor', 1600, 1200, '2階 図書室', '床材のはがれ', '', ['2階', 125, 100, 130, 18]],
    ],
    shapes: [], legend: { x: 4, y: 219 }, north: null, perPage: 2,
  },
};

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const page = await browser.newPage();
await page.goto(`${base}field-photo-report/`);
// draw.js はこのリポジトリの中だけで使う道具なので、配備せずにここで読み込ませる
const drawUrl = `${base}field-photo-report/__draw.js`;
await page.route(drawUrl, (r) => r.fulfill({ contentType: 'text/javascript', body: draw }));
await mkdir(out, { recursive: true });
for (const [name, set] of Object.entries(SETS)) {
  const plans = await page.evaluate(async ([url, list]) => { const d = await import(url); return Promise.all(list.map(([, , fn, args]) => d.toBytes(d[fn](...args), 'image/png'))); }, [drawUrl, set.plans]);
  const photos = [];
  for (const [i, [kind, w, h]] of set.photos.entries()) {
    const raw = await page.evaluate(async ([url, a]) => { const d = await import(url); return d.toBytes(d.photo(...a), 'image/jpeg', 0.72); }, [drawUrl, [kind, w, h, 100 + i * 7, set.photos[i][3]]]);
    photos.push(withExif(Buffer.from(raw), { date: `${set.info.date.replaceAll('-', ':').replace(/\d\d$/, String(8 + (i >> 2)).padStart(2, '0'))} 10:0${i}:00` }));
  }
  for (const [i, b] of plans.entries()) await writeFile(new URL(set.plans[i][0], out), Buffer.from(b));
  for (const [i, b] of photos.entries()) await writeFile(new URL(`${name}-photo-${i + 1}.jpg`, out), b);

  const zip = await page.evaluate(async ([setIn, planBytes, photoBytes]) => {
    const M = await import('./src/model.js');
    const I = await import('./app/images.js');
    const F = await import('./src/project-file.js');
    const { pack } = await import('./app/files.js');
    const p = M.newProject();
    const images = new Map();
    p.info = setIn.info;
    p.output.perPage = setIn.perPage;
    p.sheets = [];
    for (const [i, [, sheetName]] of setIn.plans.entries()) {
      const img = await I.importBackground(new Blob([new Uint8Array(planBytes[i])]));
      const s = M.newSheet(sheetName, img.w > img.h ? 'landscape' : 'portrait');
      const id = `plan-${i + 1}`;
      images.set(id, img);
      M.fitBackground(s, id, img.w, img.h);
      Object.assign(s.legend, setIn.legend);
      if (setIn.north) s.north = { visible: true, ...setIn.north };
      if (i === 0) for (const [t, x, y, w, h, text] of setIn.shapes) s.shapes.push({ ...M.newShape(t, x, y, w, h), text });
      p.sheets.push(s);
    }
    for (const [i, [, , , place, desc, note]] of setIn.photos.entries()) {
      const { image, date } = await I.importPhoto(new Blob([new Uint8Array(photoBytes[i])]), true);
      const id = `photo-${i + 1}`;
      images.set(id, image);
      p.photos.push({ ...M.newPhoto(id, `sample-${i + 1}.jpg`, date), place, desc, note });
    }
    M.renumber(p);
    setIn.photos.forEach(([, , , , , , pos], i) => {
      if (!pos) return;
      const [at, x, y, angle, len] = pos;
      const sheet = typeof at === 'string' ? p.sheets.find((s) => s.name === at) : p.sheets[0];
      M.placePhoto(p, p.photos[i].id, at === 2 ? { pinId: p.photos[2].pinId, angle, len } : { sheetId: sheet.id, x, y, angle, len });
    });
    return [...pack(F.buildWorkFile(p, images))];
  }, [set, plans.map((b) => [...b]), photos.map((b) => [...b])]);
  await writeFile(new URL(`${name}.zip`, out), Buffer.from(zip));
  console.log(name, zip.length);
}
await browser.close();
