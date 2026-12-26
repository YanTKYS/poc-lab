"""検証用の架空PDFを作る（要 reportlab・pypdf・Pillow と IPAゴシック）。

  python3 qpdf-wasm/tools/make-samples.py

samples/ は公開する見本、test-data/ は自動テストだけで使う入力（公開しない）。
氏名・番地・番号はすべて架空。
"""
import io
import random
from pathlib import Path

from PIL import Image, ImageDraw
from pypdf import PdfReader, PdfWriter
from pypdf.generic import RectangleObject
from reportlab.lib.pagesizes import A3, A4, landscape
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

ROOT = Path(__file__).resolve().parent.parent
FONT = '/usr/share/fonts/opentype/ipafont-gothic/ipag.ttf'
pdfmetrics.registerFont(TTFont('IPAGothic', FONT))
pdfmetrics.registerFont(UnicodeCIDFont('HeiseiMin-W3'))

BODY = [
    '（検証用・架空の文書です。実在の処分や送達とは関係ありません）', '',
    '架空市告示第０００号', '', '公示送達', '',
    '次の書類は、送達を受けるべき者の住所が明らかでないため、公示送達します。', '',
    '一　書類の名称　　　検証用通知書（架空）',
    '二　送達を受ける者　見本　太郎（架空）',
    '三　最後の住所　　　架空市見本町０番地',
    '四　保管場所　　　　架空市役所　検証課',
]


def doc(path, pagesize=A4, **kw):
    # 作り直しても同じバイト列になるようにする
    return canvas.Canvas(str(path), pagesize=pagesize, invariant=1, **kw)


def write_body(c, font, height, lines=BODY):
    c.setFont(font, 12)
    for i, line in enumerate(lines):
        c.drawString(72, height - 90 - i * 22, line)


def picture(seed, mode='RGB'):
    rnd = random.Random(seed)
    im = Image.new('RGB', (480, 320), 'white')
    d = ImageDraw.Draw(im)
    for _ in range(60):
        x, y = rnd.randrange(480), rnd.randrange(320)
        d.ellipse([x, y, x + 60, y + 40], fill=tuple(rnd.randrange(90, 255) for _ in range(3)))
    d.rectangle([4, 4, 475, 315], outline='black', width=4)
    return im.convert(mode)


def jpeg(im):
    b = io.BytesIO()
    im.save(b, 'JPEG', quality=80)
    b.seek(0)
    return ImageReader(b)


def notice(path):
    """公示送達を模した1ページ。日本語フォントを埋め込む（文字コードの対応表あり）"""
    c = doc(path)
    c.setTitle('検証用の架空文書')
    write_body(c, 'IPAGothic', A4[1])
    c.save()


def mixed(path):
    """埋め込みなしの日本語CIDフォント、JPEG・可逆圧縮の画像、図形、横向き・A3・回転のページ"""
    c = doc(path)
    write_body(c, 'HeiseiMin-W3', A4[1])
    c.showPage()
    c.setPageSize(landscape(A4))
    c.setFont('IPAGothic', 14)
    c.drawString(60, 540, '二ページ目：文字と画像の混在（架空の図）')
    c.drawImage(jpeg(picture(1)), 60, 230, 360, 240)
    c.drawImage(ImageReader(picture(2)), 450, 230, 300, 200)
    c.setStrokeColorRGB(0.2, 0.3, 0.7)
    c.rect(60, 80, 690, 110)
    c.setFont('Helvetica', 11)
    c.drawString(72, 160, 'Sample text (fictional) 0123456789')
    c.showPage()
    c.setPageSize(A3)
    c.setFont('IPAGothic', 18)
    c.drawString(80, 1100, '三ページ目：Ａ３の用紙')
    c.showPage()
    c.setPageSize(A4)
    c.setPageRotation(90)
    write_body(c, 'IPAGothic', A4[1], ['四ページ目：九十度回転したページ', '架空の文字列です。'])
    c.save()


def image_only(path):
    c = doc(path)
    c.drawImage(jpeg(picture(3)), 72, 300, 450, 300)
    c.save()


def encrypted(src, path, user, owner):
    w = PdfWriter(clone_from=PdfReader(src))
    w.encrypt(user_password=user, owner_password=owner, algorithm='AES-128', permissions_flag=-3904)
    w.write(path)


def many(path, pages=60):
    c = doc(path)
    for p in range(pages):
        write_body(c, 'IPAGothic', A4[1], [f'{p + 1}ページ目（架空）'] + BODY[4:])
        c.drawImage(jpeg(picture(100 + p)), 72, 120, 300, 200)
        c.showPage()
    c.save()


if __name__ == '__main__':
    out, data = ROOT / 'samples', ROOT / 'test-data'
    for d in (out, data):
        d.mkdir(exist_ok=True)
    notice(out / 'notice.pdf')
    mixed(out / 'mixed.pdf')
    image_only(data / 'image-only.pdf')
    encrypted(out / 'notice.pdf', data / 'open-password.pdf', 'test-open', 'test-owner')
    encrypted(out / 'notice.pdf', data / 'restricted.pdf', '', 'test-owner')
    raw = (out / 'notice.pdf').read_bytes()
    # 相互参照表の位置だけを壊す（読み直しで復元できる軽い破損）
    at = raw.rindex(b'startxref')
    (data / 'broken-xref.pdf').write_bytes(raw[:at] + b'startxref\n1\n%%EOF\n')
    (data / 'truncated.pdf').write_bytes(raw[: len(raw) // 3])
    (data / 'not-pdf.pdf').write_bytes('これはPDFではありません（架空）\n'.encode() * 20)
