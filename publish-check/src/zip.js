// ZIP（Office形式の入れ物）を読む。目次は自前で読み、部品は fflate で少しずつ展開しながら量を数える。
// 申告された大きさを信じると、小さく偽ったファイルで端末が固まるため。
import { Inflate } from '../vendor/fflate.js';
import { LIMITS, Stop } from './limits.js';

const CRC = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (crc, b) => { let c = crc; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return c; };
const broken = (m) => new Stop('broken', m);

export class Zip {
  #used = 0;

  constructor(bytes) {
    this.bytes = bytes;
    const v = this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let end = bytes.length - 22;
    const stop = Math.max(0, end - 65535);
    while (end >= stop && v.getUint32(end, true) !== 0x06054b50) end--;
    if (end < stop || end < 0) throw broken('ファイルの終わりが欠けているか、壊れています');
    let count = v.getUint16(end + 10, true);
    let at = v.getUint32(end + 16, true);
    if ((count === 0xffff || at === 0xffffffff) && end >= 20 && v.getUint32(end - 20, true) === 0x07064b50) {
      const z = Number(v.getBigUint64(end - 12, true));
      if (z + 56 > bytes.length || v.getUint32(z, true) !== 0x06064b50) throw broken('ファイルの目次が壊れています');
      count = Number(v.getBigUint64(z + 32, true));
      at = Number(v.getBigUint64(z + 48, true));
    }
    if (count > LIMITS.entries) throw new Stop('limit', `部品の数が上限（${LIMITS.entries.toLocaleString()}個）を超えています`);
    /** 名前（小文字） → 部品 */
    this.entries = new Map();
    for (let i = 0; i < count; i++) {
      if (at + 46 > bytes.length || v.getUint32(at, true) !== 0x02014b50) throw broken('ファイルの目次が壊れています');
      const [nameLen, extraLen, noteLen] = [28, 30, 32].map((o) => v.getUint16(at + o, true));
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen)).replaceAll('\\', '/').replace(/^\//, '');
      const e = { name, flags: v.getUint16(at + 8, true), method: v.getUint16(at + 10, true), crc: v.getUint32(at + 16, true), packed: v.getUint32(at + 20, true), size: v.getUint32(at + 24, true), offset: v.getUint32(at + 42, true) };
      // ZIP64：32ビットに収まらない値だけが、この順に入っている
      for (let x = at + 46 + nameLen, last = x + extraLen; x + 4 <= last; x += 4 + v.getUint16(x + 2, true)) {
        if (v.getUint16(x, true) !== 1) continue;
        let y = x + 4;
        for (const k of ['size', 'packed', 'offset']) if (e[k] === 0xffffffff && y + 8 <= last) { e[k] = Number(v.getBigUint64(y, true)); y += 8; }
      }
      const key = name.toLowerCase();
      if (this.entries.has(key)) throw broken('同じ名前の部品が2つあります');
      if (!name.endsWith('/')) this.entries.set(key, e);
      at += 46 + nameLen + extraLen + noteLen;
    }
  }

  has(name) { return this.entries.has(name.toLowerCase()); }
  /** 名前が合う部品 */
  match(re) { return [...this.entries.values()].filter((e) => re.test(e.name)); }

  /** 展開しながら sink(かたまり) に渡す。壊れていれば例外 */
  read(name, sink) {
    const e = this.entries.get(name.toLowerCase());
    if (!e) throw broken('必要な部品がありません');
    if (e.flags & 1) throw new Stop('encrypted', '部品が暗号化されています');
    const v = this.view;
    if (e.offset + 30 > this.bytes.length || v.getUint32(e.offset, true) !== 0x04034b50) throw broken('部品の位置が正しくありません');
    const from = e.offset + 30 + v.getUint16(e.offset + 26, true) + v.getUint16(e.offset + 28, true);
    if (from + e.packed > this.bytes.length) throw broken('部品が途中で切れています');
    const data = this.bytes.subarray(from, from + e.packed);
    let crc = -1;
    let size = 0;
    const out = (chunk) => {
      size += chunk.length;
      this.#used += chunk.length;
      if (this.#used > LIMITS.expandedBytes) throw new Stop('limit', `展開後の大きさが上限（${LIMITS.expandedBytes / 1e6}MB）を超えました`);
      crc = crc32(crc, chunk);
      sink(chunk);
    };
    if (e.method === 0) { for (let i = 0; i < data.length; i += 1 << 20) out(data.subarray(i, i + (1 << 20))); } else if (e.method === 8) {
      let done = false;
      const inf = new Inflate((chunk, final) => { if (chunk.length) out(chunk); done ||= final; });
      // DEFLATEは最大で約1,000倍になる。少しずつ渡せば、上限を大きく超える前に止められる
      try { for (let i = 0; i < data.length && !done; i += 16384) inf.push(data.subarray(i, i + 16384), i + 16384 >= data.length); } catch (err) { throw err instanceof Stop ? err : broken('部品を展開できません'); }
    } else throw new Stop('unsupported', '対応していない圧縮方式です');
    if (size !== e.size || (crc ^ -1) >>> 0 !== e.crc) throw broken('部品の中身が壊れています');
  }

  bytesOf(name, limit = LIMITS.imageBytes) {
    const parts = [];
    let n = 0;
    this.read(name, (c) => { if ((n += c.length) > limit) throw new Stop('limit', '部品が大きすぎます'); parts.push(c.slice()); });
    const all = new Uint8Array(n);
    let at = 0;
    for (const p of parts) { all.set(p, at); at += p.length; }
    return all;
  }
}
