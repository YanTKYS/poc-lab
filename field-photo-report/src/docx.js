// 撮影位置図と写真台帳を Word（.docx）の部品一式にする。戻り値は { パス: 文字列 | Uint8Array }。
// images: imageId → { bytes, ext, w, h }、fallback: 図面ID → 図面全体のPNG（{ bytes }）
import { contentTypes, coreProps, emu, esc, fit, HEAD, NS, rels, twip } from './xml.js';
import { drawingGroup } from './drawingml.js';
import { diagramTitle, infoLines, LEDGER, ledgerRows, photoBox } from './ledger.js';

const XMLNS = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', `xmlns:r="${NS.r}"`, `xmlns:a="${NS.a}"`, `xmlns:pic="${NS.pic}"`,
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"',
  'xmlns:wpg="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup"',
].join(' ');

const run = (text, { size, bold } = {}) => {
  const pr = `${bold ? '<w:b/>' : ''}${size ? `<w:sz w:val="${size * 2}"/><w:szCs w:val="${size * 2}"/>` : ''}`;
  const body = String(text).split('\n').map((l) => `<w:t xml:space="preserve">${esc(l)}</w:t>`).join('<w:br/>');
  return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}${body}</w:r>`;
};
const para = (content, { jc, keep, spacing, extra = '' } = {}) => `<w:p><w:pPr>${keep ? '<w:keepNext/>' : ''}${extra}${spacing ?? ''}${jc ? `<w:jc w:val="${jc}"/>` : ''}</w:pPr>${content}</w:p>`;

function inlinePicture(rid, id, name, w, h) {
  return `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${emu(w)}" cy="${emu(h)}"/><wp:docPr id="${id}" name="${esc(name)}" descr="${esc(name)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>`
    + `<a:graphic><a:graphicData uri="${NS.pic}"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${esc(name)}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
    + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline>`;
}

const STYLES = `${HEAD}<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="ＭＳ Ｐゴシック" w:hAnsi="ＭＳ Ｐゴシック" w:eastAsia="ＭＳ Ｐゴシック" w:cs="Times New Roman"/><w:kern w:val="2"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="en-US" w:eastAsia="ja-JP" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>`
  + '<w:style w:type="paragraph" w:default="1" w:styleId="a"><w:name w:val="Normal"/><w:qFormat/></w:style>'
  + '<w:style w:type="table" w:default="1" w:styleId="a1"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>';

export function buildDocx({ project, layouts, images, fallback }) {
  const files = {};
  const doc = rels();
  let id = 0;
  const nextId = () => (id += 1);
  const media = new Map();
  const embed = (key, img) => {
    if (!media.has(key)) {
      const path = `media/image${media.size + 1}.${img.ext}`;
      files[`word/${path}`] = img.bytes;
      media.set(key, doc.add('image', path));
    }
    return media.get(key);
  };
  const withDiagram = project.output.target !== 'ledger';
  const withLedger = project.output.target !== 'diagram' && project.photos.length > 0;
  const footer = doc.add('footer', 'footer1.xml');
  const header = withLedger ? doc.add('header', 'header1.xml') : null;
  const [line1, line2] = infoLines(project.info);

  const sect = (orient, kind, last) => {
    const land = orient === 'landscape';
    const size = land ? 'w:w="16838" w:h="11906" w:orient="landscape"' : 'w:w="11906" w:h="16838"';
    const m = kind === 'ledger' ? { t: 28, b: 13, s: 14 } : { t: 10, b: 13, s: 14 };
    return `<w:sectPr>${kind === 'ledger' ? `<w:headerReference w:type="default" r:id="${header}"/>` : ''}<w:footerReference w:type="default" r:id="${footer}"/>${last ? '' : '<w:type w:val="nextPage"/>'}<w:pgSz ${size}/>`
      + `<w:pgMar w:top="${twip(m.t)}" w:right="${twip(m.s)}" w:bottom="${twip(m.b)}" w:left="${twip(m.s)}" w:header="${twip(8)}" w:footer="${twip(6)}" w:gutter="0"/></w:sectPr>`;
  };

  let body = '';
  let tail = '';
  if (withDiagram) {
    layouts.forEach(({ sheet, layout }, i) => {
      const last = !withLedger && i === layouts.length - 1;
      const title = diagramTitle(project, sheet);
      body += para(run(title, { size: 14, bold: true })) + para(run(line1)) + para(run(line2), { spacing: `<w:spacing w:after="${twip(1.5)}"/>` });
      const docId = nextId();
      const fb = inlinePicture(embed(`sheet:${sheet.id}`, { ...fallback.get(sheet.id), ext: 'png' }), docId, title, layout.w, layout.h);
      let drawing = `<w:drawing>${fb}</w:drawing>`;
      if (project.output.diagram === 'shapes') {
        const g = drawingGroup('word', layout, { nextId, embed: (k) => embed(k, images.get(k)), name: title });
        const inline = `<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${emu(layout.w)}" cy="${emu(layout.h)}"/><wp:docPr id="${docId}" name="${esc(title)}" descr="${esc(title)}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingGroup">${g}</a:graphicData></a:graphic></wp:inline></w:drawing>`;
        // 図形に対応しないソフト向けに、図面全体の画像を代わりとして持たせる
        drawing = `<mc:AlternateContent><mc:Choice Requires="wpg">${inline}</mc:Choice><mc:Fallback>${drawing}</mc:Fallback></mc:AlternateContent>`;
      }
      const s = sect(sheet.orient, 'diagram', last);
      if (last) tail = s;
      body += `<w:p><w:pPr>${last ? '' : s}</w:pPr><w:r>${drawing}</w:r></w:p>`;
    });
  }

  if (withLedger) {
    const d = LEDGER[project.output.perPage];
    const bx = photoBox(d);
    const cellMar = `<w:tblCellMar><w:top w:w="${twip(0.8)}" w:type="dxa"/><w:left w:w="${twip(1.2)}" w:type="dxa"/><w:bottom w:w="${twip(0.8)}" w:type="dxa"/><w:right w:w="${twip(1.2)}" w:type="dxa"/></w:tblCellMar>`;
    const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((k) => `<w:${k} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`).join('');
    const total = twip(d.photo) + twip(d.label) + twip(d.value);
    const cell = (w, inner, { merge, shade } = {}) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${merge ? `<w:vMerge${merge === 'start' ? ' w:val="restart"' : ''}/>` : ''}${shade ? '<w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/>' : ''}<w:vAlign w:val="center"/></w:tcPr>${inner}</w:tc>`;
    project.photos.forEach((f, i) => {
      const img = images.get(f.imageId);
      const s = fit(img.w, img.h, bx.w, bx.h);
      const name = `写真${f.no}`;
      const pic = `<w:r><w:drawing>${inlinePicture(embed(f.imageId, img), nextId(), name, s.w, s.h)}</w:drawing></w:r>`;
      const rows = ledgerRows(project, f, d);
      // 表と表の間の細い段落。ページの先頭になる写真では、ここで改ページする。
      const breaks = i > 0 && i % project.output.perPage === 0;
      if (i > 0) body += `<w:p><w:pPr>${breaks ? '<w:pageBreakBefore/>' : ''}<w:spacing w:before="0" w:after="0" w:line="${breaks ? 20 : twip(d.gap)}" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/></w:rPr></w:pPr></w:p>`;
      body += `<w:tbl><w:tblPr><w:tblW w:w="${total}" w:type="dxa"/><w:jc w:val="center"/><w:tblBorders>${border}</w:tblBorders><w:tblLayout w:type="fixed"/>${cellMar}</w:tblPr>`
        + `<w:tblGrid><w:gridCol w:w="${twip(d.photo)}"/><w:gridCol w:w="${twip(d.label)}"/><w:gridCol w:w="${twip(d.value)}"/></w:tblGrid>`
        + rows.map((r, k) => {
          const keep = k < rows.length - 1;
          return `<w:tr><w:trPr><w:cantSplit/><w:trHeight w:val="${twip(r.h)}" w:hRule="atLeast"/></w:trPr>`
            + cell(twip(d.photo), para(k === 0 ? pic : '', { jc: 'center', keep }), { merge: k === 0 ? 'start' : 'cont' })
            + cell(twip(d.label), para(run(r.label), { jc: 'center', keep }), { shade: true })
            + cell(twip(d.value), para(run(r.text, { bold: r.key === 'no' }), { keep })) + '</w:tr>';
        }).join('') + '</w:tbl>';
    });
    // 表のあとには段落が必要。高さをほぼ持たせず、白紙のページを作らない
    body += '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/></w:rPr></w:pPr></w:p>';
    tail = sect('portrait', 'ledger', true);
    files['word/header1.xml'] = `${HEAD}<w:hdr ${XMLNS}>${para(run('写真台帳', { size: 14, bold: true }), { jc: 'center' })}${para(run(line1))}${para(run(line2))}</w:hdr>`;
  }
  if (!body) throw new Error('出力する写真がありません');

  files['word/document.xml'] = `${HEAD}<w:document ${XMLNS}><w:body>${body}${tail}</w:body></w:document>`;
  files['word/footer1.xml'] = `${HEAD}<w:ftr ${XMLNS}><w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:t xml:space="preserve">- </w:t></w:r><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple><w:r><w:t xml:space="preserve"> -</w:t></w:r></w:p></w:ftr>`;
  files['word/styles.xml'] = STYLES;
  doc.add('styles', 'styles.xml');
  files['word/settings.xml'] = `${HEAD}<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;
  doc.add('settings', 'settings.xml');
  files['word/_rels/document.xml.rels'] = doc.xml();
  const top = rels();
  top.add('officeDocument', 'word/document.xml');
  top.add('http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml');
  files['_rels/.rels'] = top.xml();
  files['docProps/core.xml'] = coreProps(project.info.title || '写真台帳');
  const W = 'officedocument.wordprocessingml.';
  files['[Content_Types].xml'] = contentTypes({
    'word/document.xml': `${W}document.main`, 'word/styles.xml': `${W}styles`, 'word/settings.xml': `${W}settings`, 'word/footer1.xml': `${W}footer`,
    ...(withLedger ? { 'word/header1.xml': `${W}header` } : {}), 'docProps/core.xml': 'package.core-properties',
  });
  return files;
}
