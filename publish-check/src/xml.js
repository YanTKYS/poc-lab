// XMLを、木を作らずに先頭から読む。大きなシートでもメモリを使い切らないため。DTD（実体展開・外部参照）は受け付けない。
import { Stop } from './limits.js';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => (s.includes('&') ? s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e) => {
  if (e[0] !== '#') return ENTITIES[e];
  const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : '';
}) : s);
const local = (name) => name.slice(name.indexOf(':') + 1);
const bad = () => new Stop('broken', 'XMLの形が正しくありません');
const MAX_TOKEN = 32e6;

/** 属性を {名前（接頭辞なし）: 値} にする。r:id だけは、id と区別するため rid にする */
function attributes(src) {
  const a = {};
  for (const m of src.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    if (m[1].startsWith('xmlns')) continue;
    a[/^(?!xml).+:id$/.test(m[1]) ? 'rid' : local(m[1])] = decode(m[2] ?? m[3]);
  }
  return a;
}

/** @param on {open(name, attrs(), path), close(name, path), text(s, path)} path は親から順の要素名（接頭辞なし） */
export function scanXml(zip, part, on) {
  let decoder;
  let buf = '';
  let root = false;
  const path = [];
  const names = [];
  let skip = 0; // 古い版のOffice向けの控え（mc:Fallback）は、同じ内容の写しなので読まない
  const eat = (final) => {
    let at = 0;
    for (;;) {
      const lt = buf.indexOf('<', at);
      const textEnd = lt < 0 ? (final ? buf.length : at) : lt;
      if (textEnd > at) {
        const s = buf.slice(at, textEnd);
        if (path.length) { if (!skip) on.text?.(decode(s), path); }
        else if (/[^\s\uFEFF]/.test(s)) throw bad();
        at = textEnd;
      }
      if (lt < 0) break;
      const two = buf.slice(lt, lt + 9);
      let end;
      if (two.startsWith('<!--')) { end = buf.indexOf('-->', lt + 4); if (end >= 0) end += 3; } else if (two.startsWith('<![CDATA[')) {
        end = buf.indexOf(']]>', lt);
        if (end >= 0) { if (path.length && !skip) on.text?.(buf.slice(lt + 9, end), path); end += 3; }
      } else if (two.startsWith('<?')) { end = buf.indexOf('?>', lt); if (end >= 0) end += 2; } else if (two.length < 9 && !final && /^<!/.test(two)) end = -1;
      else if (two.startsWith('<!')) throw new Stop('broken', 'DTDを含むXMLは扱いません');
      else {
        end = buf.indexOf('>', lt);
        // 属性の値の中に「>」があるときは、引用符が閉じる所まで進める
        while (end >= 0 && /=\s*(?:"[^"]*|'[^']*)$/.test(buf.slice(lt, end).replace(/"[^"]*"|'[^']*'/g, '""'))) end = buf.indexOf('>', end + 1);
        if (end >= 0) {
          const tag = buf.slice(lt + 1, end);
          if (tag[0] === '/') {
            if (names.pop() !== tag.slice(1).trimEnd()) throw bad();
            if (!skip) on.close?.(path[path.length - 1], path);
            path.pop();
            if (path.length < skip) skip = 0;
          } else {
            const empty = tag.endsWith('/');
            const m = /^[^\s/"'=]+/.exec(tag);
            if (!m || (!path.length && root)) throw bad();
            root = true;
            const name = local(m[0]);
            names.push(m[0]);
            path.push(name);
            if (!skip && name === 'Fallback') skip = path.length;
            if (!skip) on.open?.(name, () => attributes(tag.slice(m[0].length)), path);
            if (empty) { if (!skip) on.close?.(name, path); names.pop(); path.pop(); if (path.length < skip) skip = 0; }
          }
          end += 1;
        }
      }
      if (end < 0) { at = lt; break; }
      at = end;
    }
    buf = buf.slice(at);
    if (buf.length > MAX_TOKEN) throw new Stop('limit', 'XMLの1項目が長すぎます');
  };
  const feed = (chunk, final) => {
    if (!decoder) {
      const head = String.fromCharCode(...chunk.subarray(0, 200));
      const label = /^\xff\xfe/.test(head) ? 'utf-16le' : /^\xfe\xff/.test(head) ? 'utf-16be' : /^(?:\xef\xbb\xbf)?<\?xml[^>]*encoding=["']([\w-]+)/.exec(head)?.[1] ?? 'utf-8';
      try { decoder = new TextDecoder(label, { fatal: true }); } catch { throw new Stop('unsupported', '対応していない文字コードです'); }
    }
    try { buf += decoder.decode(chunk, { stream: !final }); } catch { throw new Stop('broken', '文字コードが壊れています'); }
    eat(final);
  };
  zip.read(part, (c) => feed(c, false));
  feed(new Uint8Array(), true);
  if (buf || path.length || !root) throw bad();
}

/** 関連（どの部品がどの部品を使うか）。{id → {type, target, external}} */
export function readRels(zip, part) {
  const at = part.lastIndexOf('/');
  const dir = part.slice(0, at + 1);
  const file = `${dir}_rels/${part.slice(at + 1)}.rels`;
  const rels = new Map();
  if (!zip.has(file)) return rels;
  scanXml(zip, file, {
    open(name, attrs) {
      if (name !== 'Relationship') return;
      const a = attrs();
      const external = a.TargetMode === 'External';
      const target = external ? a.Target : a.Target.startsWith('/') ? a.Target.slice(1) : `${dir}${a.Target}`.split('/').reduce((p, s) => { if (s === '..') p.pop(); else if (s !== '.' && s) p.push(s); return p; }, []).join('/');
      rels.set(a.Id, { type: a.Type.replace(/^.*\//, ''), target, external });
    },
  });
  return rels;
}
export const relsOf = (rels, type) => [...rels.values()].filter((r) => r.type === type && !r.external);
