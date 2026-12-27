// pdfme の配布物（@pdfme/*）に最初から埋め込まれている部品の版を特定し、licenses/embedded.txt を作る（公開しない）。
// pdfme の版を上げたときに実行する。build.mjs は、この結果と配布物が食い違えば止まる。
// 使い方: node pdf-mailmerge/tools/licenses.mjs（npm と GitHub から取得する。プロキシの環境では NODE_USE_ENV_PROXY=1）
//
// 1. 配布物のソースマップにある置き場所を、上流の同じ版の package-lock.json と突き合わせて版を決める
// 2. その版を npm から取り、埋め込まれたソースと1ファイルずつ比べる。1つでも違えば止める
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { LICENSES, copyrights, format, fullText, isLicense } from './notices.mjs';

const pdfme = path.resolve(LICENSES, '../../node_modules/@pdfme');
const { version } = JSON.parse(await readFile(path.join(pdfme, 'ui/package.json'), 'utf8'));

// 公開された 6.2.8 は、上流の lock と違う antd などで作られている。ソースが一致する版を npm で探した結果
const ACTUAL = {
  'node_modules/antd': '6.6.6', 'node_modules/@ant-design/colors': '8.0.1', 'node_modules/@ant-design/cssinjs': '2.1.2', 'node_modules/@ant-design/cssinjs-utils': '2.1.2',
  'node_modules/@ant-design/fast-color': '3.0.1', 'node_modules/@ant-design/icons': '6.3.4', 'node_modules/@rc-component/color-picker': '3.1.1', 'node_modules/@rc-component/portal': '2.2.1', 'node_modules/@rc-component/trigger': '3.10.1',
  'node_modules/antd/node_modules/@rc-component/checkbox': '2.0.0', 'node_modules/antd/node_modules/@rc-component/collapse': '1.2.0', 'node_modules/antd/node_modules/@rc-component/drawer': '1.4.2',
  'node_modules/antd/node_modules/@rc-component/input-number': '1.6.2', 'node_modules/antd/node_modules/@rc-component/rate': '1.0.1', 'node_modules/antd/node_modules/@rc-component/switch': '1.0.3',
};

const get = async (url) => { const r = await fetch(url); if (!r.ok) throw new Error(`${r.status} ${url}`); return Buffer.from(await r.arrayBuffer()); };
function untar(tgz) {
  const buf = gunzipSync(tgz), files = new Map();
  const field = (o, n) => buf.toString('utf8', o, o + n).replace(/\0[\s\S]*$/, '');
  let long = '';
  for (let o = 0; o + 512 <= buf.length && buf[o];) {
    const size = parseInt(field(o + 124, 12), 8) || 0, type = String.fromCharCode(buf[o + 156]), body = buf.subarray(o + 512, o + 512 + size);
    const name = long || [field(o + 345, 155), field(o, 100)].filter(Boolean).join('/');
    long = type === 'x' ? /\d+ path=(.*)\n/.exec(body.toString('utf8'))?.[1] ?? '' : type === 'L' ? body.toString('utf8').replace(/\0+$/, '') : '';
    if (type === '0' || type === '\0') files.set(name.replace(/^[^/]+\//, ''), body.toString('utf8'));
    o += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}
const norm = (s) => s.replace(/\/\/# sourceMappingURL=.*/g, '').replace(/\s+/g, '');

const packages = new Map();
const checked = {};
for (const p of await readdir(pdfme)) for (const f of await readdir(path.join(pdfme, p, 'dist'), { recursive: true })) {
  if (!f.endsWith('.map')) continue;
  const map = JSON.parse(await readFile(path.join(pdfme, p, 'dist', f), 'utf8'));
  let used = false;
  map.sources.forEach((s, i) => {
    const m = /((?:node_modules\/(?:@[^/]+\/)?[^/]+\/)*node_modules\/(?:@[^/]+\/)?[^/]+)\/(.*)/.exec(s.replaceAll('\0', '').split('?')[0]);
    if (!m) return;
    used = true;
    if (!packages.has(m[1])) packages.set(m[1], new Map());
    packages.get(m[1]).set(m[2], map.sourcesContent?.[i] ?? '');
  });
  if (used) { const js = `${p}/dist/${f.slice(0, -4)}`; checked[js] = createHash('sha256').update(await readFile(path.join(pdfme, js))).digest('hex'); }
}

const lock = JSON.parse(await get(`https://raw.githubusercontent.com/pdfme/pdfme/${version}/package-lock.json`)).packages;
const queue = [...packages.keys()].sort(), entries = [];
await Promise.all(Array.from({ length: 12 }, async () => {
  for (let key; (key = queue.shift());) {
    const name = key.replace(/^.*node_modules\//, ''), v = ACTUAL[key] ?? lock[key]?.version;
    if (!v) throw new Error(`${key}: 版が分かりません。`);
    const tgz = await get(!ACTUAL[key] ? lock[key].resolved : `https://registry.npmjs.org/${name}/-/${name.split('/').at(-1)}-${v}.tgz`);
    if (!ACTUAL[key] && `sha512-${createHash('sha512').update(tgz).digest('base64')}` !== lock[key].integrity) throw new Error(`${key}: ハッシュが違います。`);
    const files = untar(tgz), sources = packages.get(key);
    for (const [f, code] of sources) if (norm(files.get(f) ?? '') !== norm(code)) throw new Error(`${name} ${v}: 埋め込まれた ${f} と中身が違います。`);
    const text = await fullText(name, [...files].filter(([f]) => !f.includes('/') && isLicense(f)).map(([, t]) => t));
    entries.push({ name, version: v, license: JSON.parse(files.get('package.json')).license ?? 'MIT', text, copyrights: copyrights(sources.values()) });
  }
}));
entries.sort((a, b) => (`${a.name} ${a.version}` < `${b.name} ${b.version}` ? -1 : 1));
await writeFile(path.join(LICENSES, 'embedded.txt'), `pdfme ${version} の配布物に埋め込まれている部品のライセンス（${entries.length}件）\n版は、埋め込まれたソースと npm の配布物がすべて一致することを確かめて決めた。\n\n${format(entries)}`);
await writeFile(path.join(LICENSES, 'embedded.json'), `${JSON.stringify({ version, sha256: checked, packages: entries.map((e) => `${e.name}@${e.version}`) }, null, 1)}\n`);
console.log(`${entries.length}件、すべてのソースが一致`);
