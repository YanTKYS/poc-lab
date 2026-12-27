// JPEG・PNG：入れ物の構造は自前でたどり、Exif・XMP・IPTC の中身は exifr で読む。値（座標や名前）は結果に入れない。
import * as exifr from '../vendor/exifr.js';
import { Unzlib } from '../vendor/fflate.js';
import { Report } from './report.js';
import { Stop } from './limits.js';

const ascii = (b, from, to) => String.fromCharCode(...b.subarray(from, to));
const cut = () => new Stop('broken', '画像が途中で切れているか、壊れています');

/** JPEGの区画をたどる。{metas:[{kind, data}], end} end は画像の終わりの位置 */
function walkJpeg(b) {
  const metas = [];
  let at = 2;
  for (;;) {
    if (at + 2 > b.length || b[at] !== 0xff) throw cut();
    while (b[at + 1] === 0xff) at += 1;
    const type = b[at + 1];
    if (type === 0xd9) return { metas, end: at + 2 };
    if (at + 4 > b.length) throw cut();
    const len = (b[at + 2] << 8) | b[at + 3];
    const data = b.subarray(at + 4, at + 2 + len);
    if (len < 2 || at + 2 + len > b.length) throw cut();
    const head = ascii(data, 0, Math.min(40, data.length));
    if (type === 0xe1 && head.startsWith('Exif\0')) metas.push({ kind: 'exif', data: data.subarray(6) });
    else if (type === 0xe1 && /^http:\/\/ns\.adobe\.com\/x(ap|mp)\//.test(head)) metas.push({ kind: 'xmp', data });
    else if (type === 0xed && head.startsWith('Photoshop 3.0')) metas.push({ kind: 'iptc' });
    else if (type === 0xe2 && head.startsWith('MPF\0')) metas.push({ kind: 'mpf' });
    else if (type === 0xfe && head.replace(/[\0\s]/g, '')) metas.push({ kind: 'comment' });
    at += 2 + len;
    if (type !== 0xda) continue;
    // 画像データ：FFの次が 00・再開記号 以外の所が、次の区画
    while (at + 1 < b.length && !(b[at] === 0xff && b[at + 1] !== 0 && b[at + 1] !== 0xff && !(b[at + 1] >= 0xd0 && b[at + 1] <= 0xd7))) at += 1;
    if (at + 1 >= b.length) throw cut();
  }
}

/** 圧縮された文字情報を展開する（5MBまで） */
function inflate(data) {
  const parts = [];
  let n = 0;
  const z = new Unzlib((c) => { if ((n += c.length) > 5e6) throw new Stop('limit', '画像の文字情報が大きすぎます'); for (const x of c) parts.push(x); });
  try { for (let i = 0; i < data.length; i += 4096) z.push(data.subarray(i, i + 4096), i + 4096 >= data.length); } catch (e) { throw e instanceof Stop ? e : new Stop('broken', '画像の文字情報が壊れています'); }
  return Uint8Array.from(parts);
}
/** ImageMagick が Exif を16進の文字で入れたもの */
function rawProfile(b) {
  const hex = new TextDecoder().decode(b).replace(/^\s*\S+\s+\d+/, '').replace(/\s/g, '');
  const out = Uint8Array.from(hex.match(/../g) ?? [], (x) => parseInt(x, 16));
  return ascii(out, 0, 4) === 'Exif' ? out.subarray(6) : out;
}

function walkPng(b) {
  const metas = [];
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let at = 8;
  for (;;) {
    if (at + 12 > b.length) throw cut();
    const len = v.getUint32(at);
    const type = ascii(b, at + 4, at + 8);
    if (at + 12 + len > b.length) throw cut();
    const data = b.subarray(at + 8, at + 8 + len);
    if (type === 'IEND') return { metas, end: at + 12 };
    if (type === 'eXIf') metas.push({ kind: 'exif', data });
    else if (/^(tEXt|zTXt|iTXt)$/.test(type)) {
      const key = ascii(data, 0, Math.min(80, data.length)).split('\0')[0];
      if (key === 'XML:com.adobe.xmp') metas.push({ kind: 'xmp', data: data[key.length + 1] === 1 ? inflate(data.subarray(data.indexOf(0, data.indexOf(0, key.length + 3) + 1) + 1)) : data });
      else if (/^Raw profile type (exif|app1)$/i.test(key)) metas.push({ kind: 'exif', data: rawProfile(type === 'zTXt' ? inflate(data.subarray(key.length + 2)) : data.subarray(key.length + 1)) });
      else if (/^Raw profile type (xmp|iptc)$/i.test(key)) metas.push({ kind: 'comment' });
      else if (key === 'Author') metas.push({ kind: 'author' });
      else if (!/^(Software|Creation Time|date:|png:|dpi)/i.test(key)) metas.push({ kind: 'comment' });
      else if (/^Creation Time/i.test(key)) metas.push({ kind: 'date' });
    }
    at += 12 + len;
  }
}

const PERSON = ['Artist', 'OwnerName', 'CameraOwnerName', 'BodySerialNumber', 'SerialNumber', 'LensSerialNumber', 'XPAuthor', 'HostComputer', 'Copyright'];
const TEXT = ['ImageDescription', 'UserComment', 'userComment', 'XPTitle', 'XPComment', 'XPKeywords', 'XPSubject'];
const SHOT = ['DateTimeOriginal', 'CreateDate', 'ModifyDate', 'Make', 'Model', 'LensModel'];
const filled = (o, keys) => keys.some((k) => {
  const x = o?.[k];
  if (x === undefined || x === null) return false;
  if (typeof x === 'number') return true;
  // 先頭8バイトは文字コードの印のことがある（UserComment）
  return x instanceof Uint8Array || Array.isArray(x) ? [...x].slice(k.toLowerCase() === 'usercomment' ? 8 : 0).some((n) => n && n !== 32) : !/^(ASCII|UNICODE|JIS)?[\s\0]*$/.test(String(x));
});
const EXIF = { tiff: true, ifd0: true, exif: true, gps: true, ifd1: true, interop: false, xmp: false, icc: false, iptc: false, jfif: false, ihdr: false, userComment: true, makerNote: false, translateValues: false, reviveValues: false, mergeOutput: false, silentErrors: false, chunked: false };

async function readExif(tiff) {
  if (!/^(II\*\0|MM\0\*)/.test(ascii(tiff, 0, 4))) throw new Stop('broken', '撮影情報（Exif）が壊れています');
  let out;
  try { out = await exifr.parse(tiff.slice().buffer, EXIF); } catch { out = undefined; }
  if (!out || out.errors?.length) throw new Stop('broken', '撮影情報（Exif）を読めません');
  return out;
}

/** @returns {Promise<Report>} */
export async function inspectImage(b) {
  const png = b[0] === 0x89;
  const report = new Report(png ? 'png' : 'jpeg');
  const all = 'ファイル全体';
  let walked;
  try { walked = png ? walkPng(b) : walkJpeg(b); } catch (e) { report.gap(null, all, e); return report; }
  const { metas, end } = walked;
  for (const m of metas) {
    if (m.kind === 'exif') {
      try {
        const x = await readExif(m.data);
        // 緯度・経度のほか、撮影地の名前・方角・測位の日時も場所の手がかりになる
        if (filled(x.gps, ['GPSLatitude', 'GPSLongitude', 'GPSDestLatitude', 'GPSAreaInformation'])) report.add('gps', '撮影情報（Exif）', '緯度・経度');
        else if (filled(x.gps, ['GPSDateStamp', 'GPSImgDirection', 'GPSAltitude'])) report.add('gps', '撮影情報（Exif）', '高度・方角・測位の日時（緯度・経度はなし）');
        if (['ifd0', 'exif'].some((k) => filled(x[k], PERSON))) report.add('person', '撮影情報（Exif）');
        if (['ifd0', 'exif'].some((k) => filled(x[k], TEXT))) report.add('image-text', '撮影情報（Exif）');
        if (['ifd0', 'exif'].some((k) => filled(x[k], SHOT))) report.add('shot', '撮影情報（Exif）');
        if (x.ifd1?.ThumbnailLength > 0) report.add('thumbnail', '撮影情報（Exif）');
      } catch (e) { report.gap(['gps', 'person', 'image-text', 'shot', 'thumbnail'], '撮影情報（Exif）', e); }
    } else if (m.kind === 'xmp') {
      const s = new TextDecoder().decode(m.data);
      const where = '編集ソフトの情報（XMP）';
      if (/exif:GPS(Latitude|Longitude)|photoshop:City|Iptc4xmpCore:Location|LocationCreated|LocationShown/.test(s)) report.add('gps', where, '位置または地名');
      if (/(aux:SerialNumber|aux:OwnerName|exifEX:(BodySerialNumber|CameraOwnerName)|photoshop:AuthorsPosition)|<dc:creator>[\s\S]*?<rdf:li[^>]*>[^<]/.test(s)) report.add('person', where);
      if (/<dc:(description|title)>[\s\S]*?<rdf:li[^>]*>[^<]|xmpMM:History|photoshop:DocumentAncestors/.test(s)) report.add('image-text', where);
      if (/xmp:(Create|Modify)Date|photoshop:DateCreated/.test(s)) report.add('shot', where);
      if (/<xmpGImg:image|xmpGImg:image=/.test(s)) report.add('thumbnail', where);
    } else if (m.kind === 'iptc') {
      try {
        const x = (await exifr.parse(b.slice().buffer, { ...EXIF, tiff: false, ifd0: false, exif: false, gps: false, ifd1: false, iptc: true, translateKeys: true }))?.iptc;
        const where = '報道用の情報（IPTC）';
        if (filled(x, ['City', 'Sublocation', 'State', 'Country'])) report.add('gps', where, '地名');
        if (filled(x, ['Byline', 'Credit', 'Contact', 'Writer', 'CopyrightNotice'])) report.add('person', where);
        if (filled(x, ['Caption', 'Headline', 'ObjectName', 'Keywords', 'SpecialInstructions'])) report.add('image-text', where);
      } catch { report.gap(['gps', 'person', 'image-text'], '報道用の情報（IPTC）', new Stop('broken', '読めません')); }
    } else if (m.kind === 'comment') report.add('image-text', '画像のコメント');
    else if (m.kind === 'author') report.add('person', '画像のコメント');
    else if (m.kind === 'date') report.add('shot', '画像のコメント');
  }
  const tail = b.subarray(end);
  if (tail.some((x) => x !== 0 && x !== 0xff && x !== 10 && x !== 13)) report.add('tail', all, `約${Math.max(1, Math.round(tail.length / 1024)).toLocaleString()}KB${metas.some((m) => m.kind === 'mpf') ? '（HDR写真などで普通に付く、2枚目の画像の可能性があります）' : ''}`);
  return report;
}
