// 出力したPDFを、作成とは別のライブラリ（PDF.js）で読み直し、CSVの値と突き合わせる。

const squash = (s) => s.replace(/\s/g, '');
export async function pageText(doc, n) {
  const page = await doc.getPage(n);
  const { items } = await page.getTextContent({ disableNormalization: true });
  page.cleanup();
  return squash(items.map((i) => i.str).join(''));
}

// 1件分を照合する。各ページは「元の様式の文字」の後に「差し込んだ文字（枠の順）」が並ぶ。過不足や順番の違いがあれば不一致
export async function matchRecord(doc, first, baseTexts, schemas, input) {
  const bad = [];
  for (let p = 0; p < baseTexts.length; p++) {
    const got = await pageText(doc, first + p);
    const want = baseTexts[p] + schemas[p].map((f) => squash(input[f.name])).join('');
    if (got !== want) bad.push(p + 1);
  }
  return bad;
}
