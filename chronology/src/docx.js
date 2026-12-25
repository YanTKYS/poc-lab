// 引継ぎ資料・事後検証資料を、編集できる DOCX（表と段落）にする。戻り値は { パス: 文字列 }
import { label } from './model.js';
import { AXIS_NAME, basisLines, casesInScope, groupByCase, isFiltered } from './query.js';
import { contentParts, marks, NOTICE, otherTimes, revisionText } from './report.js';
import { head } from './text.js';
import { formatClock, formatDate, formatTime } from './time.js';
import { contentTypes, CORE, coreProps, esc, HEAD, R_NS, rels } from './xml.js';

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const twip = (mm) => Math.round((mm * 1440) / 25.4);
const PAPER = { A4: [210, 297], A3: [297, 420] };
// 引継ぎ資料での対応状況の区別。言葉が一致するものだけを分け、どちらにもない言葉と未入力は「要確認」にする。本文からは判定しない
export const OPEN_STATUS = ['未対応', '対応中', '対応要', '対処要', '対処中', '処理中', '継続中'];
export const DONE_STATUS = ['完了', '対応完了', '対応済', '対応済み', '対処完了', '対処済', '対処済み', '処理済', '処理済み', '済', '済み', '対応不要', '対処不要'];
export function statusKind(status) {
  const s = status.normalize('NFKC').trim();
  return OPEN_STATUS.includes(s) ? 'open' : DONE_STATUS.includes(s) ? 'done' : 'unknown';
}
const COLOR = { title: '1B1F24', body: '1B1F24', sub: '4A5360', before: '7A3B00' };

const run = (text, { bold, strike, color, size } = {}) => {
  const pr = `${bold ? '<w:b/>' : ''}${strike ? '<w:strike/>' : ''}${color ? `<w:color w:val="${color}"/>` : ''}${size ? `<w:sz w:val="${size * 2}"/><w:szCs w:val="${size * 2}"/>` : ''}`;
  return `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}${String(text).split('\n').map((l) => `<w:t xml:space="preserve">${esc(l)}</w:t>`).join('<w:br/>')}</w:r>`;
};
const para = (inner, { style, jc, keep } = {}) => `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${keep ? '<w:keepNext/>' : ''}${jc ? `<w:jc w:val="${jc}"/>` : ''}</w:pPr>${inner}</w:p>`;
const text = (t, o) => para(run(t, o), o);
const heading = (t, level = 1) => para(run(t), { style: `${level}` });

