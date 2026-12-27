// 画像と PDF を、1ページずつの画像にする。元のファイルは変えない。
const base = new URL('../vendor/pdfjs/', import.meta.url).href;
const MAX_SIDE = 3600; // A4 の約300dpi。これより大きいものは縮める
let lib;
async function pdfjs() {
  lib ??= await import('../vendor/pdfjs/pdf.min.js');
  lib.GlobalWorkerOptions.workerSrc = `${base}pdf.worker.min.js`;
  return lib;
}
async function read(dir, name) {
  const r = await fetch(`${base}${dir}/${name}.bin`);
  if (!r.ok) throw new Error(`${name} を読み込めません`);
  return new Uint8Array(await r.arrayBuffer());
}
/** @returns {{ name, pages, render(n), text(n), close() }} */
export async function open(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const head = String.fromCharCode(...bytes.subarray(0, 1024));
  if (head.includes('%PDF-')) return openPdf(file.name, bytes);
  const png = head.startsWith('\x89PNG');
  if (!png && !head.startsWith('\xff\xd8')) throw new Error('PNG・JPEG・PDF のどれでもありません');
  const blob = new Blob([bytes], { type: png ? 'image/png' : 'image/jpeg' });
  const render = async () => {
    const b = await createImageBitmap(blob).catch(() => { throw new Error('画像を開けません（壊れている可能性があります）'); });
    const k = Math.min(1, MAX_SIDE / Math.max(b.width, b.height));
    return k < 1 ? createImageBitmap(b, { resizeWidth: Math.round(b.width * k), resizeHeight: Math.round(b.height * k), resizeQuality: 'high' }) : b;
  };
  (await render()).close();
  return { name: file.name, pages: 1, render, text: async () => '', close() {} };
}
async function openPdf(name, bytes) {
  const p = await pdfjs();
  class CMaps { async fetch({ name: n }) { return { cMapData: await read('cmaps', `${n}.bcmap`), isCompressed: true }; } }
  class Fonts { async fetch({ filename }) { return read('standard_fonts', filename); } }
  let doc;
  try {
    doc = await p.getDocument({ data: bytes, enableXfa: false, isEvalSupported: false, useWorkerFetch: false, CMapReaderFactory: CMaps, StandardFontDataFactory: Fonts, cMapUrl: `${base}cmaps/`, cMapPacked: true, standardFontDataUrl: `${base}standard_fonts/` }).promise;
  } catch (e) { throw new Error(e?.name === 'PasswordException' ? 'パスワード付きのPDFは読み取れません' : 'PDFを開けません（壊れている可能性があります）', { cause: e }); }
  return {
    name, pages: doc.numPages,
    async render(n) {
      const page = await doc.getPage(n);
      const one = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: Math.min(300 / 72, MAX_SIDE / Math.max(one.width, one.height)) });
      const c = new OffscreenCanvas(Math.round(viewport.width), Math.round(viewport.height));
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: g, viewport }).promise;
      const bitmap = c.transferToImageBitmap();
      page.cleanup();
      await doc.cleanup().catch(() => {}); // 長い文書で、前のページの画像をためこまない
      return bitmap;
    },
    /** もともと入っている文字。スキャンだけのページでは空 */
    async text(n) {
      const { items } = await (await doc.getPage(n)).getTextContent();
      return items.map((i) => i.str + (i.hasEOL ? '\n' : '')).join('').trim();
    },
    close() { doc.destroy(); },
  };
}
/** 向きを直す（右回りに 90・180・270 度） */
export function turn(bitmap, degree) {
  if (!degree) return bitmap;
  const side = degree % 180 !== 0;
  const c = new OffscreenCanvas(side ? bitmap.height : bitmap.width, side ? bitmap.width : bitmap.height);
  const g = c.getContext('2d');
  g.translate(c.width / 2, c.height / 2);
  g.rotate((degree * Math.PI) / 180);
  g.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
  bitmap.close();
  return c.transferToImageBitmap();
}
/** 「1-3, 5」を [1,2,3,5] にする。空なら全ページ。読めなければ例外。 */
export function parsePages(input, max) {
  const s = input.normalize('NFKC').replace(/\s/g, '').replace(/[~〜ー―−–]/g, '-').replace(/、/g, ',');
  if (!s) return Array.from({ length: max }, (_, i) => i + 1);
  const out = new Set();
  for (const part of s.split(',').filter(Boolean)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) throw new Error(`ページの指定「${part}」を読めません。「1-3,5」のように入れてください`);
    const [a, b] = [Number(m[1]), Number(m[2] ?? m[1])];
    if (a < 1 || b < a || b > max) throw new Error(`ページ「${part}」はありません（1〜${max}ページ）`);
    for (let i = a; i <= b; i++) out.add(i);
  }
  return [...out].sort((a, b) => a - b);
}
