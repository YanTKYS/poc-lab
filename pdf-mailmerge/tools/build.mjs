// pdf-mailmerge の公開用ファイルを dist/ に作る。scripts/build.mjs から呼ぶ（この道具は公開しない）。
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

export async function buildMailmerge({ root, dist, modules }) {
  const src = path.join(root, 'pdf-mailmerge');
  const out = path.join(dist, 'pdf-mailmerge');
  const vendor = path.join(out, 'vendor');
  for (const d of ['assets', 'fonts', 'licenses', 'pdfjs']) await mkdir(path.join(vendor, d), { recursive: true });
  for (const f of ['index.html', 'style.css', 'app', 'src', 'samples']) await cp(path.join(src, f), path.join(out, f), { recursive: true, filter: (p) => !p.endsWith('pdfme-entry.js') });

  // pdfme と、その依存を1つのファイルにまとめる
  const { metafile } = await build({
    entryPoints: [path.join(src, 'src/pdfme-entry.js')], outfile: path.join(vendor, 'pdfme.js'), absWorkingDir: root,
    bundle: true, format: 'esm', target: 'es2022', minify: true, legalComments: 'none', metafile: true, logLevel: 'error',
    external: ['node:*'], define: { 'process.env.NODE_ENV': '"production"' },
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

  // まとめたライブラリのライセンスを、実際に含まれたものだけ集める
  const names = new Set(['fflate', 'pdfjs-dist', 'clawpdf']);
  for (const f of Object.keys(metafile.inputs)) {
    const m = f.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)\//);
    if (m) names.add(m[1]);
  }
  // @pdfme/ui と PDFium のワーカーは、配布の時点で別のパッケージを含む。その分は同梱の対応表（.map）から拾う
  const packageOf = (p) => [...p.matchAll(/node_modules\/((?:@[^/]+\/)?[^/]+)/g)].at(-1)?.[1];
  for (const f of ['ui/dist/index.js.map', ...(await readdir(assets)).filter((n) => n.endsWith('.map')).map((n) => `converter/dist/assets/${n}`)]) {
    for (const s of JSON.parse(await readFile(path.join(modules, '@pdfme', f), 'utf8')).sources) if (packageOf(s)) names.add(packageOf(s));
  }
  const parts = [], unknown = [];
  for (const n of [...names].sort()) {
    const dir = path.join(modules, n);
    if (!existsSync(dir)) { unknown.push(n); continue; }
    const { version, license } = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));
    const own = path.join(src, 'licenses', `${n.startsWith('@pdfme/') ? 'pdfme' : n}-LICENSE.txt`);
    const files = (await readdir(dir)).filter((f) => /^(licen[cs]e|notice|third_party)/i.test(f)).map((f) => path.join(dir, f));
    const text = await Promise.all((files.length ? files : [own]).filter(existsSync).map((f) => readFile(f, 'utf8')));
    parts.push(`${'='.repeat(72)}\n${n} ${version}（${license}）\n${'='.repeat(72)}\n${text.join('\n') || '（配布物に全文なし。package.json の表示による）'}\n`);
  }
  if (unknown.length) parts.push(`${'='.repeat(72)}\n@pdfme/ui の配布物に含まれ、版と全文を確かめられないもの（npm の表示は、2026-12-27 の時点で MIT。component-indexof だけは表示なし）\n${'='.repeat(72)}\n${unknown.join('\n')}\n`);
  await writeFile(path.join(vendor, 'licenses', 'THIRD-PARTY.txt'), parts.join('\n'));
}
