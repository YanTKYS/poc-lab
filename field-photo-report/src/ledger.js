// 写真台帳の寸法と項目（mm）。Word・Excel・印刷で同じ値を使う。用紙はA4縦。
import { formatDate, findPin, findSheet } from './model.js';

/** photo/label/value は列の幅、block は写真1枚分の高さ、gap は次の写真との間 */
export const LEDGER = {
  2: { photo: 126, label: 14, value: 40, block: 121, gap: 2.5 },
  3: { photo: 112, label: 16, value: 48, block: 79, gap: 2.5 },
};
/**
 * Excel の列幅は「標準フォントの数字の幅」が単位で、端末やプリンターによって実寸が変わる。
 * 広がっても横にはみ出して改ページされず、狭まっても写真が隣の欄に重ならないよう、列も写真も小さめにする。
 */
export const LEDGER_XLSX = {
  2: { photo: 118, label: 12, value: 36, block: 121, gap: 2.5 },
  3: { photo: 105, label: 14, value: 47, block: 79, gap: 2.5 },
};
/** 写真を収める枠（余白を除いた大きさ） */
export const photoBox = (d, excel = false) => ({ w: excel ? d.photo * 0.9 : d.photo - 4, h: d.block - 4 });

/** 台帳1枚分の行。h は行の高さ（説明の行が残りを受け持つ） */
export function ledgerRows(project, f, d) {
  const withDiagram = project.output.target === 'both';
  const pin = f.pinId && findPin(project, f.pinId);
  const rows = [
    { key: 'no', label: '番号', text: f.no, h: 8 },
    { key: 'date', label: '撮影日', text: formatDate(f.date), date: f.date, h: 8 },
    { key: 'place', label: '場所', text: f.place, h: 13 },
    ...(withDiagram ? [{ key: 'sheet', label: '位置図', text: pin ? findSheet(project, pin.sheetId).name : '（位置図に記載なし）', h: 8 }] : []),
    { key: 'desc', label: '説明', text: f.desc, h: 0 },
    { key: 'note', label: '備考', text: f.note, h: 15 },
  ];
  rows.find((r) => r.key === 'desc').h = d.block - rows.reduce((a, r) => a + r.h, 0);
  return rows;
}

export function infoLines(info) {
  const sub = [info.site && `場所：${info.site}`, info.date && `作成日：${formatDate(info.date)}`, info.author && `作成：${info.author}`].filter(Boolean).join('　　');
  return [`件名：${info.title}`, sub];
}

export const diagramTitle = (project, sheet) => `撮影位置図${project.sheets.length > 1 || sheet.name !== '図面1' ? `（${sheet.name}）` : ''}`;
