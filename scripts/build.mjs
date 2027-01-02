// GitHub Pages / IIS 向けの静的ファイル一式を dist/ に出力する。
// 依存ライブラリは node_modules からコピーし、実行時に外部CDNを参照しない。
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { DIR as MODELS, fetchModels } from '../offline-ocr/tools/models.mjs';
import { buildMailmerge } from '../pdf-mailmerge/tools/build.mjs';
import { placeDuckdb } from '../duckdb-csv/tools/duckdb.mjs';

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const dist = path.join(root, 'dist');

// 公開するPoCフォルダ。新しいPoCを追加したらここに追記する。
const POCS = ['pele', 'pdf-stamp', 'family-support-diagram', 'accident-diagram', 'inheritance-diagram'];

const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));

async function installedVersion(name) {
  const p = path.join(root, 'node_modules', name, 'package.json');
  const { version } = JSON.parse(await readFile(p, 'utf8'));
  const expected = pkg.devDependencies[name];
  if (version !== expected) {
    throw new Error(`${name}: package.json は ${expected} 固定ですが、${version} がインストールされています`);
  }
  return version;
}

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
await cp(path.join(root, 'index.html'), path.join(dist, 'index.html'));
await writeFile(path.join(dist, '.nojekyll'), '');

for (const poc of POCS) {
  await cp(path.join(root, poc), path.join(dist, poc), {
    recursive: true,
    filter: (src) => !src.endsWith('.md'),
  });
}

// pele: 比較対象ライブラリを vendor/ に配置する
const vendor = path.join(dist, 'pele', 'vendor');
await mkdir(vendor, { recursive: true });
const modules = path.join(root, 'node_modules');
const versions = {
  pele: await installedVersion('pele'),
  mermaid: await installedVersion('mermaid'),
};
await cp(path.join(modules, 'pele/dist/pele.global.js'), path.join(vendor, 'pele.global.js'));
await cp(path.join(modules, 'pele/LICENSE'), path.join(vendor, 'LICENSE-pele.txt'));
await cp(path.join(modules, 'mermaid/dist/mermaid.min.js'), path.join(vendor, 'mermaid.min.js'));
await cp(path.join(modules, 'mermaid/LICENSE'), path.join(vendor, 'LICENSE-mermaid.txt'));
await writeFile(
  path.join(vendor, 'versions.js'),
  `window.VENDOR_VERSIONS = ${JSON.stringify(versions)};\n`,
);

// inquiry-workflow: 静的Webアプリ（app/）と、#14 で検証した Excel 入出力コード（src/）を配置する。
// 検証用の道具・テスト・実測結果・node_modules は公開しない。
const iw = path.join(root, 'inquiry-workflow');
const iwDist = path.join(dist, 'inquiry-workflow');
await mkdir(path.join(iwDist, 'lib'), { recursive: true });
await mkdir(path.join(iwDist, 'vendor'), { recursive: true });
await mkdir(path.join(iwDist, 'fixtures'), { recursive: true });
for (const f of ['index.html', 'style.css']) await cp(path.join(iw, f), path.join(iwDist, f));
await cp(path.join(iw, 'app'), path.join(iwDist, 'app'), { recursive: true });
// src/*.mjs は Node のテストと共通のコード。拡張子だけ .js にそろえて配信する
for (const f of ['ooxml', 'xlsx-layout', 'xlsx-patch', 'xlsx-verify']) {
  const code = await readFile(path.join(iw, 'src', `${f}.mjs`), 'utf8');
  await writeFile(path.join(iwDist, 'lib', `${f}.js`), code.replace(/from '\.\/([\w-]+)\.mjs'/g, "from './$1.js'"));
}
// 架空の原票と回答例（デモ用）だけを置く
for (const f of ['genpyo.xlsx', 'answers.json']) await cp(path.join(iw, 'fixtures', f), path.join(iwDist, 'fixtures', f));
versions.fflate = await installedVersion('fflate');
await cp(path.join(modules, 'fflate/esm/browser.js'), path.join(iwDist, 'vendor', 'fflate.js'));
await cp(path.join(modules, 'fflate/LICENSE'), path.join(iwDist, 'vendor', 'LICENSE-fflate.txt'));

