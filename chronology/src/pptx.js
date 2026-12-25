// 編集できる PPTX を組み立てる。札は文字入りの図形、関連線は矢印付きの線にする。戻り値は { パス: 文字列 }
import { contentTypes, CORE, coreProps, esc, HEAD, R_NS, rels } from './xml.js';
import { LINE, PPTX_FONT } from './text.js';

const EMU = 9525; // 1/96 インチ
const e = (v) => Math.round(v * EMU);
const hex = (c) => c.slice(1).toUpperCase();
const NS = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ${R_NS} xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const EMPTY = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

const ln = (o) => `<a:ln w="${e(o.sw ?? 1)}"><a:solidFill><a:srgbClr val="${hex(o.stroke ?? o.color)}"/></a:solidFill>${o.dash ? '<a:prstDash val="dash"/>' : ''}${o.arrow ? '<a:tailEnd type="triangle"/>' : ''}</a:ln>`;
const ALIGN = { right: 'r', center: 'ctr' };
function paragraph(p, joined) {
  const pr = `lang="ja-JP" altLang="en-US" sz="${Math.round(p.size * 75)}"${p.bold ? ' b="1"' : ''}${p.strike ? ' strike="sngStrike"' : ''}`;
  const run = (t) => (t ? `<a:r><a:rPr ${pr}><a:solidFill><a:srgbClr val="${hex(p.color)}"/></a:solidFill><a:latin typeface="${PPTX_FONT}"/><a:ea typeface="${PPTX_FONT}"/></a:rPr><a:t>${esc(t)}</a:t></a:r>` : '');
  // 札の中は PowerPoint に折り返させる。元の改行だけを改行として入れる
  const list = joined && p.src ? p.src : p.lines;
  return `<a:p><a:pPr algn="${ALIGN[p.align] ?? 'l'}"><a:lnSpc><a:spcPts val="${Math.round(p.size * LINE * 75)}"/></a:lnSpc></a:pPr>${list.map(run).join('<a:br/>')}</a:p>`;
}
const xfrm = (o) => `<a:xfrm><a:off x="${e(o.x)}" y="${e(o.y)}"/><a:ext cx="${e(o.w)}" cy="${e(o.h)}"/></a:xfrm>`;
const RECT = '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>';
const emptyText = '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="ja-JP"/></a:p></p:txBody>';

