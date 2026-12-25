// 無圧縮のZIPを作る（PPTXの入れ物）。
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (b) => { let c = 0xffffffff; for (const v of b) c = TABLE[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** files: { 'パス(ASCII)': '文字列' } → Uint8Array */
export function zip(files) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const [path, body] = [enc.encode(name), enc.encode(text)];
    // 版2.0、フラグ0、無圧縮、日付は1980-01-01固定
    const common = new DataView(new ArrayBuffer(26));
    [[0, 20], [2, 0], [4, 0], [6, 0], [8, 0x21]].forEach(([at, v]) => common.setUint16(at, v, true));
    [[10, crc32(body)], [14, body.length], [18, body.length]].forEach(([at, v]) => common.setUint32(at, v, true));
    common.setUint16(22, path.length, true);
    const head = new Uint8Array(common.buffer);
    const local = [Uint8Array.of(0x50, 0x4b, 3, 4), head, path, body];
    const tail = new DataView(new ArrayBuffer(14));
    tail.setUint32(10, offset, true);
    central.push(Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0), head, new Uint8Array(tail.buffer), path);
    parts.push(...local);
    offset += local.reduce((s, p) => s + p.length, 0);
  }
  const size = central.reduce((s, p) => s + p.length, 0);
  const count = Object.keys(files).length;
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, count, true);
  end.setUint16(10, count, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}
