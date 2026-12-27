// PDF：文字と描画の重なり、注釈、添付、レイヤー、プロパティなど。PDF.js を画面に描かない使い方で動かす。
import * as pdfjs from '../vendor/pdfjs/pdf.min.js';
import { LIMITS, Stop } from './limits.js';
import { inspectPage } from './pdf-page.js';

// 検査そのものが専用の Worker で動くので、PDF.js の中でさらに Worker を作らせない（止めるときに確実に全部止まる）
// Worker の中で読み込むと、この Worker への通信を PDF.js が自分あてとして受け取ってしまうので、読み込む間だけ window があるように見せる。
globalThis.window = globalThis;
globalThis.pdfjsWorker = await import('../vendor/pdfjs/pdf.worker.min.js');
delete globalThis.window;
const vendor = new URL('../vendor/pdfjs/', import.meta.url).href;
class CMaps {
  async fetch({ name }) {
    const r = await fetch(`${vendor}cmaps/${encodeURIComponent(name)}.bcmap.bin`);
    if (!r.ok) throw new Error('文字の対応表がありません');
    return { cMapData: new Uint8Array(await r.arrayBuffer()), isCompressed: true };
  }
}
const ANNOT = { Text: 'メモ', FreeText: '文字の書き込み', Highlight: '蛍光ペン', Underline: '下線', StrikeOut: '取り消し線', Squiggly: '波線', Square: '四角', Circle: '丸', Line: '線', Polygon: '多角形', PolyLine: '折れ線', Ink: '手書き', Stamp: 'スタンプ', Caret: '挿入の印' };
const PAGE_ITEMS = ['pdf-covered', 'pdf-same-color', 'pdf-invisible', 'pdf-outside', 'pdf-over-image', 'pdf-layer'];

/** 追記保存された回数。Web表示用に最適化したPDFが持つ、1つ目の印（値が0）は数えない */
function revisions(b) {
  const key = [115, 116, 97, 114, 116, 120, 114, 101, 102]; // startxref
  let n = 0;
  for (let i = b.indexOf(115); i >= 0 && i < b.length - 9; i = b.indexOf(115, i + 1)) {
    if (key.every((k, j) => b[i + j] === k) && !/^\s*0\s/.test(String.fromCharCode(...b.subarray(i + 9, i + 24)))) n += 1;
  }
  return n;
}

