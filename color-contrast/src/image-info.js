// 画像を展開する前に、先頭の部分だけを読んで形式と縦横の画素数を調べる。拡張子や申告された種類は信用しない。
// 巨大な画像は、展開するだけでメモリを使い切るおそれがあるため、ここで止める。

export const LIMITS = { bytes: 50 * 1024 * 1024, pixels: 50_000_000, side: 30_000 };
export class ImageError extends Error {}

const ascii = (b, at, n) => String.fromCharCode(...b.subarray(at, at + n));

/** @param {Blob} blob @returns {Promise<{type: string, width: number, height: number}>} */
export async function inspect(blob) {
  if (blob.size === 0) throw new ImageError('ファイルが空です。');
  if (blob.size > LIMITS.bytes) throw new ImageError(`ファイルが大きすぎます（${(blob.size / 1048576).toFixed(0)}MB）。${LIMITS.bytes / 1048576}MBまで読み込めます。`);
  const read = async (at, n) => new Uint8Array(await blob.slice(at, at + n).arrayBuffer());
  const head = await read(0, 32);
  const size = (isPng(head) && png(head)) || (isJpeg(head) && await jpeg(read, blob.size)) || (isWebp(head) && webp(head));
  if (!size) throw new ImageError(isPng(head) || isJpeg(head) || isWebp(head) ? '画像の大きさを読み取れません。ファイルが壊れている可能性があります。' : 'PNG・JPEG・WebP の画像ではありません。');
  const { width, height } = size;
  if (!width || !height) throw new ImageError('画像の大きさを読み取れません。ファイルが壊れている可能性があります。');
  checkSize(width, height);
  return size;
}

/** 画素数の上限を超えていれば止める。ファイルの申告と食い違う場合に備え、展開した後の画像にも使う */
export function checkSize(width, height) {
  if (width * height <= LIMITS.pixels && Math.max(width, height) <= LIMITS.side) return;
  throw new ImageError(`画像が大きすぎます（${width.toLocaleString()}×${height.toLocaleString()}画素）。合計${LIMITS.pixels / 10000}万画素、1辺${LIMITS.side.toLocaleString()}画素までです。縮小するか、必要な部分を切り出してください。`);
}

const isPng = (b) => b[0] === 0x89 && ascii(b, 1, 7) === 'PNG\r\n\x1a\n';
const isJpeg = (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const isWebp = (b) => ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP';

function png(b) {
  if (b.length < 24 || ascii(b, 12, 4) !== 'IHDR') return null;
  const v = new DataView(b.buffer);
  return { type: 'image/png', width: v.getUint32(16), height: v.getUint32(20) };
}

async function jpeg(read, size) {
  // 区切り（マーカー）を順にたどり、縦横の画素数を持つ SOF を探す
  for (let at = 2, n = 0; at < size && n < 2000; n++) {
    const b = await read(at, 9);
    if (b.length < 9 || b[0] !== 0xff) return null;
    if (b[1] === 0xff) { at += 1; continue; } // 詰め物
    if (b[1] >= 0xc0 && b[1] <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(b[1])) return { type: 'image/jpeg', width: (b[7] << 8) | b[8], height: (b[5] << 8) | b[6] };
    if (b[1] === 0xda || b[1] === 0xd9) return null; // 大きさより先に画像本体や終わりが来た
    const length = (b[2] << 8) | b[3];
    if (length < 2) return null;
    at += 2 + length;
  }
  return null;
}

function webp(b) {
  if (b.length < 30) return null;
  const kind = ascii(b, 12, 4);
  const type = 'image/webp';
  if (kind === 'VP8X') return { type, width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
  if (kind === 'VP8L' && b[20] === 0x2f) return { type, width: 1 + (((b[22] & 0x3f) << 8) | b[21]), height: 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | (b[22] >> 6)) };
  if (kind === 'VP8 ' && b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a) return { type, width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff };
  return null;
}