function shape(o, id) {
  const nv = (box) => `<p:nvSpPr><p:cNvPr id="${id}" name="${esc(o.name)}"/><p:cNvSpPr${box ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr>`;
  if (o.t === 'rect') return `<p:sp>${nv()}<p:spPr>${xfrm(o)}${RECT}<a:solidFill><a:srgbClr val="${hex(o.fill)}"/></a:solidFill>${ln(o)}</p:spPr>${emptyText}</p:sp>`;
  if (o.t === 'dot') return `<p:sp>${nv()}<p:spPr>${xfrm(o)}<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${hex(o.fill)}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr>${emptyText}</p:sp>`;
  if (o.t === 'path') {
    const [xs, ys] = [0, 1].map((i) => o.pts.map((p) => p[i]));
    const [x, y] = [Math.min(...xs), Math.min(...ys)];
    const [w, h] = [Math.max(...xs) - x, Math.max(...ys) - y];
    const pts = o.pts.map((p, i) => `<a:${i ? 'lnTo' : 'moveTo'}><a:pt x="${e(p[0]) - e(x)}" y="${e(p[1]) - e(y)}"/></a:${i ? 'lnTo' : 'moveTo'}>`).join('');
    return `<p:sp>${nv()}<p:spPr>${xfrm({ x, y, w, h })}<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="${e(w)}" h="${e(h)}" fill="none">${pts}</a:path></a:pathLst></a:custGeom><a:noFill/>${ln(o)}</p:spPr>${emptyText}</p:sp>`;
  }
  if (o.t === 'text') {
    return `<p:sp>${nv(true)}<p:spPr>${xfrm(o)}${RECT}<a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0"><a:noAutofit/></a:bodyPr><a:lstStyle/>${o.lines.map((l) => paragraph({ ...o, lines: [l] })).join('')}</p:txBody></p:sp>`;
  }
  const left = o.pad + (o.stripe !== undefined ? 2 : 0);
  return `<p:sp>${nv()}<p:spPr>${xfrm(o)}${RECT}<a:solidFill><a:srgbClr val="${hex(o.fill)}"/></a:solidFill>${ln(o)}</p:spPr>`
    + `<p:txBody><a:bodyPr wrap="square" lIns="${e(left)}" tIns="${e(o.middle ? 0 : o.pad - 1)}" rIns="${e(Math.max(0, o.pad - 5))}" bIns="0" anchor="${o.middle ? 'ctr' : 't'}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${o.paras.map((p) => paragraph(p, true)).join('')}</p:txBody></p:sp>`;
}
function slide(page) {
  let id = 1;
  const body = page.objects.map((o) => {
    if (!o.stripe) return shape(o, (id += 1));
    // 事案の色の帯は、札と一緒に動くようにまとめる
    const g = (id += 1);
    const x = `<a:off x="${e(o.x)}" y="${e(o.y)}"/><a:ext cx="${e(o.w)}" cy="${e(o.h)}"/>`;
    return `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${g}" name="${esc(o.name)}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm>${x}${x.replace('<a:off', '<a:chOff').replace('<a:ext', '<a:chExt')}</a:xfrm></p:grpSpPr>${shape(o, (id += 1))}${shape({ t: 'rect', x: o.x, y: o.y, w: 4, h: o.h, fill: o.stripe, stroke: o.stripe, sw: 0.3, name: '事案の色' }, (id += 1))}</p:grpSp>`;
  }).join('');
  return `${HEAD}<p:sld ${NS}><p:cSld><p:spTree>${EMPTY}${body}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

const fillPh = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
const THEME = `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="標準"><a:themeElements><a:clrScheme name="標準">`
  + Object.entries({ dk1: '000000', lt1: 'FFFFFF', dk2: '44546A', lt2: 'E7E6E6', accent1: '4472C4', accent2: 'ED7D31', accent3: 'A5A5A5', accent4: 'FFC000', accent5: '5B9BD5', accent6: '70AD47', hlink: '0563C1', folHlink: '954F72' }).map(([k, v]) => `<a:${k}><a:srgbClr val="${v}"/></a:${k}>`).join('')
  + `</a:clrScheme><a:fontScheme name="標準">${['major', 'minor'].map((f) => `<a:${f}Font><a:latin typeface="${PPTX_FONT}"/><a:ea typeface="${PPTX_FONT}"/><a:cs typeface=""/></a:${f}Font>`).join('')}</a:fontScheme>`
  + `<a:fmtScheme name="標準"><a:fillStyleLst>${fillPh.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${`<a:ln w="9525">${fillPh}</a:ln>`.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fillPh.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

export function buildPptx(pages, title) {
  const P = 'officedocument.presentationml.';
  const files = {
    '[Content_Types].xml': contentTypes({ 'ppt/presentation.xml': `${P}presentation.main`, 'ppt/slideMasters/slideMaster1.xml': `${P}slideMaster`, 'ppt/slideLayouts/slideLayout1.xml': `${P}slideLayout`, 'ppt/theme/theme1.xml': 'officedocument.theme', 'docProps/core.xml': 'package.core-properties', ...Object.fromEntries(pages.map((_, i) => [`ppt/slides/slide${i + 1}.xml`, `${P}slide`])) }),
    '_rels/.rels': rels([['officeDocument', 'ppt/presentation.xml'], CORE]),
    'docProps/core.xml': coreProps(title),
    'ppt/presentation.xml': `${HEAD}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${pages.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${e(pages[0].w)}" cy="${e(pages[0].h)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels([['slideMaster', 'slideMasters/slideMaster1.xml'], ['theme', 'theme/theme1.xml'], ...pages.map((_, i) => ['slide', `slides/slide${i + 1}.xml`])]),
    'ppt/theme/theme1.xml': THEME,
    'ppt/slideMasters/slideMaster1.xml': `${HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${EMPTY}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels([['slideLayout', '../slideLayouts/slideLayout1.xml'], ['theme', '../theme/theme1.xml']]),
    'ppt/slideLayouts/slideLayout1.xml': `${HEAD}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="白紙"><p:spTree>${EMPTY}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([['slideMaster', '../slideMasters/slideMaster1.xml']]),
  };
  pages.forEach((p, i) => {
    files[`ppt/slides/slide${i + 1}.xml`] = slide(p);
    files[`ppt/slides/_rels/slide${i + 1}.xml.rels`] = rels([['slideLayout', '../slideLayouts/slideLayout1.xml']]);
  });
  return files;
}
