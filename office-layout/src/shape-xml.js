// 図形・アンカーのXMLを作る／書き換える。
import { encode, kid, kids, prefixOf, applyEdits, appendEdit, setAttrs } from './xml.js';
import { EMU, anchorBox } from './grid.js';
import { fillNode } from './drawing.js';

export const NS = {
  xdr: 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
};
const emu = (px) => Math.round(px * EMU);
const hex = (css) => css.slice(1).toUpperCase();
// 図面によっては接頭辞が各要素の中で宣言されているため、書き足す要素にも宣言を付ける
const nsA = (p) => ` xmlns${p ? `:${p.slice(0, -1)}` : ''}="${NS.a}"`;
const solid = (p, css, ns = '') => (css ? `<${p}solidFill${ns}><${p}srgbClr val="${hex(css)}"/></${p}solidFill>` : `<${p}noFill${ns}/>`);
const fontSize = (px) => Math.round((px * 72) / 96 * 100);

function marker(p, name, axes, x, y) {
  const [c, r] = [axes.x.at(x), axes.y.at(y)];
  return `<${p}${name}><${p}col>${c.index}</${p}col><${p}colOff>${emu(c.offset)}</${p}colOff><${p}row>${r.index}</${p}row><${p}rowOff>${emu(r.offset)}</${p}rowOff></${p}${name}>`;
}
/** 新しいアンカーで包む。p は元の図面が使う接頭辞 */
export function anchorXml(o, axes, inner, p = 'xdr:') {
  const b = anchorBox(o);
  const ns = p ? ` xmlns:${p.slice(0, -1)}="${NS.xdr}"` : '';
  return `<${p}twoCellAnchor${ns} editAs="oneCell">${marker(p, 'from', axes, b.x, b.y)}${marker(p, 'to', axes, b.x + b.w, b.y + b.h)}${inner}<${p}clientData/></${p}twoCellAnchor>`;
}

const xfrmXml = (a, o, flips = '', ns = '') => `<${a}xfrm${ns}${o.rot ? ` rot="${Math.round(o.rot * 60000)}"` : ''}${flips}><${a}off x="${emu(o.x)}" y="${emu(o.y)}"/><${a}ext cx="${emu(o.w)}" cy="${emu(o.h)}"/></${a}xfrm>`;

/** 部品を新しい図形として書く */
export function newShapeXml(o, cNvId, name) {
  const run = `<a:rPr lang="ja-JP" altLang="en-US" sz="${fontSize(o.size)}"${o.bold ? ' b="1"' : ''}>${solid('a:', o.color)}</a:rPr>`;
  const align = { center: 'ctr', right: 'r' }[o.align] ?? 'l';
  const inset = Math.min(9.6, o.w * 0.1);
  const body = `<a:bodyPr${o.vertical ? ' vert="eaVert"' : ''} wrap="${o.wrap === false ? 'none' : 'square'}" lIns="${emu(inset)}" tIns="${emu(Math.min(4.8, o.h * 0.1))}" rIns="${emu(inset)}" bIns="${emu(Math.min(4.8, o.h * 0.1))}" anchor="${{ top: 't', bottom: 'b' }[o.valign] ?? 'ctr'}"/><a:lstStyle/>`
    + o.text.split('\n').map((line) => `<a:p><a:pPr algn="${align}"/>${line ? `<a:r>${run}<a:t>${encode(line)}</a:t></a:r>` : ''}</a:p>`).join('');
  return `<xdr:sp xmlns:xdr="${NS.xdr}" xmlns:a="${NS.a}" macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="${cNvId}" name="${encode(name)}"/><xdr:cNvSpPr/></xdr:nvSpPr>`
    + `<xdr:spPr>${xfrmXml('a:', o, o.flip ? ' flipV="1"' : '')}<a:prstGeom prst="${o.shape === 'locked' ? 'rect' : o.shape}"><a:avLst/></a:prstGeom>${o.shape === 'line' ? '' : solid('a:', o.fill)}`
    + `<a:ln w="${emu(o.sw)}">${solid('a:', o.stroke)}</a:ln></xdr:spPr><xdr:txBody>${body}</xdr:txBody></xdr:sp>`;
}

export const newPictureXml = (o, cNvId, rId) => `<xdr:pic xmlns:xdr="${NS.xdr}" xmlns:a="${NS.a}" xmlns:r="${NS.r}"><xdr:nvPicPr><xdr:cNvPr id="${cNvId}" name="画像 ${cNvId}"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr>${xfrmXml('a:', o)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>`;