// office-layout: 画面・処理・架空のサンプルだけを配置する。検証用の道具と fixtures は公開しない。
const ol = path.join(root, 'office-layout');
const olDist = path.join(dist, 'office-layout');
await mkdir(path.join(olDist, 'vendor'), { recursive: true });
for (const f of ['index.html', 'style.css', 'app', 'src', 'samples']) await cp(path.join(ol, f), path.join(olDist, f), { recursive: true });
await cp(path.join(modules, 'fflate/esm/browser.js'), path.join(olDist, 'vendor', 'fflate.js'));
await cp(path.join(modules, 'fflate/LICENSE'), path.join(olDist, 'vendor', 'LICENSE-fflate.txt'));

// accident-diagram: 背景PDFの描画に使う PDF.js（古いブラウザ向けのビルド）を vendor/ に配置する。
// IIS が既定で配信しない拡張子（.mjs・.bcmap）は、.js・.bin に変える。
const adVendor = path.join(dist, 'accident-diagram', 'vendor');
const pdfjs = path.join(modules, 'pdfjs-dist');
await mkdir(path.join(adVendor, 'cmaps'), { recursive: true });
versions.pdfjs = await installedVersion('pdfjs-dist');
for (const f of ['pdf', 'pdf.worker']) await cp(path.join(pdfjs, `legacy/build/${f}.min.mjs`), path.join(adVendor, `${f}.min.js`));
await cp(path.join(pdfjs, 'LICENSE'), path.join(adVendor, 'LICENSE-pdfjs.txt'));
await cp(path.join(pdfjs, 'cmaps/LICENSE'), path.join(adVendor, 'cmaps', 'LICENSE-cmaps.txt'));
for (const f of await readdir(path.join(pdfjs, 'cmaps'))) {
  if (f.endsWith('.bcmap')) await cp(path.join(pdfjs, 'cmaps', f), path.join(adVendor, 'cmaps', f.replace(/\.bcmap$/, '.bin')));
}

// field-photo-report: 画面・処理・架空のサンプルと、fflate・PDF.js を配置する。検証用の道具は公開しない。
const fp = path.join(root, 'field-photo-report');
const fpVendor = path.join(dist, 'field-photo-report', 'vendor');
await mkdir(path.join(fpVendor, 'pdfjs'), { recursive: true });
for (const f of ['index.html', 'style.css', 'app', 'src', 'samples']) await cp(path.join(fp, f), path.join(dist, 'field-photo-report', f), { recursive: true });
await cp(path.join(modules, 'fflate/esm/browser.js'), path.join(fpVendor, 'fflate.js'));
await cp(path.join(modules, 'fflate/LICENSE'), path.join(fpVendor, 'LICENSE-fflate.txt'));
await cp(path.join(pdfjs, 'LICENSE'), path.join(fpVendor, 'LICENSE-pdfjs.txt'));
for (const f of ['pdf', 'pdf.worker']) await cp(path.join(pdfjs, 'legacy/build', `${f}.min.mjs`), path.join(fpVendor, 'pdfjs', `${f}.min.js`));
// 日本語の文字対応表と標準フォント。IIS が既定で配信しない拡張子には .bin を付ける
for (const d of ['cmaps', 'standard_fonts']) {
  await mkdir(path.join(fpVendor, 'pdfjs', d), { recursive: true });
  for (const f of await readdir(path.join(pdfjs, d))) await cp(path.join(pdfjs, d, f), path.join(fpVendor, 'pdfjs', d, f.startsWith('LICENSE') ? `${f}.txt` : `${f}.bin`));
}

// chronology: 画面・処理・架空の取り込み用ファイルと、fflate を配置する。検証用の道具は公開しない。
const cr = path.join(root, 'chronology');
const crVendor = path.join(dist, 'chronology', 'vendor');
await mkdir(crVendor, { recursive: true });
for (const f of ['index.html', 'style.css', 'app', 'src', 'samples']) await cp(path.join(cr, f), path.join(dist, 'chronology', f), { recursive: true });
await cp(path.join(modules, 'fflate/esm/browser.js'), path.join(crVendor, 'fflate.js'));
await cp(path.join(modules, 'fflate/LICENSE'), path.join(crVendor, 'LICENSE-fflate.txt'));

