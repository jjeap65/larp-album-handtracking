"""
Interfaz sobre el video: timecode estilo TouchDesigner, rectángulo de
tracking verde, progreso del reset y landmarks de debug.
"""

from __future__ import annotations

import cv2
import numpy as np

import config as C
from gestures import GestureState
from vision import HandInfo

FONT = cv2.FONT_HERSHEY_SIMPLEX
AA = cv2.LINE_AA

# Conexiones del esqueleto de la mano (MediaPipe Hands)
HAND_CONNECTIONS = (
    (0, 1), (1, 2), (2, 3), (3, 4), (0, 5), (5, 6), (6, 7), (7, 8),
    (5, 9), (9, 10), (10, 11), (11, 12), (9, 13), (13, 14), (14, 15),
    (15, 16), (13, 17), (17, 18), (18, 19), (19, 20), (0, 17),
)


# --------------------------------------------------------------------------
# Texto
# --------------------------------------------------------------------------
def put_mono(img: np.ndarray, text: str, org: tuple[int, int], scale: float,
             color, thickness: int = 1) -> int:
    """
    Dibuja texto con avance fijo por carácter, como una fuente monoespaciada.
    Las fuentes Hershey de OpenCV no lo son y el timecode 'bailaría'.
    Devuelve la x final.
    """
    adv = cv2.getTextSize("0", FONT, scale, thickness)[0][0] + max(1, int(round(scale * 3)))
    x, y = org
    for ch in text:
        cw = cv2.getTextSize(ch, FONT, scale, thickness)[0][0]
        cv2.putText(img, ch, (x + (adv - cw) // 2, y), FONT, scale, color, thickness, AA)
        x += adv
    return x


def mono_width(text: str, scale: float, thickness: int = 1) -> int:
    adv = cv2.getTextSize("0", FONT, scale, thickness)[0][0] + max(1, int(round(scale * 3)))
    return adv * len(text)


def _put(img, text, org, scale, color, thickness=1) -> int:
    cv2.putText(img, text, org, FONT, scale, color, thickness, AA)
    return org[0] + cv2.getTextSize(text, FONT, scale, thickness)[0][0]


def _shade(img: np.ndarray, x0: int, y0: int, x1: int, y1: int, color, alpha: float) -> None:
    """Rectángulo semitransparente."""
    roi = img[y0:y1, x0:x1]
    roi[:] = cv2.addWeighted(roi, 1 - alpha, np.full_like(roi, color), alpha, 0)


# --------------------------------------------------------------------------
# Timecode
# --------------------------------------------------------------------------
class Timecode:
    """Convierte segundos transcurridos en timecode HH:MM:SS:FF + n° de frame."""

    def __init__(self, fps: int = C.TC_FPS) -> None:
        self.fps = fps

    def parts(self, elapsed: float) -> tuple[str, int]:
        total = int(elapsed * self.fps)
        ff = total % self.fps
        secs = total // self.fps
        hh, mm, ss = secs // 3600, (secs // 60) % 60, secs % 60
        return f"{hh:02d}:{mm:02d}:{ss:02d}:{ff:02d}", total + 1  # TD cuenta desde el frame 1


def draw_timecode_panel(canvas: np.ndarray, tc: Timecode, elapsed: float, fps_real: float,
                        n_cards: int, next_label: str) -> None:
    """Panel arriba a la izquierda que imita el timeline de TouchDesigner."""
    tc_text, frame_no = tc.parts(elapsed)
    x, y = 14, 14
    big = 0.72
    tc_w = mono_width(tc_text, big, 1) + 20
    fr_w = mono_width(f"{frame_no:>6}", big, 1) + 16
    tab_w = 92
    panel_w = tab_w + tc_w + fr_w + 30
    _shade(canvas, x, y, x + panel_w, y + 74, C.HUD_BG, 0.82)
    cv2.rectangle(canvas, (x, y), (x + panel_w, y + 74), C.HUD_EDGE, 1)

    # Pestaña naranja "Timecode"
    cv2.rectangle(canvas, (x + 8, y + 10), (x + 8 + tab_w, y + 36), C.HUD_ORANGE, -1)
    _put(canvas, "Timecode", (x + 16, y + 28), 0.48, (25, 25, 25), 1)

    # Caja del timecode
    bx = x + 16 + tab_w
    cv2.rectangle(canvas, (bx, y + 6), (bx + tc_w, y + 40), (16, 16, 16), -1)
    cv2.rectangle(canvas, (bx, y + 6), (bx + tc_w, y + 40), C.HUD_EDGE, 1)
    put_mono(canvas, tc_text, (bx + 10, y + 32), big, C.HUD_TEXT, 1)

    # Caja del número de frame
    fx = bx + tc_w + 6
    cv2.rectangle(canvas, (fx, y + 6), (fx + fr_w, y + 40), (16, 16, 16), -1)
    cv2.rectangle(canvas, (fx, y + 6), (fx + fr_w, y + 40), C.HUD_EDGE, 1)
    put_mono(canvas, f"{frame_no:>6}", (fx + 8, y + 32), big, C.HUD_TEXT, 1)

    # Línea de estado: etiquetas grises, valores en azul TD
    sx, sy, s = x + 10, y + 62, 0.42
    for label, value in (("FPS:", f"{fps_real:5.1f}"), ("Cards:", f"{n_cards}/{C.MAX_CARDS}"),
                         ("Next:", next_label)):
        sx = _put(canvas, label, (sx, sy), s, C.HUD_MUTED) + 6
        sx = _put(canvas, value, (sx, sy), s, C.HUD_TEXT) + 18


# --------------------------------------------------------------------------
# Tracking
# --------------------------------------------------------------------------
def draw_tracking(canvas: np.ndarray, g: GestureState) -> None:
    """Rectángulo verde entre las yemas de los índices y sus marcadores."""
    if g.rect is not None:
        x0, y0, x1, y1 = g.rect
        cv2.rectangle(canvas, (x0, y0), (x1, y1), C.TRACK_GREEN, 2, AA)
        label = f"{x1 - x0}x{y1 - y0}"
        _put(canvas, label, (x0 + 6, max(14, y0 - 8)), 0.42, C.TRACK_GREEN)
    for (tx, ty), pinching in zip(g.tips, g.pinching):
        c = (int(tx), int(ty))
        if pinching:
            cv2.circle(canvas, c, 8, C.TRACK_GREEN, -1, AA)
        else:
            cv2.circle(canvas, c, 10, C.TRACK_GREEN, 2, AA)
            cv2.circle(canvas, c, 2, C.TRACK_GREEN, -1, AA)


def draw_reset_progress(canvas: np.ndarray, g: GestureState) -> None:
    """Arco que se llena sobre cada palma mientras se sostiene el gesto de reset."""
    if g.reset_progress <= 0:
        return
    for px, py in g.palms:
        c = (int(px), int(py))
        cv2.circle(canvas, c, 36, (255, 255, 255), 1, AA)
        cv2.ellipse(canvas, c, (36, 36), -90, 0, 360 * g.reset_progress, (255, 255, 255), 4, AA)
        _put(canvas, "CLEAR", (c[0] - 22, c[1] - 46), 0.45, (255, 255, 255))


def draw_landmarks(canvas: np.ndarray, hands: list[HandInfo]) -> None:
    """Esqueleto de las manos (modo debug, tecla D)."""
    for hand in hands:
        pts = hand.landmarks.astype(int)
        for a, b in HAND_CONNECTIONS:
            cv2.line(canvas, tuple(pts[a]), tuple(pts[b]), (200, 200, 200), 1, AA)
        for p in pts:
            cv2.circle(canvas, tuple(p), 3, C.TRACK_GREEN, -1, AA)
