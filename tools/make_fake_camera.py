"""
Genera un video .y4m para usar como cámara simulada en Chromium
(--use-file-for-fake-video-capture). Por defecto usa el frame de prueba.

    python tools/make_fake_camera.py salida.y4m [imagen.png]
"""

import sys
from pathlib import Path

import cv2

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from tools.standin import make_standin  # noqa: E402


def main() -> None:
    out = Path(sys.argv[1])
    frame = cv2.imread(sys.argv[2]) if len(sys.argv) > 2 else make_standin()
    frame = cv2.resize(frame, (1280, 720))
    yuv = cv2.cvtColor(frame, cv2.COLOR_BGR2YUV_I420).tobytes()
    with out.open("wb") as f:
        f.write(b"YUV4MPEG2 W1280 H720 F30:1 Ip A1:1 C420jpeg\n")
        for _ in range(30):
            f.write(b"FRAME\n" + yuv)
    print("cámara simulada →", out)


if __name__ == "__main__":
    main()
