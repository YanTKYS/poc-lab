// 描くものの一覧（layout.js）→ Word / Excel の図形（DrawingML）。
// 背景は画像、線・囲み・番号・注記は1つずつ編集できる図形にする。撮影位置ごとに入れ子のグループにまとめる。
import { emu, esc, PT } from './xml.js';

const hex = (c) => c.slice(1).toUpperCase();
const fill = (c) => (c ? `<a:solidFill><a:srgbClr val="${hex(c)}"/></a:solidFill>` : '<a:noFill/>');
const FONTS = '<a:latin typeface="ＭＳ Ｐゴシック"/><a:ea typeface="ＭＳ Ｐゴシック"/>';

function ln(p) {
  if (!p.stroke) return '<a:ln><a:noFill/></a:ln>';
  // 矢じりの大きさは線の太さに比例する。PNG・SVG に近い見え方になるよう大きめにする
  return `<a:ln w="${emu(p.width)}">${fill(p.stroke)}${p.dash ? '<a:prstDash val="dash"/>' : ''}${p.arrow ? '<a:tailEnd type="triangle" w="lg" len="lg"/>' : ''}</a:ln>`;
}

function box(p) {
  if (p.k !== 'line') return p;
  return { x: Math.min(p.x1, p.x2), y: Math.min(p.y1, p.y2), w: Math.abs(p.x2 - p.x1), h: Math.abs(p.y2 - p.y1), flipH: p.x2 < p.x1, flipV: p.y2 < p.y1 };
}
const xfrm = (b, tag = 'a:xfrm', group = false) => {
  const off = `x="${emu(b.x)}" y="${emu(b.y)}"`;
  const ext = `cx="${emu(b.w)}" cy="${emu(b.h)}"`;
  return `<${tag}${b.flipH ? ' flipH="1"' : ''}${b.flipV ? ' flipV="1"' : ''}><a:off ${off}/><a:ext ${ext}/>${group ? `<a:chOff ${off}/><a:chExt ${ext}/>` : ''}</${tag}>`;
};

/** 背景は図面の枠からはみ出した分を切り取って置く（元の画像は全体が入るので、Officeのトリミングで戻せる） */
function crop(p, W, H) {
  const x = Math.max(0, p.x);
  const y = Math.max(0, p.y);
  const w = Math.min(W, p.x + p.w) - x;
  const h = Math.min(H, p.y + p.h) - y;
  if (w <= 0 || h <= 0) return null;
  const r = (v, t) => Math.max(0, Math.round((v / t) * 100000));
  return { x, y, w, h, l: r(x - p.x, p.w), t: r(y - p.y, p.h), r: r(p.x + p.w - x - w, p.w), b: r(p.y + p.h - y - h, p.h) };
}

/**
 * kind: 'word' | 'excel'。nextId は図形IDを返す関数、embed(imageId) は画像の関係IDを返す関数。
 * 戻り値は図面全体を1つにまとめたグループ。
 */
