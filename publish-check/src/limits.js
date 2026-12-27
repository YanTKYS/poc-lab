// 端末を固めないための上限。超えたら、その部分を「検査できず」にして止める。
export const LIMITS = {
  fileBytes: 200e6, // 1ファイル
  expandedBytes: 600e6, // Office形式の、展開後の合計（申告値ではなく、実際に出た量で数える）
  entries: 20_000, // Office形式の部品の数
  imageBytes: 60e6, // Office形式に入っている画像1つ
  pdfPages: 500,
  pdfPixels: 40e6, // PDFの画像1つ
  pageOps: 3_000_000, // PDFの1ページの描画の照合回数
  seconds: 90, // 1ファイル
};

/** 検査できなかった理由を、利用者に見せる言葉で持つ */
export class Stop extends Error {
  /** @param kind broken（壊れている）, encrypted, unsupported, limit（上限） */
  constructor(kind, message) { super(message); this.kind = kind; }
}
