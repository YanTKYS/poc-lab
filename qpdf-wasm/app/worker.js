// qpdf（WASM）を1回ずつ動かすワーカー。画面を止めず、終わらない処理は呼び出し側が terminate() で打ち切れる。
// 1回ごとに新しいインスタンスを作るので、メモリーと仮想ファイルは前の回から引き継がない。
/* global importScripts, createQpdfCore */
'use strict';

let ready = null;
function load() {
  ready ??= (async () => {
    importScripts('../vendor/qpdf.js');
    const res = await fetch('../vendor/qpdf.wasm');
    if (!res.ok) throw new Error(`qpdf.wasm を読み込めません（HTTP ${res.status}）`);
    // 種類（MIME）の設定に左右されないよう、バイト列からコンパイルする
    return WebAssembly.compile(await res.arrayBuffer());
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

async function run({ args, inputs, output }) {
  const compiled = await load();
  const [stdout, stderr] = [[], []];
  const core = await createQpdfCore({
    thisProgram: 'qpdf',
    print: (s) => stdout.push(s),
    printErr: (s) => stderr.push(s),
    instantiateWasm(imports, done) {
      WebAssembly.instantiate(compiled, imports).then((instance) => done(instance, compiled));
      return {};
    },
  });
  const { FS } = core;
  FS.mkdir('/work');
  for (const [name, bytes] of Object.entries(inputs ?? {})) FS.writeFile(`/work/${name}`, bytes);
  let exitCode;
  try { exitCode = core.callMain([...args]); } catch (e) {
    if (typeof e?.status !== 'number') throw e;
    exitCode = e.status;
  }
  // 0 = 成功、3 = 警告付きの成功。ほかの終了コードでは、出力があっても渡さない
  const bytes = output && (exitCode === 0 || exitCode === 3) ? FS.readFile(`/work/${output}`) : null;
  for (const name of FS.readdir('/work')) if (name !== '.' && name !== '..') FS.unlink(`/work/${name}`);
  return { exitCode, stdout, stderr, bytes };
}

self.onmessage = async ({ data }) => {
  try {
    const result = await run(data);
    self.postMessage({ ok: true, result }, result.bytes ? [result.bytes.buffer] : []);
  } catch (e) {
    self.postMessage({ ok: false, message: String(e?.message ?? e) });
  }
};