export async function inspectPdf(bytes, report, progress) {
  const all = 'ファイル全体';
  const updates = revisions(bytes);
  if (updates > 1) report.add('pdf-old', all, `追記 ${updates - 1}回`);
  const task = pdfjs.getDocument({
    data: bytes, stopAtErrors: true, enableXfa: false, isEvalSupported: false, useWorkerFetch: false, disableFontFace: true, fontExtraProperties: true, useSystemFonts: false, isOffscreenCanvasSupported: false, maxImageSize: LIMITS.pdfPixels, verbosity: 0,
    CMapReaderFactory: CMaps, cMapUrl: `${vendor}cmaps/`, cMapPacked: true,
  });
  let doc;
  try { doc = await task.promise; } catch (e) {
    if (e?.name === 'PasswordException') throw new Stop('encrypted', '開くためのパスワードが付いています');
    throw new Stop('broken', 'PDFとして読めません（壊れているか、途中で切れています）');
  }
  try {
    await report.partAsync(['pdf-property'], 'プロパティ', async () => {
      const { info, metadata } = await doc.getMetadata();
      if (info?.IsXFAPresent) report.gap(['pdf-field'], all, new Stop('unsupported', 'XFA形式の入力フォームの中身には対応していません'));
      const found = [];
      for (const [k, label] of Object.entries({ Author: '作成者', Title: 'タイトル', Subject: '件名', Keywords: 'キーワード' })) if (String(info?.[k] ?? '').trim()) found.push(label);
      if (!found.includes('作成者') && String(metadata?.get('dc:creator') ?? '').trim()) found.push('作成者');
      if (info?.Custom && Object.keys(info.Custom).length) found.push(`独自の項目${Object.keys(info.Custom).length}件`);
      if (found.length) report.add('pdf-property', all, `入力あり：${found.join('、')}`);
    });
    await report.partAsync(['pdf-attach'], '添付ファイル', async () => { const n = Object.keys(await doc.getAttachments() ?? {}).length; if (n) report.add('pdf-attach', all, `${n}個`); });
    let layers;
    await report.partAsync(['pdf-layer'], 'レイヤー', async () => {
      layers = await doc.getOptionalContentConfig({ intent: 'display' });
      const off = Object.values(layers.getGroups() ?? {}).filter((g) => !g.visible).length;
      if (off) report.add('pdf-layer', all, `${off}枚`);
    });

    const pages = Math.min(doc.numPages, LIMITS.pdfPages);
    if (doc.numPages > pages) report.gap([...PAGE_ITEMS, 'pdf-redact', 'pdf-annot', 'pdf-field'], `${pages + 1}〜${doc.numPages}ページ`, new Stop('limit', `上限の${pages}ページを超えています`));
    for (let i = 1; i <= pages; i++) {
      progress(`${i}／${pages}ページ`);
      const where = `${i}ページ`;
      let page;
      try { page = await doc.getPage(i); } catch { report.gap([...PAGE_ITEMS, 'pdf-redact', 'pdf-annot', 'pdf-field'], where, new Stop('broken', 'ページを読めません')); continue; }
      const port = page.getViewport({ scale: 1 });
      const place = (box) => {
        const [x, y] = port.convertToViewportPoint((box[0] + box[2]) / 2, (box[1] + box[3]) / 2);
        const pct = (v) => Math.round(v * 10) * 10;
        return x < 0 || y < 0 || x > port.width || y > port.height ? where : `${where}（上から約${pct(y / port.height)}%・左から約${pct(x / port.width)}%）`;
      };
      await report.partAsync(['pdf-redact', 'pdf-annot', 'pdf-attach', 'pdf-field'], where, async () => {
        const kinds = {};
        let [redact, attach, field] = [0, 0, 0];
        for (const a of await page.getAnnotations({ intent: 'any' })) {
          if (a.subtype === 'Redact') redact += 1;
          else if (a.subtype === 'FileAttachment') attach += 1;
          else if (a.subtype === 'Widget') { if (a.annotationFlags & 0x22 && [a.fieldValue].flat().some((v) => typeof v === 'string' && v.trim() && v !== 'Off')) field += 1; } else if (ANNOT[a.subtype]) kinds[ANNOT[a.subtype]] = (kinds[ANNOT[a.subtype]] ?? 0) + 1;
        }
        if (redact) report.add('pdf-redact', where, `${redact}か所`);
        if (attach) report.add('pdf-attach', where, `${attach}個`);
        if (field) report.add('pdf-field', where, `${field}個`);
        if (Object.keys(kinds).length) report.add('pdf-annot', where, Object.entries(kinds).map(([k, n]) => `${k}${n}`).join('、'));
      });
      await report.partAsync(PAGE_ITEMS, where, async () => {
        let list;
        try { list = await page.getOperatorList({ intent: 'display' }); } catch (e) { throw new Stop('broken', /maximum allowed size|exceeded/i.test(e?.message) ? '画像が大きすぎます' : 'ページの内容を解析できません'); }
        const objects = new Map();
        const store = (id) => (id.startsWith('g_') ? page.commonObjs : page.objs);
        for (let k = 0; k < list.fnArray.length; k++) {
          const f = list.fnArray[k];
          if (f !== pdfjs.OPS.paintImageXObject && f !== pdfjs.OPS.paintImageXObjectRepeat) continue;
          const id = list.argsArray[k][0];
          if (!objects.has(id)) objects.set(id, await new Promise((ok) => { store(id).get(id, ok); }));
        }
        const r = inspectPage(list, { OPS: pdfjs.OPS, font: (id) => page.commonObjs.get(id), image: (id) => objects.get(id), visible: (p) => !layers || layers.isVisible(p) }, page.view);
        if (r.unread) report.gap(PAGE_ITEMS, where, new Stop('broken', '読めないフォントの文字があります'));
        // 地図や図面では1〜2文字の重なりが多く出るので、文字数の多い所から示し、残りはまとめる
        const big = r.covered.filter((c) => c.count > 2).sort((a, b) => b.count - a.count).slice(0, 15);
        for (const c of big) report.add('pdf-covered', place(c.box), `${c.annot ? '注釈の' : ''}${c.by}の下に約${c.count}文字`);
        const rest = r.covered.filter((c) => !big.includes(c));
        if (rest.length === 1) report.add('pdf-covered', place(rest[0].box), `${rest[0].by}の下に約${rest[0].count}文字`);
        else if (rest.length) report.add('pdf-covered', where, `${big.length ? 'ほかに' : ''}${rest.length}か所、合わせて約${rest.reduce((n, c) => n + c.count, 0)}文字`);
        for (const c of r.same) report.add('pdf-same-color', place(c.box), `${c.by === '白い図形' ? '白い背景に白' : c.by === '黒っぽい図形' ? '黒い背景に黒' : '背景と同じ色'}の約${c.count}文字`);
        if (r.invisible) report.add('pdf-invisible', where, `約${r.invisible.count}文字`);
        if (r.outside) report.add('pdf-outside', where, `約${r.outside.count}文字`);
        if (r.layer) report.add('pdf-layer', where, `隠れた文字 約${r.layer.count}文字`);
        for (const c of r.shapes) report.add('pdf-over-image', place(c.box), c.annot ? '注釈の図形' : '');
      });
      page.cleanup();
      if (i % 5 === 0) await doc.cleanup(); // 写真の多いPDFで、読み終えた画像がメモリに残り続けるのを防ぐ
    }
  } finally { await task.destroy(); }
}
