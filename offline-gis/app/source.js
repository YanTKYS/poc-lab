// 背景地図（PMTiles）の読み方。必要な部分だけを取り寄せ（HTTP Range）、できないサーバーでは全体を一度に読む。
const { FetchSource, EtagMismatch } = globalThis.pmtiles;
const LIMIT = 60 * 1024 * 1024; // 全体を読むときの上限

export class MapSource {
  constructor(url, onMode) { this.url = url; this.onMode = onMode; this.range = new FetchSource(url); this.mode = null; }
  getKey() { return this.url; }
  setMode(mode, size) { if (this.mode !== mode) { this.mode = mode; this.onMode(mode, size); } }
  async getBytes(offset, length, signal, etag) {
    if (!this.whole) {
      try {
        const r = await this.range.getBytes(offset, length, signal, etag);
        // 途中の機器が Range を無視・改変していないかを、長さで確かめる（ファイルの末尾では短くなりうるのは最初の読み取りだけ）
        if (offset && r.data.byteLength !== length) throw new Error('部分取得の長さが違う');
        this.setMode('range');
        return r;
      } catch (e) {
        if (signal?.aborted || e instanceof EtagMismatch) throw e;
        this.whole ??= this.readAll().catch((x) => { this.whole = null; throw x; });
      }
    }
    return { data: (await this.whole).slice(offset, offset + length) };
  }
  async readAll() {
    const r = await fetch(this.url);
    if (!r.ok) throw new Error(`背景地図のファイルを読めません（HTTP ${r.status}）`);
    if (+r.headers.get('content-length') > LIMIT) { r.body?.cancel(); throw new Error('このサーバーは部分取得（HTTP Range）に対応しておらず、背景地図も大きすぎるため、読み込みを止めました'); }
    const data = await r.arrayBuffer();
    this.setMode('whole', data.byteLength);
    return data;
  }
}
