"""架空の見本（samples/）と試験ファイル（test-data/）、期待する検出項目（test-data/expected.json）を作る。
必要なもの：Python 3、openpyxl 3.1.5、python-docx 1.2.0、python-pptx 1.0.2、reportlab 5.1.3、Pillow 13.0.0、pypdf 6.21.4、
fonttools、msoffcrypto-tool 6.1.2（パスワード付きOffice）、LibreOffice（別のソフトが作ったファイルを試すため）。人名・住所・番号・座標はすべて架空。
使い方：python3 publish-check/tools/make-samples.py
"""
import io, json, re, shutil, struct, subprocess, tempfile, zipfile, zlib
from pathlib import Path

import docx, openpyxl, pptx, pypdf
from docx.enum.text import WD_COLOR_INDEX
from docx.oxml import parse_xml
from docx.shared import Mm, RGBColor
from openpyxl.comments import Comment
from openpyxl.styles import Font, PatternFill
from PIL import Image, ImageDraw, ImageFont, PngImagePlugin
from pptx.chart.data import CategoryChartData
from pptx.util import Emu, Inches
from pypdf.generic import ArrayObject, DictionaryObject, FloatObject, NameObject, NumberObject, StreamObject, TextStringObject
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfgen import canvas

BASE = Path(__file__).resolve().parent.parent
TMP = Path(tempfile.mkdtemp())
FONT = '/usr/share/fonts/opentype/ipafont-gothic/ipag.ttf'
W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
expected = {}
PUBLIC = {'xlsx-risk.xlsx', 'xlsx-clean.xlsx', 'docx-risk.docx', 'docx-clean.docx', 'pptx-risk.pptx', 'pptx-clean.pptx', 'pdf-risk.pdf', 'pdf-clean.pdf', 'photo-risk.jpg', 'photo-clean.jpg', 'locked.pdf', 'broken.docx'}
for d in ('samples', 'test-data'):
    shutil.rmtree(BASE / d, ignore_errors=True)
    (BASE / d).mkdir()


def put(name, data, *items, error=None, gap=False, miss=(), note=''):
    """items：検出されるはずの項目。miss：仕込んであるが、このツールでは見つけられないと分かっているもの"""
    (BASE / ('samples' if name in PUBLIC else 'test-data') / name).write_bytes(data)
    expected[name] = {'items': sorted(items), **({'error': error} if error else {}), **({'gap': True} if gap else {}), **({'miss': sorted(miss)} if miss else {}), 'note': note}


def out(obj, save='save'):
    b = io.BytesIO()
    getattr(obj, save)(b)
    return b.getvalue()


def rezip(data, change=None, add=None, compress=zipfile.ZIP_DEFLATED):
    """部品を書き換える。change：{名前: 関数(文字列)}、add：{名前: 中身}"""
    src = zipfile.ZipFile(io.BytesIO(data))
    b = io.BytesIO()
    with zipfile.ZipFile(b, 'w', compress) as z:
        for i in src.infolist():
            if i.filename in (add or {}):
                continue
            c = src.read(i)
            if i.filename in (change or {}):
                c = change[i.filename](c.decode()).encode()
            z.writestr(i.filename, c)
        for n, c in (add or {}).items():
            z.writestr(n, c)
    return b.getvalue()


def soffice(data, suffix, to):
    p = TMP / f'in{suffix}'
    p.write_bytes(data)
    subprocess.run(['soffice', f'-env:UserInstallation=file://{TMP}/lo', '--headless', '--convert-to', to, '--outdir', str(TMP / 'out'), str(p)], check=True, capture_output=True)
    return (TMP / 'out' / f'in.{to.split(":")[0]}').read_bytes()


# ---- 画像 ----
def picture(text='公園の写真（架空）', size=(640, 420)):
    im = Image.new('RGB', size, '#cfe3d0')
    d = ImageDraw.Draw(im)
    d.rectangle([0, size[1] * 0.65, size[0], size[1]], fill='#8fb58a')
    d.ellipse([430, 50, 520, 140], fill='#f6d768')
    d.text((40, 180), text, font=ImageFont.truetype(FONT, 40), fill='#223')
    return im


def exif(gps=True, person=True, shot=True, thumb=False):
    e = Image.Exif()
    if shot:
        e[0x010F], e[0x0110], e[0x0132] = 'ExampleCam', 'EX-1', '2026:10:12 09:30:00'
        e.get_ifd(0x8769)[0x9003] = '2026:10:12 09:30:00'
    if person:
        e[0x013B] = 'Kakuu Taro'
        e.get_ifd(0x8769)[0xA431] = 'SN-0000001'
    if gps:
        e.get_ifd(0x8825).update({1: 'N', 2: (10.0, 20.0, 30.0), 3: 'E', 4: (40.0, 50.0, 0.0)})
    return e


def jpeg(im, **kw):
    b = io.BytesIO()
    im.save(b, 'JPEG', quality=85, **kw)
    return b.getvalue()


