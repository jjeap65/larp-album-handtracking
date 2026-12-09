"""
Preview del collage completo usando el pipeline real (`App.step`), con el
frame de prueba como webcam y dos manos sintéticas dibujando el rectángulo
verde. Estampa un disco por cada estilo del mazo.

    python tools/preview.py        →  docs/preview.png
"""

from __future__ import annotations

import sys
from pathlib import Path

import cv2

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import config as C  # noqa: E402
from main import App  # noqa: E402
from tools.standin import make_standin  # noqa: E402
from tools.synthetic_hands import OPEN, PINCH, make_hand  # noqa: E402

# Rectángulos pensados para el frame de prueba (rostro, brazo, cabeza, hombro).
# Si hay más discos que rectángulos, se repiten corridos.
CARD_RECTS = [
    (690, 60, 1010, 330),
    (70, 250, 450, 690),
    (350, 20, 700, 400),
    (880, 330, 1235, 650),
]


def main() -> None:
    frame = make_standin()
    app = App()
    hands = [make_hand(OPEN, 330, 705, scale=62), make_hand(PINCH, 1120, 520, scale=62, mirror=True)]
    app.tracker.detect = lambda rgb, ts: hands  # manos simuladas

    for i in range(len(C.ALBUMS)):
        x0, y0, x1, y1 = CARD_RECTS[i % len(CARD_RECTS)]
        shift = 40 * (i // len(CARD_RECTS))
        app.collage.stamp((x0 + shift, y0 + shift, x1 + shift, y1 + shift), 0.0)

    out = None
    for k in range(30):  # varios frames para estabilizar FPS y suavizados
        out = app.step(frame, 6.0 + k / 30)
    app.close()
    path = ROOT / "docs" / "preview.png"
    cv2.imwrite(str(path), out)
    print("preview →", path)


if __name__ == "__main__":
    main()
