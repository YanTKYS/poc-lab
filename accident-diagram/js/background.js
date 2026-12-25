// 背景（PNG・JPEG・PDF）の取り込み。端末内で画像に描き直してから使う。
// 描き直すことで、写真に含まれる撮影位置などの付帯情報（EXIF）は作業ファイルに残らない。
import { encode } from './export.js';

const MAX_PX = 3000;
const MAX_BYTES = 50 * 1024 * 1024;
const starts = (b, sig) => sig.every((v, i) => b[i] === v);

function finish(canvas, jpeg) {
  let src = encode(canvas, jpeg ? 'image/jpeg' : 'image/png', 0.9);
  // 写真をPNGにすると大きくなりすぎるので、JPEGに切り替える
  if (!jpeg && src.length > 7 * 1024 * 1024) src = encode(canvas, 'image/jpeg', 0.9);
  return { src, width: canvas.width, height: canvas.height };
}
function whiteCanvas(w, h) {
  const cv = document.createElement('canvas');
  [cv.width, cv.height] = [Math.max(1, Math.round(w)), Math.max(1, Math.round(h))];
  const cx = cv.getContext('2d');
  cx.fillStyle = '#ffffff';
  cx.fillRect(0, 0, cv.width, cv.height);
  return [cv, cx];
}

async function fromPdf(bytes, askPage) {
  // PDFを選んだときだけ、同梱の PDF.js を読み込む
  const pdfjs = await import('../vendor/pdf.min.js');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.js', import.meta.url).href;
  // 文字対応表は、IISが既定で配信できる拡張子 .bin に変えて置いている
  class CMapReaderFactory {
    async fetch({ name }) {
      if (!/^[\w-]+$/.test(name)) throw new Error('不正な文字対応表名');
      const res = await fetch(new URL(`../vendor/cmaps/${name}.bin`, import.meta.url));
      if (!res.ok) throw new Error(`文字対応表 ${name} を読めません`);
      return { cMapData: new Uint8Array(await res.arrayBuffer()), isCompressed: true };
    }
  }
  const task = pdfjs.getDocument({ data: bytes, isEvalSupported: false, enableXfa: false, useWorkerFetch: false, CMapReaderFactory });
  try {
    const pdf = await task.promise;
    const no = pdf.numPages > 1 ? await askPage(pdf.numPages) : 1;
    if (!no) return null;
    const page = await pdf.getPage(no);
    const v1 = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: MAX_PX / Math.max(v1.width, v1.height) });
    const [cv, canvasContext] = whiteCanvas(viewport.width, viewport.height);
    await page.render({ canvasContext, viewport }).promise;
    return finish(cv, false);
  } catch (e) {
    if (e?.name === 'PasswordException') throw new Error('パスワード付きのPDFは取り込めません。');
    if (e?.name === 'InvalidPDFException') throw new Error('PDFとして読めません。');
    throw e;
  } finally { await task.destroy(); }
}

// askPage(ページ数) は、使うページ番号（やめるときは null）を返す
export async function loadBackground(file, askPage) {
  if (file.size > MAX_BYTES) throw new Error('ファイルが大きすぎます（上限50MB）。');
  const bytes = new Uint8Array(await file.arrayBuffer());
  // 拡張子ではなく中身で判定する
  const png = starts(bytes, [0x89, 0x50, 0x4e, 0x47]);
  const jpeg = starts(bytes, [0xff, 0xd8, 0xff]);
  if (starts(bytes, [0x25, 0x50, 0x44, 0x46])) return fromPdf(bytes, askPage);
  if (!png && !jpeg) throw new Error('PNG・JPEG・PDF以外は取り込めません。');
  let bmp;
  try { bmp = await createImageBitmap(new Blob([bytes])); } catch { throw new Error('画像として読めません。ファイルが壊れている可能性があります。'); }
  const k = Math.min(1, MAX_PX / Math.max(bmp.width, bmp.height));
  const [cv, cx] = whiteCanvas(bmp.width * k, bmp.height * k);
  cx.drawImage(bmp, 0, 0, cv.width, cv.height);
  bmp.close();
  return finish(cv, jpeg);
}