const GEOMETRY = ['x', 'y', 'w', 'h', 'rot'];
export const moved = (a, b) => GEOMETRY.some((k) => Math.abs(a[k] - b[k]) > 0.011);

/**
 * 元の図形のXMLのうち、変わった項目だけを書き換える。node は src を読んだ木の要素。
 * @returns 要素のXML（前後は含まない）
 */
export function editLeafXml(src, node, before, o, { force = false, cNvId = null } = {}) {
  const edits = [];
  const spPr = kid(node, 'spPr');
  const nv = node.children.find((c) => /^nv/.test(c.local));
  if (cNvId != null) {
    const c = kid(nv, 'cNvPr');
    edits.push({ start: c.start, end: c.innerStart, text: setAttrs(src.slice(c.start, c.innerStart), { id: cNvId, name: `${c.attrs.name ?? '図形'}の複製` }) });
  }
  const a = prefixOf(kid(spPr, 'xfrm') ?? spPr.children[0] ?? { name: 'a:' });
  const spEdits = [];
  if (force || moved(before, o)) {
    const xfrm = kid(spPr, 'xfrm');
    const flips = ['flipH', 'flipV'].filter((f) => xfrm?.attrs[f]).map((f) => ` ${f}="${encode(xfrm.attrs[f])}"`).join('');
    const text = xfrmXml(a, o, flips, nsA(a));
    spEdits.push(xfrm ? { start: xfrm.start, end: xfrm.end, text } : { start: spPr.innerStart, end: spPr.innerStart, text });
  }
  if (before.fill !== o.fill) {
    const old = fillNode(spPr);
    const geom = spPr.children.find((c) => /Geom$/.test(c.local));
    const at = old ? old.start : (geom ?? kid(spPr, 'xfrm'))?.end ?? spPr.innerEnd;
    spEdits.push({ start: at, end: old ? old.end : at, text: solid(a, o.fill, nsA(a)) });
  }
  if (spEdits.length && spPr.selfClosing) edits.push(appendEdit(src, spPr, spEdits.map((e) => e.text).join('')));
  else edits.push(...spEdits);

  const body = kid(node, 'txBody');
  const size = Math.abs(before.size - o.size) > 0.01 ? fontSize(o.size) : null;
  if (before.text !== o.text || size) {
    if (!body) {
      const p = prefixOf(node);
      const run = `<${a}rPr lang="ja-JP" altLang="en-US" sz="${fontSize(o.size)}">${solid(a, o.color)}</${a}rPr>`;
      const lines = o.text.split('\n').map((t) => `<${a}p${nsA(a)}><${a}pPr algn="ctr"/><${a}r>${run}<${a}t>${encode(t)}</${a}t></${a}r></${a}p>`).join('');
      if (node.local === 'sp') edits.push({ start: node.innerEnd, end: node.innerEnd, text: `<${p}txBody><${a}bodyPr${nsA(a)} anchor="ctr"/><${a}lstStyle${nsA(a)}/>${lines}</${p}txBody>` });
    } else {
      // 最初の文字の書式を、書き換えた文字全体に使う
      const ps = kids(body, 'p');
      const withRun = ps.find((p) => kid(p, 'r')) ?? ps[0];
      const slice = (n) => (n ? src.slice(n.start, n.end) : '');
      let rPr = slice(kid(withRun, 'r', 'rPr')) || slice(kid(withRun, 'endParaRPr')).replace(/endParaRPr/g, 'rPr') || `<${a}rPr lang="ja-JP"/>`;
      if (size) rPr = rPr.replace(/^<[^>]*>/, (tag) => setAttrs(tag, { sz: size }));
      const pPr = slice(kid(withRun, 'pPr'));
      const text = o.text.split('\n').map((t) => `<${a}p${nsA(a)}>${pPr}${t ? `<${a}r>${rPr}<${a}t>${encode(t)}</${a}t></${a}r>` : ''}</${a}p>`).join('');
      edits.push(ps.length ? { start: ps[0].start, end: ps[ps.length - 1].end, text } : appendEdit(src, body, text));
    }
  }
  const shift = edits.map((e) => ({ ...e, start: e.start - node.start, end: e.end - node.start }));
  return applyEdits(src.slice(node.start, node.end), shift);
}