export function drawingGroup(kind, layout, { nextId, embed, name }) {
  const word = kind === 'word';
  const ns = word ? 'wps' : 'xdr';
  const cNv = (id, nm) => `<${ns}:cNvPr id="${id}" name="${esc(nm)}"/>`;

  const textBody = (p) => {
    const sz = Math.max(1, Math.round(p.size * PT * 2)) / 2;
    const jc = p.align === 'left' ? ['left', 'l'] : ['center', 'ctr'];
    const body = `<${word ? 'wps:bodyPr' : 'a:bodyPr'} wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr" anchorCtr="0"><a:noAutofit/></${word ? 'wps:bodyPr' : 'a:bodyPr'}>`;
    if (word) {
      const paras = p.lines.map((l) => `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="${jc[0]}"/></w:pPr><w:r><w:rPr>${p.bold ? '<w:b/>' : ''}<w:color w:val="${hex(p.color)}"/><w:sz w:val="${sz * 2}"/><w:szCs w:val="${sz * 2}"/></w:rPr><w:t xml:space="preserve">${esc(l)}</w:t></w:r></w:p>`);
      return `<wps:txbx><w:txbxContent>${paras.join('')}</w:txbxContent></wps:txbx>${body}`;
    }
    const paras = p.lines.map((l) => `<a:p><a:pPr algn="${jc[1]}"/><a:r><a:rPr lang="ja-JP" altLang="en-US" sz="${sz * 100}" b="${p.bold ? 1 : 0}">${fill(p.color)}${FONTS}</a:rPr><a:t>${esc(l)}</a:t></a:r></a:p>`);
    return `<xdr:txBody>${body}<a:lstStyle/>${paras.join('')}</xdr:txBody>`;
  };

  const one = (p) => {
    const id = nextId();
    if (p.k === 'image') {
      const c = crop(p, layout.w, layout.h);
      if (!c) return '';
      const t = word ? 'pic' : 'xdr';
      return `<${t}:pic><${t}:nvPicPr><${t}:cNvPr id="${id}" name="${esc(p.name)}"/><${t}:cNvPicPr><a:picLocks noChangeAspect="1"/></${t}:cNvPicPr></${t}:nvPicPr>`
        + `<${t}:blipFill><a:blip r:embed="${embed(p.imageId)}">${p.opacity < 1 ? `<a:alphaModFix amt="${Math.round(p.opacity * 100000)}"/>` : ''}</a:blip><a:srcRect l="${c.l}" t="${c.t}" r="${c.r}" b="${c.b}"/><a:stretch><a:fillRect/></a:stretch></${t}:blipFill>`
        + `<${t}:spPr>${xfrm(c)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></${t}:spPr></${t}:pic>`;
    }
    const b = box(p);
    const geom = p.k === 'line' ? '<a:prstGeom prst="line"><a:avLst/></a:prstGeom>'
      : p.k === 'ellipse' ? '<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>'
        : p.k === 'badge' ? '<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val 50000"/></a:avLst></a:prstGeom>'
          : '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';
    const spPr = `<${ns}:spPr>${xfrm(b)}${geom}${p.k === 'line' ? '' : fill(p.fill)}${ln(p)}</${ns}:spPr>`;
    if (p.k === 'line') {
      return word ? `<wps:wsp>${cNv(id, p.name)}<wps:cNvCnPr/>${spPr}<wps:bodyPr/></wps:wsp>`
        : `<xdr:cxnSp macro=""><xdr:nvCxnSpPr>${cNv(id, p.name)}<xdr:cNvCxnSpPr/></xdr:nvCxnSpPr>${spPr}</xdr:cxnSp>`;
    }
    const isText = p.k === 'text';
    if (word) return `<wps:wsp>${cNv(id, p.name)}<wps:cNvSpPr${isText ? ' txBox="1"' : ''}/>${spPr}${p.lines ? textBody(p) : '<wps:bodyPr/>'}</wps:wsp>`;
    return `<xdr:sp macro="" textlink=""><xdr:nvSpPr>${cNv(id, p.name)}<xdr:cNvSpPr${isText ? ' txBox="1"' : ''}/></xdr:nvSpPr>${spPr}${p.lines ? textBody(p) : ''}</xdr:sp>`;
  };

  const group = (prims, info) => {
    const bs = prims.map(box);
    const x = Math.min(...bs.map((b) => b.x));
    const y = Math.min(...bs.map((b) => b.y));
    const b = { x, y, w: Math.max(...bs.map((q) => q.x + q.w)) - x, h: Math.max(...bs.map((q) => q.y + q.h)) - y };
    const id = nextId();
    const inner = prims.map(one).join('');
    return word ? `<wpg:grpSp><wpg:cNvPr id="${id}" name="${esc(info.name)}"/><wpg:cNvGrpSpPr/><wpg:grpSpPr>${xfrm(b, 'a:xfrm', true)}</wpg:grpSpPr>${inner}</wpg:grpSp>`
      : `<xdr:grpSp><xdr:nvGrpSpPr>${cNv(id, info.name)}<xdr:cNvGrpSpPr/></xdr:nvGrpSpPr><xdr:grpSpPr>${xfrm(b, 'a:xfrm', true)}</xdr:grpSpPr>${inner}</xdr:grpSp>`;
  };

  // 枠を先頭に置き、図面全体の大きさを決める
  const frame = layout.prims.filter((p) => p.frame);
  const rest = layout.prims.filter((p) => !p.frame);
  let children = '';
  const bgFirst = [...rest.filter((p) => p.k === 'image'), ...frame, ...rest.filter((p) => p.k !== 'image')];
  for (let i = 0; i < bgFirst.length;) {
    const g = bgFirst[i].group;
    let j = i + 1;
    while (g && j < bgFirst.length && bgFirst[j].group?.id === g.id) j++;
    children += g && j - i > 1 ? group(bgFirst.slice(i, j), g) : one(bgFirst[i]);
    i = j;
  }
  const all = xfrm({ x: 0, y: 0, w: layout.w, h: layout.h }, 'a:xfrm', true);
  if (word) return `<wpg:wgp><wpg:cNvGrpSpPr/><wpg:grpSpPr>${all}</wpg:grpSpPr>${children}</wpg:wgp>`;
  return `<xdr:grpSp><xdr:nvGrpSpPr>${cNv(nextId(), name)}<xdr:cNvGrpSpPr/></xdr:nvGrpSpPr><xdr:grpSpPr>${all}</xdr:grpSpPr>${children}</xdr:grpSp>`;
}
