// 閉域のIISに近い条件で dist/offline-gis/ を配信する試験用サーバー（IISそのものではない）。
// 既定で登録されている種類のファイルだけを配信し、部分取得（HTTP Range）の有無を選べる。
//   node offline-gis/tools/server.mjs 8080 [背景地図のファイル] [norange]
import { createServer } from 'node:http';
import { open, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../../dist/offline-gis/', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.txt': 'text/plain', '.bin': 'application/octet-stream', '.zip': 'application/x-zip-compressed' };

/** options：{ range, town }。town は背景地図の代わりに使うファイル。配信の記録は log に残る */
export async function serve(options = {}, port = 0) {
  const base = '/kyoyu/chizu/';
  const log = [];
  const server = createServer(async (req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const send = (code, head = {}) => { log.push({ name, code, range: req.headers.range ?? null, bytes: +(head['Content-Length'] ?? 0) }); res.writeHead(code, head); };
    if (!name.startsWith(base) || name.includes('..')) { send(404); return res.end(); }
    const rel = name.slice(base.length) || 'index.html';
    const file = rel === 'map/town.bin' && options.town ? options.town : path.join(root, rel);
    const type = TYPES[path.extname(file)];
    const s = await stat(file).catch(() => null);
    if (!type || !s?.isFile()) { send(404); return res.end(); }
    const head = { 'Content-Type': type, ETag: `"${s.mtimeMs.toString(36)}-${s.size}"`, 'Last-Modified': s.mtime.toUTCString() };
    if (req.headers['if-none-match'] === head.ETag) { send(304, head); return res.end(); }
    let [from, to, code] = [0, s.size - 1, 200];
    const m = options.range !== false && /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    if (m) {
      from = +m[1]; to = Math.min(to, m[2] ? +m[2] : to); code = 206;
      if (from >= s.size) { send(416, { 'Content-Range': `bytes */${s.size}` }); return res.end(); }
      head['Content-Range'] = `bytes ${from}-${to}/${s.size}`;
    }
    if (options.range !== false) head['Accept-Ranges'] = 'bytes';
    send(code, { ...head, 'Content-Length': to - from + 1 });
    const h = await open(file);
    h.createReadStream({ start: from, end: to }).on('error', () => res.destroy()).pipe(res).on('close', () => h.close().catch(() => {}));
  });
  await new Promise((ok) => { server.listen(port, '0.0.0.0', ok); });
  return { server, log, options, base, port: server.address().port, close: () => new Promise((ok) => { server.closeAllConnections(); server.close(ok); }) };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const s = await serve({ range: !args.includes('norange'), town: args.slice(1).find((a) => a !== 'norange') }, +(args[0] ?? 8080));
  console.log(`http://localhost:${s.port}${s.base}`);
}
