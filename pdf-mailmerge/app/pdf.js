// 様式PDFの確認と、表示・照合に使う PDF.js の準備
import * as pdfjs from '../vendor/pdfjs/pdf.min.js';
import { sha256 } from './sha256.js';
import { pageText } from '../src/verify.js';

const at = (p) => new URL(`../vendor/pdfjs/${p}`, import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = at('pdf.worker.min.js');
// 拡張子 .bcmap などはIISが既定で配信しないため、.bin を付けた名前で読む
const read = async (url) => { const r = await fetch(`${url}.bin`); if (!r.ok) throw new Error(`読み込めません：${url}`); return new Uint8Array(await r.arrayBuffer()); };
class CMaps { constructor({ baseUrl }) { this.base = baseUrl; } async fetch({ name }) { return { cMapData: await read(`${this.base}${name}.bcmap`), isCompressed: true }; } }
class Fonts { constructor({ baseUrl }) { this.base = baseUrl; } fetch({ filename }) { return read(`${this.base}${filename}`); } }

// ワーカーは1つを使い回す（1件ごとに作り直すと、個別出力の時間のほとんどがその起動になる）
let worker;
// PDF.js は渡したデータを手放すので、必ず写しを渡す
export const open = (bytes) => pdfjs.getDocument({ data: bytes.slice(), worker: (worker ??= new pdfjs.PDFWorker()), cMapUrl: at('cmaps/'), cMapPacked: true, standardFontDataUrl: at('standard_fonts/'), CMapReaderFactory: CMaps, StandardFontDataFactory: Fonts, useWorkerFetch: false, isEvalSupported: false, verbosity: 0 }).promise;

// 様式として使えるかを調べる。pdfme が黙って落とすもの（回転・暗号化・フォーム・注釈）は、ここで止めるか知らせる
export async function inspectForm(name, bytes) {
  let doc;
  try { doc = await open(bytes); } catch (e) {
    throw new Error(e?.name === 'PasswordException' ? 'パスワードのかかったPDFは使えません。' : 'PDFとして読めません。壊れているか、PDFではない可能性があります。');
  }
  try {
    if ((await doc.getMetadata()).info.EncryptFilterName) throw new Error('保護（印刷やコピーの制限）のかかったPDFは使えません。作成した所から、保護のないPDFを受け取ってください。');
    const pages = [], texts = [];
    let fields = 0, notes = 0;
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      if (page.rotate) throw new Error(`${n}ページに回転の指定（${page.rotate}度）があり、向きが変わってしまうため使えません。Edge・Chromeの「PDFに保存」で作り直してください。`);
      if (page.userUnit !== 1) throw new Error(`${n}ページの寸法の単位が特殊なため使えません。`);
      const [x0, y0, x1, y1] = page.view;
      pages.push({ width: ((x1 - x0) * 25.4) / 72, height: ((y1 - y0) * 25.4) / 72 });
      for (const a of await page.getAnnotations()) if (a.subtype === 'Widget') fields++; else if (a.subtype !== 'Link') notes++;
      texts.push(await pageText(doc, n));
    }
    const warnings = [];
    if (fields) warnings.push(`入力フォームが${fields}か所あります。出力では、フォームの枠と入力済みの内容が消えます。必要なら、Edge・Chromeの「PDFに保存」で作り直してください。`);
    if (notes) warnings.push(`注釈（スタンプ・コメントなど）が${notes}か所あります。出力では消えます。`);
    return { name, bytes, pages, texts, warnings, sha256: sha256(bytes) };
  } finally { doc.destroy(); }
}

export async function draw(doc, n, canvas, width) {
  const page = await doc.getPage(n);
  const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
}