// qpdf-wasm: 画面・見本・自前でビルドした qpdf と、PDF.js を配置する。検証用の道具と test-data は公開しない。
const qw = path.join(root, 'qpdf-wasm');
const qwDist = path.join(dist, 'qpdf-wasm');
await mkdir(path.join(qwDist, 'vendor', 'pdfjs'), { recursive: true });
for (const f of ['index.html', 'style.css', 'app', 'samples', 'vendor']) await cp(path.join(qw, f), path.join(qwDist, f), { recursive: true });
await cp(path.join(pdfjs, 'LICENSE'), path.join(qwDist, 'vendor', 'licenses', 'pdfjs-LICENSE.txt'));
for (const f of ['pdf', 'pdf.worker']) await cp(path.join(pdfjs, 'legacy/build', `${f}.min.mjs`), path.join(qwDist, 'vendor', 'pdfjs', `${f}.min.js`));
for (const d of ['cmaps', 'standard_fonts']) {
  await mkdir(path.join(qwDist, 'vendor', 'pdfjs', d), { recursive: true });
  for (const f of await readdir(path.join(pdfjs, d))) await cp(path.join(pdfjs, d, f), path.join(qwDist, 'vendor', 'pdfjs', d, f.startsWith('LICENSE') ? `${f}.txt` : `${f}.bin`));
}

// offline-ocr: 画面・処理と、OCRの実行環境・モデルを配置する。試験データと道具は公開しない。
// モデルは版とSHA-256を固定して取得する（offline-ocr/tools/models.mjs）。NDLOCR-Lite は OCR_NDL=1 のときだけ入れる。
const oc = path.join(root, 'offline-ocr');
const ocVendor = path.join(dist, 'offline-ocr', 'vendor');
const ndl = process.env.OCR_NDL === '1';
await fetchModels({ ndl });
for (const d of ['ort', 'models', 'licenses', 'tesseract/core', 'tesseract/lang', 'pdfjs']) await mkdir(path.join(ocVendor, d), { recursive: true });
for (const f of ['index.html', 'style.css', 'app', 'src']) await cp(path.join(oc, f), path.join(dist, 'offline-ocr', f), { recursive: true, filter: (src) => !src.endsWith('score.js') });
await writeFile(path.join(ocVendor, 'engines.js'), `window.OCR_ENGINES = ${JSON.stringify({ ndl })};\n`);
for (const n of ['tesseract.js', '@tesseract.js-data/jpn', '@tesseract.js-data/jpn_vert', 'onnxruntime-web']) versions[n] = await installedVersion(n);
for (const [from, to] of [['ort.wasm.min.mjs', 'ort.min.js'], ['ort-wasm-simd-threaded.mjs', 'ort-wasm.js'], ['ort-wasm-simd-threaded.wasm', 'ort-wasm.bin']]) await cp(path.join(modules, 'onnxruntime-web/dist', from), path.join(ocVendor, 'ort', to));
for (const f of ['pp-det.bin', 'pp-rec.bin', 'pp-dict.txt', ...(ndl ? ['ndl-det.bin', 'ndl-r30.bin', 'ndl-r50.bin', 'ndl-r100.bin', 'ndl-dict.txt'] : [])]) await cp(path.join(MODELS, f), path.join(ocVendor, 'models', f));
for (const f of ['pp-LICENSE.txt', 'pp-MODEL_LICENSES.txt', ...(ndl ? ['ndl-LICENCE.txt'] : [])]) await cp(path.join(MODELS, f), path.join(ocVendor, 'licenses', f));
await cp(path.join(modules, 'tesseract.js/dist/tesseract.esm.min.js'), path.join(ocVendor, 'tesseract', 'tesseract.min.js'));
await cp(path.join(modules, 'tesseract.js/dist/worker.min.js'), path.join(ocVendor, 'tesseract', 'worker.min.js'));
for (const f of ['', '-simd', '-relaxedsimd']) await cp(path.join(modules, `tesseract.js-core/tesseract-core${f}-lstm.wasm.js`), path.join(ocVendor, 'tesseract/core', `tesseract-core${f}-lstm.wasm.js`));
for (const l of ['jpn', 'jpn_vert']) await cp(path.join(modules, `@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`), path.join(ocVendor, 'tesseract/lang', `${l}.traineddata.gz`));
await cp(path.join(oc, 'licenses'), path.join(ocVendor, 'licenses'), { recursive: true });
await cp(path.join(modules, 'tesseract.js/LICENSE.md'), path.join(ocVendor, 'licenses', 'tesseract.js-LICENSE.txt'));
await cp(path.join(modules, 'tesseract.js-core/LICENSE'), path.join(ocVendor, 'licenses', 'tesseract.js-core-LICENSE.txt'));
await cp(path.join(pdfjs, 'LICENSE'), path.join(ocVendor, 'licenses', 'pdfjs-LICENSE.txt'));
for (const f of ['pdf', 'pdf.worker']) await cp(path.join(pdfjs, 'legacy/build', `${f}.min.mjs`), path.join(ocVendor, 'pdfjs', `${f}.min.js`));
for (const d of ['cmaps', 'standard_fonts']) {
  await mkdir(path.join(ocVendor, 'pdfjs', d), { recursive: true });
  for (const f of await readdir(path.join(pdfjs, d))) await cp(path.join(pdfjs, d, f), path.join(ocVendor, 'pdfjs', d, f.startsWith('LICENSE') ? `${f}.txt` : `${f}.bin`));
}

