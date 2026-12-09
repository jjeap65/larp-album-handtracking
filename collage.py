"""
Collage de cartas: cada doble pellizco "estampa" un rectángulo con el
siguiente disco. Cada carta es una lente en vivo: en cada frame re-renderiza
la porción de webcam que tiene detrás con el arte de su álbum.
"""

from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np

import config as C
from album_styles import AlbumArt
from gestures import Rect

# Direcciones de la placa de color desplazada; se alternan para dar ritmo al collage.
PLATE_DIRS = ((-1, 1), (1, -1), (1, 1), (-1, -1))


@dataclass
class Card:
    rect: Rect
    album_idx: int
    born: float                   # segundo en que se estampó (para el "pop")
    plate_dir: tuple[int, int]


def _paste(canvas: np.ndarray, img: np.ndarray, x: int, y: int) -> None:
    """Pega `img` en `canvas` con su esquina en (x, y), recortando a los bordes."""
    H, W = canvas.shape[:2]
    h, w = img.shape[:2]
    x0, y0, x1, y1 = max(x, 0), max(y, 0), min(x + w, W), min(y + h, H)
    if x1 > x0 and y1 > y0:
        canvas[y0:y1, x0:x1] = img[y0 - y:y1 - y, x0 - x:x1 - x]


class Collage:
    """Pila de cartas (la más antigua abajo) y el índice del próximo disco."""

    def __init__(self, albums, arts: list[AlbumArt]) -> None:
        self.albums = albums
        self.arts = arts
        self.cards: list[Card] = []
        self.next_index = 0
        self._stamped = 0

    # ------------------------------------------------------------------
    def stamp(self, rect: Rect, t: float) -> Card:
        """Fija `rect` con el siguiente disco del mazo (cíclico)."""
        card = Card(rect, self.next_index, t, PLATE_DIRS[self._stamped % len(PLATE_DIRS)])
        self.cards.append(card)
        if len(self.cards) > C.MAX_CARDS:
            self.cards.pop(0)
        self.next_index = (self.next_index + 1) % len(self.albums)
        self._stamped += 1
        return card

    def clear(self) -> None:
        """Borra todas las cartas. El mazo sigue desde el disco en que iba."""
        self.cards.clear()

    def needs_mask(self) -> bool:
        """¿Alguna carta visible necesita la máscara de persona?"""
        return any(self.arts[c.album_idx].needs_mask for c in self.cards)

    # ------------------------------------------------------------------
    def render(self, canvas: np.ndarray, frame: np.ndarray, mask: np.ndarray | None, t: float) -> None:
        """Dibuja todas las cartas sobre `canvas` usando la webcam cruda `frame`."""
        H, W = frame.shape[:2]
        for card in self.cards:
            x0, y0, x1, y1 = card.rect
            x0, y0, x1, y1 = max(0, x0), max(0, y0), min(W, x1), min(H, y1)
            w, h = x1 - x0, y1 - y0
            if w < 2 or h < 2:
                continue

            art = self.arts[card.album_idx]
            crop = frame[y0:y1, x0:x1]
            mcrop = mask[y0:y1, x0:x1] if (mask is not None and art.needs_mask) else None
            img = art.render(crop, mcrop, t)

            # Animación "pop": escala 0.9 → 1.0 con easing y destello blanco.
            k = min(1.0, max(0.0, (t - card.born) / C.POP_DURATION_S))
            ease = 1 - (1 - k) ** 3
            if ease < 1.0:
                s = 0.9 + 0.1 * ease
                dw, dh = max(2, int(w * s)), max(2, int(h * s))
                img = cv2.resize(img, (dw, dh), interpolation=cv2.INTER_LINEAR)
                flash = np.full_like(img, 255)
                img = cv2.addWeighted(img, ease, flash, 1 - ease, 0)
                dx0, dy0 = x0 + (w - dw) // 2, y0 + (h - dh) // 2
            else:
                dw, dh, dx0, dy0 = w, h, x0, y0

            # Marco: placa sólida desplazada + borde del mismo color.
            color = self.albums[card.album_idx].frame_color
            m = min(dw, dh)
            bt = max(3, int(round(C.BORDER_REL * m)))
            off = int(np.clip(round(C.PLATE_OFFSET_REL * m), 8, 70))
            px, py = card.plate_dir[0] * off, card.plate_dir[1] * off
            cv2.rectangle(canvas, (dx0 - bt + px, dy0 - bt + py),
                          (dx0 + dw + bt - 1 + px, dy0 + dh + bt - 1 + py), color, -1)
            cv2.rectangle(canvas, (dx0 - bt, dy0 - bt), (dx0 + dw + bt - 1, dy0 + dh + bt - 1), color, -1)
            _paste(canvas, img, dx0, dy0)
