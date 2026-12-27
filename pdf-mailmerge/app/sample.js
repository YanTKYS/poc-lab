// 架空の見本（samples/form.pdf）に合わせた配置
const f = (name, x, y, width, height, more = {}) => ({ name, type: 'text', position: { x, y }, width, height, fontSize: 11, lineHeight: 1.2, ...more });
const mincho = { fontName: 'BIZ UD明朝' };
export const SAMPLE_PATTERN = '{整理番号}_{氏名}';
export const SAMPLE_SCHEMAS = [
  [
    f('郵便番号', 30, 16.5, 40, 7),
    f('住所', 25, 25, 90, 14, { verticalAlignment: 'top' }),
    f('氏名', 25, 41, 65, 9, { fontSize: 14 }),
    f('整理番号', 157, 16.5, 30, 7),
    f('対象年度', 67, 118.5, 116, 9, mincho),
    f('支給金額', 67, 128.5, 116, 9, mincho),
    f('振込予定日', 67, 138.5, 116, 9, mincho),
    f('備考', 67, 149, 116, 24, { ...mincho, verticalAlignment: 'top' }),
  ],
  [
    f('整理番号 [2]', 67, 60.5, 116, 9),
    f('住所 [2]', 67, 71, 116, 16),
    f('氏名 [2]', 67, 88.5, 116, 9),
  ],
];
