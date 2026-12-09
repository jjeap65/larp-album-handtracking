"""
Frame de prueba que reemplaza a la webcam cuando no hay cámara.

Usa la foto de la portada 02 (una persona sobre fondo claro) en gris neutro,
sin el logo, el título ni el sticker (borrados con inpainting), centrada en
un frame de 1280x720. Sirve para que la segmentación de persona y los
estilos tengan un sujeto real.
"""

from __future__ import annotations

import sys
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import album_styles as A  # noqa: E402
import config as C  # noqa: E402

PA_BOX_02 = (1625, 1590, 1955, 1810)  # sticker de la portada 02 (x0, y0, x1, y1)


def make_standin() -> np.ndarray:
    src = cv2.imread(str(C.COVERS_DIR / "02.jpg"))
    sepia = A.SepiaArt(src, A.Sticker(), A.Grain())  # reutiliza sus máscaras de texto

    mask = np.zeros(src.shape[:2], np.uint8)
    x0, y0, x1, y1 = A.SEPIA_LOGO_BOX
    mask[y0:y1, x0:x1] = (sepia.logo_a > 0.05) * 255
    x0, y0, x1, y1 = A.SEPIA_TITLE_BOX
    mask[y0:y1, x0:x1] = (sepia.title_a > 0.05) * 255
    x0, y0, x1, y1 = PA_BOX_02
    mask[y0:y1, x0:x1] = 255
    clean = cv2.inpaint(src, cv2.dilate(mask, np.ones((9, 9), np.uint8)), 7, cv2.INPAINT_TELEA)

    gray = cv2.cvtColor(clean, cv2.COLOR_BGR2GRAY)
    person = cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR).astype(np.float32) * np.array([0.93, 1.0, 1.05])
    frame = np.empty((C.FRAME_H, C.FRAME_W, 3), np.uint8)
    frame[:] = (150, 160, 172)
    side = C.FRAME_H
    x = (C.FRAME_W - side) // 2
    frame[:, x:x + side] = cv2.resize(np.clip(person, 0, 255).astype(np.uint8), (side, side))
    return frame


if __name__ == "__main__":
    out = Path(__file__).resolve().parents[1] / "docs" / "standin.png"
    cv2.imwrite(str(out), make_standin())
    print("frame de prueba →", out)
