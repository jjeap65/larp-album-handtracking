"""
Album Lens: collage de portadas simuladas con tracking de manos.

Gestos
------
* Las yemas de los índices de ambas manos dibujan un rectángulo verde en vivo.
* Doble pellizco (índice + pulgar en las dos manos): se fija el rectángulo y
  se estampa el siguiente disco. Ese rectángulo es una lente que convierte lo
  que la cámara ve detrás en el arte del álbum. Los discos se acumulan.
* Ambas palmas abiertas y quietas ~1.5 s: se borra el collage.

Teclas: Q/Esc salir · F pantalla completa · Espacio estampar · C limpiar · D landmarks

Uso:
    python main.py                 # webcam 0
    python main.py --camera 1      # otra webcam
    python main.py --camera clip.mp4 --fullscreen
"""

from __future__ import annotations

import argparse
import sys
import time

import cv2
import numpy as np

import config as C
import hud
from album_styles import build_arts, crop_to_fill
from collage import Collage
from gestures import Event, GestureController, rect_is_valid
from vision import HandTracker, PersonSegmenter, ensure_model


def fit_frame(frame: np.ndarray) -> np.ndarray:
    """Lleva cualquier frame de cámara a 1280x720 (recorte centrado) y lo espeja."""
    if frame.shape[1] != C.FRAME_W or frame.shape[0] != C.FRAME_H:
        shrinking = frame.shape[1] > C.FRAME_W
        frame = crop_to_fill(frame, C.FRAME_W, C.FRAME_H,
                             cv2.INTER_AREA if shrinking else cv2.INTER_LINEAR)
    return cv2.flip(frame, 1) if C.MIRROR else frame


class App:
    """Estado de la pieza. `step()` procesa un frame y devuelve la imagen final."""

    def __init__(self) -> None:
        self.tracker = HandTracker(ensure_model(C.HAND_MODEL_PATH, C.HAND_MODEL_URL))
        self.segmenter = PersonSegmenter(ensure_model(C.SEG_MODEL_PATH, C.SEG_MODEL_URL))
        self.collage = Collage(C.ALBUMS, build_arts(C.ALBUMS))
        self.gestures = GestureController()
        self.timecode = hud.Timecode(C.TC_FPS)
        self.show_landmarks = False
        self._manual_stamp = False
        self._fps = 0.0
        self._last_t: float | None = None

    # -- acciones de teclado ------------------------------------------------
    def request_stamp(self) -> None:
        self._manual_stamp = True

    def clear(self) -> None:
        self.collage.clear()

    # -- pipeline por frame -------------------------------------------------
    def step(self, frame_bgr: np.ndarray, t: float) -> np.ndarray:
        """Procesa un frame de cámara tomado en el segundo `t` desde el inicio."""
        frame = fit_frame(frame_bgr)
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        ts_ms = int(t * 1000)

        # 1) Manos → gestos → eventos del collage
        hands = self.tracker.detect(rgb, ts_ms)
        g = self.gestures.update(hands, t)
        for event in g.events:
            if event is Event.STAMP:
                self.collage.stamp(g.rect, t)
            elif event is Event.RESET:
                self.collage.clear()
        if self._manual_stamp:
            self._manual_stamp = False
            self.collage.stamp(self._manual_rect(), t)

        # 2) Máscara de persona solo si alguna carta la usa (ahorra CPU)
        mask = self.segmenter.segment(rgb, ts_ms) if self.collage.needs_mask() else None

        # 3) Composición: webcam de fondo + collage + interfaz
        canvas = frame.copy() if C.BACKGROUND_DIM >= 1 else cv2.convertScaleAbs(frame, alpha=C.BACKGROUND_DIM)
        self.collage.render(canvas, frame, mask, t)
        hud.draw_tracking(canvas, g)
        hud.draw_reset_progress(canvas, g)
        if self.show_landmarks:
            hud.draw_landmarks(canvas, hands)

        self._update_fps(t)
        nxt = self.collage.next_index
        hud.draw_timecode_panel(canvas, self.timecode, t, self._fps, len(self.collage.cards),
                                f"{nxt + 1:02d} {C.ALBUMS[nxt].label}")
        return canvas

    def _manual_rect(self):
        """Rectángulo para estampar con teclado: el último verde o uno centrado."""
        rect = self.gestures.last_rect
        if rect is not None and rect_is_valid(rect):
            return rect
        w, h = 480, 360
        x0, y0 = (C.FRAME_W - w) // 2, (C.FRAME_H - h) // 2
        return (x0, y0, x0 + w, y0 + h)

    def _update_fps(self, t: float) -> None:
        if self._last_t is not None and t > self._last_t:
            inst = 1.0 / (t - self._last_t)
            self._fps = inst if self._fps == 0 else 0.9 * self._fps + 0.1 * inst
        self._last_t = t

    def close(self) -> None:
        self.tracker.close()
        self.segmenter.close()


