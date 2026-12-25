// PDF の図面を1ページ選んで画像にする。pdf.js は PDF を選んだときだけ読み込む。
const base = new URL('../vendor/pdfjs/', import.meta.url).href;
let lib;

async function load() {
  if (!lib) {
    lib = await import('../vendor/pdfjs/pdf.min.js');
    lib.GlobalWorkerOptions.workerSrc = `${base}pdf.worker.min.js`;
  }
  return lib;
}

// IIS が既定で配信しない拡張子（.bcmap・.wasm など）は、ビルド時に .bin を付けて置いてある
class DataFactory {
  constructor({ cMapUrl, standardFontDataUrl, wasmUrl }) { Object.assign(this, { cMapUrl, standardFontDataUrl, wasmUrl }); }

  async fetch({ kind, filename }) {
    const res = await fetch(`${this[kind]}${filename}.bin`);
    if (!res.ok) throw new Error(`${filename} を読み込めません`);
    return new Uint8Array(await res.arrayBuffer());
  }
}

export async function openPdf(bytes) {
  const pdfjs = await load();
  try {
    return await pdfjs.getDocument({
      data: bytes, enableXfa: false, BinaryDataFactory: DataFactory, useWorkerFetch: false,
      cMapUrl: `${base}cmaps/`, cMapPacked: true, standardFontDataUrl: `${base}standard_fonts/`, wasmUrl: `${base}wasm/`,
    }).promise;
  } catch (e) {
    throw new Error(e?.name === 'PasswordException' ? 'パスワード付きのPDFは取り込めません' : 'PDFを開けませんでした');
  }
}

export async function pdfPageToPng(doc, pageNo, max = 3500) {
  const page = await doc.getPage(pageNo);
  const one = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: max / Math.max(one.width, one.height) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport, background: '#ffffff' }).promise;
  const blob = await new Promise((r) => { canvas.toBlob(r, 'image/png'); });
  canvas.width = 0;
  return blob;
}
