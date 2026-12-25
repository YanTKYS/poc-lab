// 検証用：JPEG に架空の EXIF（撮影日・向き・GPS・機種名）を付ける。サンプル作成と自動テストだけで使う。
export function withExif(jpeg, { date = '', orientation = 0, gps = false, model = '' } = {}) {
  const b = [];
  const u16 = (v) => b.push(v & 255, v >> 8);
  const u32 = (v) => b.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255);
  const entry = (tag, type, n, v) => { u16(tag); u16(type); u32(n); if (type === 3) { u16(v); u16(0); } else u32(v); };
  const ifd0 = [orientation && 'o', model && 'm', date && 'e', gps && 'g'].filter(Boolean);
  const exifAt = 8 + 2 + ifd0.length * 12 + 4;
  const gpsAt = exifAt + (date ? 2 + 12 + 4 : 0);
  const dateAt = gpsAt + (gps ? 2 + 4 * 12 + 4 : 0);
  const modelAt = dateAt + (date ? 20 : 0);
  const latAt = modelAt + (model ? model.length + 1 : 0);
  b.push(0x49, 0x49); u16(42); u32(8);
  u16(ifd0.length);
  if (model) entry(0x0110, 2, model.length + 1, modelAt);
  if (orientation) entry(0x0112, 3, 1, orientation);
  if (date) entry(0x8769, 4, 1, exifAt);
  if (gps) entry(0x8825, 4, 1, gpsAt);
  u32(0);
  if (date) { u16(1); entry(0x9003, 2, 20, dateAt); u32(0); }
  if (gps) { u16(4); entry(1, 2, 2, 0x4e); entry(2, 5, 3, latAt); entry(3, 2, 2, 0x45); entry(4, 5, 3, latAt + 24); u32(0); }
  if (date) b.push(...Buffer.from(`${date}\0`, 'latin1'));
  if (model) b.push(...Buffer.from(`${model}\0`, 'latin1'));
  if (gps) for (const v of [12, 34, 56, 123, 45, 6]) { u32(v); u32(1); }
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), Buffer.from(b)]);
  const head = Buffer.from([0xff, 0xd8, 0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255]);
  return Buffer.concat([head, body, jpeg.subarray(2)]);
}
