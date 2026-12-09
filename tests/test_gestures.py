"""
Tests de gestos con manos sintéticas (no necesitan cámara ni MediaPipe).

    python tests/test_gestures.py
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import config as C  # noqa: E402
from gestures import (Event, GestureController, count_extended,  # noqa: E402
                      is_open_palm, pinch_ratio)
from tools.synthetic_hands import FIST, OPEN, PINCH, make_hand  # noqa: E402

DT = 1 / 30


class Run:
    """Alimenta el controlador con frames de dos manos a 30 fps."""

    def __init__(self) -> None:
        self.g = GestureController()
        self.t = 0.0
        self.stamps = 0
        self.resets = 0
        self.state = None

    def frames(self, left, right, n: int, move: float = 0.0):
        for i in range(n):
            hands = []
            if left is not None:
                hands.append(make_hand(left, 400 + move * i, 500))
            if right is not None:
                hands.append(make_hand(right, 900 - move * i, 450, mirror=True))
            self.state = self.g.update(hands, self.t)
            self.stamps += self.state.events.count(Event.STAMP)
            self.resets += self.state.events.count(Event.RESET)
            self.t += DT
        return self.state


def test_classification() -> None:
    assert is_open_palm(OPEN) and count_extended(OPEN) == 5
    assert count_extended(FIST) <= 1 and not is_open_palm(FIST)
    assert pinch_ratio(PINCH) < C.PINCH_ON and not is_open_palm(PINCH)


def test_stamp_once_per_double_pinch() -> None:
    r = Run()
    st = r.frames(OPEN, OPEN, 5, move=8)          # dibujando: hay rectángulo, nada se estampa
    assert st.rect is not None and r.stamps == 0
    r.frames(PINCH, PINCH, 15)                    # doble pellizco sostenido → un solo STAMP
    assert r.stamps == 1
    r.frames(PINCH, OPEN, 2, move=5)              # se suelta una mano
    r.frames(PINCH, PINCH, 5)                     # nuevo doble pellizco → segundo disco
    assert r.stamps == 2
    st = r.frames(PINCH, None, 10)                # una sola mano: ni rectángulo ni STAMP
    assert r.stamps == 2 and st.rect is None


def test_reset_needs_hold() -> None:
    r = Run()
    r.frames(OPEN, OPEN, int(1.0 / DT))
    assert r.resets == 0, "1.0 s no alcanza"
    r.frames(OPEN, OPEN, int(0.7 / DT))
    assert r.resets == 1, "1.7 s sí borra"
    r.frames(OPEN, OPEN, int(2.0 / DT))
    assert r.resets == 1, "no se repite sin bajar las manos"


def test_moving_palms_do_not_reset() -> None:
    import numpy as np

    g, t, resets = GestureController(), 0.0, 0
    for i in range(90):
        x = 300 + 200 * np.sin(i / 4)
        st = g.update([make_hand(OPEN, x, 500), make_hand(OPEN, 1000 - x, 450, mirror=True)], t)
        resets += st.events.count(Event.RESET)
        t += DT
    assert resets == 0


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print("ok ", name)
    print("ALL GESTURE TESTS PASSED")
