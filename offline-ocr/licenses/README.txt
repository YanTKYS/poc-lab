同梱している他者の著作物

PP-OCRv6 small（文字の位置・文字の読み取りのモデル、文字の一覧）
  著作権：PaddleOCR の権利者（Baidu ほか）。Apache License 2.0。
  公式の配布元：https://huggingface.co/PaddlePaddle/PP-OCRv6_small_det_onnx
                https://huggingface.co/PaddlePaddle/PP-OCRv6_small_rec_onnx
  RapidOCR 3.10.1 の配布物から取得（pp-LICENSE.txt、pp-MODEL_LICENSES.txt）。
  変更：Converted from an official PaddleOCR model to ONNX and packaged for use with RapidOCR.
        このPoCでは、ファイル名を変え、モデルの付属情報にある文字の一覧を別ファイル（pp-dict.txt）にした。

ONNX Runtime Web 1.31.1
  Copyright (c) Microsoft Corporation. MIT License（onnxruntime-LICENSE.txt、onnxruntime-ThirdPartyNotices.txt）。

Tesseract.js 7.0.0、tesseract.js-core 7.0.0（Tesseract OCR、Leptonica などを含む）
  Apache License 2.0（tesseract.js-LICENSE.txt、tesseract.js-core-LICENSE.txt）。Leptonica は BSD 2-Clause（leptonica-LICENSE.txt）。

Tesseract の日本語データ（jpn、jpn_vert の 4.0.0_best_int）
  npm の @tesseract.js-data から取得（パッケージの表示は MIT）。元の tesseract-ocr/tessdata_best は Apache License 2.0。

PDF.js 4.10.38
  Apache License 2.0（pdfjs-LICENSE.txt）。

NDLOCR-Lite v2（OCR_NDL=1 でビルドしたときだけ同梱）
  国立国会図書館。CC BY 4.0（ndl-LICENCE.txt）。https://github.com/ndl-lab/ndlocr-lite
  変更：モデルはそのまま。前処理・後処理を JavaScript に書き直し、読み順は独自の方法にしている。
  レイアウト認識のモデルは DINOv3 を蒸留したもので、DINOv3 のライセンスも守る必要がある。
  https://github.com/facebookresearch/dinov3/blob/main/LICENSE.md
