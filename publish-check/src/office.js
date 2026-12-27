// Word・Excel・PowerPoint に共通の検査
import { LIMITS } from './limits.js';
import { readRels, relsOf, scanXml } from './xml.js';
import { inspectImage } from './image.js';

export const on = (v) => v !== undefined && !['0', 'false', 'off'].includes(v);
const DRAWING = ['crop', 'hidden-shape'];

/** 図のトリミングと、非表示の図形。描画を含む部品ごとに呼ぶ */
export function drawingWatcher(report, where) {
  const seen = { crop: 0, hidden: 0 };
  let shape = false; // 非表示の図形の説明を読んでいる間
  return {
    open(name, attrs) {
      if (name === 'srcRect') { const a = attrs(); if (['l', 't', 'r', 'b'].some((k) => parseFloat(a[k]) > 0)) seen.crop += 1; }
      else if (name === 'cNvPr' || name === 'docPr') { if (on(attrs().hidden)) { shape = true; seen.hidden += 1; } }
      // チェックボックスなどの部品と埋め込みは、画面に出ていても、古い版との互換用に「非表示」の写しを持つ
      else if (name === 'compatExt' && shape) { shape = false; seen.hidden -= 1; }
    },
    close(name) { if (name === 'cNvPr' || name === 'docPr') shape = false; },
    done() {
      if (seen.crop) report.add('crop', where, `${seen.crop}個`);
      if (seen.hidden) report.add('hidden-shape', where, `${seen.hidden}個`);
    },
  };
}
export function scanDrawing(zip, report, part, where) {
  report.part(DRAWING, where, () => { const d = drawingWatcher(report, where); scanXml(zip, part, d); d.done(); });
}

const PROPS = { creator: '作成者', lastModifiedBy: '最終更新者', title: 'タイトル', subject: '件名', description: 'コメント', keywords: 'キーワード', category: '分類', contentStatus: '状態', Company: '会社名', Manager: '管理者', HyperlinkBase: 'リンクの基点' };

const INTERNAL = /^(file:|\\\\|\/\/|[a-z]:[\\/])/i;
const LINKS = { externalLinkPath: '他のブックの参照', attachedTemplate: 'ひな形の場所', mailMergeSource: '差し込み印刷のデータ', oleObject: 'リンクされたファイル', image: 'リンクされた画像', hyperlink: 'ハイパーリンク' };

/** @param place 部品の名前 → 利用者に見せる場所 */
export async function inspectCommon(zip, report, place) {
  report.part(['property'], 'プロパティ', () => {
    const found = [];
    for (const p of zip.match(/^docProps\/(core|app)\.xml$/i)) scanXml(zip, p.name, { text(s, path) { const label = PROPS[path[1]]; if (path.length === 2 && label && s.trim() && !found.includes(label)) found.push(label); } });
    let custom = 0;
    for (const p of zip.match(/^docProps\/custom\.xml$/i)) scanXml(zip, p.name, { open(n) { if (n === 'property') custom += 1; } });
    if (custom) found.push(`独自の項目${custom}件`);
    if (found.length) report.add('property', 'ファイル全体', `入力あり：${found.join('、')}`);
  });

  report.part(['link'], 'リンク', () => {
    for (const p of zip.match(/(^|\/)_rels\/[^/]+\.rels$/i)) {
      const source = p.name.replace(/_rels\/([^/]+)\.rels$/i, '$1');
      const kinds = {};
      for (const r of readRels(zip, source).values()) {
        if (!r.external) continue;
        const linked = r.type.startsWith('externalLink') || ['attachedTemplate', 'mailMergeSource', 'mailMergeHeaderSource', 'oleObject'].includes(r.type);
        // Web・メールのリンクは、画面に見えている普通のリンクなので対象にしない
        if (!INTERNAL.test(r.target) && !linked) continue;
        const label = LINKS[r.type] ?? (linked ? LINKS.externalLinkPath : 'リンク');
        kinds[label] = (kinds[label] ?? 0) + 1;
      }
      for (const [label, n] of Object.entries(kinds)) report.add('link', place(source), `${label} ${n}件`);
    }
  });

  report.part(['embedded'], '埋め込み', () => {
    const files = zip.match(/\/embeddings\/[^/]+$/i);
    // どの図・グラフに入っているかを、関連からたどる
    const owner = new Map();
    for (const p of zip.match(/(^|\/)_rels\/[^/]+\.rels$/i)) {
      const source = p.name.replace(/_rels\/([^/]+)\.rels$/i, '$1');
      for (const r of readRels(zip, source).values()) if (!r.external) owner.set(r.target.toLowerCase(), source);
    }
    for (const e of files) {
      let at = owner.get(e.name.toLowerCase());
      for (let i = 0; i < 5 && at && /\/(charts|drawings|diagrams)\//i.test(at) && owner.has(at.toLowerCase()); i++) at = owner.get(at.toLowerCase());
      report.add('embedded', at ? place(at) : 'ファイル全体', /\.(xls\w?)$/i.test(e.name) ? 'Excelブック' : /\.(doc\w?|ppt\w?)$/i.test(e.name) ? 'Officeファイル' : 'その他のファイル');
    }
  });

  let n = 0;
  for (const e of zip.match(/\/media\/[^/]+\.(jpe?g|jfif|png)$/i)) {
    const where = `画像 ${n += 1}（${e.name.replace(/^.*\//, '')}）`;
    await report.partAsync(['doc-image'], where, async () => {
      const r = await inspectImage(zip.bytesOf(e.name, LIMITS.imageBytes));
      const names = { gps: '撮影場所', person: '撮影者名・機器の番号', tail: '画像の後ろのデータ' };
      const found = [...new Set(r.findings.map((f) => names[f.item]).filter(Boolean))];
      if (found.length) report.add('doc-image', where, found.join('、'));
      for (const g of r.gaps) report.gaps.push({ ...g, items: ['doc-image'], where });
    });
  }

  const macros = zip.match(/vbaProject\.bin$/i).length;
  if (macros) report.add('extra', 'ファイル全体', 'マクロ');
  const printers = zip.match(/\/printerSettings\/[^/]+$/i).length;
  if (printers) report.add('extra', 'ファイル全体', `プリンター設定 ${printers}件`);
  const custom = zip.match(/^customXml\/item\d*\.xml$/i).length;
  if (custom) report.add('extra', 'ファイル全体', `カスタムXML ${custom}件`);
}

export { readRels, relsOf, scanXml };
