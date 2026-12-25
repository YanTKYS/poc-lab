// 用紙のシーンを、PowerPointの図形・テキスト・コネクタとして1枚のスライドに書き出す（画像は使わない）。
import { INK } from './scene.js';
import { LINE, textWidth } from './geometry.js';
import { zip } from './zip.js';

const FONT = 'Meiryo';
const emu = (px) => Math.round(px * 9525);
// XMLで使えない制御文字を除き、特殊文字を置き換える
const esc = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
  .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fill = (c) => (c === 'none' || !c ? '<a:noFill/>' : `<a:solidFill><a:srgbClr val="${c.slice(1).toUpperCase()}"/></a:solidFill>`);
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';

const ln = (i, ends = '') => `<a:ln w="${emu(i.sw)}">${fill(i.stroke || i.color || INK)}${i.dash ? `<a:prstDash val="${i.dash[0] > i.dash[1] * 1.4 ? 'dash' : 'sysDash'}"/>` : ''}<a:round/>${ends}</a:ln>`;
const run = (text, fs, bold, color) => {
  const pr = `lang="ja-JP" altLang="en-US" sz="${Math.max(100, Math.round(fs * 75))}"${bold ? ' b="1"' : ''} dirty="0"`;
  return `<a:r><a:rPr ${pr}>${fill(color || INK)}<a:latin typeface="${FONT}"/><a:ea typeface="${FONT}"/></a:rPr><a:t>${esc(text)}</a:t></a:r>`;
};
const xfrm = (r, attrs = '', tag = 'a') => `<${tag}:xfrm${attrs}><a:off x="${emu(r.x)}" y="${emu(r.y)}"/><a:ext cx="${emu(r.w)}" cy="${emu(r.h)}"/></${tag}:xfrm>`;

const GEOM = { rect: 'rect', ellipse: 'ellipse', triangle: 'triangle', round: 'roundRect' };
/** 図形の接続点（コネクタを付けられる位置）。番号はOOXMLの既定図形の定義順。 */
function sites(i) {
  const at = (fx, fy) => ({ x: i.x + i.w * fx, y: i.y + i.h * fy });
  const d = Math.SQRT1_2 / 2;
  if (i.shape === 'ellipse') return [at(0.5, 0), at(0.5 - d, 0.5 - d), at(0, 0.5), at(0.5 - d, 0.5 + d), at(0.5, 1), at(0.5 + d, 0.5 + d), at(1, 0.5), at(0.5 + d, 0.5 - d)];
  if (i.shape === 'triangle') return [at(0.5, 0), at(0.25, 0.5), at(0, 1), at(0.5, 1), at(1, 1), at(0.75, 0.5)];
  return [at(0.5, 0), at(0, 0.5), at(0.5, 1), at(1, 0.5)];
}

