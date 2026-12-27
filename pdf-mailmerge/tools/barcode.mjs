// 任意の技術検証：pdfme の QR とカスタマバーコードを、架空の値で1枚のPDFにする（公開しない。画面にも入れていない）。
// 使い方: node pdf-mailmerge/tools/barcode.mjs 出力.pdf
import { writeFile } from 'node:fs/promises';
import { generate } from '@pdfme/generator';
import { barcodes } from '@pdfme/schemas';

const jp = (name, y, width, height) => ({ name, type: 'japanpost', position: { x: 20, y }, width, height, barColor: '#000000', backgroundColor: '', includetext: false });
const template = {
  basePdf: { width: 210, height: 297, padding: [0, 0, 0, 0] },
  schemas: [[
    { name: 'qr', type: 'qrcode', position: { x: 20, y: 20 }, width: 25, height: 25, barColor: '#000000', backgroundColor: '' },
    jp('ok', 60, 79.8, 3.6), jp('kana', 80, 79.8, 3.6), jp('short', 100, 79.8, 3.6),
  ]],
};
const inputs = [{ qr: '0000101/架空市', ok: '00000011-2-3', kana: '0000001１－２－３', short: '000000' }];
const pdf = await generate({ template, inputs, plugins: { qrcode: barcodes.qrcode, japanpost: barcodes.japanpost } });
await writeFile(process.argv[2], pdf);
console.log(`${pdf.length} bytes`);
