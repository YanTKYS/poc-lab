"""架空の配置図サンプル（3方式）を作る。職員名・番号・配置はすべて架空。

  python3 office-layout/tools/make-samples.py

openpyxl でセルを作り、図形は Excel が書き出す形にならって XML を直接組み立てる。
"""
import io
import re
import struct
import zipfile
from pathlib import Path

from openpyxl import Workbook
from openpyxl.chart import BarChart, Reference
from openpyxl.comments import Comment
from openpyxl.drawing.image import Image as XlImage
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.properties import PageSetupProperties
from openpyxl.utils import get_column_letter
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / 'samples'
FIXTURES = OUT.parent / 'fixtures'
PX = 9525
CELL = 20  # 方眼1マス（px）
THIN, MEDIUM = Side(style='thin', color='FF404040'), Side(style='medium', color='FF000000')


def book(title, cols, rows):
    wb = Workbook()
    wb._named_styles['Normal'].font = Font(name='游ゴシック', size=11)
    wb._fonts[0] = Font(name='游ゴシック', size=11)
    ws = wb.active
    ws.title = title
    ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
    ws.page_setup.orientation = 'landscape'
    for c in range(1, cols + 1):
        ws.column_dimensions[get_column_letter(c)].width = CELL / 8
    for r in range(1, rows + 1):
        ws.row_dimensions[r].height = 15
    return wb, ws


def box(ws, ref, text=None, fill=None, side=THIN, merge=True, size=9, bold=False, vertical=False, align='center'):
    cells = ws[ref]
    for i, row in enumerate(cells):
        for j, cell in enumerate(row):
            if side:
                cell.border = Border(top=side if i == 0 else None, bottom=side if i == len(cells) - 1 else None,
                                     left=side if j == 0 else None, right=side if j == len(row) - 1 else None)
            if fill:
                cell.fill = PatternFill('solid', fgColor=f'FF{fill}')
            cell.font = Font(name='游ゴシック', size=size, bold=bold)
            cell.alignment = Alignment(horizontal=align, vertical='center', wrap_text=merge and not vertical, textRotation=255 if vertical else 0)
    if merge:
        ws.merge_cells(ref)
    if text:
        cells[0][0].value = text


def extra_sheets(wb):
    ws = wb.create_sheet('備品一覧')
    for row in [['番号', '種類', '状態'], ['PC-001', 'ノートPC', '使用中'], ['PC-002', 'ノートPC', '使用中'], ['PR-001', '複合機', '使用中']]:
        ws.append(row)
    hidden = wb.create_sheet('作業用')
    hidden['A1'] = '非表示シートの架空データ'
    hidden.sheet_state = 'hidden'


def room(ws, r1, c1, r2, c2):
    for c in range(c1, c2 + 1):
        ws.cell(r1, c).border = Border(top=MEDIUM, left=MEDIUM if c == c1 else None, right=MEDIUM if c == c2 else None)
        ws.cell(r2, c).border = Border(bottom=MEDIUM, left=MEDIUM if c == c1 else None, right=MEDIUM if c == c2 else None)
    for r in range(r1 + 1, r2):
        ws.cell(r, c1).border = Border(left=MEDIUM)
        ws.cell(r, c2).border = Border(right=MEDIUM)


def save(wb, name, drawing=None, out=OUT):
    """drawing: 図面のXMLを差し込む関数。日付などを固定して、毎回同じ内容にする"""
    buf = io.BytesIO()
    wb.save(buf)
    src = zipfile.ZipFile(buf)
    files = {n: src.read(n) for n in src.namelist()}
    if drawing:
        drawing(files)
    # Excelと同じく、数式の計算結果を保存した状態にする
    sheet = files['xl/worksheets/sheet1.xml'].decode()
    files['xl/worksheets/sheet1.xml'] = re.sub(r'(</f>)<v\s*/>|(</f>)<v></v>', '</f><v>12</v>', sheet).encode()
    core = files['docProps/core.xml'].decode()
    files['docProps/core.xml'] = re.sub(r'\d{4}-\d\d-\d\dT[\d:]+Z', '2026-01-01T00:00:00Z', core).encode()
    with zipfile.ZipFile(out / name, 'w', zipfile.ZIP_DEFLATED) as z:
        for n, data in files.items():
            z.writestr(zipfile.ZipInfo(n, (2026, 1, 1, 0, 0, 0)), data, zipfile.ZIP_DEFLATED)


