// .xlsx を開き、シートの一覧・書式・色を読む。数式・マクロ・外部参照は実行も取得もしない。
import { parseXml, kid, kids, descendants, isTrue } from './xml.js';
import { round } from './grid.js';

const utf8 = new TextDecoder('utf-8');
export const LIMITS = { fileBytes: 20e6, unzippedBytes: 200e6, parts: 5000, cells: 200000, rows: 2000, cols: 500 };

/** fflate を渡して、展開後の大きさに上限のあるZIPの読み書きを作る */
export function makeZip({ unzipSync, zipSync }) {
  return {
    unzip(bytes) {
      let total = 0;
      let parts = 0;
      return unzipSync(bytes, {
        filter(f) {
          total += f.originalSize;
          parts += 1;
          if (total > LIMITS.unzippedBytes || parts > LIMITS.parts) throw new Error('LIMIT');
          return true;
        },
      });
    },
    zip: (files) => zipSync(files, { level: 6, mtime: new Date(2000, 0, 1) }),
  };
}

export function resolveTarget(fromPath, target) {
  if (target.startsWith('/')) return target.slice(1);
  const out = fromPath.split('/').slice(0, -1);
  for (const p of target.split('/')) {
    if (p === '..') out.pop();
    else if (p !== '.' && p !== '') out.push(p);
  }
  return out.join('/');
}
export const relsPath = (path) => path.replace(/([^/]+)$/, '_rels/$1.rels');

export class Workbook {
  constructor(files) {
    this.files = files;
    this.trees = new Map();
  }

  text(path) { return utf8.decode(this.files[path]); }

  tree(path) {
    if (!this.trees.has(path)) this.trees.set(path, this.files[path] ? parseXml(this.text(path)) : null);
    return this.trees.get(path);
  }

  /** 部品の参照先。type は種類の末尾（例 drawing）。external は外部参照（開かない） */
  rels(path) {
    return kids(this.tree(relsPath(path)), 'Relationship').map(({ attrs }) => ({
      id: attrs.Id,
      type: (attrs.Type ?? '').replace(/^.*\//, ''),
      external: attrs.TargetMode === 'External',
      path: attrs.TargetMode === 'External' ? null : resolveTarget(path, attrs.Target ?? ''),
    }));
  }
}

/** 開けないファイルは、利用者向けの文言を持つ Error にする */
export function openWorkbook(bytes, zip) {
  if (bytes.length > LIMITS.fileBytes) throw new Error(`ファイルが大きすぎます（上限 ${LIMITS.fileBytes / 1e6}MB）。`);
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error('旧形式（.xls）か、パスワード付きのブックです。Excelで、パスワードなしの .xlsx として保存し直してください。');
  let files;
  try {
    files = zip.unzip(bytes);
  } catch (e) {
    throw new Error(e.message === 'LIMIT' ? '展開後の大きさが上限を超えています。不要なシートや画像を減らしてください。' : 'Excelのブック（.xlsx）として開けません。ファイルが壊れているか、別の形式です。');
  }
  if (!files['xl/workbook.xml'] || !files['[Content_Types].xml']) throw new Error('Excelのブック（.xlsx）ではありません。');
  const wb = new Workbook(files);
  try {
    if (/macroEnabled/i.test(wb.text('[Content_Types].xml')) || Object.keys(files).some((n) => /vbaProject\.bin$/i.test(n))) {
      throw new Error('マクロ付きのブックは対象外です。Excelで .xlsx として保存し直してください。');
    }
    const rels = new Map(wb.rels('xl/workbook.xml').map((r) => [r.id, r]));
    const root = wb.tree('xl/workbook.xml');
    wb.sheets = kids(kid(root, 'sheets'), 'sheet').map(({ attrs }) => {
      const rel = rels.get(Object.entries(attrs).find(([n]) => /:id$/.test(n))?.[1]);
      return { name: attrs.name, path: rel?.path, hidden: (attrs.state ?? 'visible') !== 'visible', readable: rel?.type === 'worksheet' && !!files[rel.path] };
    });
    wb.date1904 = isTrue(kid(root, 'workbookPr')?.attrs.date1904);
    wb.hasExternal = [...rels.values()].some((r) => r.type === 'externalLink');
    wb.theme = readTheme(wb.tree([...rels.values()].find((r) => r.type === 'theme')?.path ?? ''));
    wb.stylesPath = [...rels.values()].find((r) => r.type === 'styles')?.path;
    wb.styles = readStyles(wb);
    const shared = [...rels.values()].find((r) => r.type === 'sharedStrings')?.path;
    wb.strings = kids(wb.tree(shared ?? ''), 'si').map(richText);
  } catch (e) {
    throw /[ぁ-ん]/.test(e.message) ? e : new Error('ブックの中身を読み取れません。');
  }
  return wb;
}

/** 共有文字列・セル内文字列の本文（ふりがなは除く） */
export const richText = (node) => node.children.map((c) => (c.local === 't' ? c.text : c.local === 'r' ? kids(c, 't').map((t) => t.text).join('') : '')).join('');

// ---- 色 ----------------------------------------------------------------
const hex = (rgb) => `#${rgb.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
const rgbOf = (css) => [1, 3, 5].map((i) => parseInt(css.slice(i, i + 2), 16));

function toHsl([r, g, b]) {
  [r, g, b] = [r / 255, g / 255, b / 255];
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return [0, 0, l];
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, d / (1 - Math.abs(2 * l - 1)), l];
}
function fromHsl([h, s, l]) {
  const f = (n) => {
    const k = (n + h * 12) % 12;
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
}
const mapLum = (css, fn) => {
  const [h, s, l] = toHsl(rgbOf(css));
  return hex(fromHsl([h, s, Math.min(1, Math.max(0, fn(l)))]));
};

const DEFAULT_THEME = { lt1: '#ffffff', dk1: '#000000', lt2: '#e7e6e6', dk2: '#44546a', accent1: '#4472c4', accent2: '#ed7d31', accent3: '#a5a5a5', accent4: '#ffc000', accent5: '#5b9bd5', accent6: '#70ad47', hlink: '#0563c1', folHlink: '#954f72' };
const THEME_ORDER = Object.keys(DEFAULT_THEME);

function readTheme(root) {
  const theme = { ...DEFAULT_THEME };
  for (const c of kid(root, 'themeElements', 'clrScheme')?.children ?? []) {
    const v = c.children[0]?.attrs.lastClr ?? c.children[0]?.attrs.val;
    if (/^[0-9a-f]{6}$/i.test(v ?? '')) theme[c.local] = `#${v.toLowerCase()}`;
  }
  return theme;
}

