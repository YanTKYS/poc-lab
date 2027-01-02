// 架空の見本画像（samples/）を作る。文字は BIZ UDGothic（SIL Open Font License）で描く。
//   node color-contrast/tools/make-samples.mjs
import { chromium } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';

const OUT = new URL('../samples/', import.meta.url);
const font = async (dir, file) => (await readFile(new URL(`../../node_modules/@expo-google-fonts/biz-udgothic/${dir}/${file}`, import.meta.url))).toString('base64');
const faces = `
@font-face { font-family: S; font-weight: 400; src: url(data:font/ttf;base64,${await font('400Regular', 'BIZUDGothic_400Regular.ttf')}); }
@font-face { font-family: S; font-weight: 700; src: url(data:font/ttf;base64,${await font('700Bold', 'BIZUDGothic_700Bold.ttf')}); }`;

const ROWS = [['R8-0101', '公園の使用許可', 'done'], ['R8-0102', '資料の閲覧', 'todo'], ['R8-0103', '物品の貸出し', 'done'], ['R8-0104', '会議室の予約', 'wait'], ['R8-0105', '施設の見学', 'todo']];
const MONTHS = ['4月', '5月', '6月', '7月', '8月', '9月'];
const A = [32, 41, 38, 52, 47, 60], B = [45, 36, 44, 39, 50, 42];
const STATE = { done: ['済', '○'], wait: ['確認中', '△'], todo: ['要対応', '×'] };

/** 同じ内容を、色だけに頼る作り（ok=false）と、直した作り（ok=true）で描く */
function dashboard(ok) {
  const color = ok ? { done: '#1b5e38', wait: '#7a4b00', todo: '#a3160f', a: '#0b4f9e', b: '#d98200' } : { done: '#3f9f45', wait: '#c98a1b', todo: '#d6483b', a: '#d6483b', b: '#3f9f45' };
  const state = (k) => (ok ? `<b style="color:${color[k]}">${STATE[k][1]} ${STATE[k][0]}</b>` : `<i style="background:${color[k]}"></i>`);
  const X = (i) => 50 + i * 82, Y = (v) => 210 - v * 2.9;
  const line = (v, c, dash) => `<polyline points="${v.map((n, i) => `${X(i)},${Y(n)}`).join(' ')}" fill="none" stroke="${c}" stroke-width="3" ${dash ? 'stroke-dasharray="9 6"' : ''}/>`;
  const dots = (v, c, square) => v.map((n, i) => (square ? `<rect x="${X(i) - 6}" y="${Y(n) - 6}" width="12" height="12" fill="#fff" stroke="${c}" stroke-width="3"/>` : `<circle cx="${X(i)}" cy="${Y(n)}" r="6" fill="${c}"/>`)).join('');
  const axis = MONTHS.map((m, i) => `<text x="${X(i)}" y="234" text-anchor="middle">${m}</text>`).join('') + '<path d="M28 210H480" stroke="#555"/>';
  const bars = MONTHS.map((m, i) => `<rect x="${X(i) - 26}" y="${Y(A[i])}" width="25" height="${210 - Y(A[i])}" fill="${color.a}"/><rect x="${X(i) + 1}" y="${Y(B[i])}" width="25" height="${210 - Y(B[i])}" fill="${color.b}"/>${ok ? `<text x="${X(i) - 14}" y="${Y(A[i]) - 5}" text-anchor="middle">${A[i]}</text><text x="${X(i) + 14}" y="${Y(B[i]) - 5}" text-anchor="middle">${B[i]}</text>` : ''}`).join('');
  const legend = ok ? '' : `<rect x="330" y="2" width="14" height="14" fill="${color.a}"/><text x="349" y="15">窓口</text><rect x="405" y="2" width="14" height="14" fill="${color.b}"/><text x="424" y="15">電子申請</text>`;
  const names = (y1, y2) => (ok ? `<text x="474" y="${y1}" fill="${color.a}" font-weight="700">窓口</text><text x="474" y="${y2}" fill="#8a4f00" font-weight="700">電子申請</text>` : '');
  return `<!doctype html><style>${faces}
    body { margin: 0; width: 1200px; font: 16px/1.6 S; color: #1b1f24; background: #fff; }
    header { padding: 14px 28px; background: ${ok ? '#0b4f9e' : '#8fc1ea'}; color: #fff; font-size: 22px; font-weight: 700; }
    main { padding: 16px 28px 24px; } h2 { margin: 6px 0 8px; font-size: 18px; }
    .sub { margin: 0; color: ${ok ? '#4a545f' : '#b4bac1'}; }
    table { width: 100%; border-collapse: collapse; } td, th { padding: 6px 12px; border-bottom: 1px solid #cfd5dd; text-align: left; } th { background: #eef1f5; }
    i { display: inline-block; width: 18px; height: 18px; border-radius: 50%; vertical-align: middle; }
    .charts { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin-top: 16px; } svg { width: 100%; font: 15px S; fill: #1b1f24; }
  </style><header>さくら野市 受付管理（架空）</header><main>
    <h2>受付の一覧</h2><p class="sub">要対応のものから順に処理してください。締切は受付日から5日以内です。</p>
    <table><tr><th>受付番号</th><th>件名</th><th>状態</th></tr>${ROWS.map(([n, t, k]) => `<tr><td>${n}</td><td>${t}</td><td>${state(k)}</td></tr>`).join('')}</table>
    <div class="charts">
      <div><h2>月別の件数</h2><svg viewBox="0 0 550 240">${legend}${bars}${axis}${ok ? `<rect x="330" y="2" width="14" height="14" fill="${color.a}"/><text x="349" y="15">窓口（左）</text><rect x="430" y="2" width="14" height="14" fill="${color.b}"/><text x="449" y="15">電子申請（右）</text>` : ''}</svg></div>
      <div><h2>件数の推移</h2><svg viewBox="0 0 550 240">${legend}${line(A, color.a)}${line(B, color.b, ok)}${ok ? dots(A, color.a) + dots(B, color.b, true) : ''}${axis}${names(Y(A[5]) + 5, Y(B[5]) + 5)}</svg></div>
    </div></main>`;
}