# ---- 1. セル・罫線方式 -------------------------------------------------------
def make_cells():
    wb, ws = book('執務室', 44, 32)
    ws.merge_cells('B1:R1')
    ws['B1'] = '架空市役所 見本課 座席表（架空）'
    ws['B1'].font = Font(name='游ゴシック', size=14, bold=True)
    room(ws, 3, 2, 30, 43)
    n = 0
    for left in (6, 20):
        for r in (7, 10, 13):
            for c in (left, left + 5):
                n += 1
                a, b = get_column_letter(c), get_column_letter(c + 4)
                box(ws, f'{a}{r}:{b}{r + 2}', f'職員{n:02d}\n内線10{n:02d}', 'FFF2CC')
    box(ws, 'I4:M5', '係長席', 'FCE4D6')
    # 結合せずに外枠だけで描いた机（文字は2つのセル）
    box(ws, 'W18:AA20', None, 'E2EFDA', merge=False, align='left')
    ws['W18'], ws['W19'] = '窓口席', '内線1099'
    for i, c in enumerate((6, 10, 14)):
        box(ws, f'{get_column_letter(c)}18:{get_column_letter(c + 2)}18', f'PC-00{i + 1}', 'DDEBF7', size=8)
    box(ws, 'AH7:AK10', '複合機\nPR-001', 'D9D9D9')
    box(ws, 'B12:C19', '書棚（文書保存）', 'C6A678', vertical=True)       # 左の壁に接する棚
    box(ws, 'AH14:AO16', '打合せ机', 'FFFFFF')
    for ref in ('F24:P25', 'F26:G28'):                                      # L字のカウンター
        for row in ws[ref]:
            for cell in row:
                cell.fill = PatternFill('solid', fgColor='FFBFBFBF')
    ws['F24'] = '受付カウンター'
    ws['V29'] = '出入口'
    ws['AH27'] = '席数'
    box(ws, 'AL27:AN27', None, None)
    ws['AL27'] = '=COUNTIF(F7:AC15,"職員*")'
    ws['F7'].comment = Comment('架空のコメント', '見本')
    extra_sheets(wb)
    save(wb, 'cells.xlsx')


# ---- 図形のXML ---------------------------------------------------------------
NS = ('xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" '
      'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"')
STYLE = ('<xdr:style><a:lnRef idx="2"><a:schemeClr val="accent1"><a:shade val="50000"/></a:schemeClr></a:lnRef>'
         '<a:fillRef idx="1"><a:schemeClr val="accent1"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef>'
         '<a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></xdr:style>')


