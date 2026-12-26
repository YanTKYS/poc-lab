// 確認 → 暗号化 → 読み直し → 照合。すべて確認できたときだけ、PDFのバイト列を返す。
import { runQpdf } from './engine.js';
import { inspect } from './pdf.js';
import { cleanMessage, comparePages, encryptArgs, judgePermissions, judgeReport, parseReport, PASSWORD, REPORT_ARGS } from './policy.js';

/** @returns {{ ok, rows: [{label, value, ok}], notes, report, bytes, times }} bytes は ok のときだけ入る */
export async function secure(source, ownerPassword, onStep = () => {}) {
  if (!PASSWORD.test(ownerPassword)) throw new Error('権限制御用パスワードは、半角の英数字・記号で4文字以上32文字以内にしてください');
  const times = {};
  const step = async (name, fn) => { onStep(name); const t = performance.now(); try { return await fn(); } finally { times[name] = Math.round(performance.now() - t); } };

  const before = await step('元のPDFの確認', () => inspect(source));
  if (!before.chars) throw new Error('読み上げる文字がないPDFです。この方式では作れません');

  const made = await step('暗号化', () => runQpdf(encryptArgs(ownerPassword), { 'in.pdf': source }, 'out.pdf'));
  const messages = made.stderr.filter(Boolean).map((s) => cleanMessage(s, ownerPassword));
  if (made.exitCode !== 0 && made.exitCode !== 3) throw new Error(`PDFを作れませんでした（${messages.at(-1) ?? `終了コード ${made.exitCode}`}）`);
  if (!made.bytes?.length) throw new Error('作成したPDFを取り出せませんでした');

  // 自分で作ったばかりのPDFなので、読み出しで警告が出るだけでも確認できなかったとみなす
  const shown = await step('暗号化設定の読み出し', () => runQpdf(REPORT_ARGS, { 'out.pdf': made.bytes }));
  if (shown.exitCode !== 0) throw new Error('作成したPDFの暗号化設定を確認できませんでした');
  const report = parseReport(shown.stdout);
  const after = await step('作成したPDFの確認', () => inspect(made.bytes));

  const same = comparePages(before.pages, after.pages);
  const rows = [
    ...judgeReport(report).map((r) => ({ label: r.label, value: r.want, ok: r.ok })),
    { label: '別の方法（PDF.js）で見た権限', value: '上と一致', ok: judgePermissions(after.permissions) },
    { label: 'ページ数・寸法・向き', value: `元のPDFと一致（${after.pages.length}ページ）`, ok: same.count && same.size },
    { label: '文字', value: `元のPDFと一致（${after.chars.toLocaleString()}字）`, ok: same.text && after.chars > 0 },
  ];
  const ok = rows.every((r) => r.ok === true);
  const notes = [];
  if (before.permissions) notes.push('元のPDFには、すでに権限の制限が付いていました。元の制限は、この設定に置き換わります。作成者の許可があるか確認してください。');
  if (made.exitCode === 3) notes.push(`元のPDFに破損などがあり、qpdf が直しながら処理しました。全ページの見た目を確認してください。（${messages.slice(0, 3).join('／')}）`);
  return { ok, rows, notes, times, report: { ...report.parameters, key: undefined, capabilities: report.capabilities }, bytes: ok ? made.bytes : null };
}
