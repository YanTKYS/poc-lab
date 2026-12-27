// CSV・TSV の読み込み。値はすべて文字列のまま扱い、数値や日付に変換しない（先頭のゼロを残すため）。

export const ENCODINGS = { 'utf-8': 'UTF-8', shift_jis: 'Shift_JIS（CP932）', 'utf-16le': 'UTF-16' };

// 文字コードを決めて文字列にする。1文字でも読めなければ、置き換えずに失敗にする
export function decode(bytes, encoding = '') {
  const at = (...b) => b.every((v, i) => bytes[i] === v);
  const read = (label) => { try { return new TextDecoder(label, { fatal: true }).decode(bytes); } catch { return null; } };
  const order = encoding ? [encoding] : at(0xef, 0xbb, 0xbf) ? ['utf-8'] : at(0xff, 0xfe) ? ['utf-16le'] : ['utf-8', 'shift_jis'];
  for (const label of order) {
    const text = read(label);
    if (text !== null && !text.includes('\0')) return { text, encoding: label };
  }
  throw new Error(encoding ? `${ENCODINGS[encoding]} として読めない文字があります。別の文字コードを選んでください。` : '文字コードを判定できません。UTF-8 か Shift_JIS で保存し直してください。');
}

const count = (line, ch) => line.split(ch).length - 1;

// 引用符・セル内改行・"" に対応する。行ごとに、ファイル上の行番号と、書式の誤りを残す
export function parse(text) {
  const first = text.slice(0, (text.search(/[\r\n]/) + 1 || text.length + 1) - 1);
  const sep = count(first, '\t') > count(first, ',') ? '\t' : ',';
  const rows = [];
  let cells = [], cell = '', quoted = false, closed = false, line = 1, start = 1, faults = new Set();
  const endCell = () => { cells.push(cell); cell = ''; closed = false; };
  const endRow = () => { endCell(); rows.push({ cells, line: start, faults: [...faults] }); cells = []; faults = new Set(); };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const newline = c === '\n' || c === '\r';
    const crlf = c === '\r' && text[i + 1] === '\n';
    if (newline) line++;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') { quoted = false; closed = true; }
      else if (newline) { cell += '\n'; if (crlf) i++; }
      else cell += c;
    } else if (c === sep) endCell();
    else if (newline) { endRow(); if (crlf) i++; start = line; }
    else if (c === '"' && cell === '' && !closed) quoted = true;
    else {
      if (closed || c === '"') faults.add('引用符（"）の使い方が正しくない');
      cell += c;
    }
  }
  if (quoted) throw new Error(`${start}行目から始まる行で、引用符（"）が閉じていません。以降の行を正しく区切れないため、読み込みを中止しました。`);
  if (cell !== '' || cells.length || closed) endRow();
  return { rows, sep };
}

// 1行目を列名として、2行目以降をレコードにする
export function toTable({ rows, sep }) {
  const blank = (r) => r.cells.every((c) => c === '');
  if (!rows.length || blank(rows[0])) throw new Error('1行目に列名がありません。');
  const [head, ...body] = rows;
  const columns = head.cells;
  if (head.faults.length) throw new Error('1行目（列名）の引用符が正しくありません。');
  const empty = columns.findIndex((c) => c.trim() === '');
  if (empty >= 0) throw new Error(`${empty + 1}列目の列名が空です。`);
  const twice = columns.filter((c, i) => columns.indexOf(c) !== i);
  if (twice.length) throw new Error(`同じ列名が2つ以上あります：${[...new Set(twice)].join('、')}`);
  const records = body.filter((r) => !blank(r)).map((r, i) => {
    const faults = [...r.faults];
    if (r.cells.length !== columns.length) faults.push(`列の数が違う（列名は${columns.length}列、この行は${r.cells.length}列）`);
    return { no: i + 1, line: r.line, faults, values: Object.fromEntries(columns.map((c, k) => [c, r.cells[k] ?? ''])) };
  });
  if (!records.length) throw new Error('データの行がありません。');
  return { columns, records, sep, blankLines: body.length - records.length };
}