const transparent = `<style>${faces} body { margin: 0; font: 700 40px S; } div { display: inline-flex; gap: 24px; align-items: center; padding: 24px; }
  span { padding: 14px 26px; border-radius: 14px; } .a { background: #0b57d0; color: #fff; } .b { background: rgba(11, 87, 208, .5); color: #fff; } .c { color: rgba(0, 0, 0, .45); }</style>
  <div><span class="a">不透明</span><span class="b">半透明の面</span><span class="c">半透明の文字</span></div>`;

/** 写真のように、明るさが場所で変わり、細かいむらのある風景に文字を重ねる */
function photo() {
  const c = document.createElement('canvas'); c.width = 1200; c.height = 700;
  const g = c.getContext('2d');
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const fill = (stops, y0, y1) => { const s = g.createLinearGradient(0, y0, 0, y1); stops.forEach(([o, k]) => s.addColorStop(o, k)); return s; };
  g.fillStyle = fill([[0, '#3f7fc0'], [0.7, '#cfe4f2'], [1, '#f6efe0']], 0, 420); g.fillRect(0, 0, 1200, 700);
  g.filter = 'blur(14px)'; g.fillStyle = '#ffffffcc';
  for (let i = 0; i < 26; i++) { g.beginPath(); g.ellipse(rnd() * 1200, 60 + rnd() * 190, 40 + rnd() * 110, 12 + rnd() * 26, 0, 0, 7); g.fill(); }
  g.filter = 'none';
  [['#8fb0ad', 400, 60], ['#5f8f6a', 460, 46], ['#3c6b3f', 540, 34]].forEach(([k, base, amp], n) => {
    g.fillStyle = k; g.beginPath(); g.moveTo(0, 700);
    for (let x = 0; x <= 1200; x += 6) g.lineTo(x, base - amp * Math.sin(x / (170 - n * 35) + n * 2) - amp * 0.4 * Math.sin(x / 47 + n));
    g.lineTo(1200, 700); g.fill();
  });
  const d = g.getImageData(0, 0, 1200, 700);
  for (let i = 0; i < d.data.length; i += 4) { const v = (rnd() - 0.5) * 26; for (let j = 0; j < 3; j++) d.data[i + j] += v; }
  g.putImageData(d, 0, 0);
  g.fillStyle = '#fff'; g.font = '700 64px S'; g.fillText('さくら野市 秋の自然観察会', 60, 150);
  g.font = '400 30px S'; g.fillText('10月12日（月）午前9時 中央公園に集合（架空の催しです）', 64, 220);
  g.font = '700 40px S'; g.fillText('参加費は無料。雨の日は中止します。', 64, 640);
  return c.toDataURL('image/jpeg', 0.88);
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
for (const [name, ok] of [['before', false], ['after', true]]) {
  await page.setContent(dashboard(ok));
  await page.evaluate(() => document.fonts.ready);
  await page.locator('body').screenshot({ path: new URL(`${name}.png`, OUT).pathname });
}
await page.setContent(transparent);
await page.evaluate(() => document.fonts.ready);
await page.locator('div').screenshot({ path: new URL('transparent.png', OUT).pathname, omitBackground: true });
await page.setContent(`<style>${faces}</style><b style="font-family:S">あ</b><span style="font-family:S">あ</span>`);
await page.evaluate(() => document.fonts.ready);
await writeFile(new URL('photo.jpg', OUT), Buffer.from((await page.evaluate(photo)).split(',')[1], 'base64'));
await browser.close();
