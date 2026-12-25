// XML の読み書きに使う小さな道具。DTD（外部参照・実体展開）は受け付けない。Node・ブラウザのどちらでも動く。
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const decode = (s) => (s.includes('&') ? s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e) => {
  if (e[0] !== '#') return ENTITIES[e];
  const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : '';
}) : s);

// XML に書けない制御文字と、片方だけのサロゲートは取り除く
export const esc = (s) => String(s)
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
const ATTR = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** @returns 根の要素 {local, attrs, children, text}。名前空間の接頭辞は外す。 */
export function parseXml(src) {
  const root = { local: '', children: [], text: '' };
  const stack = [root];
  let last = 0;
  const between = (to) => {
    if (to === last) return;
    const text = src.slice(last, to);
    if (text.includes('<')) throw new Error(/<!DOCTYPE/i.test(text) ? 'DTDを含むXMLは扱えません' : 'XMLの形が正しくありません');
    stack[stack.length - 1].text += decode(text.replace(/\r\n?/g, '\n'));
  };
  for (const m of src.matchAll(TOKEN)) {
    between(m.index);
    last = m.index + m[0].length;
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) {
      if (stack.length === 1 || top.name !== m[2]) throw new Error('XMLの形が正しくありません');
      stack.pop();
    } else if (m[3]) {
      const attrs = {};
      for (const a of m[4].matchAll(ATTR)) attrs[a[1]] = decode(a[2] ?? a[3]);
      const node = { name: m[3], local: m[3].replace(/^.*:/, ''), attrs, children: [], text: '' };
      top.children.push(node);
      if (!m[5]) stack.push(node);
    }
  }
  between(src.length);
  if (stack.length !== 1 || root.children.length !== 1) throw new Error('XMLの形が正しくありません');
  return root.children[0];
}
export const kid = (node, ...path) => path.reduce((n, local) => n?.children.find((c) => c.local === local), node);
export const kids = (node, local) => (node ? node.children.filter((c) => c.local === local) : []);

// ---- OOXML を組み立てるときの共通部品 ----
export const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const R_NS = `xmlns:r="${REL}"`;
export const rels = (list) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${type.startsWith('http') ? type : `${REL}/${type}`}" Target="${target}"/>`).join('')}</Relationships>`;
export const contentTypes = (overrides) => `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${Object.entries(overrides).map(([p, t]) => `<Override PartName="/${p}" ContentType="application/vnd.openxmlformats-${t}+xml"/>`).join('')}</Types>`;
/** 文書のプロパティ。作成者名は書かない。 */
export const coreProps = (title) => `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title></cp:coreProperties>`;
export const CORE = ['http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml'];
