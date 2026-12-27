// Word（.docx）：変更履歴・コメント・隠し文字
import { drawingWatcher, inspectCommon, on, readRels, relsOf, scanXml } from './office.js';

const REV = { ins: '追加', del: '削除', moveFrom: '移動元', moveTo: '移動先' };
const FORMAT = /^(rPrChange|pPrChange|sectPrChange|tblPrChange|tblGridChange|trPrChange|tcPrChange|tblPrExChange|numberingChange|cellIns|cellDel|cellMerge)$/;

/** 隠し文字を指定しているスタイル。基になるスタイルからも引き継ぐ */
function hiddenStyles(zip, part) {
  const styles = new Map();
  let cur;
  scanXml(zip, part, {
    open(name, attrs, path) {
      if (name === 'style') { const a = attrs(); cur = { id: a.styleId }; styles.set(a.styleId, cur); } else if (!cur) return;
      else if (name === 'basedOn') cur.base = attrs().val;
      else if (name === 'vanish' && path[path.length - 2] === 'rPr' && path[path.length - 3] === 'style') { const v = attrs().val; cur.vanish = v === undefined || on(v); }
    },
    close(name) { if (name === 'style') cur = undefined; },
  });
  const hidden = (s, depth = 0) => (!s || depth > 20 ? false : s.vanish ?? hidden(styles.get(s.base), depth + 1));
  return new Set([...styles.values()].filter((s) => hidden(s)).map((s) => s.id));
}

export async function inspectDocx(zip, report, main) {
  const rels = readRels(zip, main);
  const parts = [[main, '本文'], ...['header', 'footer', 'footnotes', 'endnotes'].flatMap((t) => relsOf(rels, t).map((r, i) => [r.target, { header: `ヘッダー${i + 1}`, footer: `フッター${i + 1}`, footnotes: '脚注', endnotes: '文末脚注' }[t]]))];
  const names = new Map(parts.map(([p, w]) => [p.toLowerCase(), w]));

  let styles = new Set();
  const styled = relsOf(rels, 'styles')[0];
  if (styled) report.part(['hidden-text'], 'スタイル', () => { styles = hiddenStyles(zip, styled.target); });

  for (const [part, where] of parts) {
    report.part(['revision', 'hidden-text', 'crop', 'hidden-shape'], where, () => {
      const drawing = drawingWatcher(report, where);
      const found = new Map(); // 段落の番号 → {種類: 数}
      const hidden = new Map();
      const paras = [];
      let para = 0;
      let run;
      const count = (map, key) => { const p = map.get(para) ?? {}; p[key] = (p[key] ?? 0) + 1; map.set(para, p); };
      scanXml(zip, part, {
        open(name, attrs, path) {
          drawing.open(name, attrs);
          if (name === 'p') { para += 1; paras.push({}); } else if (REV[name]) count(found, REV[name]);
          else if (FORMAT.test(name)) count(found, '書式');
          else if (name === 'pStyle') { if (paras.length && !path.includes('pPrChange')) paras[paras.length - 1].hidden = styles.has(attrs().val); }
          else if (name === 'r') run = { hidden: undefined };
          else if (run && path[path.length - 2] === 'rPr' && path[path.length - 3] === 'r') {
            if (name === 'vanish') { const v = attrs().val; run.hidden = v === undefined || on(v); } else if (name === 'rStyle' && run.hidden === undefined && styles.has(attrs().val)) run.hidden = true;
          }
        },
        text(s, path) {
          const el = path[path.length - 1];
          if ((el === 't' || el === 'delText') && s.trim() && run && (run.hidden ?? paras[paras.length - 1]?.hidden)) count(hidden, 'n');
        },
        close(name) { drawing.close(name); if (name === 'p') paras.pop(); else if (name === 'r') run = undefined; },
      });
      drawing.done();
      for (const [p, kinds] of found) report.add('revision', `${where} ${p}段落目`, Object.entries(kinds).map(([k, n]) => `${k}${n}か所`).join('、'));
      for (const p of hidden.keys()) report.add('hidden-text', `${where} ${p}段落目`);
    });
  }

  report.part(['comment'], 'コメント', () => {
    for (const r of relsOf(rels, 'comments')) {
      let n = 0;
      scanXml(zip, r.target, { open(name) { if (name === 'comment') n += 1; } });
      if (n) report.add('comment', '本文', `${n}件`);
    }
  });
  await inspectCommon(zip, report, (part) => names.get(part.toLowerCase()) ?? (/settings/i.test(part) ? '文書の設定' : /comments/i.test(part) ? 'コメント' : 'ファイル全体'));
}