// publish-check: 画面・処理・架空の見本と、fflate・exifr・PDF.js を配置する。検証用の道具と試験データは公開しない。
const pc = path.join(root, 'publish-check');
const pcVendor = path.join(dist, 'publish-check', 'vendor');
await mkdir(path.join(pcVendor, 'pdfjs', 'cmaps'), { recursive: true });
for (const f of ['index.html', 'style.css', 'app', 'src', 'samples']) await cp(path.join(pc, f), path.join(dist, 'publish-check', f), { recursive: true });
await installedVersion('exifr');
await cp(path.join(modules, 'exifr/dist/full.esm.js'), path.join(pcVendor, 'exifr.js'));
await cp(path.join(modules, 'exifr/LICENSE'), path.join(pcVendor, 'LICENSE-exifr.txt'));
await cp(path.join(modules, 'fflate/esm/browser.js'), path.join(pcVendor, 'fflate.js'));
await cp(path.join(modules, 'fflate/LICENSE'), path.join(pcVendor, 'LICENSE-fflate.txt'));
await cp(path.join(pdfjs, 'LICENSE'), path.join(pcVendor, 'LICENSE-pdfjs.txt'));
for (const f of ['pdf', 'pdf.worker']) await cp(path.join(pdfjs, 'legacy/build', `${f}.min.mjs`), path.join(pcVendor, 'pdfjs', `${f}.min.js`));
for (const f of await readdir(path.join(pdfjs, 'cmaps'))) await cp(path.join(pdfjs, 'cmaps', f), path.join(pcVendor, 'pdfjs', 'cmaps', f.startsWith('LICENSE') ? `${f}.txt` : `${f}.bin`));

// pdf-mailmerge: 画面・処理・架空の見本と、pdfme（esbuild でまとめる）・書体・PDF.js・fflate を配置する。検証用の道具は公開しない。
for (const n of ['@pdfme/common', '@pdfme/generator', '@pdfme/pdf-lib', '@pdfme/schemas', '@pdfme/ui', '@expo-google-fonts/biz-udgothic', '@expo-google-fonts/biz-udmincho', 'esbuild']) versions[n] = await installedVersion(n);
await buildMailmerge({ root, dist, modules });

// duckdb-csv: 画面・処理・架空の見本と fflate を配置する。検証用の道具は公開しない。
// DuckDB-Wasm（約36MB）は採用見送りのため、比較用に DUCKDB=1 を付けたときだけ入れる。
const dc = path.join(root, 'duckdb-csv');
const dcVendor = path.join(dist, 'duckdb-csv', 'vendor');
const duckdb = process.env.DUCKDB === '1';
await mkdir(path.join(dcVendor, 'licenses'), { recursive: true });
for (const f of ['index.html', 'style.css', 'app', 'src', 'samples']) await cp(path.join(dc, f), path.join(dist, 'duckdb-csv', f), { recursive: true });
await writeFile(path.join(dcVendor, 'engines.js'), `export const duckdb = ${duckdb};\n`);
await cp(path.join(modules, 'fflate/esm/browser.js'), path.join(dcVendor, 'fflate.js'));
await cp(path.join(modules, 'fflate/LICENSE'), path.join(dcVendor, 'licenses', 'fflate.txt'));
if (duckdb) {
  versions.duckdb = await installedVersion('@duckdb/duckdb-wasm');
  await placeDuckdb(dcVendor);
}

