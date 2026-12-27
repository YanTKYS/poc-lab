// ファイルの中身から形式を見分け、形式ごとの検査に渡す
import { inspectDocx } from './docx.js';
import { inspectImage } from './image.js';
import { LIMITS, Stop } from './limits.js';
import { inspectPdf } from './pdf.js';
import { inspectPptx } from './pptx.js';
import { Report } from './report.js';
import { inspectXlsx } from './xlsx.js';
import { readRels, scanXml } from './xml.js';
import { Zip } from './zip.js';

const starts = (b, ...sig) => sig.every((v, i) => b[i] === v);
const find = (b, text, limit = 1e6) => { const n = Math.min(b.length, limit) - text.length; outer: for (let i = 0; i <= n; i++) { for (let j = 0; j < text.length; j++) if (b[i + j] !== text.charCodeAt(j)) continue outer; return i; } return -1; };
const no = (m) => new Stop('unsupported', m);

/** 古いOffice形式と、パスワード付きのOffice形式は、同じ入れ物（OLE2）を使う */
function ole(b) {
  // 目次の名前は UTF-16。ファイルのどこにあるかは決まっていない
  if (find(b, [...'EncryptedPackage'].join('\0'), b.length) >= 0) return new Stop('encrypted', '開くためのパスワードが付いています');
  return no('古い形式（.xls・.doc・.ppt など）には対応していません。新しい形式（.xlsx・.docx・.pptx）で保存し直してください');
}

function office(bytes) {
  const zip = new Zip(bytes);
  if (!zip.has('[Content_Types].xml')) throw no('対応していない形式です（ZIPやOpenDocumentなど）');
  const main = [...readRels(zip, '').values()].find((r) => r.type === 'officeDocument')?.target;
  if (!main || !zip.has(main)) throw new Stop('broken', '文書の本体が見つかりません');
  let type = '';
  const defaults = {};
  scanXml(zip, '[Content_Types].xml', { open(name, attrs) { const a = attrs(); if (name === 'Override' && a.PartName?.replace(/^\//, '').toLowerCase() === main.toLowerCase()) type = a.ContentType; else if (name === 'Default') defaults[a.Extension.toLowerCase()] = a.ContentType; } });
  type ||= defaults[main.replace(/^.*\./, '').toLowerCase()] ?? '';
  if (/binary/i.test(type)) throw no('バイナリ形式のブック（.xlsb）には対応していません。.xlsx で保存し直してください');
  const kind = /spreadsheetml|ms-excel/.test(type) ? 'xlsx' : /wordprocessingml|ms-word/.test(type) ? 'docx' : /presentationml|ms-powerpoint/.test(type) ? 'pptx' : null;
  if (!kind) throw no('対応していない形式です');
  return { zip, main, kind };
}

/** @returns {{kind, findings, gaps}} 読めないときは Stop を投げる */
export async function inspect(bytes, progress = () => {}) {
  if (!bytes.length) throw new Stop('broken', '中身が空のファイルです');
  if (bytes.length > LIMITS.fileBytes) throw new Stop('limit', `ファイルが大きすぎます（上限 ${LIMITS.fileBytes / 1e6}MB）`);
  if (starts(bytes, 0xff, 0xd8, 0xff) || starts(bytes, 0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10)) return (await inspectImage(bytes)).result();
  if (starts(bytes, 0xd0, 0xcf, 0x11, 0xe0)) throw ole(bytes);
  if (starts(bytes, 0x50, 0x4b)) {
    const { zip, main, kind } = office(bytes);
    const report = new Report(kind);
    await { xlsx: inspectXlsx, docx: inspectDocx, pptx: inspectPptx }[kind](zip, report, main);
    return report.result();
  }
  // PDFの印は、先頭から1,024バイトまでのどこかにあればよい
  if (find(bytes, '%PDF-', 1024) >= 0) {
    const report = new Report('pdf');
    await inspectPdf(bytes, report, progress);
    return report.result();
  }
  throw no('対応していない形式です（対応：.xlsx .docx .pptx .pdf .jpg .png）');
}