def png(im, **kw):
    b = io.BytesIO()
    im.save(b, 'PNG', **kw)
    return b.getvalue()


im = picture()
GPS_JPEG = jpeg(im, exif=exif())
put('photo-risk.jpg', GPS_JPEG, 'gps', 'person', note='Exif：緯度経度・撮影者・機器の番号・日時')
put('photo-clean.jpg', jpeg(im), note='撮影情報なし')
put('photo-shot-only.jpg', jpeg(im, exif=exif(gps=False, person=False)), note='日時と機種だけ（念のため）')
put('photo-gps.png', png(im, exif=exif(person=False)), 'gps', note='PNG の eXIf')
put('photo-clean.png', png(im), note='情報なし')
info = PngImagePlugin.PngInfo()
info.add_text('Author', 'Kakuu Hanako')
info.add_itxt('XML:com.adobe.xmp', '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="10,20.5N" exif:GPSLongitude="40,50.0E"/></rdf:RDF></x:xmpmeta>', zip=True)
put('photo-xmp.png', png(im, pnginfo=info), 'gps', 'person', note='圧縮された XMP の位置情報、作成者')
raw = b'Exif\0\0' + exif(person=False).tobytes()[6:]
info = PngImagePlugin.PngInfo()
info.add_text('Raw profile type exif', f'\nexif\n{len(raw):8d}\n' + '\n'.join(raw.hex()[i:i + 72] for i in range(0, len(raw.hex()), 72)) + '\n', zip=True)
put('photo-raw-profile.png', png(im, pnginfo=info), 'gps', note='ImageMagick 式に文字で入った Exif')
put('photo-tail.jpg', jpeg(im.crop((0, 0, 300, 300))) + jpeg(im), 'tail', note='画像の終わりの後ろに、切り抜く前の画像')
put('photo-comment.jpg', jpeg(im, comment='架空の内部メモ'.encode()), note='コメント（念のため）')
put('photo-cut.jpg', GPS_JPEG[:len(GPS_JPEG) // 2], gap=True, note='途中で切れた画像')
bad = bytearray(GPS_JPEG)
at = bad.index(b'Exif\0\0') + 6
bad[at + 4:at + 8] = b'\xff\xff\xff\xff'
put('photo-bad-exif.jpg', bytes(bad), gap=True, note='撮影情報の表が壊れている')
for kind in ('gif', 'webp'):
    b = io.BytesIO()
    im.save(b, kind.upper())
    put(f'image.{kind}', b.getvalue(), error='unsupported', note='非対応の画像')

# ---- Excel ----
def book(risk):
    wb = openpyxl.Workbook()
    wb.properties.creator = '架空太郎'
    ws = wb.active
    ws.title = '集計'
    ws.append(['地区', '件数', '備考', '内部メモ', ''])
    for i in range(12):
        ws.append([f'架空{i + 1}区', (i * 7) % 11 + 3, '', '要確認' if risk else None])
    for c in ws[1]:  # 濃い見出しに白い文字：見えているので正常
        c.font, c.fill = Font(color='FFFFFFFF', bold=True), PatternFill('solid', fgColor='FF1F4E79')
    ws['A15'] = '県のページ（架空）'
    ws['A15'].hyperlink = 'https://example.com/'
    ws.auto_filter.ref = 'A1:D13'
    ws.column_dimensions['H'].hidden = True  # 中身のない非表示の列：対象外
    if risk:
        ws.column_dimensions['D'].hidden = True
        ws.auto_filter.add_filter_column(0, ['架空1区', '架空2区'])
        for r in range(4, 14):
            ws.row_dimensions[r].hidden = True
        ws['A20'], ws['A21'] = '隠した行', '担当 架空次郎'
        ws.row_dimensions[20].hidden = ws.row_dimensions[21].hidden = True
        ws['B2'].comment = Comment('架空の内部コメント', '架空太郎')
        ws['C2'] = '白い文字'
        ws['C2'].font = Font(color='FFFFFFFF')
        ws['C3'] = 12345
        ws['C3'].number_format = ';;;'
        s = wb.create_sheet('名簿')
        s.append(['氏名', '住所'])
        s.append(['架空花子', '架空市1-1'])
        s.sheet_state = 'hidden'
        s = wb.create_sheet('作業用')
        s['A1'] = '計算の途中'
        s.sheet_state = 'veryHidden'
    return out(wb)


XRISK = ['hidden-sheet', 'filter-row', 'hidden-row', 'hidden-col', 'invisible-cell', 'comment']
put('xlsx-risk.xlsx', book(True), *XRISK, note='非表示のシート2種・行・列、フィルター、白い文字と「;;;」、コメント')
put('xlsx-clean.xlsx', book(False), note='正常例：白抜きの見出し、条件のないフィルター、空の非表示列、Webリンク')
put('xlsx-risk-lo.xlsx', soffice(book(True), '.xlsx', 'xlsx'), *XRISK, note='同じ内容を LibreOffice で保存し直したもの')
put('xlsx-clean-lo.xlsx', soffice(book(False), '.xlsx', 'xlsx'), note='同上（正常例）')
wb = openpyxl.load_workbook(io.BytesIO(book(False)))
from openpyxl.worksheet.table import Table
s = wb.create_sheet('表')
for r in [['区', '数'], ['架空1区', 1], ['架空2区', 2]]:
    s.append(r)
t = Table(displayName='T1', ref='A1:B3')
s.add_table(t)
t._initialise_columns()
t.autoFilter.add_filter_column(0, ['架空1区'])
s.row_dimensions[3].hidden = True
s['D1'] = '写真'
from openpyxl.drawing.image import Image as XImage
s.add_image(XImage(io.BytesIO(GPS_JPEG)), 'D3')
put('xlsx-table-image.xlsx', out(wb), 'filter-row', 'doc-image', note='テーブルのフィルター、位置情報付きの写真の貼り付け')

REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
rels = lambda *r: HEAD + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + ''.join(f'<Relationship Id="{i}" Type="{REL}/{t}" Target="{g}"{x}/>' for i, t, g, x in r) + '</Relationships>'
EXT = ' TargetMode="External"'
add_rel = lambda i, t, g, x='': (lambda s: s.replace('</Relationships>', f'<Relationship Id="{i}" Type="{REL}/{t}" Target="{g}"{x}/></Relationships>'))
records = ''.join(f'<r><x v="{i % 2}"/><s v="架空の氏名{i}"/></r>' for i in range(20))
put('xlsx-pivot.xlsx', rezip(book(False), {
    'xl/_rels/workbook.xml.rels': add_rel('rId90', 'pivotCacheDefinition', 'pivotCache/pivotCacheDefinition1.xml'),
    'xl/workbook.xml': lambda s: s.replace('</workbook>', f'<pivotCaches><pivotCache cacheId="1" xmlns:r="{REL}" r:id="rId90"/></pivotCaches></workbook>'),
}, {
    'xl/worksheets/_rels/sheet1.xml.rels': rels(('rId1', 'hyperlink', 'https://example.com/', EXT), ('rId2', 'pivotTable', '../pivotTables/pivotTable1.xml', '')),
    'xl/pivotTables/pivotTable1.xml': f'{HEAD}<pivotTableDefinition xmlns="{MAIN}" name="P" cacheId="1"/>',
    'xl/pivotTables/_rels/pivotTable1.xml.rels': rels(('rId1', 'pivotCacheDefinition', '../pivotCache/pivotCacheDefinition1.xml', '')),
    'xl/pivotCache/pivotCacheDefinition1.xml': f'{HEAD}<pivotCacheDefinition xmlns="{MAIN}" xmlns:r="{REL}" r:id="rId1" recordCount="20"><cacheSource type="worksheet"><worksheetSource ref="A1:B21" sheet="名簿"/></cacheSource><cacheFields count="2"><cacheField name="区"><sharedItems count="2"><s v="架空1区"/><s v="架空2区"/></sharedItems></cacheField><cacheField name="氏名"><sharedItems/></cacheField></cacheFields></pivotCacheDefinition>',
    'xl/pivotCache/_rels/pivotCacheDefinition1.xml.rels': rels(('rId1', 'pivotCacheRecords', 'pivotCacheRecords1.xml', '')),
    'xl/pivotCache/pivotCacheRecords1.xml': f'{HEAD}<pivotCacheRecords xmlns="{MAIN}" count="20">{records}</pivotCacheRecords>',
}), 'pivot', note='集計表の中に元の明細20件')
put('xlsx-external.xlsx', rezip(book(False), {
    'xl/_rels/workbook.xml.rels': lambda s: add_rel('rId91', 'connections', 'connections.xml')(add_rel('rId90', 'externalLink', 'externalLinks/externalLink1.xml')(s)),
    'xl/workbook.xml': lambda s: s.replace('</sheets>', f'</sheets><externalReferences><externalReference xmlns:r="{REL}" r:id="rId90"/></externalReferences>'),
}, {
    'xl/externalLinks/externalLink1.xml': f'{HEAD}<externalLink xmlns="{MAIN}"><externalBook xmlns:r="{REL}" r:id="rId1"><sheetNames><sheetName val="名簿"/></sheetNames><sheetDataSet><sheetData sheetId="0"><row r="1"><cell r="A1" t="str"><v>架空の値</v></cell></row></sheetData></sheetDataSet></externalBook></externalLink>',
    'xl/externalLinks/_rels/externalLink1.xml.rels': rels(('rId1', 'externalLinkPath', 'file:///\\\\example-sv\\kakuu\\meibo.xlsx', EXT)),
    'xl/connections.xml': f'{HEAD}<connections xmlns="{MAIN}"><connection id="1" name="架空DB" type="1"/></connections>',
}), 'link', 'data-model', note='共有フォルダーのブックの参照と、残った値。外部データの接続')
big = openpyxl.Workbook(write_only=True)
s = big.create_sheet('大きな表')
for i in range(3000):
    s.append([f'架空{i}', i, i * 2])
put('xlsx-rows.xlsx', out(big), note='3,000行の正常例')

# ---- Word ----
def doc(risk):
    d = docx.Document()
    d.core_properties.author = '架空太郎'
    d.add_heading('架空の要綱', 1)
    d.add_paragraph('この文書は検証用で、内容はすべて架空です。')
    t = d.add_table(2, 2)
    t.cell(0, 0).text = '項目'
    t.cell(1, 0).text = '架空'
    toc = d.add_paragraph()
    r = toc.add_run('目次の点線')  # 目次に付く webHidden：隠し文字ではない
    r._r.get_or_add_rPr().append(parse_xml(f'<w:webHidden {W}/>'))
    if risk:
        p = d.add_paragraph('負担割合は')
        p._p.append(parse_xml(f'<w:del {W} w:id="1" w:author="架空次郎" w:date="2026-10-01T00:00:00Z"><w:r><w:delText>3割</w:delText></w:r></w:del>'))
        p._p.append(parse_xml(f'<w:ins {W} w:id="2" w:author="架空次郎" w:date="2026-10-01T00:00:00Z"><w:r><w:t>2割</w:t></w:r></w:ins>'))
        r = d.add_paragraph('公開する文。').add_run('隠した文。')
        r.font.hidden = True
        d.add_comment(d.paragraphs[1].runs, '架空の内部コメント', '架空太郎', 'KT')
        d.add_picture(io.BytesIO(GPS_JPEG), width=Mm(60))
        pic = d.paragraphs[-1]._p.xpath('.//pic:blipFill')[0]
        pic.insert(1, parse_xml('<a:srcRect xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" l="30000"/>'))
    return d


DRISK = ['revision', 'hidden-text', 'comment', 'crop', 'doc-image']
put('docx-risk.docx', out(doc(True)), *DRISK, note='変更履歴、隠し文字、コメント、トリミングした位置情報付きの写真')
put('docx-clean.docx', out(doc(False)), note='正常例：目次の webHidden を含む')
put('docx-risk-lo.docx', soffice(out(doc(True)), '.docx', 'docx'), *DRISK, note='LibreOffice で保存し直したもの')
put('docx-clean-lo.docx', soffice(out(doc(False)), '.docx', 'docx'), 'hidden-text', note='同上。LibreOffice は webHidden を本物の隠し文字に変えて保存するため、検出が正しい')
d = doc(False)
st = d.styles.add_style('Kakushi', 1)
st.font.hidden = True
d.add_paragraph('スタイルで隠した文', style='Kakushi')
d.sections[0].header.paragraphs[0]._p.append(parse_xml(f'<w:ins {W} w:id="3" w:author="架空次郎"><w:r><w:t>案</w:t></w:r></w:ins>'))
put('docx-style-header.docx', out(d), 'hidden-text', 'revision', note='スタイルで指定した隠し文字、ヘッダーの変更履歴')
put('docx-template.docx', rezip(out(doc(False)), {'word/settings.xml': lambda s: re.sub(r'(<w:settings[^>]*>)', rf'\1<w:attachedTemplate xmlns:r="{REL}" r:id="rId1"/>', s, count=1)}, {'word/_rels/settings.xml.rels': rels(('rId1', 'attachedTemplate', 'file:///\\\\example-sv\\template\\kakuu.dotx', EXT))}), 'link', note='共有フォルダーのひな形の場所')
d = doc(False)
d.add_paragraph().add_run('白い文字').font.color.rgb = RGBColor(255, 255, 255)
put('docx-white-text.docx', out(d), miss=['hidden-text'], note='白い文字（Wordでは検査していない）')

# ---- PowerPoint ----
def slides(risk):
    p = pptx.Presentation()
    p.core_properties.author = '架空太郎'
    for i in range(3):
        s = p.slides.add_slide(p.slide_layouts[5])
        s.shapes.title.text = f'架空の説明 {i + 1}'
    s = p.slides[0]
    s.notes_slide  # 空のノート：正常
    if risk:
        s.notes_slide.notes_text_frame.text = 'ここだけの話（架空）'
        p.slides[1]._element.set('show', '0')
        b = p.slides[2].shapes.add_textbox(p.slide_width + Emu(100000), 0, Inches(2), Inches(1))
        b.text_frame.text = '枠の外の架空メモ'
        c = CategoryChartData()
        c.categories = ['架空1区', '架空2区']
        c.add_series('件数', (3, 5))
        from pptx.enum.chart import XL_CHART_TYPE
        p.slides[2].shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(1), Inches(2), Inches(5), Inches(4), c)
        h = p.slides[0].shapes.add_textbox(Inches(1), Inches(3), Inches(2), Inches(1))
        h.text_frame.text = '非表示の図形'
        h._element.nvSpPr.cNvPr.set('hidden', '1')
    return p


PRISK = ['note', 'hidden-slide', 'off-slide', 'embedded', 'hidden-shape']
comment = 'http://schemas.openxmlformats.org/presentationml/2006/main'
risky = rezip(out(slides(True)), {'ppt/slides/_rels/slide1.xml.rels': add_rel('rId90', 'comments', '../comments/comment1.xml')}, {'ppt/comments/comment1.xml': f'{HEAD}<p:cmLst xmlns:p="{comment}"><p:cm authorId="0" idx="1"><p:pos x="1" y="1"/><p:text>架空のコメント</p:text></p:cm></p:cmLst>'})
put('pptx-risk.pptx', risky, 'comment', *PRISK, note='ノート、コメント、非表示のスライドと図形、枠外の図形、グラフの元データ')
put('pptx-clean.pptx', out(slides(False)), note='正常例：空のノートを含む')
put('pptx-risk-lo.pptx', soffice(out(slides(True)), '.pptx', 'pptx'), 'note', 'hidden-slide', 'off-slide', 'hidden-shape', note='LibreOffice で保存し直したもの（グラフの元データのブックは、保存時になくなる）')
put('pptx-clean-lo.pptx', soffice(out(slides(False)), '.pptx', 'pptx'), note='同上（正常例）')

# ---- PDF ----
pdfmetrics.registerFont(UnicodeCIDFont('HeiseiKakuGo-W5'))
A4 = (595.28, 841.89)


def pdf(*pages, **kw):
    b = io.BytesIO()
    c = canvas.Canvas(b, pagesize=A4, invariant=1, **kw)
    for p in pages:
        c.setFont('HeiseiKakuGo-W5', 14)
        p(c)
        c.showPage()
    c.save()
    return b.getvalue()


def body(c, name='架空花子', extra=''):
    c.drawString(72, 760, '架空の通知書（検証用）')
    c.drawString(72, 720, '氏名：')
    if name:
        c.drawString(120, 720, name)
    c.drawString(72, 690, '本文は架空の内容です。' + extra)


def black(c, x=116, y=714, w=80, h=20):
    c.setFillGray(0)
    c.rect(x, y, w, h, stroke=0, fill=1)


def covered(c):
    body(c)
    black(c)


def scan(size=(1000, 1400), hide=False):
    s = Image.new('L', size, 250)
    d = ImageDraw.Draw(s)
    f = ImageFont.truetype(FONT, 34)
    d.text((120, 150), '架空の通知書（スキャン）', font=f, fill=20)
    d.text((120, 220), '氏名：架空花子', font=f, fill=20)
    if hide:
        d.rectangle([215, 215, 400, 260], fill=0)
    return s


def scanned(c, hide=False, ocr=True, box=False):
    c.drawImage(ImageReader(scan(hide=hide)), 0, 0, *A4)
    if ocr:
        t = c.beginText(72, 700)
        t.setTextRenderMode(3)
        t.textOut('氏名：架空花子')
        c.drawText(t)
    if box:
        black(c, 125, 680, 115, 30)


def white(c):
    body(c)
    c.setFillGray(1)
    c.drawString(72, 600, '白い文字で書いた架空の内容')


def clean(c):
    """紛らわしい正常例：見出しの帯、網掛け、蛍光ペン、取り消し線、下線、写真の上の文字、正しい墨消し"""
    body(c, name='')
    black(c)
    c.setFillColorRGB(0.12, 0.3, 0.47)
    c.rect(72, 640, 450, 26, stroke=0, fill=1)
    c.setFillGray(1)
    c.drawString(80, 647, '白抜きの見出し')
    c.setFillGray(0.85)
    c.rect(72, 600, 450, 24, stroke=1, fill=1)
    c.setFillGray(0)
    c.drawString(80, 606, '網掛けの表の行')
    c.drawString(72, 570, '蛍光ペンを引いた文')
    c.saveState()
    c.setFillColorRGB(1, 1, 0)
    c.setFillAlpha(0.4)
    c.rect(72, 566, 130, 18, stroke=0, fill=1)
    c.restoreState()
    c.drawString(72, 540, '取り消し線の文')
    c.setLineWidth(1)
    c.line(72, 545, 170, 545)
    c.rect(72, 510, 120, 0.7, stroke=0, fill=1)
    c.drawString(72, 512, '下線の文')
    c.drawImage(ImageReader(picture('')), 72, 250, 300, 200)
    c.setFillGray(0.1)
    c.rect(72, 250, 300, 30, stroke=0, fill=1)
    c.setFillGray(1)
    c.drawString(80, 259, '写真の説明の帯')


put('pdf-risk.pdf', pdf(covered, white, lambda c: scanned(c, hide=True)), 'pdf-covered', 'pdf-same-color', 'pdf-invisible', note='黒い四角の下の文字、白い文字、黒塗りした画像に残るOCRの文字')
put('pdf-clean.pdf', pdf(clean), note='正常例：文字を消した墨消し、帯、網掛け、蛍光ペン、取り消し線など')


def edit(data, fn):
    w = pypdf.PdfWriter(clone_from=io.BytesIO(data))
    fn(w)
    b = io.BytesIO()
    w.write(b)
    return b.getvalue()


def annot(kind, rect, look=None, **extra):
    a = DictionaryObject({NameObject('/Type'): NameObject('/Annot'), NameObject('/Subtype'): NameObject(kind), NameObject('/Rect'): ArrayObject(map(FloatObject, rect)), NameObject('/F'): NumberObject(4), **{NameObject('/' + k): v for k, v in extra.items()}})
    return a, look


def add_annot(w, a, look):
    if look is not None:
        s = StreamObject()
        s.set_data(look.encode())
        x0, y0, x1, y1 = a['/Rect']
        s.update({NameObject('/Type'): NameObject('/XObject'), NameObject('/Subtype'): NameObject('/Form'), NameObject('/BBox'): ArrayObject(map(FloatObject, [0, 0, x1 - x0, y1 - y0]))})
        a[NameObject('/AP')] = DictionaryObject({NameObject('/N'): w._add_object(s)})
    page = w.pages[0]
    page[NameObject('/Annots')] = ArrayObject([*page.get('/Annots', []), w._add_object(a)])


box = lambda w: add_annot(w, *annot('/Square', (116, 714, 196, 734), '0 g 0 0 80 20 re f'))
put('pdf-annot-box.pdf', edit(pdf(body), box), 'pdf-covered', 'pdf-annot', note='注釈の黒い四角で隠した文字')
put('pdf-redact.pdf', edit(pdf(body), lambda w: add_annot(w, *annot('/Redact', (116, 714, 196, 734), '1 0 0 RG 0 0 80 20 re S'))), 'pdf-redact', note='墨消しの範囲を指定しただけ')
put('pdf-marker.pdf', edit(pdf(body), lambda w: add_annot(w, *annot('/Ink', (110, 710, 200, 738), '0 0 0 RG 18 w 4 14 m 40 15 l 86 14 l S'))), 'pdf-covered', 'pdf-annot', note='太い手書きの線で塗ったもの')
put('pdf-image-box.pdf', pdf(lambda c: (body(c), c.drawImage(ImageReader(Image.new('RGB', (40, 10), '#111')), 116, 714, 80, 20))), 'pdf-covered', note='黒い画像を貼って隠した文字')
put('pdf-white-box.pdf', pdf(lambda c: (body(c), c.setFillGray(1), c.rect(116, 712, 80, 22, stroke=0, fill=1), c.setFillGray(0), c.drawString(120, 720, '○○○○'))), 'pdf-covered', note='白い四角で消し、上から打ち直したもの')
put('pdf-black-on-black.pdf', pdf(lambda c: (black(c), body(c))), 'pdf-same-color', note='黒い四角の上の黒い文字')
put('pdf-rounded.pdf', pdf(lambda c: (body(c), c.setFillGray(0), c.roundRect(114, 712, 84, 24, 6, stroke=0, fill=1))), 'pdf-covered', note='角の丸い黒い図形')


def rotated(c):
    c.saveState()
    c.translate(300, 400)
    c.rotate(30)
    c.drawString(0, 0, '架空の氏名')
    black(c, -4, -6, 90, 22)
    c.restoreState()


put('pdf-rotated.pdf', pdf(lambda c: (body(c, ''), rotated(c))), 'pdf-covered', note='斜めの文字と図形')
from reportlab.pdfbase.ttfonts import TTFont
pdfmetrics.registerFont(TTFont('IPAG', FONT))


def vertical(c):
    f = UnicodeCIDFont('HeiseiMin-W3', isVertical=True)
    pdfmetrics.registerFont(f)
    c.setFont(f.fontName, 14)
    c.drawString(400, 760, '架空の告示')
    c.drawString(370, 760, '氏名架空花子')
    black(c, 360, 674, 20, 58)


put('pdf-vertical.pdf', pdf(vertical), 'pdf-covered', note='縦書き')
put('pdf-embedded-font.pdf', pdf(lambda c: (c.setFont('IPAG', 14), covered(c))), 'pdf-covered', note='フォントを埋め込んだPDF')
put('pdf-scan-box.pdf', pdf(lambda c: scanned(c, ocr=False, box=True)), 'pdf-over-image', note='スキャン画像の上に黒い四角を重ねたもの')
put('pdf-scan-clean.pdf', pdf(lambda c: scanned(c, ocr=False, hide=True)), note='画像そのものを黒く塗ったもの（正しい処理）')


def crop(w):
    w.pages[0].cropbox = pypdf.generic.RectangleObject((0, 0, 595, 700))


put('pdf-crop.pdf', edit(pdf(body), crop), 'pdf-outside', note='切り抜きで隠した文字')


def layer(w):
    ocg = w._add_object(DictionaryObject({NameObject('/Type'): NameObject('/OCG'), NameObject('/Name'): TextStringObject('memo')}))
    w._root_object[NameObject('/OCProperties')] = DictionaryObject({NameObject('/OCGs'): ArrayObject([ocg]), NameObject('/D'): DictionaryObject({NameObject('/OFF'): ArrayObject([ocg]), NameObject('/Order'): ArrayObject([ocg])})})
    page = w.pages[0]
    page['/Resources'][NameObject('/Properties')] = DictionaryObject({NameObject('/L0'): ocg})
    s = StreamObject()
    s.set_data(b'/OC /L0 BDC ' + page.get_contents().get_data() + b' EMC')
    page[NameObject('/Contents')] = w._add_object(s)


put('pdf-layer.pdf', edit(pdf(body), layer), 'pdf-layer', note='非表示のレイヤー')
put('pdf-attach.pdf', edit(pdf(lambda c: body(c, '')), lambda w: (w.add_attachment('kakuu.txt', '架空'.encode()), add_annot(w, *annot('/Text', (300, 700, 320, 720), Contents=TextStringObject('架空のメモ'))))), 'pdf-attach', 'pdf-annot', note='添付ファイルとメモ')


def appended(data):
    """追記保存：元の内容を残したまま、プロパティだけを後ろに書き足す"""
    size, root = re.search(rb'/Size (\d+)', data)[1], re.search(rb'/Root (\d+ 0 R)', data)[1]
    prev = re.search(rb'startxref\s+(\d+)', data)[1]
    new = data + size + b' 0 obj\n<</Producer (kakuu)>>\nendobj\n'
    return new + b'xref\n%s 1\n%010d 00000 n \ntrailer\n<</Size %d/Root %s/Info %s 0 R/Prev %s>>\nstartxref\n%d\n%%%%EOF\n' % (size, len(data), int(size) + 1, root, size, prev, len(new))


put('pdf-old.pdf', appended(pdf(body)), 'pdf-old', note='追記保存')
FIELD = {'FT': NameObject('/Tx'), 'T': TextStringObject('a'), 'V': TextStringObject('架空')}


def field(w):
    a, _ = annot('/Widget', (300, 600, 400, 620), **FIELD)
    a[NameObject('/F')] = NumberObject(2)
    add_annot(w, a, None)
    w._root_object[NameObject('/AcroForm')] = DictionaryObject({NameObject('/Fields'): ArrayObject([w.pages[0]['/Annots'][0].indirect_reference])})


put('pdf-field.pdf', edit(pdf(lambda c: body(c, '')), field), 'pdf-field', note='非表示の入力欄の値')

# Word で黒い網掛け・黒い蛍光ペンを付け、PDFにしたもの（LibreOffice で変換）
d = docx.Document()
d.add_paragraph('架空の議事録')
p = d.add_paragraph('発言者：')
r = p.add_run('架空花子')
r.font.highlight_color = WD_COLOR_INDEX.BLACK
p = d.add_paragraph('連絡先：')
r = p.add_run('0000-00-0000')
r._r.get_or_add_rPr().append(parse_xml(f'<w:shd {W} w:val="clear" w:color="auto" w:fill="000000"/>'))
r.font.color.rgb = RGBColor(0, 0, 0)
put('pdf-word-highlight.pdf', soffice(out(d), '.docx', 'pdf'), 'pdf-same-color', note='Word の黒い蛍光ペン・網掛けをPDFにしたもの')
put('pdf-from-docx.pdf', soffice(out(doc(False)), '.docx', 'pdf'), note='正常例：WordからのPDF')
put('pdf-from-pptx.pdf', soffice(out(slides(False)), '.pptx', 'pdf'), note='正常例：PowerPointからのPDF')
p = slides(False)
s = p.slides[1]
t = s.shapes.add_textbox(Inches(1), Inches(2), Inches(4), Inches(1))
t.text_frame.text = '架空の秘密'
from pptx.dml.color import RGBColor as PRGB
b = s.shapes.add_shape(1, Inches(0.9), Inches(1.9), Inches(4), Inches(0.8))
b.fill.solid()
b.fill.fore_color.rgb = PRGB(0, 0, 0)
put('pdf-pptx-box.pdf', soffice(out(p), '.pptx', 'pdf'), 'pdf-covered', note='PowerPoint で黒い四角を重ね、PDFにしたもの')
put('pptx-box.pptx', out(p), miss=['pdf-covered'], note='同じスライドの元ファイル（図形の下の文字は、PDFでしか検査していない）')

# 見つけられないと分かっているもの
def outlined(c):
    """文字を図形（アウトライン）にしてから黒い四角を重ねたもの"""
    body(c, '')
    from fontTools.pens.reportLabPen import ReportLabPen
    from fontTools.ttLib import TTFont as FT
    f = FT(FONT)
    g = f.getGlyphSet()
    x = 120
    for ch in '架空花子':
        pen = ReportLabPen(g)
        g[f.getBestCmap()[ord(ch)]].draw(pen)
        c.saveState()
        c.translate(x, 720)
        c.scale(14 / f['head'].unitsPerEm, 14 / f['head'].unitsPerEm)
        path = c.beginPath()
        for op, *a in _ops(pen.path):
            getattr(path, op)(*a)
        c.drawPath(path, stroke=0, fill=1)
        c.restoreState()
        x += 14
    black(c)


def _ops(path):
    n = {0: ('moveTo', 2), 1: ('lineTo', 2), 2: ('curveTo', 6), 3: ('close', 0)}
    i = 0
    for o in path.operators:
        name, k = n[o]
        yield (name, *path.points[i:i + k])
        i += k


put('pdf-outlined.pdf', pdf(outlined), miss=['pdf-covered'], note='図形に変えた文字の上の黒い四角')
(TMP / 'g.jpg').write_bytes(GPS_JPEG)
put('pdf-photo-gps.pdf', pdf(lambda c: (body(c, ''), c.drawImage(str(TMP / 'g.jpg'), 72, 300, 300, 200))), miss=['gps'], note='PDFに入った写真の位置情報')
put('pdf-half-box.pdf', pdf(lambda c: (body(c), black(c, 116, 714, 80, 9))), miss=['pdf-covered'], note='文字の下半分だけを隠す四角')

# ---- 読めないもの ----
put('locked.pdf', edit(pdf(body), lambda w: w.encrypt('kakuu', algorithm='AES-256')), error='encrypted', note='開くためのパスワード')
put('pdf-owner-only.pdf', edit(pdf(covered), lambda w: w.encrypt('', 'kakuu', algorithm='AES-128')), 'pdf-covered', note='コピー禁止だけのPDF（開けるので検査できる）')
from msoffcrypto.format.ooxml import OOXMLFile
b = io.BytesIO()
OOXMLFile(io.BytesIO(book(True))).encrypt('kakuu', b)
put('locked.xlsx', b.getvalue(), error='encrypted', note='開くためのパスワード（Office形式）')
put('old.xls', soffice(book(True), '.xlsx', 'xls'), error='unsupported', note='古い形式')
put('open.ods', soffice(book(True), '.xlsx', 'ods'), error='unsupported', note='OpenDocument')
put('text.txt', 'ただの文字'.encode(), error='unsupported', note='対応していない形式')
put('empty.pdf', b'', error='broken', note='空のファイル')
x = out(doc(True))
put('broken.docx', x[:len(x) // 2], error='broken', note='途中で切れたファイル')
x = pdf(covered)
put('cut.pdf', x[:len(x) // 3], error='broken', note='途中で切れたPDF')
put('pdf-as.docx', pdf(covered), 'pdf-covered', note='拡張子が違う（中身で見分ける）')
x = bytearray(rezip(book(True), compress=zipfile.ZIP_STORED))
i = x.index(b'<sheetData>')
x[i + 40] ^= 0x15
put('xlsx-bad-crc.xlsx', bytes(x), 'hidden-sheet', 'comment', gap=True, note='シートの一部が化けている（ほかのシートは検査する）')
# 展開すると巨大になるもの。申告の大きさも小さく偽る
b = io.BytesIO()
src = zipfile.ZipFile(io.BytesIO(out(doc(False))))
with zipfile.ZipFile(b, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for i in src.infolist():
        if i.filename == 'word/document.xml':
            with z.open(i.filename, 'w', force_zip64=False) as f:
                f.write(f'<?xml version="1.0"?><w:document {W}><w:body>'.encode())
                blank = (b'<w:t>' + b'a' * 19989 + b'</w:t>') * 60
                for _ in range(700):
                    f.write(blank)
                f.write(b'</w:body></w:document>')
        else:
            z.writestr(i.filename, src.read(i))
x = bytearray(b.getvalue())
i = x.index(b'word/document.xml', x.index(b'PK\x01\x02')) - 46
x[i + 24:i + 28] = struct.pack('<I', 1000)
put('docx-bomb.docx', bytes(x), gap=True, note='展開すると840MB（申告は1,000バイト）')
put('docx-dtd.docx', rezip(out(doc(False)), {'word/document.xml': lambda s: re.sub(r'(<\?xml[^>]*\?>)', r'\1<!DOCTYPE x [<!ENTITY a "aaaaaaaaaa">]>', s)}), gap=True, note='実体展開を含むXML')

(BASE / 'test-data' / 'expected.json').write_text(json.dumps(dict(sorted(expected.items())), ensure_ascii=False, indent=1) + '\n')
shutil.rmtree(TMP, ignore_errors=True)
print(len(expected), 'files')
