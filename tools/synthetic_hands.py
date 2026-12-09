"""
Manos sintéticas (21 landmarks de MediaPipe) para probar sin webcam.

Coordenadas en "escalas de mano": muñeca en el origen, dedos hacia arriba (-y)
y distancia muñeca → nudillo medio = 1. `make_hand()` las lleva a píxeles.
"""

from __future__ import annotations

import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from vision import HandInfo  # noqa: E402

# Mano abierta: 5 dedos estirados, pulgar lejos del índice.
OPEN = np.array([
    (0, 0),
    (-.35, -.15), (-.6, -.35), (-.8, -.55), (-.95, -.75),   # pulgar
    (-.3, -.9), (-.33, -1.3), (-.35, -1.55), (-.36, -1.8),  # índice
    (0, -1.0), (0, -1.45), (0, -1.7), (0, -1.95),           # medio
    (.25, -.95), (.28, -1.35), (.3, -1.6), (.31, -1.8),     # anular
    (.5, -.8), (.55, -1.1), (.58, -1.3), (.6, -1.45),       # meñique
], np.float32)

# Puño: puntas recogidas hacia la palma, pulgar cruzado.
FIST = OPEN.copy()
FIST[[6, 7, 8]] = [(-.33, -1.15), (-.32, -.9), (-.3, -.7)]
FIST[[10, 11, 12]] = [(0, -1.2), (0, -.95), (0, -.75)]
FIST[[14, 15, 16]] = [(.28, -1.15), (.27, -.9), (.25, -.7)]
FIST[[18, 19, 20]] = [(.52, -1.0), (.5, -.8), (.45, -.6)]
FIST[[3, 4]] = [(-.3, -.5), (.1, -.6)]

# Pellizco: la yema del índice toca la del pulgar.
PINCH = OPEN.copy()
PINCH[[6, 7, 8]] = [(-.5, -1.2), (-.75, -1.1), (-.9, -.85)]


def make_hand(shape: np.ndarray, cx: float, cy: float, scale: float = 80,
              mirror: bool = False) -> HandInfo:
    """Ubica una forma de mano con la muñeca en (cx, cy) píxeles."""
    pts = shape.copy()
    if mirror:  # mano derecha
        pts[:, 0] *= -1
    return HandInfo(landmarks=pts * scale + np.array([cx, cy], np.float32), score=1.0)
