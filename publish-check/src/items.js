// 検査する項目。level: check＝公開前に必ず確認／note＝念のため確認。how: 利用者が自分で確かめる方法
const INSPECT = 'Office の［ファイル］→［情報］→［問題のチェック］→［ドキュメント検査］でも確認できます。';
export const ITEMS = {
  // Excel
  'hidden-sheet': { label: '非表示のシート', level: 'check', how: 'シート見出しを右クリック→［再表示］。「再表示」に出ないシート（VeryHidden）は、［ドキュメント検査］か、開発タブの Visual Basic でシートの Visible を変えて確認します。' },
  'filter-row': { label: 'フィルターで隠れた行', level: 'check', how: '［データ］→［クリア］でフィルターを解除して確認します。隠れた行は、受け取った人も表示できます。' },
  'hidden-row': { label: '非表示の行', level: 'check', how: '前後の行番号を選び、右クリック→［再表示］。グループ化で閉じた行は、左端の［＋］で開きます。' },
  'hidden-col': { label: '非表示の列', level: 'check', how: '前後の列番号を選び、右クリック→［再表示］。グループ化で閉じた列は、上端の［＋］で開きます。' },
  'invisible-cell': { label: '見えない書式のセル', level: 'check', how: 'セルを選んで数式バーを見ます。白い文字、または表示形式「;;;」のセルです。' },
  pivot: { label: 'ピボットテーブルの元データ', level: 'check', how: '集計表だけを残したつもりでも、元の明細が中に残っていることがあります。集計値のセルをダブルクリックすると明細が出ます。値だけを別のブックに貼り付ければ残りません。' },
  'data-model': { label: '外部データの接続・取り込んだデータ', level: 'check', how: '［データ］→［クエリと接続］で、接続先と取り込んだデータを確認します。' },
  'sheet-history': { label: '共有ブックの変更履歴', level: 'check', how: '共有ブックの変更履歴が残っています。共有を解除して保存し直すと消えます。' },
  // Word
  revision: { label: '変更履歴（削除・追加した文字）', level: 'check', how: '［校閲］→［変更履歴ウィンドウ］で一覧を見ます。「シンプルな変更履歴」や「初版」では、画面に出ないことがあります。' },
  'hidden-text': { label: '隠し文字', level: 'check', how: '［ホーム］→［編集記号の表示］（¶）を押すと、点線の下線付きで表示されます。' },
  // PowerPoint
  note: { label: '発表者ノート', level: 'check', how: '［表示］→［ノート］で、スライドごとに確認します。' },
  'hidden-slide': { label: '非表示のスライド', level: 'check', how: '左の一覧で、番号に斜線が付いたスライドを確認します。' },
  'off-slide': { label: 'スライドの外にある図形', level: 'check', how: '画面を縮小し、スライドの外側を確認します。' },
  // Office 共通
  comment: { label: 'コメント・メモ', level: 'check', how: '［校閲］→［コメントの表示］（Excel は［メモ］も）で確認します。' },
  link: { label: '庁内の場所や他のファイルへのリンク', level: 'check', how: 'Excel は［データ］→［ブックのリンク］、Word・PowerPoint はリンクを右クリックして確認します。サーバー名やフォルダー名のほか、Excel では、参照先のブックの値も残ることがあります。' },
  embedded: { label: '埋め込まれたファイル', level: 'check', how: '図やグラフをダブルクリックして開き、元のデータを確認します。グラフには、表示していない列やシートを含むブックが丸ごと入っていることがあります。中身は検査していません。' },
  crop: { label: 'トリミングした画像', level: 'check', how: '画像を選び、［図の形式］→［トリミング］で、隠れた部分を確認します。［図の圧縮］で「トリミング部分を削除」すると残りません。' },
  'hidden-shape': { label: '非表示の図形', level: 'check', how: '［ホーム］→［検索と選択］→［オブジェクトの選択と表示］で、目のマークが閉じたものを確認します。' },
  'doc-image': { label: '文書に入っている写真の位置情報など', level: 'check', how: '画像を右クリック→［図として保存］し、このツールか、エクスプローラーの［プロパティ］→［詳細］で確認します。' },
  property: { label: '作成者などのプロパティ', level: 'note', how: `［ファイル］→［情報］の右側で確認します。${INSPECT}` },
  extra: { label: 'マクロ・プリンター設定・カスタムXML', level: 'note', how: `プリンター名などが残ることがあります。${INSPECT}` },
  // PDF
  'pdf-covered': { label: '図形や画像の下に隠れた文字', level: 'check', how: 'その場所を選択してコピーし、メモ帳に貼り付けて確認します。文字が出れば、黒く塗っても読めてしまいます。' },
  'pdf-same-color': { label: '背景と同じ色の文字', level: 'check', how: 'ページをすべて選択してコピーし、メモ帳に貼り付けて、見えていない文字がないか確認します。' },
  'pdf-invisible': { label: '透明な文字', level: 'check', how: '文字認識（OCR）をしたスキャンPDFに付く文字です。画像を黒く塗っても、この文字は残ります。すべて選択してコピーし、メモ帳で確認します。' },
  'pdf-outside': { label: '表示範囲の外にある文字', level: 'check', how: '切り抜き（トリミング）で隠しただけの部分です。すべて選択してコピーし、メモ帳で確認します。' },
  'pdf-over-image': { label: '画像の上に重ねた黒い図形', level: 'check', how: '図形の下に、元の画像がそのまま残っている可能性があります。PDFの編集ソフトで図形を動かして確認します。' },
  'pdf-redact': { label: '適用していない墨消し', level: 'check', how: '墨消しの範囲を指定しただけで、適用（文字の削除）がされていません。墨消しをしたソフトで［適用］してください。' },
  'pdf-annot': { label: '注釈・コメント', level: 'check', how: 'Acrobat Reader の［コメント］の一覧で確認します。' },
  'pdf-attach': { label: '添付ファイル', level: 'check', how: 'Acrobat Reader の［添付ファイル］（クリップの印）で確認します。中身は検査していません。' },
  'pdf-layer': { label: '非表示のレイヤー', level: 'check', how: 'Acrobat Reader の［レイヤー］で、すべて表示にして確認します。' },
  'pdf-field': { label: '表示されない入力欄の値', level: 'check', how: 'フォームを作ったソフトで、非表示の入力欄を確認します。' },
  'pdf-old': { label: '以前の版が残っている可能性', level: 'check', how: '上書きの代わりに追記して保存されています。消したはずの内容を取り出せることがあります。元の文書からPDFを作り直すと残りません（電子署名や入力の保存でも付きます）。' },
  'pdf-property': { label: '作成者などのプロパティ', level: 'note', how: 'Acrobat Reader の［ファイル］→［プロパティ］で確認します。' },
  // 画像
  gps: { label: '撮影場所（位置情報）', level: 'check', how: 'エクスプローラーでファイルを右クリック→［プロパティ］→［詳細］の「GPS」で確認します。' },
  person: { label: '撮影者名・機器の番号', level: 'check', how: '［プロパティ］→［詳細］の「作成者」「カメラのシリアル番号」などで確認します。' },
  thumbnail: { label: '埋め込みの縮小画像', level: 'note', how: '加工やぼかしの前の画像が、縮小版で残っていることがあります。画像編集ソフトで開き、別の形式で保存し直すと残りません。' },
  'image-text': { label: '説明・コメント・編集の記録', level: 'note', how: '［プロパティ］→［詳細］で確認します。編集ソフトの記録は表示されないことがあります。' },
  tail: { label: '画像の終わりの後ろにあるデータ', level: 'check', how: '切り抜く前の画像や、動画などが残っていることがあります。画像編集ソフトで開き、別の形式で保存し直すと残りません。' },
  shot: { label: '撮影日時・機種', level: 'note', how: '［プロパティ］→［詳細］で確認します。' },
};

const OFFICE = ['comment', 'link', 'embedded', 'crop', 'hidden-shape', 'doc-image', 'property', 'extra'];
export const KINDS = {
  xlsx: { label: 'Excel', items: ['hidden-sheet', 'filter-row', 'hidden-row', 'hidden-col', 'invisible-cell', 'pivot', 'data-model', 'sheet-history', ...OFFICE] },
  docx: { label: 'Word', items: ['revision', 'hidden-text', ...OFFICE] },
  pptx: { label: 'PowerPoint', items: ['note', 'hidden-slide', 'off-slide', ...OFFICE] },
  pdf: { label: 'PDF', items: ['pdf-covered', 'pdf-same-color', 'pdf-invisible', 'pdf-outside', 'pdf-over-image', 'pdf-redact', 'pdf-annot', 'pdf-attach', 'pdf-layer', 'pdf-field', 'pdf-old', 'pdf-property'] },
  jpeg: { label: 'JPEG', items: ['gps', 'person', 'thumbnail', 'tail', 'image-text', 'shot'] },
  png: { label: 'PNG', items: ['gps', 'person', 'thumbnail', 'tail', 'image-text', 'shot'] },
};
