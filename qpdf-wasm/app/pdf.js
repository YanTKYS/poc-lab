// PDF.js での読み取り。qpdf とは別の実装で、作成の前後を確かめる。
const base = new URL('../vendor/pdfjs/', import.meta.url).href;
let lib;
async function load() {
  lib ??= await import('../vendor/pdfjs/pdf.min.js');
  lib.GlobalWorkerOptions.workerSrc = `${base}pdf.worker.min.js`;
  return lib;
}
async function read(dir, name) {
  const res = await fetch(`${base}${dir}/${name}.bin`);
  if (!res.ok) throw new Error(`${name} を読み込めません`);
  return new Uint8Array(await res.arrayBuffer());
}
/** ページごとの文字列・寸法・回転と、権限を読む。文字の対応表を読めなかったときは失敗にする。 */
export async function inspect(bytes) {
  const pdfjs = await load();
  let failed = null;
  const keep = async (dir, name) => { try { return await read(dir, name); } catch (e) { failed = e; throw e; } };
  class CMaps { async fetch({ name }) { return { cMapData: await keep('cmaps', `${name}.bcmap`), isCompressed: true }; } }
  class Fonts { async fetch({ filename }) { return keep('standard_fonts', filename); } }
  let doc;
  try {
    doc = await pdfjs.getDocument({
      data: bytes.slice(), enableXfa: false, isEvalSupported: false, useWorkerFetch: false, CMapReaderFactory: CMaps, StandardFontDataFactory: Fonts,
      cMapUrl: `${base}cmaps/`, cMapPacked: true, standardFontDataUrl: `${base}standard_fonts/`,
    }).promise;
  } catch (e) {
    throw new Error(e?.name === 'PasswordException' ? '開くためのパスワードが付いたPDFは使えません' : 'PDFとして開けません', { cause: e });
  }
  try {
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const { items } = await page.getTextContent();
      pages.push({ size: [...page.view, page.rotate], text: items.map((i) => i.str) });
      page.cleanup();
    }
    if (failed) throw new Error('PDFの文字を正しく確認できません', { cause: failed });
    return { pages, permissions: await doc.getPermissions(), chars: pages.reduce((s, p) => s + p.text.join('').trim().length, 0) };
  } finally { await doc.destroy(); }
}