/** 表。widths は mm。見出しの行は各ページで繰り返す。rows: [{ cells: [段落のXML], span?, fill? }] */
function table(widths, head, rows) {
  const w = widths.map(twip);
  const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((k) => `<w:${k} w:val="single" w:sz="4" w:space="0" w:color="9AA4B1"/>`).join('');
  const cell = (inner, width, { span, fill } = {}) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${span ? `<w:gridSpan w:val="${span}"/>` : ''}${fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : ''}</w:tcPr>${inner || '<w:p/>'}</w:tc>`;
  const total = w.reduce((a, b) => a + b, 0);
  return `<w:tbl><w:tblPr><w:tblW w:w="${total}" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${w.map((x) => `<w:gridCol w:w="${x}"/>`).join('')}</w:tblGrid>`
    + `<w:tr><w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>${head.map((h, i) => cell(text(h, { bold: true, jc: 'center' }), w[i], { fill: 'DDE3EA' })).join('')}</w:tr>`
    + rows.map((r) => (r.span ? `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cell(r.cells[0], total, { span: w.length, fill: r.fill })}</w:tr>` : `<w:tr>${r.height ? `<w:trPr><w:trHeight w:val="${twip(r.height)}" w:hRule="atLeast"/></w:trPr>` : ''}${r.cells.map((c, i) => cell(c, w[i], { fill: r.fill })).join('')}</w:tr>`)).join('') + '</w:tbl>' + '<w:p/>';
}

const STYLES = `${HEAD}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="ＭＳ Ｐゴシック" w:hAnsi="ＭＳ Ｐゴシック" w:eastAsia="ＭＳ Ｐゴシック" w:cs="Times New Roman"/><w:kern w:val="2"/><w:sz w:val="19"/><w:szCs w:val="19"/><w:lang w:val="en-US" w:eastAsia="ja-JP" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>`
  + '<w:style w:type="paragraph" w:default="1" w:styleId="a"><w:name w:val="Normal"/><w:qFormat/></w:style>'
  + [[1, 13], [2, 11]].map(([l, s]) => `<w:style w:type="paragraph" w:styleId="${l}"><w:name w:val="heading ${l}"/><w:basedOn w:val="a"/><w:next w:val="a"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${l === 1 ? 240 : 160}" w:after="80"/><w:outlineLvl w:val="${l - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${s * 2}"/><w:szCs w:val="${s * 2}"/></w:rPr></w:style>`).join('')
  + '<w:style w:type="table" w:default="1" w:styleId="a1"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>';

/** kind: 'handover'（引継ぎ） | 'review'（事後検証） */
export function buildDocx(project, view, sel, { title, at, kind }) {
  const [size, orient] = view.paper.split('-');
  let [pw, ph] = PAPER[size];
  if (orient === 'landscape') [pw, ph] = [ph, pw];
  const room = pw - 30;
  const share = (...parts) => { const fixed = parts.reduce((a, p) => a + (p || 0), 0); return parts.map((p) => p || room - fixed); };
  const l = (k) => label(project, k);
  const shown = new Set(sel.rows.map((e) => e.id));

  /** 記録の表。日付が変わるところに見出しの行を入れる。 */
  const recordTable = (rows, { days = true } = {}) => {
    let day = null;
    const out = [];
    for (const e of rows) {
      const v = e.rec[view.axis];
      if (days && v.d !== day) { day = v.d; out.push({ span: true, fill: 'EAF1FA', cells: [text(v.d ? formatDate(v.d) : `${l(view.axis)}の日付が不明`, { bold: true, keep: true })] }); }
      const strike = e.cancelled;
      const time = `${days ? '' : `${v.d ? v.d.slice(5).replace('-', '/') : '日付不明'} `}${v.t ? formatClock(v) : '時刻不明'}`;
      const flags = marks(project, e);
      out.push({ fill: strike ? 'EEEEEE' : undefined, cells: [
        text(time, { bold: true }) + (v.x ? text(`原文：${v.x}`, { color: COLOR.sub, size: 8 }) : '') + otherTimes(project, e.rec, view.axis).map((t) => text(t, { color: COLOR.sub, size: 8 })).join(''),
        text(e.id) + (flags.length ? text(flags.join('・'), { bold: true, size: 8, color: 'A01C1C' }) : ''),
        text(e.rec.dept) + (e.rec.category ? text(e.rec.category, { color: COLOR.sub, size: 8 }) : ''),
        contentParts(project, e, view, shown).map((p) => text(p.text, { bold: p.kind === 'title', strike: strike && (p.kind === 'title' || p.kind === 'body'), color: COLOR[p.kind], size: p.kind === 'sub' || p.kind === 'before' ? 8.5 : undefined })).join(''),
        text(`${e.rec.status || '（対応未入力）'}\n${project.settings.verify[e.rec.verify] ?? '（確認未入力）'}`),
      ] });
    }
    return table(share(31, 17, 24, 0, 20), [`${AXIS_NAME[view.axis]}日時`, 'ID', l('dept'), '件名・内容・対応', '対応／確認'], out);
  };
  /** 件名だけの短い表 */
  const briefTable = (rows) => table(share(44, 17, 34, 0, 24), [`${AXIS_NAME[view.axis]}日時`, 'ID', l('dept'), '件名（件名がなければ内容の冒頭）', l('status')], rows.map((e) => ({ cells: [text(formatTime(e.rec[view.axis])), text(e.id), text(e.rec.dept), text(e.rec.title || head(e.rec.body.replace(/\n+/g, ' '), 60).text), text(e.rec.status)] })));
  const groups = groupByCase(project, sel.rows);
  const blank = (heads, n = 3) => table(heads.map(() => room / heads.length), heads, Array.from({ length: n }, () => ({ height: 14, cells: heads.map(() => '') })));

  let no = 0;
  const h = (t) => heading(`${(no += 1)}．${t}`);
  let body = para(run(title, { bold: true, size: 16 }), { jc: 'center' }) + text(kind === 'handover' ? '引継ぎ資料' : '事後検証資料', { jc: 'center', size: 12 });
  for (const t of [...basisLines(project, view, sel, at), NOTICE]) body += text(t, { size: 9 });
  if (project.info.note) body += text(project.info.note);

  const cases = casesInScope(project, view, sel);
  body += h('事案の状況') + (cases.length ? table(share(16, 58, 24, 22, 0), ['事案ID', '事案名', '事案の状況', '記録数', 'メモ'], [
    ...cases.map((c) => ({ cells: [text(c.id), text(c.name), text(c.status || '（未入力）'), text(`${sel.rows.filter((e) => e.rec.caseId === c.id).length}件`), text(c.note)] })),
    ...(sel.rows.some((e) => !e.rec.caseId) ? [{ cells: [text('－'), text('（未分類の記録）'), '', text(`${sel.rows.filter((e) => !e.rec.caseId).length}件`), ''] }] : []),
  ]) : text('表示範囲に、事案に関連付けた記録はありません。')) + text(`事案の状況は利用者が指定したものです（記録から自動で判定していません）。${isFiltered(view) ? '絞り込んでいるため、表示範囲に記録がある事案だけを載せています。' : ''}`, { size: 8.5, color: COLOR.sub });

  if (kind === 'handover') {
    const live = sel.rows.filter((e) => !e.cancelled);
    const by = (k) => live.filter((e) => statusKind(e.rec.status) === k);
    const [open, unknown] = [by('open'), by('unknown')];
    const small = (t) => text(t, { size: 8.5, color: COLOR.sub });
    const words = (list) => list.map((s) => `「${s}」`).join('');
    body += h(`対応が済んでいない記録（${open.length}件）`) + small(`${l('status')}が${words(OPEN_STATUS)}の記録です。`) + (open.length ? recordTable(open) : text('ありません。'));
    body += h(`${l('status')}の要確認（${unknown.length}件）`) + small(`済んだかどうかを言葉から判断できない記録です（未入力 ${unknown.filter((e) => !e.rec.status.trim()).length}件を含む）。${words(DONE_STATUS)}の記録と、取り消した記録は載せていません。`) + (unknown.length ? recordTable(unknown) : text('ありません。'));
    const doubt = live.filter((e) => e.rec.verify === 'no');
    body += h(`${project.settings.verify.no}の記録（${doubt.length}件）`) + (doubt.length ? recordTable(doubt) : text('ありません。'));
    const unset = live.filter((e) => !e.rec.verify);
    body += h(`${l('verify')}が未入力の記録（${unset.length}件）`) + small(`${project.settings.verify.yes}ではありません。内容は時系列一覧にあります。`) + (unset.length ? briefTable(unset) : text('ありません。'));
    body += h('引継ぎ事項（記入欄）') + blank(['引き継ぐこと', '期限・相手', '担当']);
  }
  body += h('時系列一覧') + (sel.rows.length ? recordTable(sel.rows) : text('条件に合う記録がありません。'));
  body += h('事案別の経過');
  for (const g of groups) body += heading(g.case ? `${g.case.id}　${g.case.name}　［${g.case.status || '状況は未入力'}］　${g.rows.length}件` : `未分類　${g.rows.length}件`, 2) + recordTable(g.rows);
  const revs = project.revisions.filter((v) => sel.rows.some((e) => e.id === v.target));
  body += h(`訂正・取消（${revs.length}件）`) + (revs.length ? table(share(20, 0), ['対象ID', '内容'], revs.map((v) => ({ cells: [text(v.target), text(revisionText(project, v))] }))) : text('ありません。'));
  if (kind === 'review') body += h('ふりかえり（記入欄）') + blank(['できたこと', 'やるべきだったが、できなかったこと', 'やっておけばよかったこと', '改善策']);
  const m = twip(15);
  const [w, hh] = [twip(pw), twip(ph)];
  body += `<w:sectPr><w:footerReference w:type="default" r:id="rId3"/><w:pgSz w:w="${w}" w:h="${hh}"${orient === 'landscape' ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="${m}" w:right="${m}" w:bottom="${m}" w:left="${m}" w:header="400" w:footer="400" w:gutter="0"/></w:sectPr>`;

  const D = 'officedocument.wordprocessingml.';
  const field = (f) => `<w:fldSimple w:instr=" ${f} "><w:r><w:t>1</w:t></w:r></w:fldSimple>`;
  return {
    '[Content_Types].xml': contentTypes({ 'word/document.xml': `${D}document.main`, 'word/styles.xml': `${D}styles`, 'word/settings.xml': `${D}settings`, 'word/footer1.xml': `${D}footer`, 'docProps/core.xml': 'package.core-properties' }),
    '_rels/.rels': rels([['officeDocument', 'word/document.xml'], CORE]),
    'docProps/core.xml': coreProps(title),
    'word/_rels/document.xml.rels': rels([['styles', 'styles.xml'], ['settings', 'settings.xml'], ['footer', 'footer1.xml']]),
    'word/styles.xml': STYLES,
    'word/settings.xml': `${HEAD}<w:settings ${W}><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`,
    'word/footer1.xml': `${HEAD}<w:ftr ${W}><w:p><w:pPr><w:jc w:val="center"/></w:pPr>${run(`${title}　${formatTime(at)} 出力　`, { size: 8 })}${field('PAGE')}${run(' / ', { size: 8 })}${field('NUMPAGES')}</w:p></w:ftr>`,
    'word/document.xml': `${HEAD}<w:document ${W} ${R_NS}><w:body>${body}</w:body></w:document>`,
  };
}