def marker(tag, x, y):
    c, r = int(x // CELL), int(y // CELL)
    return (f'<xdr:{tag}><xdr:col>{c}</xdr:col><xdr:colOff>{round((x - c * CELL) * PX)}</xdr:colOff>'
            f'<xdr:row>{r}</xdr:row><xdr:rowOff>{round((y - r * CELL) * PX)}</xdr:rowOff></xdr:{tag}>')


def anchor(x, y, w, h, inner, rot=0):
    if 45 <= rot % 180 < 135:  # Excelは、縦向きに近い図形では幅と高さを入れ替えた位置を記録する
        x, y, w, h = x + (w - h) / 2, y + (h - w) / 2, h, w
    return f'<xdr:twoCellAnchor>{marker("from", x, y)}{marker("to", x + w, y + h)}{inner}<xdr:clientData/></xdr:twoCellAnchor>'


def sp(i, name, x, y, w, h, prst='rect', fill=None, text='', rot=0, size=900, line=True, vert='', style=True, textbox=False):
    ns = f' {NS}'
    paint = f'<a:solidFill>{fill}</a:solidFill>' if fill else ('<a:noFill/>' if textbox else '')
    ln = '<a:ln w="9525"><a:solidFill><a:srgbClr val="404040"/></a:solidFill></a:ln>' if line else '<a:ln><a:noFill/></a:ln>'
    paras = ''.join(f'<a:p><a:pPr algn="ctr"/><a:r><a:rPr kumimoji="1" lang="ja-JP" altLang="en-US" sz="{size}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill></a:rPr>'
                    f'<a:t>{t}</a:t></a:r></a:p>' for t in text.split('\n')) if text else '<a:p><a:endParaRPr kumimoji="1" lang="ja-JP" altLang="en-US" sz="900"/></a:p>'
    return (f'<xdr:sp{ns} macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="{i}" name="{name} {i - 1}"/><xdr:cNvSpPr{" txBox=" + chr(34) + "1" + chr(34) if textbox else ""}/></xdr:nvSpPr>'
            f'<xdr:spPr><a:xfrm{f" rot={chr(34)}{rot * 60000}{chr(34)}" if rot else ""}><a:off x="{round(x * PX)}" y="{round(y * PX)}"/><a:ext cx="{round(w * PX)}" cy="{round(h * PX)}"/></a:xfrm>'
            f'<a:prstGeom prst="{prst}"><a:avLst/></a:prstGeom>{paint}{ln}</xdr:spPr>{STYLE if style else ""}'
            f'<xdr:txBody><a:bodyPr{vert} rtlCol="0" anchor="ctr"/><a:lstStyle/>{paras}</xdr:txBody></xdr:sp>')


def srgb(v):
    return f'<a:srgbClr val="{v}"/>'


ACCENT4_LIGHT = '<a:schemeClr val="accent4"><a:lumMod val="20000"/><a:lumOff val="80000"/></a:schemeClr>'


def shape_layout():
    out, i = [], 2

    def put(name, x, y, w, h, **kw):
        nonlocal i
        out.append(anchor(x, y, w, h, sp(i, name, x, y, w, h, **kw), kw.get('rot', 0)))
        i += 1

    put('壁', 30, 50, 800, 520, fill=srgb('FFFFFF'))
    put('タイトル', 30, 10, 400, 30, text='架空支所 執務室（架空）', size=1400, line=False, style=False, textbox=True)
    for r in range(3):
        for c in range(2):
            n = r * 2 + c + 1
            put('机', 90 + c * 110, 130 + r * 70, 110, 70, fill=ACCENT4_LIGHT, text=f'職員{n:02d}')
            put('PC', 135 + c * 110, 133 + r * 70, 36, 16, prst='roundRect', fill=srgb('9DC3E6'), text='PC', size=700)
    put('机', 420, 150, 110, 70, fill=ACCENT4_LIGHT, text='係長席', rot=90)
    put('机', 600, 140, 110, 60, fill=srgb('E2EFDA'), text='斜めの机', rot=30)
    put('椅子', 455, 260, 30, 30, prst='ellipse', fill=srgb('A9D18E'))
    put('書棚', 40, 300, 36, 180, fill=srgb('C6A678'), text='書棚（保存）', vert=' vert="eaVert"')
    put('観葉植物', 760, 70, 50, 50, prst='cloud', fill=srgb('70AD47'))
    # グループ（打合せ机と椅子）。中の座標は、別の縮尺で記録されている
    gx, gy, gw, gh = 420, 360, 200, 120
    kids = ''.join([
        sp(i + 1, '打合せ机', 1000 + 40 * 2, 1000 + 30 * 2, 120 * 2, 60 * 2, fill=srgb('F8CBAD'), text='打合せ机'),
        sp(i + 2, '椅子', 1000 + 85 * 2, 1000, 30 * 2, 25 * 2, prst='ellipse', fill=srgb('A9D18E')),
        sp(i + 3, '椅子', 1000 + 85 * 2, 1000 + 95 * 2, 30 * 2, 25 * 2, prst='ellipse', fill=srgb('A9D18E')),
    ])
    out.append(anchor(gx, gy, gw, gh, (
        f'<xdr:grpSp><xdr:nvGrpSpPr><xdr:cNvPr id="{i}" name="グループ化 {i - 1}"/><xdr:cNvGrpSpPr/></xdr:nvGrpSpPr><xdr:grpSpPr><a:xfrm>'
        f'<a:off x="{gx * PX}" y="{gy * PX}"/><a:ext cx="{gw * PX}" cy="{gh * PX}"/><a:chOff x="{1000 * PX}" y="{1000 * PX}"/><a:chExt cx="{gw * 2 * PX}" cy="{gh * 2 * PX}"/>'
        f'</a:xfrm></xdr:grpSpPr>{kids}</xdr:grpSp>')))
    i += 4
    out.append(anchor(660, 480, 120, 60, (
        f'<xdr:cxnSp macro=""><xdr:nvCxnSpPr><xdr:cNvPr id="{i}" name="直線コネクタ {i - 1}"/><xdr:cNvCxnSpPr/></xdr:nvCxnSpPr><xdr:spPr><a:xfrm flipV="1">'
        f'<a:off x="{660 * PX}" y="{480 * PX}"/><a:ext cx="{120 * PX}" cy="{60 * PX}"/></a:xfrm><a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="19050"><a:solidFill>{srgb("C00000")}</a:solidFill></a:ln></xdr:spPr></xdr:cxnSp>')))
    return out


def with_drawing(files, shapes):
    """図形のないシートに図面を加える"""
    files['xl/drawings/drawing1.xml'] = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr {NS}>{"".join(shapes)}</xdr:wsDr>'.encode()
    types = files['[Content_Types].xml'].decode()
    files['[Content_Types].xml'] = types.replace('</Types>', '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>').encode()
    files['xl/worksheets/_rels/sheet1.xml.rels'] = b'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/></Relationships>'
    sheet = files['xl/worksheets/sheet1.xml'].decode()
    files['xl/worksheets/sheet1.xml'] = sheet.replace('</worksheet>', '<drawing xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="rId1"/></worksheet>').encode()


def make_shapes():
    wb, ws = book('配置図', 44, 32)
    ws['AD30'] = '※ 図形で描いた見本です'
    extra_sheets(wb)

    save(wb, 'shapes.xlsx', lambda files: with_drawing(files, shape_layout()))


# ---- 3. 混在方式 --------------------------------------------------------------
def make_mixed():
    wb, ws = book('事務室', 48, 34)
    ws['B1'] = '架空出張所 事務室（セル・図形・画像の混在）'
    ws['B1'].font = Font(name='游ゴシック', size=14, bold=True)
    room(ws, 3, 2, 28, 34)
    n = 0
    for r in (8, 11):
        for c in (6, 12, 18):
            n += 1
            box(ws, f'{get_column_letter(c)}{r}:{get_column_letter(c + 5)}{r + 2}', f'職員{n:02d}', 'FFF2CC')
    box(ws, 'AA8:AD11', '複合機', 'D9D9D9')
    ws['AK2'], ws['AO2'], ws['AK3'], ws['AO3'], ws['AK4'], ws['AO4'] = '種類', '台数', 'PC', 6, '複合機', 1

    plan = Image.new('RGB', (400, 200), '#ffffff')
    d = ImageDraw.Draw(plan)
    d.rectangle((2, 2, 397, 197), outline='#333333', width=4)
    d.line((200, 2, 200, 120), fill='#333333', width=4)
    d.arc((160, 80, 240, 160), 0, 90, fill='#888888', width=2)
    for x in (20, 80, 140, 230, 300):
        d.rectangle((x, 20, x + 40, 45), outline='#666666', width=2)
    buf = io.BytesIO()
    plan.save(buf, 'PNG')
    buf.seek(0)
    img = XlImage(buf)
    img.width, img.height = 300, 150
    ws.add_image(img, 'E19')
    chart = BarChart()
    chart.title = '台数（架空）'
    chart.add_data(Reference(ws, min_col=41, min_row=2, max_row=4), titles_from_data=True)
    chart.set_categories(Reference(ws, min_col=37, min_row=3, max_row=4))
    chart.width, chart.height = 8, 5
    ws.add_chart(chart, 'AJ8')
    extra_sheets(wb)

    def add(files):
        shapes = []
        for k in range(6):
            x, y = 100 + 45 + (k % 3) * 120, 140 + 4 + (k // 3) * 60
            shapes.append(anchor(x, y, 44, 18, sp(20 + k, 'PC', x, y, 44, 18, prst='roundRect', fill=srgb('9DC3E6'), text=f'PC-{k + 1:03d}', size=700)))
        shapes.append(anchor(520, 400, 110, 40, sp(30, 'テキスト', 520, 400, 110, 40, text='打合せ場所', size=1000, line=False, style=False, textbox=True)))
        xml = files['xl/drawings/drawing1.xml'].decode()
        # openpyxl は既定の名前空間で書くため、差し込む図形には接頭辞の宣言が付いている
        body = ''.join(s.replace('<xdr:twoCellAnchor>', f'<xdr:twoCellAnchor {NS}>') for s in shapes)
        files['xl/drawings/drawing1.xml'] = xml.replace('</wsDr>', f'{body}</wsDr>').encode()

    save(wb, 'mixed.xlsx', add)


# ---- 境界条件（回帰テスト用。公開しない） ----------------------------------------
def make_edge():
    wb, ws = book('境界条件', 44, 32)
    room(ws, 3, 2, 30, 43)
    box(ws, 'F6:J8')      # 文字も塗りもない、罫線だけの結合セル（空席）
    box(ws, 'K6:O8')      # その隣の空席
    box(ws, 'F9:J11', '職員01', 'FFF2CC')
    ws.merge_cells('X6:AB8')  # 罫線もない結合セル
    extra_sheets(wb)

    def group(i, x, y, inner, flip=''):
        w, h = 160, 100
        return anchor(x, y, w, h, (
            f'<xdr:grpSp><xdr:nvGrpSpPr><xdr:cNvPr id="{i}" name="グループ化 {i}"/><xdr:cNvGrpSpPr/></xdr:nvGrpSpPr><xdr:grpSpPr><a:xfrm{flip}>'
            f'<a:off x="{x * PX}" y="{y * PX}"/><a:ext cx="{w * PX}" cy="{h * PX}"/><a:chOff x="{x * PX}" y="{y * PX}"/><a:chExt cx="{w * PX}" cy="{h * PX}"/>'
            f'</a:xfrm></xdr:grpSpPr>{inner}</xdr:grpSp>'))

    def desk(i, x, y, text):
        return sp(i, '机', x, y, 100, 60, fill=srgb('F8CBAD'), text=text)

    hidden = sp(13, '非表示', 120, 340, 40, 30, text='非表示の架空データ').replace('name="非表示 12"', 'name="非表示 12" hidden="1"')
    emf = (f'<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="23" name="図 22"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:embed="rId1"/>'
           f'<a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="{420 * PX}" y="{340 * PX}"/><a:ext cx="{40 * PX}" cy="{30 * PX}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>')
    shapes = [
        group(11, 100, 280, desk(12, 100, 280, '非表示入り') + hidden),
        group(21, 300, 280, desk(22, 300, 280, 'EMF入り') + emf),
        group(31, 500, 280, desk(32, 500, 280, '反転'), ' flipH="1"'),
        group(41, 100, 440, desk(42, 100, 440, '通常') + sp(43, '椅子', 220, 480, 30, 30, prst='ellipse', fill=srgb('A9D18E'))),
    ]
    # 何も描かない最小のEMF（ヘッダーと終端だけ）
    header = struct.pack('<II4i4iIIIIHHIII2i2i', 1, 88, 0, 0, 1, 1, 0, 0, 100, 100, 0x464D4520, 0x10000, 108, 2, 1, 0, 0, 0, 0, 1920, 1080, 508, 286)
    image = header + struct.pack('<5I', 14, 20, 0, 0, 20)

    def add(files):
        with_drawing(files, shapes)
        files['xl/media/image1.emf'] = image
        files['xl/drawings/_rels/drawing1.xml.rels'] = b'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.emf"/></Relationships>'
        files['[Content_Types].xml'] = files['[Content_Types].xml'].replace(b'<Default ', b'<Default Extension="emf" ContentType="image/x-emf"/><Default ', 1)

    save(wb, 'edge.xlsx', add, FIXTURES)


if __name__ == '__main__':
    OUT.mkdir(exist_ok=True)
    make_cells()
    make_shapes()
    make_mixed()
    make_edge()
