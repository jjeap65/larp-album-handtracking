"""
Visión por computadora: tracking de manos y segmentación de persona.

Usa la API de *MediaPipe Tasks* (HandLandmarker + ImageSegmenter), que es la
vigente: las versiones actuales de mediapipe ya no incluyen `mp.solutions`.
"""

from __future__ import annotations

import urllib.request
from dataclasses import dataclass
from pathlib import Path

import mediapipe as mp
import numpy as np
from mediapipe.tasks.python import BaseOptions
from mediapipe.tasks.python import vision as mp_vision


def ensure_model(path: Path, url: str) -> Path:
    """Descarga el modelo `.task`/`.tflite` si todavía no existe en disco."""
    if path.exists() and path.stat().st_size > 0:
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    print(f"[album_lens] Descargando modelo {path.name} ...")
    tmp = path.with_suffix(path.suffix + ".part")
    urllib.request.urlretrieve(url, tmp)
    tmp.replace(path)
    return path


class _MonotonicClock:
    """MediaPipe en modo VIDEO exige timestamps estrictamente crecientes."""

    def __init__(self) -> None:
        self._last = -1

    def __call__(self, ts_ms: int) -> int:
        self._last = max(int(ts_ms), self._last + 1)
        return self._last


@dataclass
class HandInfo:
    """Una mano detectada, con landmarks ya en píxeles del canvas."""

    landmarks: np.ndarray   # (21, 2) float32, coordenadas x,y en píxeles
    score: float            # confianza de la clasificación de lateralidad


class HandTracker:
    """Envoltura de HandLandmarker en modo VIDEO (hasta 2 manos)."""

    def __init__(self, model_path: Path, num_hands: int = 2) -> None:
        options = mp_vision.HandLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=str(model_path)),
            running_mode=mp_vision.RunningMode.VIDEO,
            num_hands=num_hands,
            min_hand_detection_confidence=0.6,
            min_hand_presence_confidence=0.5,
            min_tracking_confidence=0.5,
        )
        self._landmarker = mp_vision.HandLandmarker.create_from_options(options)
        self._clock = _MonotonicClock()

    def detect(self, frame_rgb: np.ndarray, ts_ms: int) -> list[HandInfo]:
        """Devuelve las manos visibles en `frame_rgb` (uint8 HxWx3, RGB)."""
        h, w = frame_rgb.shape[:2]
        image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(frame_rgb))
        result = self._landmarker.detect_for_video(image, self._clock(ts_ms))

        hands: list[HandInfo] = []
        for i, lms in enumerate(result.hand_landmarks):
            pts = np.array([(lm.x * w, lm.y * h) for lm in lms], dtype=np.float32)
            score = result.handedness[i][0].score if result.handedness else 1.0
            hands.append(HandInfo(landmarks=pts, score=score))
        return hands

    def close(self) -> None:
        self._landmarker.close()


class PersonSegmenter:
    """Máscara de persona (selfie segmenter), valores float32 en [0, 1]."""

    def __init__(self, model_path: Path) -> None:
        options = mp_vision.ImageSegmenterOptions(
            base_options=BaseOptions(model_asset_path=str(model_path)),
            running_mode=mp_vision.RunningMode.VIDEO,
            output_confidence_masks=True,
            output_category_mask=False,
        )
        self._segmenter = mp_vision.ImageSegmenter.create_from_options(options)
        self._clock = _MonotonicClock()

    def segment(self, frame_rgb: np.ndarray, ts_ms: int) -> np.ndarray:
        """Probabilidad de 'persona' por píxel, del mismo tamaño que el frame."""
        image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(frame_rgb))
        result = self._segmenter.segment_for_video(image, self._clock(ts_ms))
        # El selfie segmenter entrega una sola máscara: la de persona.
        mask = result.confidence_masks[-1].numpy_view()
        mask = np.squeeze(mask).astype(np.float32, copy=False)
        return mask

    def close(self) -> None:
        self._segmenter.close()
