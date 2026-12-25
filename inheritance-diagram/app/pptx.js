// 編集可能な PPTX を組み立てる（ライブラリなし）。枠は文字入りの図形、関係線は関係ごとにまとめた直線にする。
import { LINE, PPTX_FONT } from './text.js';

const EMU = 9525; // 1px (96dpi)
const e = (v) => Math.round(v * EMU);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const hex = (c) => c.slice(1).toUpperCase();
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const EMPTY_TREE = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

const line = (w, dash) => `<a:ln w="${Math.max(3175, e(w))}"><a:solidFill><a:srgbClr val="222222"/></a:solidFill>${dash ? `<a:prstDash val="${dash}"/>` : ''}</a:ln>`;
const dashName = (d) => (!d ? null : d.length > 2 ? 'dashDot' : d[0] < d[1] ? 'sysDot' : 'dash');

// 枠の中は PowerPoint に折り返させる（編集しやすく、字幅の違うフォントでも行が二重に折れない）
function paragraph(p) {
  const run = (t) => `<a:r><a:rPr lang="ja-JP" altLang="en-US" sz="${Math.max(100, Math.round(p.size * 75))}"${p.bold ? ' b="1"' : ''}><a:solidFill><a:srgbClr val="${hex(p.color ?? '#111111')}"/></a:solidFill><a:latin typeface="${PPTX_FONT}"/><a:ea typeface="${PPTX_FONT}"/></a:rPr><a:t>${esc(t)}</a:t></a:r>`;
  return `<a:p><a:pPr algn="${p.align === 'right' ? 'r' : 'l'}"><a:lnSpc><a:spcPts val="${Math.round(p.size * LINE * 75)}"/></a:lnSpc></a:pPr>${(p.text?.split('\n') ?? p.lines).map(run).join('<a:br/>')}</a:p>`;
}

function shape(o, id) {
  const k = o.k ?? 1;
  const box = o.t === 'box';
  const paras = box ? o.paras : [{ lines: o.lines, size: o.size, bold: o.bold, color: o.color, align: o.align }];
  const pad = box ? 8 * k : 0;
  const slack = box ? 4 * k : 0; // 画面と同じ位置で折り返すための余裕（右の余白から取る）
  const w = box || o.align === 'right' ? o.w : o.w + o.size;
  const body = paras.length ? paras.map(paragraph).join('') : '<a:p><a:endParaRPr lang="ja-JP"/></a:p>';
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(o.name ?? '文字')}"/><p:cNvSpPr${box ? '' : ' txBox="1"'}/><p:nvPr/></p:nvSpPr>`
    + `<p:spPr><a:xfrm><a:off x="${e(o.x)}" y="${e(o.y)}"/><a:ext cx="${e(w)}" cy="${e(o.h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`
    + `${box ? `<a:solidFill><a:srgbClr val="${hex(o.fill)}"/></a:solidFill>${line(o.stroke, o.dash ? 'sysDash' : null)}` : '<a:noFill/>'}</p:spPr>`
    + `<p:txBody><a:bodyPr wrap="${box ? 'square' : 'none'}" lIns="${e(pad)}" tIns="${e(pad)}" rIns="${e(Math.max(0, pad - slack))}" bIns="0" anchor="t">${box ? '<a:normAutofit/>' : '<a:noAutofit/>'}</a:bodyPr><a:lstStyle/>${body}</p:txBody></p:sp>`;
}

function lineGroup(o, nextId) {
  const id = nextId();
  const xs = o.segs.flatMap((s) => [s.x1, s.x2]);
  const ys = o.segs.flatMap((s) => [s.y1, s.y2]);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  const frame = `x="${e(x)}" y="${e(y)}"`;
  const ext = `cx="${e(Math.max(...xs)) - e(x)}" cy="${e(Math.max(...ys)) - e(y)}"`;
  const parts = o.segs.map((s) => `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${nextId()}" name="線"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm><a:off x="${e(s.x1)}" y="${e(s.y1)}"/><a:ext cx="${e(s.x2) - e(s.x1)}" cy="${e(s.y2) - e(s.y1)}"/></a:xfrm><a:prstGeom prst="line"><a:avLst/></a:prstGeom>${line(1.3 * (o.k ?? 1), dashName(s.dash))}</p:spPr></p:cxnSp>`);
  return `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${id}" name="${esc(o.name)}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off ${frame}/><a:ext ${ext}/><a:chOff ${frame}/><a:chExt ${ext}/></a:xfrm></p:grpSpPr>${parts.join('')}</p:grpSp>`;
}

