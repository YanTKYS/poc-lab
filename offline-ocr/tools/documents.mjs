// 試験用の架空の行政文書。画面に描く内容と、照合に使う正解テキストを、同じデータから作る。
// 市・氏名・番号・金額はすべて架空。番号は 0 が並ぶなど、実在しない形にしている。
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const p = (text, style = '') => ({ html: `<p style="${style}">${esc(text)}</p>`, text });
const table = (rows, widths, style = '') => ({ html: `<table style="${style}"><colgroup>${widths.map((w) => `<col style="width:${w}">`).join('')}</colgroup>${rows.map((r, i) => `<tr>${r.map((c) => (i === 0 && rows.head !== false ? `<th>${esc(c)}</th>` : `<td>${esc(c)}</td>`)).join('')}</tr>`).join('')}</table>`, text: rows.map((r) => r.join('\t')).join('\n') });
const right = 'text-align:right';
const center = 'text-align:center';

const labels = (rows) => Object.assign(rows, { head: false });

export const DOCUMENTS = {
  notice: {
    name: '横書きの通知文', font: 'IPAMincho', size: '11.5pt',
    parts: [
      p('架総第１２３４号', right), p('令和８年１０月１５日', right), p('各課（室・所）長　様'), p('総務部長　見本　太郎', right),
      p('令和８年度文書管理研修の実施について（通知）', `${center};font-size:13pt;margin:1.4em 0`),
      p('　このことについて、下記のとおり実施しますので、所属職員の受講について御配慮くださるようお願いします。'),
      p('　なお、受講を希望する職員がいる場合は、令和８年１１月６日（金）までに、別紙申込書により総務課文書係へ提出してください。業務の都合により受講できない場合は、後日、資料を配布します。'),
      p('記', `${center};margin:1em 0`),
      p('１　日時　　令和８年１１月２０日（金）午後１時３０分から午後４時４５分まで'), p('２　場所　　本庁舎５階　第２会議室'), p('３　対象　　採用後３年以内の職員及び受講を希望する職員'),
      p('４　内容　　(1) 文書の収受、起案、決裁及び保存の流れ'), p('　　　　　　(2) 個人情報を含む文書の取扱い'), p('　　　　　　(3) 保存期間が満了した文書の廃棄手続'),
      p('５　持ち物　筆記用具、職員証、文書管理規程（各自で印刷すること。）'),
      p('（担当：総務課文書係　内線０００１）', `${right};margin-top:2em`),
    ],
    keys: ['架総第1234号', '令和8年10月15日', '令和8年11月6日', '令和8年11月20日', '午後1時30分', '午後4時45分', '内線0001'],
  },
  form: {
    name: '申請書（定型帳票）', font: 'IPAGothic', size: '11pt',
    parts: [
      p('様式第３号（第７条関係）'), p('施設使用許可申請書', `${center};font-size:16pt;margin:0.8em 0`), p('令和８年９月３日', right), p('（宛先）架空市長'),
      table(labels([['申請者', '住所', '架空市見本町一丁目２番３号'], ['', '団体名', '架空市民合唱団'], ['', '代表者氏名', '検証　花子'], ['', '電話番号', '000-0000-1234']]), ['16%', '24%', '60%']),
      p('次のとおり施設を使用したいので、許可くださるよう申請します。', 'margin:1em 0'),
      table(labels([['使用施設', '中央公民館　大ホール'], ['使用日時', '令和８年１２月１３日（日）　９時００分～１７時００分'], ['使用目的', '定期演奏会（入場無料）'], ['使用人数', '２５０人'], ['使用設備', 'グランドピアノ、音響設備一式、譜面台４０台'], ['備考', '前日の午後に、リハーサルと機材の搬入を予定しています。']]), ['24%', '76%']),
      p('※　太枠の中だけ記入してください。', 'font-size:9pt;margin-top:1em'), p('※　使用料の減免を受けるときは、減免申請書を添付してください。', 'font-size:9pt'),
      table([['受付番号', '受付日', '使用料', '決裁'], ['R08-00421', '8.9.3', '38,500円', '許可']], ['28%', '22%', '28%', '22%'], 'margin-top:1.5em'),
    ],
    keys: ['令和8年9月3日', '000-0000-1234', '令和8年12月13日', '9時00分', '17時00分', '250人', '40台', 'R08-00421', '38,500円'],
  },
  numbers: {
    name: '数字の多い一覧表', font: 'IPAGothic', size: '10.5pt',
    parts: [
      p('物品購入実績一覧（令和８年度上半期）', `${center};font-size:14pt;margin-bottom:0.8em`), p('作成日：2026年10月1日　　単位：円（税込）', right),
      table([
        ['契約番号', '契約日', '品名', '数量', '単価', '金額'],
        ['K-2026-000117', '2026/04/08', 'コピー用紙（A4）', '350', '2,480', '868,000'],
        ['K-2026-000129', '2026/04/21', 'トナーカートリッジ', '48', '17,600', '844,800'],
        ['K-2026-000163', '2026/05/13', '事務用椅子', '26', '31,350', '815,100'],
        ['K-2026-000208', '2026/06/05', '非常用発電機', '3', '198,000', '594,000'],
        ['K-2026-000251', '2026/07/17', '折りたたみ机', '75', '8,690', '651,750'],
        ['K-2026-000306', '2026/08/28', 'ノートパソコン', '12', '143,660', '1,723,920'],
        ['K-2026-000384', '2026/09/30', '消毒用アルコール', '160', '1,078', '172,480'],
      ], ['22%', '16%', '26%', '9%', '12%', '15%']),
      p('合計金額　5,670,050円', `${right};margin-top:0.8em;font-size:12pt`),
      p('支払先コード：0000123456　　口座番号：0009876　　登録番号：T0000000012345', 'margin-top:1em'), p('問合せ先　〒000-0123　架空市役所　契約検査課　電話000-111-2345（内線6789）　FAX000-111-2346'),
    ],
    keys: ['K-2026-000117', '2026/04/08', '868,000', 'K-2026-000129', '844,800', 'K-2026-000163', '815,100', 'K-2026-000208', '594,000', 'K-2026-000251', '651,750', 'K-2026-000306', '1,723,920', 'K-2026-000384', '172,480', '5,670,050円', '0000123456', '0009876', 'T0000000012345', '000-0123', '000-111-2345', '000-111-2346'],
  },
  vertical: {
    name: '縦書きの告示', font: 'IPAMincho', size: '13pt', vertical: true,
    parts: [
      p('架空市告示第八十七号'), p('　架空市公園条例（平成十二年架空市条例第三十四号）第五条第二項の規定により、公園の供用を次のとおり開始するので、告示する。'),
      p('　　令和八年十月二十三日'), p('架空市長　見本　太郎', right),
      p('一　名称　つばめ公園'), p('二　位置　架空市見本町三丁目十五番地'), p('三　面積　二千四百五十平方メートル'), p('四　供用開始の期日　令和八年十一月一日'),
      p('　関係図面は、この告示の日から二週間、架空市役所都市整備課において、一般の縦覧に供する。縦覧の時間は、執務時間中とする。'),
    ],
    keys: ['第八十七号', '第三十四号', '令和八年十月二十三日', '三丁目十五番地', '二千四百五十平方メートル', '令和八年十一月一日'],
  },
  columns: {
    name: '二段組のお知らせ', font: 'Noto Sans CJK JP', size: '10.5pt', columns: true,
    parts: [
      p('くらしのお知らせ　第56号', `${center};font-size:17pt;font-weight:bold;column-span:all;margin-bottom:0.8em`),
      p('粗大ごみの申込方法が変わります', 'font-weight:bold;font-size:12.5pt'), p('11月1日から、粗大ごみの収集は電話とインターネットの両方で申し込めるようになります。収集は1回につき5点まで、手数料は1点300円から1,200円です。申込みは、収集を希望する日の7日前までにお願いします。'), p('受付時間　平日の午前8時30分から午後5時まで'), p('受付電話　000-222-3456'),
      p('インフルエンザの予防接種', 'font-weight:bold;font-size:12.5pt;break-before:column'), p('65歳以上の方を対象に、予防接種の費用の一部を助成します。自己負担額は1,500円です。接種には予約が必要です。予診票は、市内の医療機関に置いてあります。'), p('期間　10月15日から翌年1月31日まで'), p('問合せ　健康推進課　電話000-222-7890'),
    ],
    keys: ['第56号', '11月1日', '5点', '300円', '1,200円', '午前8時30分', '000-222-3456', '65歳以上', '1,500円', '10月15日', '1月31日', '000-222-7890'],
  },
};
export const truth = (id) => DOCUMENTS[id].parts.map((x) => x.text).join('\n');
export function html(id) {
  const d = DOCUMENTS[id];
  return `<!doctype html><html lang="ja"><meta charset="utf-8"><style>@page{size:A4;margin:0}*{box-sizing:border-box}html,body{margin:0;background:#fff}
  main{width:210mm;height:297mm;padding:${d.vertical ? '25mm 28mm' : '22mm 20mm'};font-family:"${d.font}";font-size:${d.size};line-height:1.75;color:#111;${d.vertical ? 'writing-mode:vertical-rl;line-height:2.1' : ''}${d.columns ? 'column-count:2;column-gap:12mm' : ''}}
  p{margin:0 0 0.35em}table{width:100%;border-collapse:collapse;table-layout:fixed}td,th{border:0.35mm solid #111;padding:1.6mm 2mm;font-weight:normal;text-align:left}</style><main>${d.parts.map((x) => x.html).join('')}</main></html>`;
}
/** スキャンの条件。dpi: 解像度、skew: 傾き（度）、fax: 白黒2値、fade: 薄い印字と地の汚れ */
export const VARIANTS = {
  '300dpi': { dpi: 300 }, '200dpi': { dpi: 200 }, '150dpi': { dpi: 150 }, '100dpi': { dpi: 100 },
  skew2: { dpi: 300, skew: 2 }, skew5: { dpi: 300, skew: 5 }, fax: { dpi: 200, fax: true }, faded: { dpi: 200, fade: true },
  worst: { dpi: 100, fade: true, skew: 3 }, fax100: { dpi: 100, fax: true }, // 悪い条件が重なった場合
};
export const CASES = [
  ...['notice', 'numbers'].flatMap((d) => Object.keys(VARIANTS).slice(0, 8).map((v) => [d, v])),
  ...['form', 'vertical', 'columns'].flatMap((d) => ['300dpi', '200dpi', 'skew2'].map((v) => [d, v])),
  ...['notice', 'numbers', 'form', 'vertical'].flatMap((d) => ['worst', 'fax100'].map((v) => [d, v])),
].map(([doc, variant]) => ({ id: `${doc}-${variant}`, doc, variant }));
