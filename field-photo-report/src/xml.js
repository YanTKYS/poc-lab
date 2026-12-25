// XML を文字列で組み立てるときの共通の道具
export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
export const EMU = 36000; // 1mm
export const emu = (mm) => Math.round(mm * EMU);
export const PT = 72 / 25.4; // 1mm = 2.83pt
export const twip = (mm) => Math.round((mm * 1440) / 25.4);

export const NS = {
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  pic: 'http://schemas.openxmlformats.org/drawingml/2006/picture',
  rel: 'http://schemas.openxmlformats.org/package/2006/relationships',
  ct: 'http://schemas.openxmlformats.org/package/2006/content-types',
};
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';

/** 関係の一覧（.rels）を貯める入れ物 */
export function rels() {
  const items = [];
  return {
    add(type, target) {
      const id = `rId${items.length + 1}`;
      items.push(`<Relationship Id="${id}" Type="${type.startsWith('http') ? type : REL + type}" Target="${esc(target)}"/>`);
      return id;
    },
    xml: () => `${HEAD}<Relationships xmlns="${NS.rel}">${items.join('')}</Relationships>`,
  };
}

export function contentTypes(overrides) {
  return `${HEAD}<Types xmlns="${NS.ct}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`
    + '<Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/>'
    + Object.entries(overrides).map(([p, t]) => `<Override PartName="/${p}" ContentType="application/vnd.openxmlformats-${t}+xml"/>`).join('')
    + '</Types>';
}

/** 文書のプロパティ。作成者名は書かない（利用者が入れた氏名は本文にだけ出る）。 */
export const coreProps = (title) => `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title></cp:coreProperties>`;

/** 縦横比を保って枠に収める */
export function fit(iw, ih, w, h) {
  const s = Math.min(w / iw, h / ih);
  return { w: iw * s, h: ih * s };
}