// 旧来の色番号（0〜63）
const INDEXED = ('000000ffffffff000000ff000000ffffff00ff00ff00ffff'.repeat(2)
  + '800000008000000080808000800080008080c0c0c08080809999ff993366ffffccccffff660066ff80800066ccccccff'
  + '000080ff00ffffff0000ffff8000808000000080800000ff00ccffccffffccffccffff9999ccffff99cccc99ffffcc99'
  + '3366ff33cccc99cc00ffcc00ff9900ff6600666699969696003366339966003300333300993300993366333399333333').match(/.{6}/g);

function cellColor(node, theme) {
  if (!node) return null;
  const { rgb, theme: index, indexed, tint } = node.attrs;
  let css = null;
  if (/^[0-9a-f]{6,8}$/i.test(rgb ?? '')) css = `#${rgb.slice(-6).toLowerCase()}`;
  else if (index != null) css = theme[THEME_ORDER[Number(index)]] ?? null;
  else if (indexed != null) css = INDEXED[Number(indexed)] ? `#${INDEXED[Number(indexed)]}` : null;
  const t = Number(tint ?? 0);
  return css && t ? mapLum(css, (l) => (t < 0 ? l * (1 + t) : l * (1 - t) + t)) : css;
}

const SCHEME_ALIAS = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' };
const PRESET = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00', gray: '#808080' };

/** 図形の色（solidFill などの中身）を #rrggbb にする。わからなければ null */
export function drawingColor(parent, theme) {
  const node = parent?.children.find((c) => /Clr$/.test(c.local));
  if (!node) return null;
  const { val, lastClr } = node.attrs;
  let css = null;
  if (node.local === 'srgbClr' && /^[0-9a-f]{6}$/i.test(val)) css = `#${val.toLowerCase()}`;
  else if (node.local === 'sysClr') css = /^[0-9a-f]{6}$/i.test(lastClr ?? '') ? `#${lastClr.toLowerCase()}` : val === 'window' ? '#ffffff' : '#000000';
  else if (node.local === 'schemeClr') css = theme[SCHEME_ALIAS[val] ?? val] ?? null;
  else if (node.local === 'prstClr') css = PRESET[val] ?? '#808080';
  if (!css) return null;
  for (const m of node.children) {
    const v = Number(m.attrs.val) / 100000;
    if (m.local === 'lumMod') css = mapLum(css, (l) => l * v);
    else if (m.local === 'lumOff') css = mapLum(css, (l) => l + v);
    else if (m.local === 'shade') css = hex(rgbOf(css).map((c) => c * v));
    else if (m.local === 'tint') css = hex(rgbOf(css).map((c) => c * v + 255 * (1 - v)));
  }
  return css;
}

