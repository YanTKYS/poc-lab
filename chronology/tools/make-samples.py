"""取り込みの確認に使う、架空の記録ファイルを作る（要 openpyxl と LibreOffice）。

  python3 chronology/tools/make-samples.py

列の構成は、公開されている様式の「時刻・発・受・内容」「いつ・誰が・誰に・何を・備考」を参考にした自作。
市・地区・施設・業者は、すべて架空。
"""
import csv
import subprocess
import tempfile
from datetime import date, datetime, time
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill

OUT = Path(__file__).resolve().parent.parent / 'samples'
WRAP = Alignment(wrap_text=True, vertical='top')
HEAD = PatternFill('solid', fgColor='DDE3EA')


def style(ws, head_rows, widths):
    for r in head_rows:
        for c in ws[r]:
            c.fill, c.font = HEAD, Font(bold=True)
    for i, w in enumerate(widths):
        ws.column_dimensions[chr(65 + i)].width = w
    for row in ws.iter_rows(min_row=head_rows[-1] + 1):
        for c in row:
            c.alignment = WRAP


def sample_a():
    """本部のクロノロ：日付は縦に結合、日付をまたぐ、見出しの繰り返しと空行がある"""
    wb = Workbook()
    ws = wb.active
    ws.title = '10月大雨'
    ws.append(['【架空】災害対策本部 クロノロジー'])
    ws.append(['記録者：本部 記録係'])
    ws.append([])
    head = ['No.', '月日', '時刻', '発', '受', '内容', '対応', '担当']
    ws.append(head)
    d1, d2 = date(2026, 10, 12), date(2026, 10, 13)
    rows = [
        (1, d1, time(13, 30), '気象台', '総務課', '大雨警報（土砂災害）が発表された。', '庁内放送とメールで周知', '総務課'),
        (2, None, time(13, 40), '本部', '全課', '災害警戒本部を設置。各課は連絡員を1名出すこと。', None, '災害対策本部'),
        (3, None, time(15, 20), '土木課 巡回班', '本部', 'ひばり橋付近で道路冠水。深さ約30cm。', '通行止めを実施', '土木課'),
        (4, None, time(15, 20), '避難所班', '本部', 'ひばり小学校の体育館の鍵を受け取った。', None, '避難所班'),
        None,
        (5, None, time(16, 28), '避難所班', '本部', 'ひばり小学校の避難所を開設。避難者12人。', '毛布50枚を搬入', '避難所班'),
        (6, None, None, '住民', '総務課', '側溝があふれていたとの電話。時刻は聞き取れず。', '土木課へ連絡', '土木課'),
        'head',
        (7, None, time(23, 55), '避難所班', '本部', '避難者は53人。体調不良者はいない。', None, '避難所班'),
        (8, d2, time(0, 20), '気象台', '総務課', '土砂災害警戒情報が解除された。', None, '総務課'),
        (9, None, time(2, 10), '避難所班', '本部', '70代の方が息苦しさを訴えた。', '救急車を要請、2時25分に搬送', '避難所班'),
        (10, None, time(6, 30), '土木課 巡回班', '本部', 'やまびこ地区の林道で、斜面の崩れを確認。幅約15m。\n人家への被害はない。', '林道を通行止め', '土木課'),
    ]
    for r in rows:
        ws.append([] if r is None else head if r == 'head' else list(r))
    for row in ws.iter_rows(min_row=5):
        if isinstance(row[1].value, date):
            row[1].number_format = 'm"月"d"日"'
        if isinstance(row[2].value, time):
            row[2].number_format = 'h:mm'
    ws.merge_cells('A1:H1')
    ws.merge_cells('B5:B11')
    ws.merge_cells('B14:B16')
    style(ws, [4], [6, 10, 8, 14, 10, 44, 28, 14])
    wb.save(OUT / 'a-honbu.xlsx')


