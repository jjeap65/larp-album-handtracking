"""
Lógica de gestos: rectángulo entre índices, doble pellizco y palmas abiertas.

Convierte la lista de manos detectadas en cada frame en:
  * el rectángulo verde en vivo (esquinas = yemas de los índices),
  * eventos discretos: STAMP (fijar rectángulo con el siguiente disco)
    y RESET (borrar el collage).

Toda la lógica es pura (no depende de la cámara), así que se puede testear
con landmarks sintéticos.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum, auto

import numpy as np

import config as C
from vision import HandInfo

# Índices de landmarks de MediaPipe Hands
WRIST = 0
THUMB_IP, THUMB_TIP = 3, 4
INDEX_TIP = 8
MIDDLE_MCP = 9
PINKY_MCP = 17
PALM_POINTS = (0, 5, 9, 13, 17)
# (punta, articulación PIP) de índice, medio, anular y meñique
FINGERS = ((8, 6), (12, 10), (16, 14), (20, 18))

Rect = tuple[int, int, int, int]  # x0, y0, x1, y1 (x1/y1 exclusivos)


class Event(Enum):
    STAMP = auto()
    RESET = auto()


# --------------------------------------------------------------------------
# Medidas geométricas sobre una mano (invariantes a rotación y escala)
# --------------------------------------------------------------------------
def _dist(a: np.ndarray, b: np.ndarray) -> float:
    return float(np.linalg.norm(a - b))


def hand_scale(lm: np.ndarray) -> float:
    """Tamaño de referencia de la mano: muñeca → nudillo del dedo medio."""
    return max(_dist(lm[WRIST], lm[MIDDLE_MCP]), 1e-6)


def pinch_ratio(lm: np.ndarray) -> float:
    """Distancia pulgar-índice normalizada por el tamaño de la mano."""
    return _dist(lm[THUMB_TIP], lm[INDEX_TIP]) / hand_scale(lm)


def count_extended(lm: np.ndarray) -> int:
    """Cuántos dedos (0-5) están estirados."""
    wrist = lm[WRIST]
    n = sum(_dist(lm[tip], wrist) > 1.1 * _dist(lm[pip], wrist) for tip, pip in FINGERS)
    # Pulgar: la punta se aleja del nudillo del meñique más que su articulación IP.
    if _dist(lm[THUMB_TIP], lm[PINKY_MCP]) > _dist(lm[THUMB_IP], lm[PINKY_MCP]):
        n += 1
    return n


def palm_center(lm: np.ndarray) -> np.ndarray:
    return lm[list(PALM_POINTS)].mean(axis=0)


def is_open_palm(lm: np.ndarray) -> bool:
    return count_extended(lm) == 5 and pinch_ratio(lm) > C.PINCH_OFF


# --------------------------------------------------------------------------
# Estado por mano (slot 0 = mano más a la izquierda en pantalla)
# --------------------------------------------------------------------------
@dataclass
class _HandSlot:
    tip: np.ndarray | None = None        # yema del índice suavizada
    palm: np.ndarray | None = None       # centro de la palma (para velocidad)
    speed: float = 0.0                   # velocidad suavizada (escalas/s)
    pinching: bool = False
    last_t: float = 0.0

    def reset(self) -> None:
        self.tip = self.palm = None
        self.speed = 0.0
        self.pinching = False


@dataclass
class GestureState:
    """Foto del estado de los gestos en un frame (para el HUD y la app)."""

    tips: list[tuple[float, float]] = field(default_factory=list)
    pinching: list[bool] = field(default_factory=list)
    palms: list[tuple[float, float]] = field(default_factory=list)
    rect: Rect | None = None
    reset_progress: float = 0.0
    events: list[Event] = field(default_factory=list)


class GestureController:
    """Máquina de estados de los gestos de dos manos."""

    def __init__(self) -> None:
        self._slots = [_HandSlot(), _HandSlot()]
        self._both_pinch_frames = 0
        self._stamp_armed = True
        self._reset_t0: float | None = None
        self._reset_armed = True
        self.last_rect: Rect | None = None

    # ---------------------------------------------------------------
    def _assign_slots(self, hands: list[HandInfo]) -> list[tuple[_HandSlot, HandInfo]]:
        """Asocia cada mano a un slot estable (izquierda / derecha en pantalla)."""
        hands = sorted(hands, key=lambda h: h.landmarks[WRIST][0])[:2]
        if len(hands) == 2:
            return [(self._slots[0], hands[0]), (self._slots[1], hands[1])]
        if len(hands) == 1:
            # Con una sola mano: el slot cuya última yema estaba más cerca.
            tip = hands[0].landmarks[INDEX_TIP]
            dists = [(_dist(s.tip, tip) if s.tip is not None else 1e9) for s in self._slots]
            idx = int(np.argmin(dists)) if min(dists) < 1e9 else 0
            self._slots[1 - idx].reset()
            return [(self._slots[idx], hands[0])]
        for s in self._slots:
            s.reset()
        return []

    @staticmethod
    def _update_slot(slot: _HandSlot, lm: np.ndarray, t: float) -> None:
        tip = lm[INDEX_TIP].astype(np.float32)
        a = C.CORNER_SMOOTHING
        slot.tip = tip if slot.tip is None else (a * tip + (1 - a) * slot.tip)

        palm = palm_center(lm)
        if slot.palm is not None and t > slot.last_t:
            inst = _dist(palm, slot.palm) / hand_scale(lm) / (t - slot.last_t)
            slot.speed = 0.6 * slot.speed + 0.4 * inst
        slot.palm, slot.last_t = palm, t

        # Histéresis del pellizco para que no parpadee en el umbral.
        r = pinch_ratio(lm)
        if slot.pinching:
            slot.pinching = r < C.PINCH_OFF
        else:
            slot.pinching = r < C.PINCH_ON

    # ---------------------------------------------------------------
    def update(self, hands: list[HandInfo], t: float) -> GestureState:
        """Procesa las manos de un frame (t en segundos) y devuelve el estado."""
        pairs = self._assign_slots(hands)
        for slot, hand in pairs:
            self._update_slot(slot, hand.landmarks, t)

        state = GestureState(
            tips=[tuple(s.tip) for s, _ in pairs],
            pinching=[s.pinching for s, _ in pairs],
            palms=[tuple(s.palm) for s, _ in pairs],
        )

        # --- Rectángulo verde: solo con dos manos -------------------------
        if len(pairs) == 2:
            (x0, y0), (x1, y1) = pairs[0][0].tip, pairs[1][0].tip
            rect = (int(min(x0, x1)), int(min(y0, y1)), int(max(x0, x1)), int(max(y0, y1)))
            state.rect = rect
            self.last_rect = rect

        # --- STAMP: doble pellizco sostenido, una vez por pellizco ---------
        both_pinch = len(pairs) == 2 and all(s.pinching for s, _ in pairs)
        if both_pinch:
            self._both_pinch_frames += 1
        else:
            self._both_pinch_frames = 0
            self._stamp_armed = True  # se rearma al romper el doble pellizco
        if (
            self._stamp_armed
            and self._both_pinch_frames >= C.PINCH_FRAMES
            and state.rect is not None
            and rect_is_valid(state.rect)
        ):
            state.events.append(Event.STAMP)
            self._stamp_armed = False

        # --- RESET: ambas palmas abiertas y quietas durante RESET_HOLD_S ---
        both_open = len(pairs) == 2 and all(
            is_open_palm(h.landmarks) and not s.pinching and s.speed < C.RESET_MAX_SPEED
            for s, h in pairs
        )
        if both_open:
            if self._reset_t0 is None:
                self._reset_t0 = t
            if self._reset_armed:
                state.reset_progress = min(1.0, (t - self._reset_t0) / C.RESET_HOLD_S)
                if state.reset_progress >= 1.0:
                    state.events.append(Event.RESET)
                    self._reset_armed = False  # no repetir hasta bajar las manos
        else:
            self._reset_t0 = None
            self._reset_armed = True

        return state


def rect_is_valid(rect: Rect) -> bool:
    x0, y0, x1, y1 = rect
    return (x1 - x0) >= C.MIN_RECT_SIZE and (y1 - y0) >= C.MIN_RECT_SIZE
