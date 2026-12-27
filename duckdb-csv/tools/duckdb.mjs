// DuckDB-Wasm（通常のHTTPで動く eh だけ）とライセンスを、指定のフォルダに置く。比較用のビルド（DUCKDB=1）と自動テストが使う。
// 公式のJSは apache-arrow を別に読み込む作りのため、1つにまとめる。WASM は IIS が既定で配信する .bin にする。
import { cp, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { build } from 'esbuild';

const modules = fileURLToPath(new URL('../../node_modules', import.meta.url));

export async function placeDuckdb(vendor) {
  const from = path.join(modules, '@duckdb/duckdb-wasm/dist');
  const licenses = path.join(vendor, 'licenses');
  await mkdir(licenses, { recursive: true });
  await build({
    stdin: { contents: `export { BROWSER_RUNTIME, VoidLogger, createDuckDB } from './duckdb-browser-blocking.mjs';`, resolveDir: from },
    bundle: true, format: 'esm', platform: 'browser', minify: true, legalComments: 'inline', outfile: path.join(vendor, 'duckdb.js'), logLevel: 'warning',
  });
  await cp(path.join(from, 'duckdb-eh.wasm'), path.join(vendor, 'duckdb-eh.bin'));
  await cp(fileURLToPath(new URL('../licenses', import.meta.url)), licenses, { recursive: true });
  for (const [file, to] of [['apache-arrow/LICENSE.txt', 'apache-arrow'], ['apache-arrow/NOTICE.txt', 'apache-arrow-NOTICE'], ['flatbuffers/LICENSE', 'flatbuffers'], ['tslib/LICENSE.txt', 'tslib']]) await cp(path.join(modules, file), path.join(licenses, `${to}.txt`));
}
