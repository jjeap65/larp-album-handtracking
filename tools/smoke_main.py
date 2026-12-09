"""
Prueba de humo de `main()`: arma un video corto con el frame de prueba y
ejecuta el loop real (ventana, teclado, loop de video, salida limpia) con
teclas simuladas: Espacio (estampar) ×2, D (landmarks) y Q (salir).

    python tools/smoke_main.py                     # con pantalla
    xvfb-run -a python tools/smoke_main.py         # Linux sin pantalla
"""

from __future__ import annotations

import sys
import tempfile
from pathlib import Path

import cv2

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import main as M  # noqa: E402
from tools.standin import make_standin  # noqa: E402

KEYS = {20: ord(" "), 45: ord(" "), 50: ord("d"), 95: ord("q")}  # frame → tecla


def main() -> None:
    clip = Path(tempfile.mkdtemp()) / "clip.mp4"
    frame = make_standin()
    writer = cv2.VideoWriter(str(clip), cv2.VideoWriter_fourcc(*"mp4v"), 30, (frame.shape[1], frame.shape[0]))
    for _ in range(40):
        writer.write(frame)
    writer.release()

    shown = {"n": 0}
    real_imshow, real_wait = cv2.imshow, cv2.waitKey

    def imshow(name, img):
        shown["n"] += 1
        real_imshow(name, img)

    def wait_key(ms):
        real_wait(ms)
        return KEYS.get(shown["n"], -1)

    cv2.imshow, cv2.waitKey = imshow, wait_key
    sys.argv = ["main.py", "--camera", str(clip)]
    M.main()
    assert shown["n"] == max(KEYS), f"se esperaban {max(KEYS)} frames, hubo {shown['n']}"
    print(f"main() returned cleanly after {shown['n']} frames")


if __name__ == "__main__":
    main()
