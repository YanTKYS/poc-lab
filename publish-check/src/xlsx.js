// Excel（.xlsx）：非表示のシート・行・列、フィルター、見えない書式、コメント、ピボットの元データなど
import { inspectCommon, on, readRels, relsOf, scanDrawing, scanXml } from './office.js';

const colNumber = (s) => { let n = 0; for (const c of s) n = n * 26 + c.charCodeAt(0) - 64; return n; };
const colName = (n) => { let s = ''; for (let i = n; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
/** [3,4,5,9] → 「3〜5、9」 */
function ranges(list, name = String) {
  const out = [];
  for (const n of [...list].sort((a, b) => a - b)) { const last = out[out.length - 1]; if (last && last[1] === n - 1) last[1] = n; else out.push([n, n]); }
  const text = out.slice(0, 20).map(([a, b]) => (a === b ? name(a) : `${name(a)}〜${name(b)}`)).join('、');
  return out.length > 20 ? `${text}、ほか` : text;
}
const some = (refs) => `${refs.slice(0, 10).join('、')}${refs.length > 10 ? `、ほか${refs.length - 10}個` : ''}`;

/** 見えない書式（白い文字・背景と同じ色・表示形式「;;;」）の番号 */
function invisibleStyles(zip, part) {
  const formats = new Map();
  const fonts = [];
  const fills = [];
  const out = new Set();
  let xf = 0;
  const WHITE = 'white';
  const color = (a) => {
    if (a.rgb) return /FFFFFF$/i.test(a.rgb) ? WHITE : a.rgb.slice(-6).toUpperCase();
    if (a.theme === '0') return Number(a.tint ?? 0) >= 0 ? WHITE : `t0${a.tint}`;
    if (a.indexed === '1' || a.indexed === '9') return WHITE;
    return a.theme !== undefined ? `t${a.theme}${a.tint ?? ''}` : undefined;
  };
  scanXml(zip, part, {
    open(name, attrs, path) {
      const [, group, item] = path;
      if (group === 'numFmts' && name === 'numFmt') { const a = attrs(); formats.set(a.numFmtId, a.formatCode); } else if (group === 'fonts') {
        if (name === 'font') fonts.push(undefined);
        else if (name === 'color' && item === 'font') fonts[fonts.length - 1] = color(attrs());
      } else if (group === 'fills') {
        if (name === 'fill') fills.push(WHITE);
        else if (name === 'gradientFill') fills[fills.length - 1] = 'gradient';
        else if (name === 'patternFill') { const t = attrs().patternType; if (t && t !== 'none') fills[fills.length - 1] = t === 'solid' ? 'solid' : 'pattern'; } else if (name === 'fgColor' && fills[fills.length - 1] === 'solid') fills[fills.length - 1] = color(attrs()) ?? 'solid';
      } else if (group === 'cellXfs' && name === 'xf') {
        const a = attrs();
        const font = fonts[Number(a.fontId ?? 0)];
        if (/^;;;?$/.test((formats.get(a.numFmtId) ?? '').replace(/\s/g, '')) || (font && font === fills[Number(a.fillId ?? 0)])) out.add(String(xf));
        xf += 1;
      }
    },
  });
  return out;
}

/** 絞り込みの条件が入っているフィルターの範囲（行の番号） */
function filterWatcher() {
  let ref;
  const active = [];
  return {
    active,
    open(name, attrs, path) {
      if (name === 'autoFilter') ref = attrs().ref;
      else if (ref && path[path.length - 2] === 'filterColumn') { const m = /(\d+)\D+(\d+)$/.exec(ref.replaceAll('$', '')); if (m) active.push([Number(m[1]), Number(m[2])]); ref = undefined; }
    },
  };
}

export async function inspectXlsx(zip, report, main) {
  const rels = readRels(zip, main);
  const sheets = [];
  scanXml(zip, main, { open(name, attrs, path) { if (name === 'sheet' && path[path.length - 2] === 'sheets') { const a = attrs(); sheets.push({ name: a.name, state: a.state, rel: rels.get(a.rid) }); } } });

  let invisible = new Set();
  const styles = relsOf(rels, 'styles')[0];
  if (styles) report.part(['invisible-cell'], '書式', () => { invisible = invisibleStyles(zip, styles.target); });

  const names = new Map();
  const pivots = new Map(); // 元データの部品 → 集計表のあるシート
  for (const s of sheets) {
    const where = `シート「${s.name}」`;
    const target = s.rel?.target;
    let filled = 0;
    if (!target || !zip.has(target)) { report.gap(['filter-row', 'hidden-row', 'hidden-col', 'invisible-cell', 'comment'], where, { message: '' }); } else {
      names.set(target.toLowerCase(), where);
      const own = report.part(['comment', 'filter-row', 'pivot', 'crop', 'hidden-shape'], where, () => readRels(zip, target)) ?? new Map();
      if (s.rel.type === 'worksheet') {
        report.part(['filter-row', 'hidden-row', 'hidden-col', 'invisible-cell'], where, () => {
          const filter = filterWatcher();
          const hiddenCols = [];
          const rows = new Set();
          const cols = new Set();
          const white = [];
          let row = 0;
          let rowHidden = false;
          let col = 0;
          let look = invisible.size > 0;
          let style;
          let ref;
          let counted = false;
          /** 値か数式のあるセルを、1回だけ数える */
          const count = () => {
            if (counted) return;
            counted = true;
            filled += 1;
            if (rowHidden) rows.add(row);
            if (!look) return;
            if (hiddenCols.length && hiddenCols.some(([a, b]) => col >= a && col <= b)) cols.add(col);
            if (invisible.has(style)) white.push(ref ?? `${colName(col)}${row}`);
          };
          scanXml(zip, target, {
            open(name, attrs, path) {
              if (name === 'f' && path[path.length - 2] === 'c') count();
              else if (name === 'c') {
                counted = false;
                col += 1;
                if (look) { const a = attrs(); ref = a.r; style = a.s; if (ref) col = colNumber(ref.replace(/\d+$/, '')); }
              } else if (name === 'row') {
                const a = attrs();
                row = a.r ? Number(a.r) : row + 1;
                rowHidden = on(a.hidden) || (a.ht !== undefined && Number(a.ht) === 0);
                col = 0;
              } else if (name === 'col') { const a = attrs(); if (on(a.hidden) || (a.width !== undefined && Number(a.width) === 0)) { hiddenCols.push([Number(a.min), Number(a.max)]); look = true; } } else filter.open(name, attrs, path);
            },
            text(t, path) {
              const el = path[path.length - 1];
              if ((el === 'v' || el === 't') && path[3] === 'c' && t) count();
            },
          });
          for (const r of relsOf(own, 'table')) scanXml(zip, r.target, filter);
          const byFilter = [...rows].filter((r) => filter.active.some(([a, b]) => r > a && r <= b));
          const byHand = [...rows].filter((r) => !byFilter.includes(r));
          if (byFilter.length) report.add('filter-row', where, `値や数式のある行が${byFilter.length}行（${ranges(byFilter)}行）`);
          if (byHand.length) report.add('hidden-row', where, `値や数式のある行が${byHand.length}行（${ranges(byHand)}行）`);
          if (cols.size) report.add('hidden-col', where, `値や数式のある列が${cols.size}列（${ranges(cols, colName)}列）`);
          if (white.length) report.add('invisible-cell', where, `${white.length}個（${some(white)}）`);
        });
      }
      report.part(['comment'], where, () => {
        const refs = new Set();
        for (const r of [...relsOf(own, 'comments'), ...relsOf(own, 'threadedComment')]) scanXml(zip, r.target, { open(name, attrs) { if (name === 'comment' || name === 'threadedComment') refs.add(attrs().ref); } });
        if (refs.size) report.add('comment', where, `${refs.size}個（${some([...refs])}）`);
      });
      for (const r of relsOf(own, 'drawing')) { names.set(r.target.toLowerCase(), where); scanDrawing(zip, report, r.target, where); }
      report.part(['pivot'], where, () => { for (const p of relsOf(own, 'pivotTable')) for (const c of relsOf(readRels(zip, p.target), 'pivotCacheDefinition')) pivots.set(c.target.toLowerCase(), where); });
    }
    if (s.state === 'hidden' || s.state === 'veryHidden') report.add('hidden-sheet', where, `${s.state === 'veryHidden' ? '「再表示」に出ない設定（VeryHidden）、' : ''}値や数式のあるセル ${filled.toLocaleString()}個`);
  }

  for (const c of relsOf(rels, 'pivotCacheDefinition')) {
    const where = pivots.get(c.target.toLowerCase()) ?? 'ファイル全体';
    report.part(['pivot'], where, () => {
      let n = 0;
      let kinds = 0;
      scanXml(zip, c.target, { open(name, attrs, path) { if (path[path.length - 2] === 'sharedItems') kinds += 1; } });
      for (const r of relsOf(readRels(zip, c.target), 'pivotCacheRecords')) scanXml(zip, r.target, { open(name) { if (name === 'r') n += 1; } });
      if (n || kinds) report.add('pivot', where, n ? `元の明細 ${n.toLocaleString()}件` : `元の項目 ${kinds.toLocaleString()}個`);
    });
  }

  relsOf(rels, 'externalLink').forEach((r, i) => {
    const where = `他のブックの参照 ${i + 1}`;
    names.set(r.target.toLowerCase(), where);
    report.part(['link'], where, () => {
      let n = 0;
      scanXml(zip, r.target, { text(s, path) { if (path[path.length - 1] === 'v' && path.includes('sheetDataSet') && s) n += 1; } });
      if (n) report.add('link', where, `参照先の値が${n.toLocaleString()}個残っています`);
    });
  });

  report.part(['data-model'], '外部データ', () => {
    let n = 0;
    for (const r of relsOf(rels, 'connections')) scanXml(zip, r.target, { open(name) { if (name === 'connection') n += 1; } });
    if (n) report.add('data-model', 'ファイル全体', `接続 ${n}件`);
    if (zip.match(/^xl\/model\//i).length) report.add('data-model', 'ファイル全体', '取り込んだデータ（データモデル）');
  });
  const logs = zip.match(/^xl\/revisions\/revisionLog[^/]*\.xml$/i).length;
  if (logs) report.add('sheet-history', 'ファイル全体', `履歴 ${logs}件`);

  await inspectCommon(zip, report, (part) => names.get(part.toLowerCase()) ?? 'ファイル全体');
}