export function slideXml(sheet) {
  let seq = 1;
  const id = () => (seq += 1);
  const hasLinks = sheet.groups.some((g) => g.kind === 'link');
  const anchors = new Map(); // 人物・機関 → 接続先の図形

  const shape = (i, name) => {
    const me = id();
    const body = i.text ? `<a:p><a:pPr algn="ctr"/>${run(i.text, i.fs, false, i.color)}</a:p>` : '<a:p><a:endParaRPr lang="ja-JP"/></a:p>';
    const xml = `<p:sp><p:nvSpPr><p:cNvPr id="${me}" name="${esc(name)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(i)}<a:prstGeom prst="${GEOM[i.shape]}"><a:avLst>${i.shape === 'round' ? '<a:gd name="adj" fmla="val 28000"/>' : ''}</a:avLst></a:prstGeom>${fill(i.fill)}${ln(i)}</p:spPr>`
      + `<p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"/><a:lstStyle/>${body}</p:txBody></p:sp>`;
    return { xml, me };
  };
  const text = (i, name) => {
    const w = Math.max(...i.lines.map((s) => textWidth(s, i.fs))) * 1.04 + 2;
    const h = i.lines.length * i.fs * LINE;
    const box = { x: i.align === 'middle' ? i.x - w / 2 : i.x, y: i.y, w, h };
    const pr = `<a:pPr algn="${i.align === 'middle' ? 'ctr' : 'l'}"><a:lnSpc><a:spcPts val="${Math.round(i.fs * LINE * 75)}"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef></a:pPr>`;
    return `<p:sp><p:nvSpPr><p:cNvPr id="${id()}" name="${esc(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${i.cover ? fill('#ffffff') : '<a:noFill/>'}</p:spPr>`
      + `<p:txBody><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"/><a:lstStyle/>${i.lines.map((s) => `<a:p>${pr}${run(s, i.fs, i.bold, i.color)}</a:p>`).join('')}</p:txBody></p:sp>`;
  };
  /** 人物・機関を直接結ぶ線は、両端を最も近い接続点に付ける（図形を動かすと線が追従する）。 */
  const glued = (i) => {
    if (!i.glue || !anchors.has(i.glue.from) || !anchors.has(i.glue.to)) return { pts: i.pts, glue: '' };
    const near = (s, p) => s.map((q, k) => [Math.hypot(q.x - p.x, q.y - p.y), k]).sort((m, n) => m[0] - n[0])[0][1];
    const [a, b] = [anchors.get(i.glue.from), anchors.get(i.glue.to)];
    const [sa, sb] = [sites(a.item), sites(b.item)];
    const [ka, kb] = [near(sa, i.pts[0]), near(sb, i.pts[1])];
    return { pts: [sa[ka], sb[kb]], glue: `<a:stCxn id="${a.me}" idx="${ka}"/><a:endCxn id="${b.me}" idx="${kb}"/>` };
  };
  // 直線はコネクタ、折れ線と輪はフリーフォームにする
  const lineXml = (i, name) => {
    const ends = `${i.tail ? '<a:headEnd type="triangle"/>' : ''}${i.head ? '<a:tailEnd type="triangle"/>' : ''}`;
    const { pts, glue } = glued(i);
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const r = { x: Math.min(...xs), y: Math.min(...ys) };
    r.w = Math.max(...xs) - r.x;
    r.h = Math.max(...ys) - r.y;
    if (pts.length === 2) {
      const flip = `${pts[1].x < pts[0].x ? ' flipH="1"' : ''}${pts[1].y < pts[0].y ? ' flipV="1"' : ''}`;
      return `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id()}" name="${esc(name)}"/><p:cNvCxnSpPr>${glue}</p:cNvCxnSpPr><p:nvPr/></p:nvCxnSpPr><p:spPr>${xfrm(r, flip)}<a:prstGeom prst="straightConnector1"><a:avLst/></a:prstGeom>${ln(i, ends)}</p:spPr></p:cxnSp>`;
    }
    return freeform(r, [pts], i.closed, i, ends, name);
  };
  const freeform = (r, strokes, closed, i, ends, name) => {
    const pt = (p) => `<a:pt x="${emu(p.x - r.x)}" y="${emu(p.y - r.y)}"/>`;
    const path = `<a:path w="${emu(r.w)}" h="${emu(r.h)}" fill="none">${strokes.map((pts) => `<a:moveTo>${pt(pts[0])}</a:moveTo>${pts.slice(1).map((p) => `<a:lnTo>${pt(p)}</a:lnTo>`).join('')}${closed ? '<a:close/>' : ''}`).join('')}</a:path>`;
    return `<p:sp><p:nvSpPr><p:cNvPr id="${id()}" name="${esc(name)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(r)}<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst>${path}</a:pathLst></a:custGeom><a:noFill/>${ln(i, ends)}</p:spPr></p:sp>`;
  };
  // 葛藤を示す短い横線は、多数の線に分けず1つのフリーフォームにまとめる。
  // 接続点に合わせて親の線が動いた分だけ、横線も平行移動・回転させる。
  const ticksXml = (ticks, from, to, name) => {
    const frame = ([a, b]) => { const len = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { a, len, u: { x: (b.x - a.x) / len, y: (b.y - a.y) / len } }; };
    const [f, g] = [frame(from), frame(to)];
    const move = (p) => {
      if (from.length !== 2) return p;
      const d = { x: p.x - f.a.x, y: p.y - f.a.y };
      const s = ((d.x * f.u.x + d.y * f.u.y) / f.len) * g.len;
      const t = d.y * f.u.x - d.x * f.u.y;
      return { x: g.a.x + g.u.x * s - g.u.y * t, y: g.a.y + g.u.y * s + g.u.x * t };
    };
    const segs = ticks.map((i) => i.pts.map(move));
    const all = segs.flat();
    const r = { x: Math.min(...all.map((p) => p.x)), y: Math.min(...all.map((p) => p.y)) };
    r.w = Math.max(...all.map((p) => p.x)) - r.x;
    r.h = Math.max(...all.map((p) => p.y)) - r.y;
    return freeform(r, segs, false, ticks[0], '', name);
  };
  const draw = (g) => g.items.map((i, k) => {
    const name = `${g.title || g.id}${k ? ` ${k + 1}` : ''}`;
    if (i.tick && g.kind === 'link') {
      if (!g.items[k - 1].tick) return ticksXml(g.items.filter((v) => v.tick), g.items[0].pts, glued(g.items[0]).pts, `${g.title}の横線`);
      return '';
    }
    if (i.t === 'line') return lineXml(i, name);
    // 人物に添えた文字は、下を通る支援関係の線と重ならないよう白い下地を付ける
    if (i.t === 'text') return text(i.halo && g.kind === 'person' && hasLinks ? { ...i, cover: true } : i, name);
    const s = shape(i, name);
    if (i.anchor) anchors.set(g.id, { me: s.me, item: i });
    return s.xml;
  });
  // 人物・機関は、記号と文字を1つのグループにまとめて一緒に動かせるようにする
  const grouped = (g) => {
    if (!['person', 'org'].includes(g.kind)) return draw(g).join('');
    const me = id();
    const parts = draw(g);
    const rects = g.items.map((i) => (i.t === 'shape' ? i : i.t === 'line' ? null : { x: i.align === 'middle' ? i.x - textWidth(i.lines[0], i.fs) * 0.52 - 1 : i.x, y: i.y, w: textWidth(i.lines[0], i.fs) * 1.04 + 2, h: i.fs * LINE })).filter(Boolean);
    const x = Math.min(...rects.map((r) => r.x));
    const y = Math.min(...rects.map((r) => r.y));
    const b = { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
    const inner = xfrm(b).replace(/^<a:xfrm>|<\/a:xfrm>$/g, '');
    return `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${me}" name="${esc(g.title)}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm>${inner}${inner.replace('<a:off', '<a:chOff').replace('<a:ext', '<a:chExt')}</a:xfrm></p:grpSpPr>${parts.join('')}</p:grpSp>`;
  };
  // 接続先の番号を先に決めるため、線より図形を先に組み立て、重なり順は元のまま並べる
  const out = new Array(sheet.groups.length);
  const isLink = (g) => g.kind === 'link';
  sheet.groups.forEach((g, i) => { if (!isLink(g)) out[i] = grouped(g); });
  sheet.groups.forEach((g, i) => { if (isLink(g)) out[i] = draw(g).join(''); });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sld ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${out.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels = (list) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`;
const EMPTY_TREE = '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree>';
const srgb = (tag, v) => `<a:${tag}><a:srgbClr val="${v}"/></a:${tag}>`;
const font = (tag) => `<a:${tag}><a:latin typeface="${FONT}"/><a:ea typeface="${FONT}"/><a:cs typeface=""/></a:${tag}>`;
const PH = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
const THEME = `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="diagram"><a:themeElements><a:clrScheme name="diagram">${[['dk1', '1B1F24'], ['lt1', 'FFFFFF'], ['dk2', '44546A'], ['lt2', 'E7E6E6'], ['accent1', '0B4A8F'], ['accent2', '3D6B4F'], ['accent3', '7F7F7F'], ['accent4', 'B36B00'], ['accent5', '5B9BD5'], ['accent6', '70AD47'], ['hlink', '0563C1'], ['folHlink', '954F72']].map(([t, v]) => srgb(t, v)).join('')}</a:clrScheme><a:fontScheme name="diagram">${font('majorFont')}${font('minorFont')}</a:fontScheme><a:fmtScheme name="diagram"><a:fillStyleLst>${PH.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${[6350, 12700, 19050].map((w) => `<a:ln w="${w}">${PH}</a:ln>`).join('')}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${PH.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

export function buildPptx(sheet) {
  const part = (name, type) => `<Override PartName="/ppt/${name}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`;
  const main = 'presentationml';
  return zip({
    '[Content_Types].xml': `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${part('presentation.xml', `${main}.presentation.main`)}${part('slideMasters/slideMaster1.xml', `${main}.slideMaster`)}${part('slideLayouts/slideLayout1.xml', `${main}.slideLayout`)}${part('slides/slide1.xml', `${main}.slide`)}${part('theme/theme1.xml', 'theme')}</Types>`,
    '_rels/.rels': rels([['officeDocument', 'ppt/presentation.xml']]),
    'ppt/presentation.xml': `${HEAD}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="${emu(sheet.w)}" cy="${emu(sheet.h)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels([['slideMaster', 'slideMasters/slideMaster1.xml'], ['slide', 'slides/slide1.xml'], ['theme', 'theme/theme1.xml']]),
    'ppt/slideMasters/slideMaster1.xml': `${HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>${EMPTY_TREE}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels([['slideLayout', '../slideLayouts/slideLayout1.xml'], ['theme', '../theme/theme1.xml']]),
    'ppt/slideLayouts/slideLayout1.xml': `${HEAD}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="白紙">${EMPTY_TREE}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([['slideMaster', '../slideMasters/slideMaster1.xml']]),
    'ppt/slides/slide1.xml': slideXml(sheet),
    'ppt/slides/_rels/slide1.xml.rels': rels([['slideLayout', '../slideLayouts/slideLayout1.xml']]),
    'ppt/theme/theme1.xml': THEME,
  });
}
