// 1ファイルの検査結果。見つけた文字そのものは持たず、項目・場所・数だけを持つ。
import { KINDS } from './items.js';
import { Stop } from './limits.js';

const MAX = 300; // 1項目で場所を示す数
export class Report {
  findings = [];
  /** 検査できなかった部分 {items, where, reason} */
  gaps = [];
  #count = {};

  constructor(kind) { this.kind = kind; }

  /** @param where 場所  @param note 数などの補足（中身は書かない） */
  add(item, where, note = '') {
    if (!KINDS[this.kind].items.includes(item)) throw new Error(`項目がありません: ${item}`);
    const n = this.#count[item] = (this.#count[item] ?? 0) + 1;
    if (n <= MAX) this.findings.push({ item, where, note });
    else if (n === MAX + 1) this.findings.push({ item, where: `ほかにもあります（${MAX}か所まで表示）`, note: '' });
  }

  /** 検査の一部が失敗しても、残りを続ける。失敗した項目は「該当なし」にしない */
  part(items, where, run) {
    try { return run(); } catch (e) { this.gap(items, where, e); return undefined; }
  }

  async partAsync(items, where, run) {
    try { await run(); } catch (e) { this.gap(items, where, e); }
  }

  gap(items, where, e) {
    const reason = e instanceof Stop ? e.message : `解析に失敗しました${e instanceof RangeError ? '（大きすぎる可能性）' : ''}`;
    this.gaps.push({ items: items ?? KINDS[this.kind].items, where, reason });
  }

  result() { return { kind: this.kind, findings: this.findings, gaps: this.gaps }; }
}
