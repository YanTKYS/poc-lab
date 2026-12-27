// OCR のモデルを、版を固定して取得し、SHA-256 を照合して offline-ocr/.models/ に置く（コミットしない）。
//   node offline-ocr/tools/models.mjs        PP-OCRv6 small（build.mjs から呼ばれる）
//   node offline-ocr/tools/models.mjs --ndl  NDLOCR-Lite v2 も取得する（約157MB）
import { unzipSync } from 'fflate';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DIR = fileURLToPath(new URL('../.models/', import.meta.url));
const NDL = 'https://raw.githubusercontent.com/ndl-lab/ndlocr-lite/339d8e458774f8f63b833135df16ccae500eb04a/';
const PP = {
  url: 'https://files.pythonhosted.org/packages/95/6b/9867b4316ef83931a631470c9a79145a4f1206866085363b012b7bf58c75/rapidocr-3.10.1-py3-none-any.whl',
  sha: '2ee479ab844a802aaffb22b8dd3ae05b5a5f73094578cfdd533c16bf8431a31d',
  files: { 'pp-det.bin': 'rapidocr/models/PP-OCRv6_det_small.onnx', 'pp-rec.bin': 'rapidocr/models/PP-OCRv6_rec_small.onnx', 'pp-LICENSE.txt': 'rapidocr-3.10.1.dist-info/licenses/LICENSE', 'pp-MODEL_LICENSES.txt': 'rapidocr-3.10.1.dist-info/licenses/MODEL_LICENSES.md' },
  // 取り出した後のファイルのハッシュ。手元やCIのキャッシュを使うときも、毎回照合する
  out: {
    'pp-det.bin': '090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f',
    'pp-rec.bin': '6f327246b50388f3c176ae304bd95767ea6dc0c9ae92153ef8cbe210b3c14884',
    'pp-dict.txt': 'f7aa897ca828a4c7c9e2739c30f9161a33306d532f020bcdb91dcfb664a5507e',
    'pp-LICENSE.txt': '3e0af25fdd06aa9586ae97adb00ea927ebe5a3805ac77d2d3a81ce5f55693333',
    'pp-MODEL_LICENSES.txt': '7eb62bd5765467f8b6f1b610054b414c0e21cb9e32b1b70fb487b13363e6798a',
  },
};
const NDL_FILES = {
  'ndl-det.bin': ['src/model/deim-s-1024x1024-261124.onnx', 'f9a41c8453dd687f370bee199fd6d47ecf583cc14f1d839a0b416db39b356e8c'],
  'ndl-r30.bin': ['src/model/parseq-ndl-24x256-30-tiny-499epoch-261124.onnx', '063ec5b3201bce79d56c3ad73b5726cf76ec6a82f42e11a89466ae683755296c'],
  'ndl-r50.bin': ['src/model/parseq-ndl-24x384-50-tiny-278epoch-261124.onnx', 'd3dd9e7733aeff5c9f50687c7da6e8d01915a0bf07cfbefe1d9ac58241c61471'],
  'ndl-r100.bin': ['src/model/parseq-ndl-24x768-100-tiny-153epoch-261124.onnx', '06462b0dbd5b0b8508545c8c3d485cf20dbf4ffa652fe145e69c9e7457080602'],
  'ndl-LICENCE.txt': ['LICENCE', null],
};
const hash = (b) => createHash('sha256').update(b).digest('hex');
const cached = (name) => readFile(DIR + name).catch(() => null);
const save = async (name, data) => { await writeFile(`${DIR}${name}.tmp`, data); await rename(`${DIR}${name}.tmp`, DIR + name); };

/** 取得する。失敗しやすい通信のために3回まで試し、ハッシュが違えば止める。 */
async function get(url, sha) {
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const b = new Uint8Array(await r.arrayBuffer());
      if (sha && hash(b) !== sha) throw new Error('SHA-256 が一致しません');
      return b;
    } catch (e) { last = e; }
  }
  throw new Error(`offline-ocr のモデルを取得できないため、ビルドを止めました（別のモデルでの代用はしません）。
  取得元：${url}
  理由：${last.message}${last.cause ? `（${last.cause.message}）` : ''}
  取得元が止まっているときは、時間をおいて再実行してください。取得済みの offline-ocr/.models/ を写しても動きます（ハッシュは毎回照合します）。`, { cause: last });
}
/** ONNX の付属情報（metadata_props）から、文字の一覧を取り出す */
function dictionary(onnx) {
  const at = Buffer.from(onnx.buffer, onnx.byteOffset, onnx.byteLength).lastIndexOf(Buffer.from('\x0a\x09character\x12', 'latin1'));
  if (at < 0) throw new Error('文字の一覧が見つかりません');
  let [i, n, s] = [at + 12, 0, 0];
  for (;; i++) { n += (onnx[i] & 127) * 2 ** s; s += 7; if (onnx[i] < 128) break; }
  return new TextDecoder().decode(onnx.subarray(i + 1, i + 1 + n));
}
export async function fetchModels({ ndl = false } = {}) {
  await mkdir(DIR, { recursive: true });
  const good = async () => (await Promise.all(Object.entries(PP.out).map(async ([name, sha]) => { const b = await cached(name); return b && hash(b) === sha; }))).every(Boolean);
  if (!(await good())) {
    const wanted = new Set(Object.values(PP.files));
    const zip = unzipSync(await get(PP.url, PP.sha), { filter: (f) => wanted.has(f.name) });
    for (const [name, from] of Object.entries(PP.files)) await save(name, zip[from]);
    const dict = dictionary(zip[PP.files['pp-rec.bin']]).replace(/\n$/, '');
    if (dict.split('\n').length !== 18708) throw new Error('文字の一覧の数が、モデルと合いません');
    await save('pp-dict.txt', dict);
    if (!(await good())) throw new Error('取り出したモデルのハッシュが、記録と一致しません');
  }
  if (!ndl) return;
  for (const [name, [file, sha]] of Object.entries(NDL_FILES)) { const have = await cached(name); if (!have || (sha && hash(have) !== sha)) await save(name, await get(NDL + file, sha)); }
  const yaml = new TextDecoder().decode(await get(`${NDL}src/config/NDLmoji.yaml`));
  const chars = Array.from(JSON.parse(/^\s*charset_train:\s*(".*")\s*$/m.exec(yaml)[1]));
  if (chars.length !== 7141) throw new Error('NDLOCR-Lite の文字の一覧の数が、モデルと合いません');
  await save('ndl-dict.txt', chars.join('\n'));
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) { await fetchModels({ ndl: process.argv.includes('--ndl') }); console.log(`モデルを ${DIR} に置きました`); }
