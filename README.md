# PoC Lab

技術検証（PoC）をまとめるリポジトリです。GitHub Pages で静的サイトとして公開しています。

公開先: <https://yantkys.github.io/poc-lab/>

| PoC | フォルダ | 概要 | 検証状況 |
| --- | --- | --- | --- |
| Pele と Mermaid.js の比較 | [`pele/`](pele/README.md) | 同じ Mermaid 記法を Pele と Mermaid.js で描画し、見た目・描画時間・互換性を比較する | 1.13.0再検証・再評価候補 |
| Flovia X検索接続 | [`flovia/`](flovia/README.md) | 状態応答・契約不一致の安全停止を記録。X投稿検索は未実施 | 検証終了・X提供終了につき採用見送り |
| BeatAPI 無料テキストモデル比較 | [`beatapi/`](beatapi/README.md) | 許可済みの無料 3 モデルを手動 Actions で 1 つずつ要約・分類評価 | 3モデル初回実測済み・DeepSeekのみ簡易判定合格 |
| 庁内照会・回答集約 | [`inquiry-workflow/`](inquiry-workflow/README.md) | ① 架空の原票Excelで、様式を保ったまま指定セルだけへ書き戻せるかを検証（[記録](inquiry-workflow/EXCEL.md)）② 割当て→回答→差戻し→集約→確認用Excel（ドラフト）出力を操作できるWeb試作（デモ専用） | ①条件付き採用（Excel実機は未確認）／②試作・評価待ち |
| PDFスタンプ作成（Acrobat Reader用） | [`pdf-stamp/`](pdf-stamp/README.md) | 無償版 Acrobat Reader で使う収受印（当日／日付指定）、回覧印（役職名付き／氏名欄付き）、テキスト印のスタンプPDFを、ブラウザだけで生成する | 4種類とも利用者が Reader 実機で成功と報告（[#56](https://github.com/YanTKYS/poc-lab/issues/56)・[#58](https://github.com/YanTKYS/poc-lab/issues/58)。項目ごとの結果は記録なし）／4種類とも benri へ移植済み（移植した版の実機確認は、ここには記録していない） |
| 家族・支援関係図（ジェノグラム・エコマップ） | [`family-support-diagram/`](family-support-diagram/README.md) | 家族と支援機関の関係の入力から、ジェノグラム・エコマップを自動配置し、編集・保存・印刷・画像・PowerPoint出力までブラウザだけで行う | 条件付きで実用化可能（自動テスト合格）／PowerPoint・Windows・閉域IISの実機と現場での評価は未確認 |
| 執務室レイアウト作成 | [`office-layout/`](office-layout/README.md) | Excelの座席表・配置図（セル・図形・混在）を部品として読み込み、動かして元のブックへ書き戻せるかを検証する | 条件付きで実用化可能（Excel実機・実際の配置図は未確認） |
| 事故状況見取図 | [`accident-diagram/`](accident-diagram/README.md) | 公用車事故などの報告に添える見取図を、道路・車両・矢印の部品で作り、PNG・SVG・印刷用に出力する | 条件付きで実用化可能（Windows・IIS・Office実機と職員による評価は未確認） |
| 相続関係説明図 | [`inheritance-diagram/`](inheritance-diagram/README.md) | 人物と親族関係の登録から関係図を自動で作り、手で直して、印刷・PDF・PNG・SVG・編集可能なPPTXに出す（相続人の判定はしない） | 条件付き（自動テストと Linux の Chromium で確認。Windows・PowerPoint・閉域IIS は未確認、法務局の様式の原本も未照合） |
| 現場見取図・写真台帳 | [`field-photo-report/`](field-photo-report/README.md) | 図面に撮影位置と方向を記入し、写真台帳と一緒に、編集できるWord・Excelや、PDF・画像へ出力できるかを検証する | 条件付きで実用化可能（Word／Excel実機・実際の様式は未確認） |
| クロノロジー・対応経過図 | [`chronology/`](chronology/README.md) | Excel・CSVの災害対応記録を取り込み、時系列一覧・部署別の対応経過図・事案別に切り替えて整理し、Excel・Word・PowerPoint・印刷へ出力できるかを検証する | 条件付きで実用化可能（自動テスト合格）／Office・Windows・閉域IISの実機と実際の様式は未確認 |
| qpdf 更新検証（公示送達用PDFのB方式） | [`qpdf-wasm/`](qpdf-wasm/README.md) | qpdf 12.4.4 を公式ソースからWASMにし、コピー禁止・読み上げ許可のPDFが、現行の11.0.0と同じ設定で作れるかを検証する | 条件付きで採用可（自動テスト合格）／Acrobat Reader・Windows・閉域IISの実機と読み上げは未確認 |
| 日本語OCR 検証（スキャンPDF・画像） | [`offline-ocr/`](offline-ocr/README.md) | スキャンPDF・画像の日本語を、外部通信なしでブラウザの中だけで読み取れるかを、PP-OCRv6・Tesseract.js・NDLOCR-Lite で比較し、用途別に採否を提案する | 横書きの印刷文書・表は条件付きで採用候補（PP-OCRv6）、縦書きは Tesseract が条件付き候補（業務への組み込みには脆弱性の修正版が必要。いずれも架空文書で測定・人の確認が前提）／実際のスキャン文書・手書き・Windows・閉域IISは未確認 |
| 公開前ファイル点検 | [`publish-check/`](publish-check/README.md) | HP掲載や情報公開の前に、Excel・Word・PowerPoint・PDF・画像に残った、見た目では分かりにくい情報（非表示のシート、変更履歴、黒塗りの下の文字、位置情報など）の候補を示す。安全性は保証しない | 条件付きで採用候補（PDFの黒塗りは補助としてだけ。架空ファイルで測定）／Windows・閉域IIS・Office実機と現場での評価は未確認 |
| PDF様式への差し込み（CSVから一括作成） | [`pdf-mailmerge/`](pdf-mailmerge/README.md) | 既存のPDF様式の決めた位置に、CSVの各行を差し込み、まとめたPDFか1件ずつのPDF（ZIP）をブラウザだけで作れるかを、pdfme で検証する | 条件付きで採用候補（500件の作成と照合まで自動テスト・測定で確認）／Acrobat Reader・印刷・Windows・閉域IISの実機と実際の様式は未確認 |
| 大容量CSV・Excelの突合と集計（DuckDB-Wasm） | [`duckdb-csv/`](duckdb-csv/README.md) | 数万〜数十万行のCSV・Excelを、閉域のブラウザだけで突合・重複抽出・集計できるかを、DuckDB-Wasm と JavaScriptだけの方式で比べる | 両方式とも190万行まで正解と一致。30万行まではJavaScript方式が速く軽いため、DuckDB-Wasm は見送り、公開版はJavaScript方式だけ（100万行前後は条件付きで再検討）／Windows・Excel・閉域IISの実機は未確認 |
| 閉域GIS 検証（地図表示・区域の判定） | [`offline-gis/`](offline-gis/README.md) | MapLibre GL JS と PMTiles で、地図サーバーもQGISもなしに地図を表示し、手元の区域（GeoJSON・Shapefile）と地点（CSV）を重ねて、どの区域に入るかを判定できるかを検証する | 条件付きで採用候補（架空データの正解と一致・自動テスト合格）／Windows・閉域IISの実機、実際の背景地図と区域データは未確認 |
| 当番・シフトの割当案 | [`shift-assign/`](shift-assign/README.md) | 職員・必要人数・対応不可などの条件から、窓口当番や日直の割当案を HiGHS（WASM）でブラウザだけで計算し、手直し後も条件を検査する | 技術は成立（自動テスト合格）。間隔や経験者の条件が重なり余裕の少ない当番に限り、条件付きで採用候補／Windows・閉域IISの実機と職員の入力時間は未確認 |
| 画像の色の見え方とコントラスト確認 | [`color-contrast/`](color-contrast/README.md) | 画像を、色覚の違いによる見え方（計算による参考）とグレースケールで並べ、2点の色のコントラスト比を調べる。適合の判定はしない | 技術は成立（別の実装の値と一致・自動テスト合格）。採否は利用者が試してから判断／Windows・閉域IISの実機、実際の行政資料、色覚の異なる利用者本人による確認は未実施 |

## 方針

- 公開物は静的ファイル（HTML / CSS / JS）だけで構成する。実行時に外部の CDN や API には依存しない。
- 依存ライブラリは GitHub Actions のビルド時に npm から取得し、バージョンは固定する。
- 参照はすべて相対パスで書く。GitHub Pages のサブパス（`/poc-lab/`）や IIS の任意の仮想ディレクトリにそのまま配置できるようにする。
- 各 PoC は独立したフォルダに置き、PoC 間で共通基盤は作らない。
- 各 PoC の検証結果と採用判断は、そのフォルダの `README.md` に残し、上の一覧に検証状況を記載する。

## 構成

```
index.html              トップページ（PoC の分類・検索。一覧の正本もこの中にある）
pele/                   Pele 比較 PoC（README.md に検証結果）
beatapi/                BeatAPI 比較 CLI（Pages 非公開、外部依存なし）
inquiry-workflow/       庁内照会PoC（Web試作は Pages 公開、Excel入出力の検証コード・記録は非公開）
pdf-stamp/              PDFスタンプ作成PoC（依存ライブラリなし。README.md に構造・実機確認手順）
family-support-diagram/ 家族・支援関係図PoC（依存ライブラリなし。README.md に記号の根拠・制約・検証結果）
office-layout/          執務室レイアウトPoC（検証用の道具と fixtures は非公開）
accident-diagram/       事故状況見取図PoC（背景PDFの描画に PDF.js を同梱。README.md に参照様式・検証結果）
inheritance-diagram/    相続関係説明図PoC（依存ライブラリなし。README.md に仕様・検証結果）
field-photo-report/     現場見取図・写真台帳PoC（検証用の道具は非公開）
chronology/             クロノロジー・対応経過図PoC（検証用の道具は非公開）
qpdf-wasm/              qpdf 更新検証PoC（自前ビルドの qpdf を同梱。検証用の道具は非公開）
offline-ocr/            日本語OCR検証PoC（モデルはビルド時に取得。検証用の道具・試験データは非公開）
publish-check/          公開前ファイル点検PoC（検証用の道具・試験データは非公開）
pdf-mailmerge/          PDF様式への差し込みPoC（pdfme をビルド時にまとめる。検証用の道具・試験データは非公開）
duckdb-csv/             大容量CSV・Excelの突合PoC（公開版はJavaScript方式だけ。DuckDB-Wasm は DUCKDB=1 のビルドで比較用に同梱）
offline-gis/            閉域GIS検証PoC（架空の背景地図を同梱。検証用の道具・正解データは非公開）
shift-assign/           当番・シフトの割当案PoC（検証用の道具は非公開）
color-contrast/         画像の色の見え方とコントラスト確認PoC（依存ライブラリなし。検証用の道具・照合用の値は非公開）
scripts/build.mjs       dist/ へ静的ファイルを出力（ライブラリを vendor/ にコピー）
scripts/serve.mjs       dist/ を /poc-lab/ のサブパスで配信するローカル確認用サーバー
tests/                  Playwright による自動テスト
.github/workflows/      ビルド・テスト・GitHub Pages デプロイ
```

## 使い方

```sh
npm ci
npx playwright install chromium   # 初回のみ
npm run build                     # dist/ を出力
npm run serve                     # http://localhost:4173/poc-lab/
npm test
```

## 新しい PoC を追加する手順

次の1〜6を、同じPRでそろえます。

1. **フォルダと入口**：リポジトリ直下に新しいフォルダ（例: `foo/`）を作り、`index.html` を置く。参照は相対パスで書き、favicon（`<link rel="icon" …>`）を設定する。
2. **公開する範囲**：`scripts/build.mjs` に、公開するファイルだけを `dist/foo/` へコピーする処理を書く。検証用の道具・試験データ・記録は含めない。フォルダ全体を公開してよいときだけ `POCS` に加える。npm のライブラリは、同じスクリプトで `dist/foo/vendor/` に置く。
3. **トップの一覧**：`index.html` の、合う分類の `<ul class="items">` に `<li>` を1つ足す（書き方は、ほかの項目と同じ）。合う分類がなければ `<section>` を足す。件数・分類の選択肢・検索は、ここから自動で決まる。

   | 書く所 | 内容 |
   | --- | --- |
   | `<h3><a href="foo/">` | 名前。リンクは `フォルダ名/` |
   | 最初の `<p>` | 何をする道具か |
   | `.state` の `<strong>` | 検証状況（例：条件付きで採用候補、採用評価待ち、再評価候補、移植済み） |
   | `.state` の続き | そのPoCだけの制約と、未確認のこと。全体に共通する注意は、ページの上にまとめてある |
   | `data-words` | 名前と説明に出てこない、検索用の言葉 |

4. **検証の記録**：`foo/README.md` に、検証内容・結果・採用判断・未確認事項をまとめる。トップの検証状況は、この記録と利用者の報告だけを根拠にする。自動テストの成功を実用化の確認とせず、移植済みをすべての機能の確認とせず、分からないことは「未確認」と書く。
5. **この README**：上の一覧と「構成」に足す。検証状況は、トップと食い違わないようにする。
6. **テスト**：必要に応じて `tests/` に足す。`tests/index.spec.js` は、`dist/` に置かれたフォルダとトップの一覧を照合し、載せ忘れ・重複・リンク切れ・分類のない項目を見つける（一覧をテストに書き足す必要はない）。

検証状況が変わったとき（実機で確認した、移植した、見送ったなど）も、`foo/README.md`・トップ・この README をそろえて直します。

## デプロイ

`.github/workflows/pages.yml` の動作:

- pull request と main への push: ビルドと Playwright テストを実行する。
- main への push のときだけ: テストが通れば GitHub Pages にデプロイする。

初回だけ、リポジトリの Settings → Pages → Build and deployment → Source を「GitHub Actions」に設定する必要があります。

IIS に置く場合は、ワークフローの成果物（`github-pages` アーティファクト内の `artifact.tar` を展開したもの）か、ローカルで `npm run build` して作った `dist/` を、そのまま静的ファイルとして配置します。
