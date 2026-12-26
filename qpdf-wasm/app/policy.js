// B方式の設定と、できたPDFの判定。画面にも qpdf の実行にも依存しない。
// 条件：AES 128bit（V=4／R=4／AESV2）、閲覧用パスワードなし、コピー・変更は禁止、読み上げ・印刷は許可。

/** 権限制御用パスワード。R=4 は半角文字・32バイトまでが前提のため、半角の図形文字に限る。 */
export const PASSWORD = /^[!-~]{4,32}$/;

/** 名前付きの引数を使う。位置で渡す書き方は、- や @ で始まるパスワードを別の意味に解釈する。 */
export const encryptArgs = (ownerPassword) => [
  '--encrypt', '--user-password=', `--owner-password=${ownerPassword}`, '--bits=128',
  '--use-aes=y', '--accessibility=y', '--extract=n', '--modify=none', '--print=full', '--',
  '/work/in.pdf', '/work/out.pdf',
];
export const REPORT_ARGS = ['--json=2', '--json-key=encrypt', '/work/out.pdf'];

/** メッセージから仮想ファイルの場所を除き、万一パスワードが含まれていても伏せる */
export const cleanMessage = (text, secret = '') => (secret ? String(text).replaceAll(secret, '●●●●') : String(text)).replace(/^qpdf: /, '').replaceAll('/work/in.pdf', '元のPDF').replaceAll('/work/out.pdf', '作成したPDF');

/** qpdf の JSON を読む。形が想定と違えば例外にする（確認できないものを「確認済み」にしない）。 */
export function parseReport(stdout) {
  let json;
  try { json = JSON.parse(stdout.join('\n')); } catch { throw new Error('暗号化設定の読み出し結果を解釈できません'); }
  const e = json?.encrypt;
  if (json?.version !== 2 || !e?.parameters || !e.capabilities) throw new Error('暗号化設定の読み出し結果が、想定した形ではありません');
  return e;
}

const yes = (v) => v === true;
const no = (v) => v === false;
/** 暗号化の設定を1項目ずつ判定する。値が無い・型が違うときは不合格にする。 */
export function judgeReport(e) {
  const { parameters: p, capabilities: c } = e;
  const aes = e.encrypted === true && p.V === 4 && p.R === 4 && p.bits === 128 && ['method', 'streammethod', 'stringmethod', 'filemethod'].every((k) => p[k] === 'AESv2');
  // パスワードを渡さずに読んでいるので、閲覧用と一致し、権限制御用とは一致しないはず
  const open = yes(e.userpasswordmatched) && no(e.ownerpasswordmatched);
  const modify = ['modify', 'modifyannotations', 'modifyassembly', 'modifyforms', 'modifyother'].every((k) => no(c[k]));
  return [
    { key: 'aes', label: '暗号化方式', want: 'AES 128bit（V=4／R=4／AESV2）', ok: aes },
    { key: 'open', label: '閲覧用パスワード', want: 'なし（空のパスワードで開ける）', ok: open },
    { key: 'extract', label: 'コピー・抽出', want: '禁止', ok: no(c.extract) },
    { key: 'accessibility', label: 'アクセシビリティ用アクセス', want: '許可', ok: yes(c.accessibility) },
    { key: 'modify', label: '文書の変更', want: '禁止', ok: modify },
    { key: 'print', label: '印刷', want: '許可（高解像度）', ok: yes(c.printlow) && yes(c.printhigh) },
  ];
}
// PDF.js の PermissionFlag（PDF仕様の権限ビット）
const FLAG = { print: 0x04, modify: 0x08, copy: 0x10, annotate: 0x20, forms: 0x100, accessibility: 0x200, assemble: 0x400, printHigh: 0x800 };
/** 別の実装（PDF.js）で開いたときの権限でも確かめる */
export function judgePermissions(list) {
  const has = (k) => Array.isArray(list) && list.includes(FLAG[k]);
  return Array.isArray(list) && has('print') && has('printHigh') && has('accessibility') && !['copy', 'modify', 'annotate', 'forms', 'assemble'].some(has);
}
/** 元のPDFと、ページごとの文字列・寸法・回転を比べる */
export function comparePages(a, b) {
  const same = (k) => a.length === b.length && a.every((x, i) => JSON.stringify(x[k]) === JSON.stringify(b[i][k]));
  return { count: a.length === b.length, size: same('size'), text: same('text') };
}
