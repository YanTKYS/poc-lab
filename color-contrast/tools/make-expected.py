"""計算の照合に使う値（test-data/expected.json）を、別の実装で作る。src/color.js の係数や式は使わない。

    pip install colorspacious==1.1.2 wcag-contrast-ratio==0.9 colour-science==0.4.7
    python color-contrast/tools/make-expected.py

- P型・D型: colorspacious（Machado ほか 2009、程度100）
- T型: Brettel ほか (1997) を、波長485nm・660nm と白の位置からその場で計算する（下の tritanopia）。
  PyPI の daltonlens 0.1.5 は Judd-Vos の補正が入る前の版で、値が最大4段階ずれるため使わない
- グレースケール: colour-science の sRGB の伝達関数と相対輝度
- コントラスト比: wcag-contrast-ratio
"""
import itertools
import json
import random
from pathlib import Path

import colour
import numpy as np
import wcag_contrast_ratio
from colorspacious import cspace_convert


def tritanopia(linear):
    """S錐体の値を、白と485nm・白と660nmを通る2つの面のどちらかの上の値に置き換える。"""
    # 線形の sRGB → Judd-Vos 補正した XYZ（Viénot ほか 1999 と同じく、原色と白だけを補正した近似）
    xyz = np.array([[0.409568, 0.355041, 0.179167], [0.213389, 0.706743, 0.079868], [0.0186297, 0.114620, 0.912367]])
    # 補正した XYZ → LMS（Smith & Pokorny 1975）
    lms = np.array([[0.15514, 0.54312, -0.03286], [-0.15514, 0.45684, 0.03286], [0, 0, 0.01608]])
    cmfs = colour.colorimetry.MSDS_CMFS["CIE 1931 2 Degree Standard Observer"]

    def anchor(nm):  # Vos (1978) の式で、CIE 1931 の色度を補正する
        x, y = (np.array(cmfs[nm]) / np.sum(cmfs[nm]))[:2]
        d = 0.03845 * x + 0.01496 * y + 1
        x, y = (1.0271 * x - 0.00008 * y - 0.00009) / d, (0.00376 * x + 1.0072 * y + 0.00764) / d
        return lms @ np.array([x / y, 1, (1 - x - y) / y])

    to_lms = lms @ xyz
    white = to_lms.sum(1)
    values = linear @ to_lms.T
    planes = [np.cross(white, anchor(nm)) for nm in (485, 660)]
    s485, s660 = (-(values[:, 0] * n[0] + values[:, 1] * n[1]) / n[2] for n in planes)
    # 485nm 側か 660nm 側かは、L と M の比を白と比べて決める
    values[:, 2] = np.where(values[:, 0] * white[1] < values[:, 1] * white[0], s485, s660)
    return values @ np.linalg.inv(to_lms).T


random.seed(93)
grid = list(itertools.product((0, 64, 128, 192, 255), repeat=3))
colors = grid + [tuple(random.randrange(256) for _ in range(3)) for _ in range(75)]
rgb = np.array(colors, dtype=np.uint8)
hexes = lambda a: ["#%02X%02X%02X" % tuple(int(v) for v in row) for row in a]
to8 = lambda a: np.floor(np.clip(a, 0, 1) * 255 + 0.5).astype(int)

cvd = lambda kind: to8(cspace_convert(rgb / 255, {"name": "sRGB1+CVD", "cvd_type": kind, "severity": 100}, "sRGB1"))
linear = colour.models.eotf_sRGB(rgb / 255)
tritan = to8(colour.models.eotf_inverse_sRGB(np.clip(tritanopia(linear), 0, 1)))
gray = to8(colour.models.eotf_inverse_sRGB(linear @ np.array([0.2126, 0.7152, 0.0722])))

views = {h: list(v) for h, *v in zip(hexes(rgb), hexes(cvd("protanomaly")), hexes(cvd("deuteranomaly")), hexes(tritan), hexes(np.repeat(gray[:, None], 3, 1)))}
pairs = [("#000000", "#FFFFFF"), ("#777777", "#FFFFFF"), ("#767676", "#FFFFFF"), ("#949494", "#FFFFFF"), ("#959595", "#FFFFFF"), ("#1B1F24", "#1B1F24")]
pairs += [tuple(hexes([random.choice(colors), random.choice(colors)])) for _ in range(60)]
frac = lambda h: tuple(int(h[i:i + 2], 16) / 255 for i in (1, 3, 5))
ratios = [[a, b, round(wcag_contrast_ratio.rgb(frac(a), frac(b)), 6)] for a, b in pairs]

out = Path(__file__).parent.parent / "test-data" / "expected.json"
row = lambda v: json.dumps(v, ensure_ascii=False)
out.write_text('{\n"views": {\n' + ",\n".join(f"{row(k)}: {row(v)}" for k, v in views.items()) + '\n},\n"ratios": [\n' + ",\n".join(map(row, ratios)) + "\n]\n}\n", encoding="utf-8")
print(len(views), "色", len(ratios), "組")