// ---- セルの書式 ----------------------------------------------------------
const SIDES = ['left', 'right', 'top', 'bottom'];
const BUILTIN_DATES = new Set([14, 15, 16, 17, 22, 27, 28, 29, 30, 31, 36, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

function readStyles(wb) {
  const root = wb.stylesPath && wb.tree(wb.stylesPath);
  if (!root) return { xfs: [], mdw: 7 };
  const fonts = kids(kid(root, 'fonts'), 'font').map((f) => ({
    size: Number(kid(f, 'sz')?.attrs.val ?? 11),
    bold: !!kid(f, 'b') && kid(f, 'b').attrs.val !== '0',
    color: cellColor(kid(f, 'color'), wb.theme) ?? '#000000',
    name: kid(f, 'name')?.attrs.val ?? '',
  }));
  const fills = kids(kid(root, 'fills'), 'fill').map((f) => {
    const p = kid(f, 'patternFill');
    if (!p) return kid(f, 'gradientFill') ? { css: cellColor(kid([...descendants(f, 'stop')][0], 'color'), wb.theme), approx: true } : {};
    const type = p.attrs.patternType ?? 'none';
    if (type === 'none') return {};
    if (type === 'solid') return { css: cellColor(kid(p, 'fgColor'), wb.theme) };
    return { css: cellColor(kid(p, 'bgColor'), wb.theme) ?? '#d9d9d9', approx: true };
  });
  const borders = kids(kid(root, 'borders'), 'border').map((b) => {
    const out = {};
    for (const side of SIDES) {
      const n = kid(b, side) ?? kid(b, { left: 'start', right: 'end' }[side] ?? side);
      if (n?.attrs.style && n.attrs.style !== 'none') out[side] = { style: n.attrs.style, color: cellColor(kid(n, 'color'), wb.theme) ?? '#000000' };
    }
    if (kid(b, 'diagonal')?.attrs.style) out.diagonal = true;
    return out;
  });
  const formats = new Map(kids(kid(root, 'numFmts'), 'numFmt').map(({ attrs }) => [Number(attrs.numFmtId), attrs.formatCode]));
  const xfs = kids(kid(root, 'cellXfs'), 'xf').map((x) => {
    const a = kid(x, 'alignment')?.attrs ?? {};
    const id = Number(x.attrs.numFmtId ?? 0);
    const code = formats.get(id)?.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
    return {
      font: fonts[Number(x.attrs.fontId ?? 0)] ?? fonts[0],
      fill: fills[Number(x.attrs.fillId ?? 0)] ?? {},
      border: borders[Number(x.attrs.borderId ?? 0)] ?? {},
      h: a.horizontal, v: a.vertical, wrap: isTrue(a.wrapText), rotation: Number(a.textRotation ?? 0),
      isDate: code ? /[yd]/i.test(code) : BUILTIN_DATES.has(id),
      isPercent: code ? code.includes('%') : id === 9 || id === 10,
    };
  });
  // 列幅の単位（標準フォントの数字1文字の幅、px）。実際の値は端末のフォントで決まるため近似値
  const base = fonts[0] ?? { size: 11, name: 'Calibri' };
  const mdw = Math.max(1, Math.round(((base.size * 96) / 72) * (/calibri|carlito/i.test(base.name) ? 0.507 : 0.55)));
  return { xfs, mdw };
}

export function displayValue(raw, xf, date1904) {
  const n = Number(raw);
  if (xf?.isDate && n > 0 && n < 2958466) {
    const d = new Date(Date.UTC(date1904 ? 1904 : 1899, date1904 ? 0 : 11, date1904 ? 1 : 30) + Math.floor(n) * 864e5);
    return `${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  }
  if (xf?.isPercent) return `${round(n * 100)}%`;
  return Number.isFinite(n) ? String(Number(n.toPrecision(12))) : raw;
}
