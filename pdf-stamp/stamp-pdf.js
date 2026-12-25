// Acrobat Reader 用のスタンプPDFを組み立てる（依存ライブラリなし。ブラウザと Node の両方で動く）。
// 構造は、無償版 Reader で認識された v0.2 を基準にしている（README「生成されるPDFの構造」）。
import {
  BAND_LINES, BASE_MM, BASE_PAGE, DATE_RECT, DATE_SIZE, INNER_ARCS, LINE, R_INNER, R_OUTER, arcToBezier, pageSize,
} from './geometry.js';
import { circulationLayout, circulationLines } from './circulation.js';
import { nameTableLayout, nameTableLines } from './name-table.js';
import { NO_DATE, autoScript, manualScript } from './stamp-scripts.js';

const LABELS = {
  ja: { category: '収受印（PoC）', auto: '収受印（当日）', manual: '収受印（日付指定）' },
  en: { category: 'Receipt Stamp PoC', auto: 'Receipt (Today)', manual: 'Receipt (Select Date)' },
};
// 静的なスタンプ（1ページ）の名前。prefix は内部名、file はファイル名に使う
const STATIC_STAMPS = {
  circulation: {
    prefix: 'PocCirculation',
    file: 'poc-circulation-stamp',
    ja: { category: '回覧印（PoC）', name: '回覧印' },
    en: { category: 'Circulation Stamp PoC', name: 'Circulation' },
  },
  names: {
    prefix: 'PocNameTable',
    file: 'poc-name-circulation-stamp',
    ja: { category: '氏名欄付き回覧印（PoC）', name: '回覧印（氏名欄付き）' },
    en: { category: 'Name Circulation Stamp PoC', name: 'Circulation with Names' },
  },
  text: {
    prefix: 'PocText',
    file: 'poc-text-stamp',
    ja: { category: 'テキスト印（PoC）', name: 'テキスト印' },
    en: { category: 'Text Stamp PoC', name: 'Text' },
  },
};

