// 現行の 11.0.0 と、vendor/ の新しい qpdf を、同じ架空PDF・同じ引数で動かして比べる。
//
//   npm pack @jspawn/qpdf-wasm@0.0.2 && tar xzf jspawn-qpdf-wasm-0.0.2.tgz
//   node qpdf-wasm/tools/compare.mjs package [ほかのPDF …]
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [, , oldDir, ...extra] = process.argv;
if (!oldDir) throw new Error('現行の qpdf.js と qpdf.wasm があるフォルダを指定してください');
const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const outDir = path.resolve('qpdf-compare');
mkdirSync(outDir, { recursive: true });

/** CommonJS の qpdf.js を読み込む */
function engine(dir) {
  const file = path.resolve(dir, 'qpdf.js');
  const module = { exports: {} };
  new Function('module', 'exports', 'require', '__filename', '__dirname', readFileSync(file, 'utf8'))(module, module.exports, createRequire(file), file, path.dirname(file)); // eslint-disable-line no-new-func
  const compiled = new WebAssembly.Module(readFileSync(path.join(path.dirname(file), 'qpdf.wasm')));
  return async (args, input, output) => {
    const [out, err] = [[], []];
    const { log, warn } = console;
    let memory;
    let core;
    // 現行版は print を受け取らず、生成した時点の console に出力する
    console.log = (s) => out.push(s);
    console.warn = (s) => err.push(s);
    try {
      core = await module.exports({ noInitialRun: true, thisProgram: 'qpdf', print: (s) => out.push(s), printErr: (s) => err.push(s), instantiateWasm(imports, done) { const i = new WebAssembly.Instance(compiled, imports); memory = Object.values(i.exports).find((x) => x instanceof WebAssembly.Memory); done(i, compiled); return i.exports; } });
    } finally { Object.assign(console, { log, warn }); }
    core.FS.mkdir('/work');
    if (input) core.FS.writeFile('/work/in.pdf', input);
    let code;
    try { code = core.callMain([...args]); } catch (e) { code = e.status ?? `例外 ${e.message}`; }
    let bytes = null;
    if (output && (code === 0 || code === 3)) bytes = core.FS.readFile('/work/out.pdf');
    return { code, out, err: err.filter(Boolean), bytes, memory: memory?.buffer.byteLength };
  };
}
const ENCRYPT = ['--encrypt', '', 'test-owner', '128', '--accessibility=y', '--extract=n', '--modify=none', '--print=full', '--use-aes=y', '--', '/work/in.pdf', '/work/out.pdf']; // 現行版でも通る書き方
const files = [...['samples', 'test-data'].flatMap((d) => readdirSync(path.join(root, d)).map((f) => path.join(root, d, f))), ...extra];
for (const [name, dir] of [['旧', oldDir], ['新', path.join(root, 'vendor')]]) {
  const run = engine(dir);
  console.log(`== ${name}：${(await run(['--version'])).out[0]}`);
  for (const file of files) {
    const input = readFileSync(file);
    const times = [];
    let r;
    for (let i = 0; i < 5; i++) { const t = performance.now(); r = await run(ENCRYPT, input, true); times.push(performance.now() - t); }
    const base = path.basename(file, '.pdf');
    let report = '';
    if (r.bytes) {
      writeFileSync(path.join(outDir, `${base}-${name === '旧' ? 'old' : 'new'}.pdf`), r.bytes);
      const { encrypt: e } = JSON.parse((await run(['--json=2', '--json-key=encrypt', '/work/in.pdf'], r.bytes)).out.join('\n'));
      const c = e.capabilities;
      report = `V=${e.parameters.V} R=${e.parameters.R} ${e.parameters.method} P=${e.parameters.P} コピー=${c.extract} 読み上げ=${c.accessibility} 変更=${c.modify} 印刷=${c.printhigh}`;
    }
    console.log([base, `終了コード ${r.code}`, `${input.length} → ${r.bytes?.length ?? '出力なし'}`, `${times.sort((a, b) => a - b)[2].toFixed(0)}ms`, `${Math.round(r.memory / 1048576)}MB`, report || r.err.at(-1)].join('\t'));
  }
}
process.exit();
