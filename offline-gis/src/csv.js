// CSV の読み書き。値は文字のまま持つ（先頭の0を落とさない）。

export function parseCsv(text) {
  const rows = [];
  let row = [], v = '', quoted = false, i = 0;
  const cell = () => { row.push(v); v = ''; };
  const line = () => { cell(); if (row.length > 1 || row[0] !== '') rows.push(row); row = []; };
  while (i < text.length) {
    const c = text[i++];
    if (quoted) {
      if (c !== '"') v += c;
      else if (text[i] === '"') { v += '"'; i++; } else quoted = false;
    } else if (c === '"' && v === '') quoted = true;
    else if (c === ',') cell();
    else if (c === '\n') line();
    else if (c !== '\r' || text[i] !== '\n') v += c;
  }
  if (quoted) throw new Error('CSVの引用符（"）が閉じていません。');
  if (v !== '' || row.length) line();
  if (rows.length < 2) throw new Error('CSVに、見出しの行とデータの行がありません。');
  return { headers: rows[0], rows: rows.slice(1) };
}

const quote = (v) => (/[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
/** Excel で開けるよう、BOM付きの UTF-8 にする */
export const writeCsv = (rows) => `\uFEFF${rows.map((r) => r.map((v) => quote(String(v ?? ''))).join(',')).join('\r\n')}\r\n`;

/** 数値として読む。全角の数字と前後の空白は受け付け、度分秒などは受け付けない */
export function number(v) {
  const s = v.normalize('NFKC').trim();
  return s === '' ? null : /^[-+]?(\d+\.?\d*|\.\d+)$/.test(s) ? +s : NaN;
}

/** 見出しから座標の列を推測する。選び直せるようにし、ここでは決めつけない */
export function guessColumns(headers) {
  const find = (re) => headers.findIndex((h) => re.test(h.normalize('NFKC').trim()));
  const lat = find(/緯度|^lat(itude)?$/i), lon = find(/経度|^(lon|lng|long|longitude)$/i);
  if (lat >= 0 && lon >= 0) return { north: lat, east: lon, plane: false };
  const x = find(/^X座標|^X$|^X[(_]/), y = find(/^Y座標|^Y$|^Y[(_]/);
  return x >= 0 && y >= 0 ? { north: x, east: y, plane: true } : { north: -1, east: -1, plane: false };
}
