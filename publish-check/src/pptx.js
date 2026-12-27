// PowerPoint（.pptx）：発表者ノート・コメント・非表示のスライド・スライドの外の図形
import { drawingWatcher, inspectCommon, on, readRels, relsOf, scanXml } from './office.js';

export async function inspectPptx(zip, report, main) {
  const rels = readRels(zip, main);
  const ids = [];
  let size;
  scanXml(zip, main, { open(name, attrs) { if (name === 'sldId') ids.push(attrs().rid); else if (name === 'sldSz') { const a = attrs(); size = [Number(a.cx), Number(a.cy)]; } } });
  const names = new Map();
  ids.forEach((id, i) => {
    const slide = rels.get(id);
    const where = `スライド ${i + 1}`;
    if (!slide) { report.gap(['note', 'hidden-slide', 'off-slide', 'comment'], where, { message: '' }); return; }
    names.set(slide.target.toLowerCase(), where);
    report.part(['hidden-slide', 'off-slide', 'crop', 'hidden-shape'], where, () => {
      const drawing = drawingWatcher(report, where);
      let off;
      let away = 0;
      scanXml(zip, slide.target, {
        open(name, attrs, path) {
          drawing.open(name, attrs);
          if (name === 'sld' && !on(attrs().show ?? '1')) report.add('hidden-slide', where);
          // グループの中の図形は座標の基準が違うため、グループ全体の位置だけを見る
          if (path.includes('grpSp') && path[path.length - 3] !== 'grpSpPr') return;
          if (path.filter((p) => p === 'grpSp').length > 1) return;
          if (name === 'off') { const a = attrs(); off = [Number(a.x), Number(a.y)]; } else if (name === 'ext' && off && path[path.length - 2] === 'xfrm') {
            const a = attrs();
            const [w, h] = [Number(a.cx), Number(a.cy)];
            if (size && (w || h) && (off[0] >= size[0] * 0.995 || off[1] >= size[1] * 0.995 || off[0] + w <= size[0] * 0.005 || off[1] + h <= size[1] * 0.005)) away += 1;
            off = undefined;
          }
        },
      });
      drawing.done();
      if (away) report.add('off-slide', where, `${away}個`);
    });
    const own = report.part(['note', 'comment'], where, () => readRels(zip, slide.target));
    if (!own) return;
    for (const r of relsOf(own, 'notesSlide')) {
      names.set(r.target.toLowerCase(), `${where} のノート`);
      report.part(['note'], `${where} のノート`, () => {
        // スライド番号・日付などの枠は、ノートの本文ではないので数えない
        let skip = false;
        let chars = 0;
        scanXml(zip, r.target, {
          open(name, attrs) { if (name === 'sp') skip = false; else if (name === 'ph') skip = ['sldNum', 'dt', 'ftr', 'hdr'].includes(attrs().type); },
          text(s, path) { if (path[path.length - 1] === 't' && !skip) chars += [...s.trim()].length; },
        });
        if (chars) report.add('note', where, `約${chars}文字`);
      });
    }
    for (const r of relsOf(own, 'comments')) {
      report.part(['comment'], where, () => {
        let n = 0;
        scanXml(zip, r.target, { open(name) { if (name === 'cm') n += 1; } });
        if (n) report.add('comment', where, `${n}件`);
      });
    }
  });
  await inspectCommon(zip, report, (part) => names.get(part.toLowerCase()) ?? (/slideMasters|slideLayouts/i.test(part) ? 'スライドマスター' : 'ファイル全体'));
}