// offline-gis: 画面・処理・架空の背景地図と見本、MapLibre GL JS・PMTiles・proj4js・fflate を配置する。正解データと道具は公開しない。
// IIS が既定で配信しない拡張子を避け、.mjs は .js に、背景地図（PMTiles）は .bin にしている。
const og = path.join(root, 'offline-gis');
const ogVendor = path.join(dist, 'offline-gis', 'vendor');
for (const d of ['maplibre', 'licenses']) await mkdir(path.join(ogVendor, d), { recursive: true });
for (const f of ['index.html', 'style.css', 'app', 'src', 'map', 'samples']) await cp(path.join(og, f), path.join(dist, 'offline-gis', f), { recursive: true });
for (const n of ['maplibre-gl', 'pmtiles', 'proj4']) versions[n] = await installedVersion(n);
for (const f of ['maplibre-gl', 'maplibre-gl-worker']) await cp(path.join(modules, 'maplibre-gl/dist', `${f}.mjs`), path.join(ogVendor, 'maplibre', `${f}.js`));
await cp(path.join(modules, 'maplibre-gl/dist/maplibre-gl.css'), path.join(ogVendor, 'maplibre', 'maplibre-gl.css'));
await cp(path.join(modules, 'pmtiles/dist/pmtiles.js'), path.join(ogVendor, 'pmtiles.js'));
await cp(path.join(modules, 'proj4/dist/proj4.js'), path.join(ogVendor, 'proj4.js'));
await cp(path.join(modules, 'fflate/esm/browser.js'), path.join(ogVendor, 'fflate.js'));
await cp(path.join(og, 'licenses'), path.join(ogVendor, 'licenses'), { recursive: true });
await cp(path.join(modules, 'fflate/LICENSE'), path.join(ogVendor, 'licenses', 'fflate-LICENSE.txt'));
await cp(path.join(modules, 'maplibre-gl/LICENSE.txt'), path.join(ogVendor, 'licenses', 'maplibre-gl-LICENSE.txt'));
// ライブラリの中に含まれる部品の権利表示を、1つのファイルにまとめる
const notices = async (out, names) => {
  const texts = await Promise.all(names.map(async (n) => {
    const files = await readdir(path.join(modules, n));
    const file = files.find((f) => /^licen[cs]e/i.test(f)) ?? files.find((f) => /^readme/i.test(f)); // murmurhash-js は README に全文がある
    return `===== ${n} ${JSON.parse(await readFile(path.join(modules, n, 'package.json'), 'utf8')).version} =====\n\n${await readFile(path.join(modules, n, file), 'utf8')}`;
  }));
  await writeFile(path.join(ogVendor, 'licenses', out), texts.join('\n\n'));
};
await notices('proj4-LICENSE.txt', ['proj4', 'mgrs', 'wkt-parser']);
await notices('maplibre-gl-ThirdParty.txt', ['@mapbox/point-geometry', '@mapbox/tiny-sdf', '@mapbox/unitbezier', '@mapbox/vector-tile', '@maplibre/geojson-vt', '@maplibre/maplibre-gl-style-spec', '@maplibre/mlt', '@maplibre/vt-pbf', 'bidi-js', 'earcut', 'gl-matrix', 'kdbush', 'murmurhash-js', 'pbf', 'potpack', 'tinyqueue', 'zustand']);

// shift-assign: 画面・処理と、最適化計算の HiGHS（WASM）を配置する。検証用の道具は公開しない。
// 拡張子は IIS が既定で配信するものに変える（.mjs → .js、.wasm → .bin）。
const sa = path.join(root, 'shift-assign');
const saVendor = path.join(dist, 'shift-assign', 'vendor');
await mkdir(saVendor, { recursive: true });
versions.highs = await installedVersion('highs');
for (const f of ['index.html', 'style.css', 'app', 'src']) await cp(path.join(sa, f), path.join(dist, 'shift-assign', f), { recursive: true });
await cp(path.join(modules, 'highs/build/highs.mjs'), path.join(saVendor, 'highs.js'));
await cp(path.join(modules, 'highs/build/highs.wasm'), path.join(saVendor, 'highs.bin'));
await cp(path.join(sa, 'licenses'), path.join(saVendor, 'licenses'), { recursive: true });
await cp(path.join(modules, 'highs/LICENSE'), path.join(saVendor, 'licenses', 'highs-LICENSE.txt'));

// color-contrast: 画面・処理・架空の見本を配置する（依存ライブラリなし）。検証用の道具と試験データは公開しない。
for (const f of ['index.html', 'style.css', 'app', 'src', 'samples', 'licenses']) await cp(path.join(root, 'color-contrast', f), path.join(dist, 'color-contrast', f), { recursive: true });

console.log(`dist/ を出力しました (pele ${versions.pele}, mermaid ${versions.mermaid}, fflate ${versions.fflate}, pdfjs-dist ${versions.pdfjs})`);