def sample_b():
    """情報収集の記録：2段の見出し、和暦、発生と受信が別、表記の揺れ、事案の列、表紙のシートがある"""
    wb = Workbook()
    ws = wb.active
    ws.title = '表紙'
    ws.append(['【架空】情報収集・対応記録'])
    ws.append(['令和8年10月 大雨災害'])
    ws = wb.create_sheet('記録')
    ws.append(['番号', '発生', None, '受信', None, '件名', '状況', '通報者', '手段', '担当課', '場所', '優先度', '確認', '処理状況', '事案名', '天候'])
    ws.append([None, '月日', '時刻', '月日', '時刻'])
    r12, r13 = '令和8年10月12日', '令和8年10月13日'
    rows = [
        ('甲-1', r12, '14時55分頃', r12, '15:05', '道路冠水の通報', '車のタイヤの半分くらいまで水が来ているとのこと。', '住民', '電話', '土木課', 'ひばり橋付近', '中', '未', '済', '道路冠水', '雨'),
        ('甲-2', r12, '午後5時40分', r12, '19:55', '斜面が崩れているとの情報', '大きな音がした。林道の上の斜面が崩れているようだ。', '自治会役員', '来庁', '土木課', 'やまびこ地区', '高', '未', '対応中', '土砂崩れ', '雨'),
        ('甲-3', r12, '夕方', r12, '20:30', '側溝があふれていたとの連絡', '今は水が引いている。', '住民', '電話', '土木課', None, '低', '未', '対応不要', None, '雨'),
        ('甲-4', r12, '24:30', r13, '0:35', '避難所の停電', 'ひばり小学校で約5分間停電し、復旧した。', '避難所班', '無線', '避難所班', 'ひばり小学校', '高', '○', '済', '避難所開設', '曇'),
        ('甲-5', '令和8年10月12日～13日', '随時', r13, '9:00', '河川の水位の確認', '2時間おきに水位を確認した。', '土木課', 'メール', '土木課', 'ひばり川', '中', '○', '済', None, '雨'),
        ('甲-6', None, None, r13, '15:10', '公園の倒木', 'つばめ公園で木が倒れているとのメール。日時の記載はない。', '住民', 'メール', '土木課', 'つばめ公園', '低', '要現地確認', '未対応', None, '晴'),
    ]
    for r in rows:
        ws.append(list(r))
    for ref in ['A1:A2', 'B1:C1', 'D1:E1', *(f'{c}1:{c}2' for c in 'FGHIJKLMNOP')]:
        ws.merge_cells(ref)
    style(ws, [1, 2], [8, 20, 14, 18, 8, 26, 44, 12, 8, 10, 14, 8, 11, 10, 14, 6])
    # LibreOffice で保存し直し、別のソフトが書いたファイルとしても読めることを確かめる
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / 'b-joho.xlsx'
        wb.save(src)
        subprocess.run(['soffice', '--headless', '--convert-to', 'xlsx:Calc MS Excel 2007 XML', '--outdir', str(OUT), str(src)], check=True, capture_output=True)


def sample_c():
    """CP932 の CSV：日時が1列、年の記載なし、セル内改行、機種依存文字がある"""
    rows = [
        ['日時', '情報源', '内容', '措置', '担当班', '備考'],
        ['10/12 13:35', '総務課', '災害警戒本部の設置を各課へ連絡', '', '総務班', ''],
        ['10/12 15:24', '土木課 巡回班', '市道ひばり線で冠水を確認。\n①延長約80m\n②深さ約30cm', '両側に職員を配置し、"通行止め"とした', '土木班', '写真㈱あおぞら測量'],
        ['10/12 18:18', '電力会社', 'うみかぜ地区で約230戸が停電', '', '総務班', '復旧見込みは未定'],
        ['10/12 22:41', '電力会社', '全戸で復旧した', '', '総務班', ''],
        ['10/13 5:52', '土木課 巡回班', '冠水の解消を確認〜路面に泥あり', '清掃を手配（髙橋組）', '土木班', ''],
    ]
    with open(OUT / 'c-han-cp932.csv', 'w', encoding='cp932', newline='') as f:
        csv.writer(f).writerows([[c.replace('〜', '～') for c in r] for r in rows])


def sample_d():
    """UTF-8 の CSV：防災以外（システム障害）の例"""
    rows = [
        ['検知日時', '連絡元', '連絡先', '事象', '処置', '対象システム', '重要度', '状態'],
        [datetime(2026, 6, 8, 8, 32), '監視システム', '情報政策課', '認証サーバーの応答なし', '運用業者へ連絡', '認証サーバー', '高', '完了'],
        [datetime(2026, 6, 8, 8, 41), '市民課', '情報政策課', '窓口端末でログインできない', '手書きの受付に切替え', '窓口システム', '高', '完了'],
        [datetime(2026, 6, 8, 9, 20), '運用業者', '情報政策課', '証明書の期限切れが原因と判明', '証明書を更新', '認証サーバー', '高', '完了'],
        [datetime(2026, 6, 8, 10, 6), '市民課', '情報政策課', '全端末でログインを確認', '', '窓口システム', '中', '完了'],
    ]
    with open(OUT / 'd-system-utf8.csv', 'w', encoding='utf-8-sig', newline='') as f:
        csv.writer(f).writerows([[c.strftime('%Y-%m-%d %H:%M') if isinstance(c, datetime) else c for c in r] for r in rows])


if __name__ == '__main__':
    OUT.mkdir(exist_ok=True)
    for make in (sample_a, sample_b, sample_c, sample_d):
        make()
