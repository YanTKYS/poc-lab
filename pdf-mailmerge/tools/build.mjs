// pdf-mailmerge の公開用ファイルを dist/ に作る。scripts/build.mjs から呼ぶ（この道具は公開しない）。
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { LICENSES, copyrights, format, fullText, isLicense, sourcesOf } from './notices.mjs';

export async function buildMailmerge({ root, dist, modules }) {
  const src = path.join(root, 'pdf-mailmerge');
  const out = path.join(dist, 'pdf-mailmerge');
  const vendor = path.join(out, 'vendor');
  for (const d of ['assets', 'fonts', 'licenses', 'pdfjs']) await mkdir(path.join(vendor, d), { recursive: true });
  for (const f of ['index.html', 'style.css', 'app', 'src', 'samples']) await cp(path.join(src, f), path.join(out, f), { recursive: true, filter: (p) => !p.endsWith('pdfme-entry.js') });

  // pdfme と、その依存を1つのファイルにまとめる
  const { metafile } = await build({
    entryPoints: [path.join(src, 'src/pdfme-entry.js')], outfile: path.join(vendor, 'pdfme.js'), absWorkingDir: root,
    bundle: true, format: 'esm', target: 'es2022', minify: true, legalComments: 'linked', metafile: true, logLevel: 'error',
    external: ['node:*'],
    // バーコードは使わない。中の書体（OCR-A・OCR-B）の利用条件を確かめられないため、部品ごと外す
    alias: { 'bwip-js': path.join(src, 'tools/no-barcode.js') }, define: { 'process.env.NODE_ENV': '"production"' },
  });
  // 編集画面が様式の表示に使うワーカー（PDFium）。場所と名前は pdfme の決まりに合わせる
  const assets = path.join(modules, '@pdfme/converter/dist/assets');
  for (const f of await readdir(assets)) if (f.endsWith('.js')) await cp(path.join(assets, f), path.join(vendor, 'assets', f));

  for (const [f, name] of [['biz-udgothic/400Regular/BIZUDGothic_400Regular.ttf', 'gothic.ttf'], ['biz-udmincho/400Regular/BIZUDMincho_400Regular.ttf', 'mincho.ttf']]) await cp(path.join(modules, '@expo-google-fonts', f), path.join(vendor, 'fonts', name));
  for (const f of ['biz-udgothic', 'biz-udmincho']) await cp(path.join(modules, '@expo-google-fonts', f, 'LICENSE_FONT'), path.join(vendor, 'licenses', `${f}-OFL.txt`));
  await cp(path.join(modules, 'fflate/esm/browser.js'), path.join(vendor, 'fflate.js'));
  const pdfjs = path.join(modules, 'pdfjs-dist');
  for (const f of ['pdf', 'pdf.worker']) await cp(path.join(pdfjs, 'legacy/build', `${f}.min.mjs`), path.join(vendor, 'pdfjs', `${f}.min.js`));
  for (const d of ['cmaps', 'standard_fonts']) {
    await mkdir(path.join(vendor, 'pdfjs', d), { recursive: true });
    for (const f of await readdir(path.join(pdfjs, d))) await cp(path.join(pdfjs, d, f), path.join(vendor, 'pdfjs', d, f.startsWith('LICENSE') ? `${f}.txt` : `${f}.bin`));
  }

  // ライセンス。全文のない部品が1つでもあれば、公開用のファイルを作らずに止める
  const bundled = new Map();
  for (const f of Object.keys(metafile.inputs)) {
    const m = /^((?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(f);
    if (m) bundled.set(m[1], [...(bundled.get(m[1]) ?? []), f]);
  }
  for (const n of ['fflate', 'pdfjs-dist']) bundled.set(`node_modules/${n}`, []);
  const entries = [];
  for (const dir of [...bundled.keys()].sort()) {
    const { name, version, license } = JSON.parse(await readFile(path.join(root, dir, 'package.json'), 'utf8'));
    const texts = await Promise.all((await readdir(path.join(root, dir))).filter(isLicense).map((f) => readFile(path.join(root, dir, f), 'utf8')));
    entries.push({ name, version, license, text: await fullText(name, texts), copyrights: copyrights((await Promise.all(bundled.get(dir).map((f) => sourcesOf(path.join(root, f))))).flat()) });
  }
  const extra = (f) => readFile(path.join(LICENSES, 'extra', f), 'utf8');
  entries.push(
    { name: 'pdfjs-dist に含まれる core-js', version: '', license: 'MIT', text: await extra('core-js.txt'), copyrights: [] },
    { name: 'pdfjs-dist に含まれる OpenJPEG', version: '', license: 'BSD-2-Clause', text: await extra('openjpeg.txt'), copyrights: [] },
    { name: '@pdfme/pdf-lib に含まれる XPDF・PDF.js の移植', version: '', license: 'Apache-2.0', text: `Copyright 1996-2003 Glyph & Cog, LLC\nCopyright 2012 Mozilla Foundation\n\n${await extra('apache-2.0.txt')}`, copyrights: [] },
    { name: '@pdfme/pdf-lib に含まれる pdfkit の移植', version: '', license: 'MIT', text: await extra('pdfkit.txt'), copyrights: [] },
    { name: '@pdfme/pdf-lib に含まれる base64-arraybuffer', version: '', license: 'MIT', text: await extra('base64-arraybuffer.txt'), copyrights: [] },
    { name: '@pdfme/schemas に含まれる image-size の移植', version: '', license: 'MIT', text: await extra('image-size.txt'), copyrights: [] },
    { name: '@pdfme/common に含まれる書体 Roboto', version: '2.137', license: 'Apache-2.0', text: `Copyright 2011 Google Inc. All Rights Reserved.\n\n${await extra('apache-2.0.txt')}`, copyrights: [] },
    { name: '@pdfme/schemas に含まれる Unicode の改行の分類表', version: '18.0.0', license: 'Unicode-3.0', text: await extra('unicode.txt'), copyrights: [] },
  );
  await writeFile(path.join(vendor, 'licenses', 'THIRD-PARTY.txt'), `このフォルダーの部品のライセンス\n\n- pdfme.js・fflate.js・pdfjs/：このファイル\n- @pdfme/* の配布物に、もとから埋め込まれている部品：EMBEDDED.txt\n- assets/ の PDFium：PDFIUM.txt\n- fonts/：biz-udgothic-OFL.txt・biz-udmincho-OFL.txt\n- pdfjs/cmaps/・pdfjs/standard_fonts/：各フォルダーの LICENSE\n\n${format(entries)}`);

  // 埋め込まれた部品の一覧は、調べたときと同じ配布物でなければ使えない（licenses.mjs で作り直す）
  const { sha256 } = JSON.parse(await readFile(path.join(LICENSES, 'embedded.json'), 'utf8'));
  for (const [f, hash] of Object.entries(sha256)) {
    if (createHash('sha256').update(await readFile(path.join(modules, '@pdfme', f))).digest('hex') !== hash) throw new Error(`@pdfme/${f} が、ライセンスを調べたときと違います。node pdf-mailmerge/tools/licenses.mjs で作り直してください。`);
  }
  await cp(path.join(LICENSES, 'embedded.txt'), path.join(vendor, 'licenses', 'EMBEDDED.txt'));
  await cp(path.join(LICENSES, 'pdfium.txt'), path.join(vendor, 'licenses', 'PDFIUM.txt'));
}
