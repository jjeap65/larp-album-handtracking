"""
Contact sheet: cada estilo renderizado en 4 rectángulos (ancho, alto,
cuadrado y chico) sobre el frame de prueba. Sirve para revisar que un estilo
nuevo o modificado se adapte bien a cualquier rectángulo.

    python tools/contact_sheet.py        →  docs/contact_sheet.jpg
"""

from __future__ import annotations

import sys
import time
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import config as C  # noqa: E402
from album_styles import build_arts  # noqa: E402
from tools.standin import make_standin  # noqa: E402
from vision import PersonSegmenter, ensure_model  # noqa: E402

SIZES = [(560, 300), (300, 520), (420, 420), (160, 120)]


def main() -> None:
    frame = make_standin()
    seg = PersonSegmenter(ensure_model(C.SEG_MODEL_PATH, C.SEG_MODEL_URL))
    mask = seg.segment(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB), 0)
    seg.close()

    rows = []
    for album, art in zip(C.ALBUMS, build_arts(C.ALBUMS)):
        tiles = []
        for w, h in SIZES:
            x0, y0 = C.FRAME_W // 2 - w // 2, 330 - h // 2
            crop, mcrop = frame[y0:y0 + h, x0:x0 + w], mask[y0:y0 + h, x0:x0 + w]
            art.render(crop, mcrop, 0.0)  # calienta OpenCV y la caché de capas estáticas
            t0 = time.perf_counter()
            out = art.render(crop, mcrop, 0.0)
            ms = (time.perf_counter() - t0) * 1000
            tile = np.full((560, w + 20, 3), 40, np.uint8)
            tile[30:30 + h, 10:10 + w] = out
            cv2.putText(tile, f"{w}x{h}  {ms:.0f} ms", (10, 20), cv2.FONT_HERSHEY_SIMPLEX,
                        0.45, (200, 200, 200), 1, cv2.LINE_AA)
            tiles.append(tile)
        row = np.hstack(tiles)
        label = f"{album.label} ({album.style})"
        cv2.putText(row, label, (row.shape[1] - 260, 550), cv2.FONT_HERSHEY_SIMPLEX,
                    0.55, album.frame_color, 1, cv2.LINE_AA)
        rows.append(row)

    width = max(r.shape[1] for r in rows)
    sheet = np.vstack([np.pad(r, ((0, 0), (0, width - r.shape[1]), (0, 0))) for r in rows])
    sheet = cv2.resize(sheet, None, fx=0.6, fy=0.6, interpolation=cv2.INTER_AREA)
    out = ROOT / "docs" / "contact_sheet.jpg"
    cv2.imwrite(str(out), sheet, [cv2.IMWRITE_JPEG_QUALITY, 88])
    print("contact sheet →", out)


if __name__ == "__main__":
    main()
