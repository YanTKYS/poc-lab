// CSV・TSV を、文字コードをそろえた UTF-8 のバイト列にし、形が崩れていないかを1バイトずつ確かめる。元のファイルは変更しない。
const LABEL = { 'utf-8': 'UTF-8', shift_jis: 'Shift_JIS（CP932）', 'utf-16le': 'UTF-16' };
export const encodingLabel = (e) => LABEL[e];

/** 少しずつ読んで UTF-8 にする。読めない文字があれば例外 */
async function transcode(blob, encoding) {
  const decoder = new TextDecoder(encoding, { fatal: true });
  const encoder = new TextEncoder();
  const parts = [];
  let size = 0;
  const push = (text) => { const b = encoder.encode(text); parts.push(b); size += b.length; };
  const STEP = 8_000_000;
  for (let at = 0; at < blob.size; at += STEP) push(decoder.decode(await blob.slice(at, at + STEP).arrayBuffer(), { stream: true }));
  push(decoder.decode());
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** @returns {{bytes: Uint8Array, encoding: string}} */
export async function toUtf8(blob, encoding = 'auto') {
  const head = new Uint8Array(await blob.slice(0, 3).arrayBuffer());
  const list = encoding !== 'auto' ? [encoding] : head[0] === 0xff && head[1] === 0xfe ? ['utf-16le'] : ['utf-8', 'shift_jis'];
  for (const e of list) {
    try { return { bytes: await transcode(blob, e), encoding: e }; } catch (err) { if (!(err instanceof TypeError)) throw err; }
  }
  throw new Error(encoding === 'auto' ? '文字コードが分かりません（UTF-8・Shift_JIS・UTF-16 のどれでもありません）' : `${LABEL[encoding]} として読めない文字があります。文字コードの指定を見直してください`);
}

const QUOTE = 34;
const CR = 13;
const LF = 10;

/** 1行目にタブとカンマのどちらが多いかで、区切りを決める */
export function detectDelimiter(bytes) {
  let comma = 0;
  let tab = 0;
  let quoted = false;
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i];
    if (c === QUOTE) quoted = !quoted;
    else if (quoted) continue;
    else if (c === 44) comma += 1;
    else if (c === 9) tab += 1;
    else if (c === LF || c === CR) break;
  }
  return tab > comma ? '\t' : ',';
}

/**
 * 全行の列数と引用符を確かめる。1行でもずれていれば、行番号を示して止める（黙って直さない）。
 * @returns {{rows: number, columns: number, end: number}} rows は見出しを含む。end は末尾の空行を除いた長さ
 */
export function inspect(bytes, delimiter) {
  const d = delimiter.charCodeAt(0);
  const n = bytes.length;
  let i = 0;
  let rows = 0;
  let columns = 0;
  let end = 0;
  let blank = 0;
  while (i < n) {
    if (bytes[i] === LF || bytes[i] === CR) { // 空行
      if (!blank) blank = rows + 1;
      i += bytes[i] === CR && bytes[i + 1] === LF ? 2 : 1;
      continue;
    }
    if (blank) throw new Error(`${blank}行目が空行です。途中の空行を取り除いてください`);
    let fields = 1;
    rows += 1;
    for (;;) {
      if (bytes[i] === QUOTE) {
        for (i += 1; ; i += 1) {
          if (i >= n) throw new Error(`${rows}行目から始まる引用符（"）が閉じていません`);
          if (bytes[i] === QUOTE) { if (bytes[i + 1] === QUOTE) i += 1; else break; }
        }
        i += 1;
        if (i < n && bytes[i] !== d && bytes[i] !== LF && bytes[i] !== CR) throw new Error(`${rows}行目の引用符（"）の後に、余分な文字があります`);
      } else {
        while (i < n && bytes[i] !== d && bytes[i] !== LF && bytes[i] !== CR) {
          if (bytes[i] === QUOTE) throw new Error(`${rows}行目に、引用符（"）が値の途中にあります`);
          if (bytes[i] === 0) throw new Error('文字のファイルではないようです（NUL文字があります）');
          i += 1;
        }
      }
      if (i < n && bytes[i] === d) { fields += 1; i += 1; continue; }
      break;
    }
    if (!columns) columns = fields;
    else if (fields !== columns) throw new Error(`${rows}行目の列数が${fields}で、1行目の${columns}と違います。区切り文字と元のデータを確かめてください`);
    if (i < n) i += bytes[i] === CR && bytes[i + 1] === LF ? 2 : 1;
    end = i;
  }
  if (!rows) throw new Error('データがありません');
  return { rows, columns, end };
}

/** inspect を通ったものだけを、文字列の表にする */
export function parse(text, delimiter, limit = Infinity) {
  const rows = [];
  let row = [];
  let i = 0;
  while (i < text.length && rows.length < limit) {
    let v;
    if (text[i] === '"') {
      let from = i + 1;
      v = '';
      for (;;) {
        const q = text.indexOf('"', from);
        if (q < 0) { v += text.slice(from); i = text.length; break; }
        v += text.slice(from, q);
        if (text[q + 1] !== '"') { i = q + 1; break; }
        v += '"';
        from = q + 2;
      }
    } else {
      let j = i;
      for (; j < text.length; j += 1) { const c = text[j]; if (c === delimiter || c === '\n' || c === '\r') break; }
      v = text.slice(i, j);
      i = j;
    }
    row.push(v);
    if (text[i] === delimiter) { i += 1; if (i === text.length) { row.push(''); rows.push(row); row = []; } continue; }
    if (text[i] === '\r') i += 1;
    if (text[i] === '\n') i += 1;
    rows.push(row);
    row = [];
  }
  return rows;
}

/** 表計算ソフトで開いたときの自動変換は防げない。値そのものは変えない */
export const csvCell = (v) => (/[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
export const toCsv = (rows) => rows.map((r) => `${r.map(csvCell).join(',')}\n`).join('');
