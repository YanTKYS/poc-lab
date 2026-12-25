// JPEG の EXIF から「撮影日」だけを読む。位置情報（GPS）などの項目は読まない。
// 戻り値は YYYY-MM-DD。分からなければ空文字。
import { validDate } from './model.js';

export function exifDate(u8) {
  try {
    const v = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (v.getUint16(0) !== 0xffd8) return '';
    let p = 2;
    while (p + 4 < v.byteLength) {
      const marker = v.getUint16(p);
      if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) return '';
      const size = v.getUint16(p + 2);
      if (marker === 0xffe1 && v.getUint32(p + 4) === 0x45786966 && v.getUint16(p + 8) === 0) return fromTiff(v, p + 10);
      p += 2 + size;
    }
  } catch { /* 壊れたEXIFは、日付なしとして扱う */ }
  return '';
}

function fromTiff(v, base) {
  const le = v.getUint16(base) === 0x4949;
  const u16 = (o) => v.getUint16(base + o, le);
  const u32 = (o) => v.getUint32(base + o, le);
  const find = (ifd, tag) => {
    const n = u16(ifd);
    for (let i = 0; i < n; i++) if (u16(ifd + 2 + i * 12) === tag) return ifd + 2 + i * 12;
    return 0;
  };
  const ptr = find(u32(4), 0x8769); // Exif IFD
  if (!ptr) return '';
  const e = find(u32(ptr + 8), 0x9003); // DateTimeOriginal
  if (!e || u16(e + 2) !== 2 || u32(e + 4) < 10) return '';
  const at = u32(e + 8);
  let s = '';
  for (let i = 0; i < 10; i++) s += String.fromCharCode(v.getUint8(base + at + i));
  return validDate(s.replace(/:/g, '-'));
}