# --------------------------------------------------------------------------
def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Album Lens: collage de portadas con tracking de manos")
    p.add_argument("--camera", default="0", help="índice de webcam (0, 1, ...) o ruta a un video")
    p.add_argument("--fullscreen", action="store_true", help="abrir en pantalla completa")
    return p.parse_args()


def open_capture(source: str) -> tuple[cv2.VideoCapture, bool]:
    """Abre la webcam (pidiendo 1280x720) o un archivo de video."""
    is_cam = source.isdigit()
    cap = cv2.VideoCapture(int(source) if is_cam else source)
    if is_cam:
        cap.set(cv2.CAP_PROP_FRAME_WIDTH, C.FRAME_W)
        cap.set(cv2.CAP_PROP_FRAME_HEIGHT, C.FRAME_H)
    if not cap.isOpened():
        sys.exit(f"[album_lens] No se pudo abrir la fuente de video '{source}'. "
                 "Revisa que la cámara no esté en uso y que la terminal tenga permiso de cámara.")
    return cap, is_cam


def main() -> None:
    args = parse_args()
    cap, is_cam = open_capture(args.camera)
    print("[album_lens] Cargando modelos y portadas ...")
    app = App()

    cv2.namedWindow(C.WINDOW_NAME, cv2.WINDOW_NORMAL)
    cv2.resizeWindow(C.WINDOW_NAME, C.FRAME_W, C.FRAME_H)
    fullscreen = args.fullscreen
    if fullscreen:
        cv2.setWindowProperty(C.WINDOW_NAME, cv2.WND_PROP_FULLSCREEN, cv2.WINDOW_FULLSCREEN)

    t0 = time.perf_counter()
    can_detect_close = None  # ¿el backend de ventanas informa si se cerró con la X?
    try:
        while True:
            ok, frame = cap.read()
            if not ok:
                if not is_cam:  # video: volver al inicio (loop, como en TD)
                    cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                    continue
                print("[album_lens] La cámara dejó de entregar frames.")
                break

            canvas = app.step(frame, time.perf_counter() - t0)
            cv2.imshow(C.WINDOW_NAME, canvas)

            key = cv2.waitKey(1) & 0xFF
            if key in (ord("q"), 27):
                break
            if key == ord("f"):
                fullscreen = not fullscreen
                cv2.setWindowProperty(C.WINDOW_NAME, cv2.WND_PROP_FULLSCREEN,
                                      cv2.WINDOW_FULLSCREEN if fullscreen else cv2.WINDOW_NORMAL)
            elif key == ord(" "):
                app.request_stamp()
            elif key == ord("c"):
                app.clear()
            elif key == ord("d"):
                app.show_landmarks = not app.show_landmarks
            # Cerrar con la X de la ventana (solo si el backend lo soporta;
            # en algunos macOS la propiedad siempre vale -1).
            visible = cv2.getWindowProperty(C.WINDOW_NAME, cv2.WND_PROP_VISIBLE)
            if can_detect_close is None:
                can_detect_close = visible >= 1
            elif can_detect_close and visible < 1:
                break
    finally:
        cap.release()
        app.close()
        cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