function slide(page) {
  let id = 1;
  const nextId = () => ++id;
  const body = page.objects.map((o) => (o.t === 'lines' ? lineGroup(o, nextId) : shape(o, nextId()))).join('');
  return `${XML}<p:sld ${NS}><p:cSld><p:spTree>${EMPTY_TREE}${body}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

const rels = (list) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`;

const fillPh = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
const color = (name, v) => `<a:${name}><a:srgbClr val="${v}"/></a:${name}>`;
const THEME = `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="標準"><a:themeElements><a:clrScheme name="標準">`
  + Object.entries({ dk1: '000000', lt1: 'FFFFFF', dk2: '44546A', lt2: 'E7E6E6', accent1: '4472C4', accent2: 'ED7D31', accent3: 'A5A5A5', accent4: 'FFC000', accent5: '5B9BD5', accent6: '70AD47', hlink: '0563C1', folHlink: '954F72' }).map(([k, v]) => color(k, v)).join('')
  + `</a:clrScheme><a:fontScheme name="標準">${['major', 'minor'].map((f) => `<a:${f}Font><a:latin typeface="${PPTX_FONT}"/><a:ea typeface="${PPTX_FONT}"/><a:cs typeface=""/></a:${f}Font>`).join('')}</a:fontScheme>`
  + `<a:fmtScheme name="標準"><a:fillStyleLst>${fillPh.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${`<a:ln w="9525">${fillPh}</a:ln>`.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${fillPh.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

export function buildPptx(pages) {
  const files = new Map();
  const n = pages.length;
  const ct = 'application/vnd.openxmlformats-officedocument.presentationml';
  files.set('[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="${ct}.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${ct}.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${ct}.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${pages.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${ct}.slide+xml"/>`).join('')}</Types>`);
  files.set('_rels/.rels', rels([['officeDocument', 'ppt/presentation.xml']]));
  files.set('ppt/presentation.xml', `${XML}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${pages.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${e(pages[0].w)}" cy="${e(pages[0].h)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);
  files.set('ppt/_rels/presentation.xml.rels', rels([['slideMaster', 'slideMasters/slideMaster1.xml'], ['theme', 'theme/theme1.xml'], ...pages.map((_, i) => ['slide', `slides/slide${i + 1}.xml`])]));
  files.set('ppt/theme/theme1.xml', THEME);
  files.set('ppt/slideMasters/slideMaster1.xml', `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`);
  files.set('ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([['slideLayout', '../slideLayouts/slideLayout1.xml'], ['theme', '../theme/theme1.xml']]));
  files.set('ppt/slideLayouts/slideLayout1.xml', `${XML}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="白紙"><p:spTree>${EMPTY_TREE}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`);
  files.set('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([['slideMaster', '../slideMasters/slideMaster1.xml']]));
  for (let i = 0; i < n; i++) {
    files.set(`ppt/slides/slide${i + 1}.xml`, slide(pages[i]));
    files.set(`ppt/slides/_rels/slide${i + 1}.xml.rels`, rels([['slideLayout', '../slideLayouts/slideLayout1.xml']]));
  }
  return zip(files);
}

// ---- 無圧縮の ZIP -------------------------------------------------------

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (b) => { let c = 0xffffffff; for (const v of b) c = CRC[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

function zip(files) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let at = 0;
  const record = (fields) => {
    const out = new Uint8Array(fields.reduce((s, [n]) => s + n, 0));
    const v = new DataView(out.buffer);
    let p = 0;
    for (const [n, x] of fields) { if (n === 2) v.setUint16(p, x, true); else v.setUint32(p, x, true); p += n; }
    return out;
  };
  const DATE = 0x21; // 1980-01-01。作成時刻は残さない
  for (const [name, text] of files) {
    const [nb, data] = [enc.encode(name), enc.encode(text)];
    const common = [[2, 20], [2, 0], [2, 0], [2, 0], [2, DATE], [4, crc32(data)], [4, data.length], [4, data.length], [2, nb.length], [2, 0]];
    const head = record([[4, 0x04034b50], ...common]);
    parts.push(head, nb, data);
    central.push(record([[4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]]), nb);
    at += head.length + nb.length + data.length;
  }
  const size = central.reduce((s, b) => s + b.length, 0);
  const all = [...parts, ...central, record([[4, 0x06054b50], [2, 0], [2, 0], [2, files.size], [2, files.size], [4, size], [4, at], [2, 0]])];
  const out = new Uint8Array(all.reduce((s, b) => s + b.length, 0));
  let p = 0;
  for (const b of all) { out.set(b, p); p += b.length; }
  return out;
}
