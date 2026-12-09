"""
Configuración global de Album Lens.

Todos los valores "mágicos" viven aquí para que la pieza se pueda afinar
sin tocar la lógica: resolución, modelos, discos, colores y umbrales de gestos.
Los colores están en BGR (el orden que usa OpenCV).
"""

from dataclasses import dataclass
from pathlib import Path

# --------------------------------------------------------------------------
# Rutas
# --------------------------------------------------------------------------
BASE_DIR = Path(__file__).resolve().parent
COVERS_DIR = BASE_DIR / "assets" / "covers"
MODELS_DIR = BASE_DIR / "models"

# --------------------------------------------------------------------------
# Salida / ventana
# --------------------------------------------------------------------------
FRAME_W, FRAME_H = 1280, 720
WINDOW_NAME = f"/project1/album_lens ({FRAME_W},{FRAME_H})"  # guiño a TouchDesigner
MIRROR = True            # la webcam se ve como un espejo
BACKGROUND_DIM = 1.0     # 1.0 = webcam tal cual; <1 oscurece el fondo
TC_FPS = 60              # cadencia del timecode (TouchDesigner usa 60 por defecto)

# --------------------------------------------------------------------------
# Modelos de MediaPipe (se descargan solos la primera vez)
# --------------------------------------------------------------------------
HAND_MODEL_PATH = MODELS_DIR / "hand_landmarker.task"
HAND_MODEL_URL = (
    "https://storage.googleapis.com/mediapipe-models/hand_landmarker/"
    "hand_landmarker/float16/latest/hand_landmarker.task"
)
SEG_MODEL_PATH = MODELS_DIR / "selfie_segmenter.tflite"
SEG_MODEL_URL = (
    "https://storage.googleapis.com/mediapipe-models/image_segmenter/"
    "selfie_segmenter/float16/latest/selfie_segmenter.tflite"
)


# --------------------------------------------------------------------------
# Discos
# --------------------------------------------------------------------------
@dataclass(frozen=True)
class Album:
    """Un disco del mazo: estilo de arte, portada fuente y color de su marco."""

    style: str                        # id del renderer en album_styles.py
    label: str                        # nombre corto para el HUD
    cover: Path                       # portada original (fuente de texturas/LUTs)
    frame_color: tuple[int, int, int]  # BGR del borde + placa desplazada


# Orden = orden en que se adjuntaron las portadas. El mazo es cíclico.
ALBUMS: tuple[Album, ...] = (
    Album("mosaic", "MOSAICO", COVERS_DIR / "01.jpg", (255, 229, 0)),       # cian eléctrico
    Album("sepia", "SEPIA", COVERS_DIR / "02.jpg", (235, 110, 150)),        # lavanda / morado
    Album("silhouette", "SILUETA", COVERS_DIR / "03.jpg", (60, 35, 235)),   # rojo
    Album("night", "NOCHE AZUL", COVERS_DIR / "04.jpg", (40, 255, 170)),    # verde ácido
)

# --------------------------------------------------------------------------
# Gestos
# --------------------------------------------------------------------------
PINCH_ON = 0.35          # dist(pulgar, índice) / escala de mano para considerar pellizco
PINCH_OFF = 0.50         # histéresis: sobre esto el pellizco se suelta
PINCH_FRAMES = 3         # frames seguidos de doble pellizco para estampar
CORNER_SMOOTHING = 0.5   # EMA de las yemas (1.0 = sin suavizado)
MIN_RECT_SIZE = 40       # lado mínimo (px) para aceptar un rectángulo
RESET_HOLD_S = 1.5       # segundos con ambas palmas abiertas para borrar el collage
RESET_MAX_SPEED = 1.5    # velocidad máx. de las palmas (escalas de mano / s) para contar como "quietas"

# --------------------------------------------------------------------------
# Collage
# --------------------------------------------------------------------------
MAX_CARDS = 8            # al superar, se elimina la carta más antigua
POP_DURATION_S = 0.18    # animación al estampar
BORDER_REL = 0.012       # grosor del borde relativo al lado menor de la carta
PLATE_OFFSET_REL = 0.07  # desplazamiento de la placa de color relativo al tamaño

# --------------------------------------------------------------------------
# Colores de la interfaz (BGR)
# --------------------------------------------------------------------------
TRACK_GREEN = (90, 225, 90)
HUD_BG = (28, 28, 28)
HUD_EDGE = (70, 70, 70)
HUD_ORANGE = (60, 135, 220)
HUD_TEXT = (235, 195, 165)   # azul grisáceo del timeline de TD
HUD_MUTED = (150, 150, 150)
