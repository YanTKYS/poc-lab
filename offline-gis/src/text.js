// 文字コードの見分け。UTF-8 か Shift_JIS（CP932）として、誤りなく読めたものだけを採用する。
export const UTF8 = 'utf-8';
export const SJIS = 'shift_jis';
export const NAMES = { [UTF8]: 'UTF-8', [SJIS]: 'Shift_JIS（CP932）' };

export function decode(bytes) {
  for (const encoding of [UTF8, SJIS]) {
    try { return { text: new TextDecoder(encoding, { fatal: true }).decode(bytes), encoding }; } catch { /* 次の候補を試す */ }
  }
  throw new Error('文字コードを読み取れません。UTF-8 か Shift_JIS（CP932）で保存し直してください。');
}
