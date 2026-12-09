"""
Exporta a `web/assets/` todo lo que la versión web necesita de la versión
Python, para que ambas compartan una sola fuente de verdad:

  * texturas e imágenes recortadas de las portadas (sticker, lienzo, logo,
    título, grietas, gradiente),
  * LUTs de color aprendidas (256×1),
  * `albums.json`: los discos de `config.ALBUMS` (colores en RGB),
  * `layout.json`: el `LAYOUT` de cada estilo + constantes de la app.

Ejecutar cada vez que cambie una portada, un `LAYOUT` o `config.py`:

    python tools/export_web_assets.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import album_styles as A  # noqa: E402
import config as C  # noqa: E402

OUT = ROOT / "web" / "assets"


def rgb(bgr) -> list[int]:
    b, g, r = (int(v) for v in bgr)
    return [r, g, b]


def to_json_layout(layout: dict) -> dict:
    """Convierte claves `*_bgr` en `*_rgb` (la web trabaja en RGB)."""
    out = {}
    for k, v in layout.items():
        if isinstance(v, dict):
            out[k] = to_json_layout(v)
        elif k.endswith("_bgr"):
            out[k[:-4] + "_rgb"] = rgb(v)
        else:
            out[k] = v
    return out


def write_rgba(path: Path, bgr: np.ndarray, alpha: np.ndarray) -> None:
    a = np.clip(alpha * 255, 0, 255).astype(np.uint8)
    cv2.imwrite(str(path), np.dstack([bgr, a]))


def write_lut(path: Path, lut: np.ndarray) -> None:
    cv2.imwrite(str(path), lut.reshape(1, 256, 3))


def make_icon(size: int) -> np.ndarray:
    """Ícono: cartas superpuestas con los colores de marco de cada disco."""
    img = np.zeros((size, size, 3), np.uint8)
    n = len(C.ALBUMS)
    card = int(size * 0.46)
    for i, album in enumerate(C.ALBUMS):
        k = i / max(1, n - 1)
        x = int(size * 0.12 + k * (size * 0.88 - card - size * 0.12))
        y = int(size * 0.12 + (1 - k) * (size * 0.88 - card - size * 0.12))
        off = max(2, size // 40)
        cv2.rectangle(img, (x + off, y + off), (x + card + off, y + card + off), album.frame_color, -1)
        cv2.rectangle(img, (x, y), (x + card, y + card), (20, 20, 20), -1)
        cv2.rectangle(img, (x, y), (x + card, y + card), album.frame_color, max(2, size // 48))
    return img


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    arts = {a.style: art for a, art in zip(C.ALBUMS, A.build_arts(C.ALBUMS))}
    files = []

    def save(name: str, fn, *args) -> None:
        fn(OUT / name, *args)
        files.append(name)

    sticker = A.Sticker()
    save("sticker.png", lambda p, img: cv2.imwrite(str(p), img), sticker.bgr)

    mosaic = arts["mosaic"]
    save("mosaic_canvas.jpg", lambda p, img: cv2.imwrite(str(p), img, [cv2.IMWRITE_JPEG_QUALITY, 90]),
         mosaic.canvas_src)

    sepia = arts["sepia"]
    save("sepia_logo.png", write_rgba, sepia.logo_bgr, sepia.logo_a)
    save("sepia_title.png", write_rgba, sepia.title_bgr, sepia.title_a)
    save("sepia_cracks.png", lambda p, img: cv2.imwrite(str(p), img), sepia.cracks)
    save("lut_sepia.png", write_lut, sepia.lut)

    sil = arts["silhouette"]
    grad = cv2.resize(sil.gradient, (1, 512), interpolation=cv2.INTER_AREA).reshape(512, 1, 3)
    save("silhouette_gradient.png", lambda p, img: cv2.imwrite(str(p), img),
         np.clip(grad, 0, 255).astype(np.uint8))

    save("lut_night.png", write_lut, arts["night"].lut)

    for s in (192, 512):
        save(f"icon-{s}.png", lambda p, img: cv2.imwrite(str(p), img), make_icon(s))

    albums = [{"style": a.style, "label": a.label, "frame_rgb": rgb(a.frame_color)} for a in C.ALBUMS]
    (OUT / "albums.json").write_text(json.dumps(albums, indent=2, ensure_ascii=False) + "\n")
    files.append("albums.json")

    layout = {
        "styles": {name: to_json_layout(cls.LAYOUT) for name, cls in A.STYLE_CLASSES.items()},
        "sticker_min_px": 24,
        "app": {
            "long_side": max(C.FRAME_W, C.FRAME_H),
            "tc_fps": C.TC_FPS,
            "max_cards": C.MAX_CARDS,
            "pop_duration_s": C.POP_DURATION_S,
            "border_rel": C.BORDER_REL,
            "border_min_px": 3,
            "plate_offset_rel": C.PLATE_OFFSET_REL,
            "plate_offset_px": [8, 70],
            "track_green_rgb": rgb(C.TRACK_GREEN),
            "hud": {
                "bg_rgb": rgb(C.HUD_BG), "edge_rgb": rgb(C.HUD_EDGE), "orange_rgb": rgb(C.HUD_ORANGE),
                "text_rgb": rgb(C.HUD_TEXT), "muted_rgb": rgb(C.HUD_MUTED),
            },
        },
        "gestures": {
            "pinch_on": C.PINCH_ON,
            "pinch_off": C.PINCH_OFF,
            "pinch_frames": C.PINCH_FRAMES,
            "corner_smoothing": C.CORNER_SMOOTHING,
            "min_rect_size": C.MIN_RECT_SIZE,
            "reset_hold_s": C.RESET_HOLD_S,
            "reset_max_speed": C.RESET_MAX_SPEED,
        },
    }
    (OUT / "layout.json").write_text(json.dumps(layout, indent=2, ensure_ascii=False) + "\n")
    files.append("layout.json")

    for f in files:
        print(f"  {f:28s} {(OUT / f).stat().st_size / 1024:7.1f} KB")
    print("assets web →", OUT)


if __name__ == "__main__":
    main()
