// 小さなXMLリーダー。要素ごとに元の文字列での位置を持つので、必要な部分だけを書き換えて残りをそのまま戻せる。
// DTD（外部参照・実体展開）は受け付けない。Node・ブラウザのどちらでも動く。

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export const decode = (s) => (s.includes('&') ? s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e) => {
  if (e[0] !== '#') return ENTITIES[e];
  const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : '';
}) : s);

// XMLに書けない制御文字は取り除く
export const encode = (s) => String(s)
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
const ATTR = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** @returns 根の要素 {name, local, attrs, children, text, start, end, innerStart, innerEnd} */
export function parseXml(src) {
  const root = { name: '', local: '', children: [], text: '' };
  const stack = [root];
  const scopes = [new Set(['xml', 'xmlns'])]; // 宣言済みの名前空間の接頭辞
  const declared = (scope, name) => !name.includes(':') || scope.has(name.slice(0, name.indexOf(':')));
  let last = 0;
  const between = (to) => {
    if (to === last) return;
    const text = src.slice(last, to);
    if (text.includes('<')) throw new Error(/<!DOCTYPE/i.test(text) ? 'DTDを含むXMLは扱えません' : 'XMLの形が正しくありません');
    stack[stack.length - 1].text += decode(text);
  };
  for (const m of src.matchAll(TOKEN)) {
    between(m.index);
    last = m.index + m[0].length;
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) {
      top.text += m[1];
    } else if (m[2]) {
      if (stack.length === 1 || top.name !== m[2]) throw new Error('XMLの形が正しくありません');
      top.innerEnd = m.index;
      top.end = last;
      stack.pop();
      scopes.pop();
    } else if (m[3]) {
      const attrs = {};
      for (const a of m[4].matchAll(ATTR)) attrs[a[1]] = decode(a[2] ?? a[3]);
      const own = Object.keys(attrs).filter((n) => n.startsWith('xmlns:'));
      const outer = scopes[scopes.length - 1];
      const scope = own.length ? new Set([...outer, ...own.map((n) => n.slice(6))]) : outer;
      if (![m[3], ...Object.keys(attrs)].every((n) => declared(scope, n))) throw new Error('XMLの名前空間が宣言されていません');
      const node = { name: m[3], local: m[3].replace(/^.*:/, ''), attrs, children: [], text: '', start: m.index, innerStart: last };
      top.children.push(node);
      if (m[5]) {
        node.selfClosing = true;
        node.innerEnd = node.end = last;
      } else {
        stack.push(node);
        scopes.push(scope);
      }
    }
  }
  between(src.length);
  if (stack.length !== 1 || root.children.length !== 1) throw new Error('XMLの形が正しくありません');
  return root.children[0];
}

export const kid = (node, ...path) => path.reduce((n, local) => n?.children.find((c) => c.local === local), node);
export const kids = (node, local) => (node ? node.children.filter((c) => c.local === local) : []);
export function* descendants(node, local) {
  for (const c of node.children) {
    if (c.local === local) yield c;
    yield* descendants(c, local);
  }
}
export const prefixOf = (node) => (node.name.includes(':') ? node.name.slice(0, node.name.indexOf(':') + 1) : '');
export const isTrue = (v) => v === '1' || v === 'true';

/** 重ならない書き換え {start, end, text} をまとめて適用する */
export function applyEdits(src, edits) {
  let out = '';
  let pos = 0;
  for (const e of [...edits].sort((a, b) => a.start - b.start || a.end - b.end)) {
    if (e.start < pos) throw new Error('書き換える範囲が重なっています');
    out += src.slice(pos, e.start) + e.text;
    pos = e.end;
  }
  return out + src.slice(pos);
}

/** 要素の中身の末尾に追加する書き換え（<a/> の形なら開いて追加する） */
export function appendEdit(src, node, text) {
  if (!node.selfClosing) return { start: node.innerEnd, end: node.innerEnd, text };
  const tag = src.slice(node.start, node.end).replace(/\s*\/>$/, '>');
  return { start: node.start, end: node.end, text: `${tag}${text}</${node.name}>` };
}

/** 開始タグの属性を設定する（value が null なら削除） */
export function setAttrs(tag, values) {
  let out = tag;
  for (const [name, value] of Object.entries(values)) {
    out = out.replace(new RegExp(`\\s+${name}\\s*=\\s*(?:"[^"]*"|'[^']*')`), '');
    if (value != null) out = out.replace(/^<[^\s/>]+/, (head) => `${head} ${name}="${encode(value)}"`);
  }
  return out;
}