const num = (v) => String(Number(v.toFixed(3)));
const nums = (a) => a.map(num).join(' ');
const literal = (s) => `(${s.replace(/[\\()]/g, '\\$&')})`;
// ASCIIならそのまま、日本語を含むならBOM付きUTF-16BEの文字列にする
function textString(s) {
  if (/^[\x20-\x7e]*$/.test(s)) return literal(s);
  return `<FEFF${Array.from({ length: s.length }, (_, i) => s.charCodeAt(i).toString(16).padStart(4, '0')).join('').toUpperCase()}>`;
}

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// 設定が違うPDFを同時に置いても内部名が重ならないよう、設定から決まる短い識別子を付ける（FNV-1a）
function hashId(values) {
  let h = 0x811c9dc5;
  for (const c of JSON.stringify(values)) {
    h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0').toUpperCase();
}

const toRgb = (color) => nums([1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255));

// objects[i] はオブジェクト番号 i+1 の本体（Uint8Array の配列）
const encoder = new TextEncoder();
function objectList() {
  const objects = [];
  const add = (body) => objects.push([encoder.encode(body)]);
  const addStream = (dict, bytes) => objects.push([
    encoder.encode(`<< ${dict} /Length ${bytes.length} >>\nstream\n`), bytes, encoder.encode('\nendstream'),
  ]);
  return { objects, add, addStream };
}

function serialize(objects) {
  const chunks = [];
  let offset = 0;
  const push = (bytes) => { chunks.push(bytes); offset += bytes.length; };
  push(encoder.encode('%PDF-1.7\n%'));
  push(new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const offsets = objects.map((parts, i) => {
    const at = offset;
    push(encoder.encode(`${i + 1} 0 obj\n`));
    parts.forEach(push);
    push(encoder.encode('\nendobj\n'));
    return at;
  });
  const xref = offset;
  push(encoder.encode(
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
    + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 2 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
  ));
  const out = new Uint8Array(offset);
  let p = 0;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}

// 文字だけを描いた1bit画像。塗る部分以外は透明になる
const maskDict = (mask) => `/Type /XObject /Subtype /Image /Width ${mask.width} /Height ${mask.height} /ImageMask true /BitsPerComponent 1 /Decode [1 0] /Filter /FlateDecode`;

function artwork(rgb) {
  const arc = (r, from, to) => {
    const { start, curves } = arcToBezier(r, from, to);
    return [`${nums(start)} m`, ...curves.map((c) => `${nums(c)} c`), 'S'].join('\n');
  };
  return [
    `${rgb} RG ${rgb} rg ${LINE} w`,
    arc(R_OUTER, 0, 2 * Math.PI),
    ...INNER_ARCS.map(([from, to]) => arc(R_INNER, from, to)),
    ...BAND_LINES.map(([x1, y1, x2, y2]) => `${nums([x1, y1])} m ${nums([x2, y2])} l S`),
    `q ${BASE_PAGE} 0 0 ${BASE_PAGE} 0 0 cm /Text Do Q`,
  ].join('\n');
}

/**
 * 収受印（当日・日付指定の2ページ）。
 * @param {{department: string, diameterMm: number, color: string, menuLang: 'ja'|'en'}} settings color は #rrggbb
 * @param {{width: number, height: number, bits: Uint8Array}} mask 文字だけを描いた1bit画像（1=塗る。上の行から、1行はバイト単位）
 */
export async function buildStampPdf(settings, mask) {
  const id = hashId([settings.department, settings.diameterMm, settings.color, settings.menuLang]);
  const labels = LABELS[settings.menuLang];
  const scale = settings.diameterMm / BASE_MM;
  const page = num(pageSize(settings.diameterMm));
  const rgb = toRgb(settings.color);
  const da = literal(`/Helv ${num(DATE_SIZE * scale)} Tf ${rgb} rg`);
  const rect = DATE_RECT.map((v) => v * scale);
  const [w, h] = [rect[2] - rect[0], rect[3] - rect[1]];

  const { objects, add, addStream } = objectList();

  const stamps = [
    { name: `PocReceiptAuto${id}`, label: labels.auto, field: 'receipt_date_auto', script: autoScript() },
    { name: `PocReceiptManual${id}`, label: labels.manual, field: 'receipt_date_manual', script: manualScript(`PocReceiptManual${id}`) },
  ];
  // 1:Catalog 2:Info 3:Pages 4:AcroForm 5:Font 6:印影 7:文字の画像 8:日付欄の初期表示 9,10:ページ 11,12:日付欄
  const pageRef = (i) => `${9 + i} 0 R`;
  const widgetRef = (i) => `${11 + i} 0 R`;
  const widgets = stamps.map((_, i) => widgetRef(i)).join(' ');
  // 名前ツリーのキーは昇順（Auto < Manual）
  const names = stamps.map((s, i) => `${textString(`#${s.name}=${s.label}`)} ${pageRef(i)}`).join(' ');

  add(`<< /Type /Catalog /Pages 3 0 R /Names << /Pages << /Names [${names}] >> >> /AcroForm 4 0 R >>`);
  add(`<< /Title ${textString(labels.category)} >>`);
  add(`<< /Type /Pages /Kids [${stamps.map((_, i) => pageRef(i)).join(' ')}] /Count ${stamps.length} >>`);
  add(`<< /Fields [${widgets}] /CO [${widgets}] /DR << /Font << /Helv 5 0 R >> >> /DA ${da} /NeedAppearances false >>`);
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  addStream('/Filter /FlateDecode', await deflate(encoder.encode(`${num(scale)} 0 0 ${num(scale)} 0 0 cm\n${artwork(rgb)}`)));
  addStream(maskDict(mask), await deflate(mask.bits));
  // 「--.--.--」の幅は Helvetica の送り幅（- は 0.333、. は 0.278）から求める
  const size = DATE_SIZE * scale;
  const x = (w - size * (6 * 0.333 + 2 * 0.278)) / 2;
  addStream(
    `/Type /XObject /Subtype /Form /BBox [0 0 ${nums([w, h])}] /Resources << /Font << /Helv 5 0 R >> >>`,
    encoder.encode(`/Tx BMC q BT /Helv ${num(size)} Tf ${rgb} rg ${nums([x, h / 2 - size * 0.36])} Td (${NO_DATE}) Tj ET Q EMC`),
  );
  stamps.forEach((_, i) => add(
    `<< /Type /Page /Parent 3 0 R /MediaBox [0 0 ${page} ${page}] /Resources << /XObject << /Text 7 0 R >> >> /Contents 6 0 R /Annots [${widgetRef(i)}] >>`,
  ));
  stamps.forEach((s, i) => add(
    `<< /Type /Annot /Subtype /Widget /FT /Tx /T ${literal(s.field)} /Ff 1 /F 4 /P ${pageRef(i)} /Rect [${nums(rect)}] /Q 1 /DA ${da}`
    + ` /V (${NO_DATE}) /DV (${NO_DATE}) /MK << >> /AP << /N 8 0 R >> /AA << /C << /S /JavaScript /JS ${literal(s.script)} >> >> >>`,
  ));

  return { bytes: serialize(objects), fileName: `poc-receipt-stamp-${id}.pdf` };
}

/**
 * 静的なスタンプ（1ページ）。日付などの自動入力がないので、フォームとJavaScriptは持たない。
 * ページの寸法は印影の寸法と同じ。
 * @param {{outer: object, inner: object}|null} lines 罫線（mm、PDFと同じく下から上への座標）。なければ文字だけ
 */
async function buildStaticPdf(kind, id, { color, menuLang }, { widthMm, heightMm }, lines, mask) {
  const { prefix, file, [menuLang]: labels } = STATIC_STAMPS[kind];
  const pt = (mm) => (mm * 72) / 25.4;
  const pts = (a) => nums(a.map(pt));
  const page = pts([widthMm, heightMm]);
  const rgb = toRgb(color);
  const [w, h] = page.split(' ');

  const { objects, add, addStream } = objectList();
  // 1:Catalog 2:Info 3:Pages 4:ページ 5:印影 6:文字の画像
  add(`<< /Type /Catalog /Pages 3 0 R /Names << /Pages << /Names [${textString(`#${prefix}${id}=${labels.name}`)} 4 0 R] >> >> >>`);
  add(`<< /Title ${textString(labels.category)} >>`);
  add('<< /Type /Pages /Kids [4 0 R] /Count 1 >>');
  add(`<< /Type /Page /Parent 3 0 R /MediaBox [0 0 ${page}] /Resources << /XObject << /Text 6 0 R >> >> /Contents 5 0 R >>`);
  addStream('/Filter /FlateDecode', await deflate(encoder.encode([
    `${rgb} RG ${rgb} rg`,
    ...(lines ? [
      `${pts([lines.outer.width])} w ${pts(lines.outer.rect)} re S`,
      `${pts([lines.inner.width])} w`,
      ...lines.inner.lines.map(([x1, y1, x2, y2]) => `${pts([x1, y1])} m ${pts([x2, y2])} l S`),
    ] : []),
    `q ${w} 0 0 ${h} 0 0 cm /Text Do Q`,
  ].join('\n'))));
  addStream(maskDict(mask), await deflate(mask.bits));
  return { bytes: serialize(objects), fileName: `${file}-${id}.pdf` };
}

// 以下の mask は、文字だけを描いた1bit画像（buildStampPdf と同じ形式）

/** 回覧印（役職名付き） */
export function buildCirculationPdf(settings, mask) {
  const { items, heightMm, slotWidthMm, titleWidthMm, color, menuLang } = settings;
  const id = hashId(['circulation', items.map((i) => [i.title, i.slots]), heightMm, slotWidthMm, titleWidthMm, color, menuLang]);
  const layout = circulationLayout(settings);
  // 線は上下対称なので、上下の向きを変換しなくてよい
  return buildStaticPdf('circulation', id, settings, layout, circulationLines(layout), mask);
}

/** 回覧印（氏名欄付き） */
export function buildNameTablePdf(settings, mask) {
  const { names, cellWidthMm, nameHeightMm, slotHeightMm, color, menuLang } = settings;
  const id = hashId(['names', names, cellWidthMm, nameHeightMm, slotHeightMm, color, menuLang]);
  const layout = nameTableLayout(settings);
  const { outer, inner } = nameTableLines(layout);
  const up = (y) => layout.heightMm - y;
  const lines = inner.lines.map(([x1, y1, x2, y2]) => [x1, up(y1), x2, up(y2)]);
  return buildStaticPdf('names', id, settings, layout, { outer, inner: { ...inner, lines } }, mask);
}

/** テキスト印（自由記入）。枠線はない */
export function buildTextPdf(settings, mask) {
  const { text, widthMm, heightMm, align, color, menuLang } = settings;
  const id = hashId(['text', text, widthMm, heightMm, align, color, menuLang]);
  return buildStaticPdf('text', id, settings, settings, null, mask);
}
