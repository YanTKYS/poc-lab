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

// IIS が既定で配信しない拡張子（.bcmap・.pfb など）は、ビルド時に .bin を付けて置いてある
async function read(dir, name) {
  const res = await fetch(`${base}${dir}/${name}.bin`);
  if (!res.ok) throw new Error(`${name} を読み込めません`);
  return new Uint8Array(await res.arrayBuffer());
}
class CMaps { async fetch({ name }) { return { cMapData: await read('cmaps', `${name}.bcmap`), isCompressed: true }; } }
class Fonts { async fetch({ filename }) { return read('standard_fonts', filename); } }

export async function openPdf(bytes) {
  const pdfjs = await load();
  try {
    return await pdfjs.getDocument({
      data: bytes, enableXfa: false, isEvalSupported: false, useWorkerFetch: false, CMapReaderFactory: CMaps, StandardFontDataFactory: Fonts,
      cMapUrl: `${base}cmaps/`, cMapPacked: true, standardFontDataUrl: `${base}standard_fonts/`,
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
  await page.render({ canvasContext: canvas.getContext('2d'), viewport, background: '#ffffff' }).promise;
  const blob = await new Promise((r) => { canvas.toBlob(r, 'image/png'); });
  canvas.width = 0;
  return blob;
}
