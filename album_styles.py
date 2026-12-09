"""
Arte simulado de cada disco.

Cada estilo recibe el recorte de la webcam que queda bajo el rectángulo
(una "lente") y lo re-renderiza con la estética de la portada original,
adaptándose a CUALQUIER tamaño w×h, no solo a cuadrados.

Las portadas originales se usan como fuente de datos:
  * texturas (lienzo rojo, marco dorado),
  * tipografías y sticker "Parental Advisory" recortados con máscaras,
  * gradientes de fondo muestreados,
  * LUTs de color aprendidas (luminancia → color medio de la portada).

Las capas que no cambian frame a frame (fondos, textos, stickers) se cachean
por tamaño de carta, así que el costo por frame es casi solo el de la cámara.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

import config as C

# --------------------------------------------------------------------------
# Coordenadas medidas sobre las portadas originales (en píxeles del archivo)
# --------------------------------------------------------------------------
PA_STICKER_SRC = ("01.jpg", (1265, 1340, 1463, 1463))   # x0, y0, x1, y1
MOSAIC_CANVAS_STRIP = (0, 0, 1500, 440)                  # franja de lienzo rojo limpio
MOSAIC_GOLD_LIGHT = (103, 209, 252)                      # BGR esquina sup-izq / inf-der
MOSAIC_GOLD_DARK = (58, 146, 208)                        # BGR esquina sup-der / inf-izq
SEPIA_LOGO_BOX = (1040, 50, 1965, 310)                   # "D'Angelo" sobre blanco
SEPIA_TITLE_BOX = (380, 1820, 1650, 1943)                # "Brown Sugar" sobre la chaqueta
SILHOUETTE_GRADIENT_COLS = (0, 40)                       # franja lateral sin elementos


# ==========================================================================
# Utilidades de imagen
# ==========================================================================
def crop_to_fill(img: np.ndarray, w: int, h: int, interp: int = cv2.INTER_LINEAR) -> np.ndarray:
    """Recorta al centro con el aspecto w/h y escala a w×h (como 'cover' en CSS)."""
    ih, iw = img.shape[:2]
    target = w / h
    if iw / ih > target:
        cw = max(1, int(round(ih * target)))
        x0 = (iw - cw) // 2
        img = img[:, x0:x0 + cw]
    else:
        ch = max(1, int(round(iw / target)))
        y0 = (ih - ch) // 2
        img = img[y0:y0 + ch, :]
    return cv2.resize(img, (w, h), interpolation=interp)


def smoothstep(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def learn_luma_lut(img: np.ndarray, valid: np.ndarray | None = None) -> np.ndarray:
    """
    Aprende una LUT de 256 colores: para cada nivel de gris, el color BGR
    promedio que tiene la portada en ese nivel. Los niveles sin datos se
    interpolan y la curva se suaviza.
    """
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).ravel()
    pix = img.reshape(-1, 3).astype(np.float64)
    if valid is not None:
        keep = valid.ravel()
        gray, pix = gray[keep], pix[keep]
    counts = np.bincount(gray, minlength=256).astype(np.float64)
    lut = np.zeros((256, 3))
    have = counts > 20
    for c in range(3):
        sums = np.bincount(gray, weights=pix[:, c], minlength=256)
        means = sums[have] / counts[have]
        lut[:, c] = np.interp(np.arange(256), np.flatnonzero(have), means)
    kernel = cv2.getGaussianKernel(15, 3).ravel()
    for c in range(3):
        lut[:, c] = np.convolve(np.pad(lut[:, c], 7, mode="edge"), kernel, mode="valid")
    return np.clip(lut, 0, 255).astype(np.uint8)


def soft_mask(mask: np.ndarray, sigma_rel: float, gain: float = 1.0) -> np.ndarray:
    """Desenfoca una máscara de forma barata (a 1/4 de resolución)."""
    h, w = mask.shape[:2]
    sw, sh = max(1, w // 4), max(1, h // 4)
    small = cv2.resize(mask, (sw, sh), interpolation=cv2.INTER_AREA)
    sigma = max(0.5, sigma_rel * min(w, h) / 4)
    small = cv2.GaussianBlur(small, (0, 0), sigma)
    out = cv2.resize(small, (w, h), interpolation=cv2.INTER_LINEAR)
    return np.clip(out * gain, 0.0, 1.0)


class Grain:
    """Grano de película: una textura de ruido precalculada que se muestrea
    con un desplazamiento aleatorio en cada frame (mucho más rápido que
    generar ruido nuevo)."""

    SIGMA = 32  # desvío del ruido guardado (centrado en 128)

    def __init__(self, seed: int = 7) -> None:
        rng = np.random.default_rng(seed)
        th, tw = C.FRAME_H + 16, C.FRAME_W + 16

        def tile(channels: int) -> np.ndarray:
            n = rng.normal(128, self.SIGMA, (th, tw, channels))
            return np.clip(n, 0, 255).astype(np.uint8)

        self._mono = np.repeat(tile(1), 3, axis=2)  # mismo valor en B, G y R
        self._chroma = tile(3)                      # ruido de color independiente
        self._rng = np.random.default_rng(seed + 1)

    def apply(self, img: np.ndarray, strength: float, mono: bool = True) -> np.ndarray:
        """Suma ruido (desvío ≈ strength niveles) a una imagen uint8 BGR."""
        h, w = img.shape[:2]
        tile = self._mono if mono else self._chroma
        th, tw = tile.shape[:2]
        if h > th - 8 or w > tw - 8:  # imagen más grande que la textura: repetirla
            tile = np.tile(tile, (h // th + 2, w // tw + 2, 1))
            th, tw = tile.shape[:2]
        oy = int(self._rng.integers(0, th - h + 1))
        ox = int(self._rng.integers(0, tw - w + 1))
        n = tile[oy:oy + h, ox:ox + w]
        k = strength / self.SIGMA
        # img + (n - 128) * k, saturado a [0, 255] por OpenCV (rápido, con SIMD)
        return cv2.addWeighted(img, 1.0, n, k, -128.0 * k)


@dataclass
class Patch:
    """Capa RGBA estática ya escalada y posicionada dentro de la carta."""

    x: int
    y: int
    bgr: np.ndarray     # (h, w, 3) float32
    alpha: np.ndarray   # (h, w, 1) float32 en [0, 1]


def make_patch(bgr: np.ndarray, alpha: np.ndarray, size: tuple[int, int], x: int, y: int) -> Patch | None:
    w, h = size
    if w < 6 or h < 4:
        return None  # demasiado chico para leerse: se omite
    rb = cv2.resize(bgr, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32)
    ra = cv2.resize(alpha, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32)
    return Patch(x, y, rb, ra[..., None])


def blend_patches(img: np.ndarray, patches: list[Patch]) -> np.ndarray:
    """Compone parches RGBA sobre `img` (uint8), recortando a los bordes."""
    H, W = img.shape[:2]
    for p in patches:
        ph, pw = p.bgr.shape[:2]
        x0, y0 = max(p.x, 0), max(p.y, 0)
        x1, y1 = min(p.x + pw, W), min(p.y + ph, H)
        if x1 <= x0 or y1 <= y0:
            continue
        sx, sy = x0 - p.x, y0 - p.y
        a = p.alpha[sy:sy + (y1 - y0), sx:sx + (x1 - x0)]
        src = p.bgr[sy:sy + (y1 - y0), sx:sx + (x1 - x0)]
        dst = img[y0:y1, x0:x1].astype(np.float32)
        img[y0:y1, x0:x1] = (src * a + dst * (1 - a)).astype(np.uint8)
    return img


def fit_size(src_w: int, src_h: int, max_w: float, max_h: float) -> tuple[int, int]:
    s = min(max_w / src_w, max_h / src_h)
    return max(1, int(round(src_w * s))), max(1, int(round(src_h * s)))


def _keep_components(alpha: np.ndarray, min_area: int, min_height: int = 0,
                     drop_left: bool = False) -> np.ndarray:
    """Limpia una máscara de texto: elimina manchas chicas y lo que toque el borde izq."""
    m = (alpha > 0.3).astype(np.uint8)
    n, lab, stats, _ = cv2.connectedComponentsWithStats(m, 8)
    keep = np.zeros(n, bool)
    for i in range(1, n):
        x, y, w, h, area = stats[i]
        if area < min_area or h < min_height or (drop_left and x == 0):
            continue
        keep[i] = True
    km = cv2.dilate(keep[lab].astype(np.uint8), np.ones((5, 5), np.uint8))
    return alpha * km


# ==========================================================================
# Sticker "Parental Advisory" (recortado una vez de la portada 01)
# ==========================================================================
class Sticker:
    def __init__(self) -> None:
        name, (x0, y0, x1, y1) = PA_STICKER_SRC
        img = cv2.imread(str(C.COVERS_DIR / name))
        self.bgr = img[y0:y1, x0:x1].copy()
        self.alpha = np.ones(self.bgr.shape[:2], np.float32)
        self.aspect = self.bgr.shape[1] / self.bgr.shape[0]

    def patch(self, w: int, h: int, width_rel: float, anchor: str,
              mx_rel: float, my_rel: float, bottom: int | None = None) -> Patch | None:
        """Sticker con ancho relativo al lado menor y anclado a una esquina."""
        m = min(w, h)
        sw = int(round(width_rel * m))
        sh = int(round(sw / self.aspect))
        if sw < 24:
            return None
        mx, my = int(round(mx_rel * m)), int(round(my_rel * m))
        x = w - mx - sw if "r" in anchor else mx
        y = (h - my - sh) if "b" in anchor else my
        if bottom is not None:
            y = bottom - sh
        return make_patch(self.bgr, self.alpha, (sw, sh), x, y)


# ==========================================================================
# Estilos
# ==========================================================================
class AlbumArt:
    """Clase base: implementa la caché de capas estáticas por tamaño."""

    needs_mask = False

    def __init__(self, cover: np.ndarray, sticker: Sticker, grain: Grain) -> None:
        self.cover = cover
        self.sticker = sticker
        self.grain = grain
        self._cache: dict[tuple[int, int], object] = {}

    def static(self, w: int, h: int):
        key = (w, h)
        if key not in self._cache:
            if len(self._cache) > 24:
                self._cache.clear()
            self._cache[key] = self.build_static(w, h)
        return self._cache[key]

    def build_static(self, w: int, h: int):
        raise NotImplementedError

    def render(self, crop: np.ndarray, mask: np.ndarray | None, t: float) -> np.ndarray:
        raise NotImplementedError


# --------------------------------------------------------------------------
# 01 · Lienzo rojo + marco dorado con mosaico de la cámara
# --------------------------------------------------------------------------
class MosaicArt(AlbumArt):
    # Valores relativos a la carta. La versión web los lee desde web/assets/layout.json
    # (tools/export_web_assets.py), así que este diccionario es la fuente de verdad.
    LAYOUT = {
        "window_rel": 0.40,        # el marco ocupa el 40% de cada lado, centrado
        "frame_rel": 0.0107,       # grosor del marco dorado (16 px sobre 1500)
        "frame_min_px": 2,
        "cells": 10,               # celdas del mosaico en el lado corto
        "gold_light_bgr": MOSAIC_GOLD_LIGHT,
        "gold_dark_bgr": MOSAIC_GOLD_DARK,
        "saturation": 1.35,        # S *= saturation
        "value_gain": 1.1,         # V = (V - 128) * value_gain + value_offset
        "value_offset": 140,
        "sticker": {"width_rel": 0.132, "anchor": "br", "mx_rel": 0.025, "my_rel": 0.025},
    }

    def __init__(self, *args) -> None:
        super().__init__(*args)
        x0, y0, x1, y1 = MOSAIC_CANVAS_STRIP
        self.canvas_src = self.cover[y0:y1, x0:x1].copy()

    def build_static(self, w: int, h: int):
        L = self.LAYOUT
        base = crop_to_fill(self.canvas_src, w, h)
        m = min(w, h)
        fw, fh = max(8, int(round(w * L["window_rel"]))), max(8, int(round(h * L["window_rel"])))
        fx, fy = (w - fw) // 2, (h - fh) // 2
        th = max(L["frame_min_px"], int(round(L["frame_rel"] * m)))

        # Marco dorado con el gradiente diagonal del original:
        # claro en las esquinas sup-izq/inf-der, oscuro en las otras dos.
        u = np.linspace(0, 1, fw, dtype=np.float32)[None, :]
        v = np.linspace(0, 1, fh, dtype=np.float32)[:, None]
        k = np.abs(u - v)[..., None]
        light = np.array(L["gold_light_bgr"], np.float32)
        dark = np.array(L["gold_dark_bgr"], np.float32)
        gold = (light * (1 - k) + dark * k).astype(np.uint8)
        base[fy:fy + fh, fx:fx + fw] = gold

        window = (fx + th, fy + th, fx + fw - th, fy + fh - th)
        st = L["sticker"]
        patches = [p for p in [self.sticker.patch(w, h, st["width_rel"], st["anchor"],
                                                  st["mx_rel"], st["my_rel"])] if p]
        return base, window, patches

    def render(self, crop, mask, t):
        h, w = crop.shape[:2]
        base, (x0, y0, x1, y1), patches = self.static(w, h)
        out = base.copy()
        L = self.LAYOUT
        iw, ih = x1 - x0, y1 - y0
        if iw > 2 and ih > 2:
            n = L["cells"]
            if iw >= ih:
                rows, cols = n, max(1, round(n * iw / ih))
            else:
                cols, rows = n, max(1, round(n * ih / iw))
            # Toda la lente se reduce a una grilla de bloques (como la portada).
            small = cv2.resize(crop, (cols, rows), interpolation=cv2.INTER_AREA)
            hsv = cv2.cvtColor(small, cv2.COLOR_BGR2HSV).astype(np.float32)
            hsv[..., 1] = np.clip(hsv[..., 1] * L["saturation"], 0, 255)
            hsv[..., 2] = np.clip((hsv[..., 2] - 128) * L["value_gain"] + L["value_offset"], 0, 255)
            small = cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2BGR)
            out[y0:y1, x0:x1] = cv2.resize(small, (iw, ih), interpolation=cv2.INTER_NEAREST)
        return blend_patches(out, patches)


# --------------------------------------------------------------------------
# 02 · Retrato sepia/cobre sobre blanco, grietas, logo y título
# --------------------------------------------------------------------------
class SepiaArt(AlbumArt):
    needs_mask = True
    LAYOUT = {
        "paper_bgr": (246, 249, 252),     # blanco apenas cálido
        "crack_bgr": (225, 232, 240),
        "crack_alpha": 0.6,
        "mask_sigma_rel": 0.012,          # bordes suaves de la persona
        "grain": 5,
        "clahe_clip": 2.2,
        "clahe_tiles": 6,
        "logo": {"max_w_rel": 0.4625, "max_h_rel": 0.13, "right_rel": 0.0175, "top_rel": 0.025},
        "title": {"max_w_rel": 0.635, "max_h_rel": 0.075, "center_x_rel": 0.5075, "bottom_rel": 0.025},
        # El sticker va a la derecha, con su base `gap_rel` (× lado menor) sobre el título.
        "sticker": {"width_rel": 0.156, "anchor": "br", "mx_rel": 0.0275, "gap_rel": 0.011},
    }

    def __init__(self, *args) -> None:
        super().__init__(*args)
        gray = cv2.cvtColor(self.cover, cv2.COLOR_BGR2GRAY)
        self.lut = learn_luma_lut(self.cover, valid=gray < 236).reshape(256, 1, 3)
        tiles = self.LAYOUT["clahe_tiles"]
        self.clahe = cv2.createCLAHE(clipLimit=self.LAYOUT["clahe_clip"], tileGridSize=(tiles, tiles))
        self.logo_bgr, self.logo_a = self._extract_logo()
        self.title_bgr, self.title_a = self._extract_title()
        self.cracks = self._make_cracks()

    # -- extracción de tipografías desde la portada --------------------------
    def _extract_logo(self):
        x0, y0, x1, y1 = SEPIA_LOGO_BOX
        logo = self.cover[y0:y1, x0:x1].copy()
        lum = cv2.cvtColor(logo, cv2.COLOR_BGR2GRAY).astype(np.float32)
        alpha = np.clip((240 - lum) / 45, 0, 1)            # texto oscuro sobre blanco
        alpha = _keep_components(alpha, 400, drop_left=True)  # fuera el pelo del borde
        return logo, alpha

    def _extract_title(self):
        x0, y0, x1, y1 = SEPIA_TITLE_BOX
        box = self.cover[y0:y1, x0:x1].copy()
        lab = cv2.cvtColor(box, cv2.COLOR_BGR2LAB).astype(np.float32)
        hsv = cv2.cvtColor(box, cv2.COLOR_BGR2HSV)
        tan = (hsv[..., 2] > 170) & (hsv[..., 1] > 70) & (hsv[..., 1] < 170)
        tan_lab = np.median(lab[tan], axis=0)
        tan_bgr = np.median(box[tan], axis=0)
        d = np.linalg.norm(lab - tan_lab, axis=2)
        alpha = np.clip((38 - d) / 14, 0, 1)                 # cercanía al color tan
        alpha = _keep_components(alpha, 500)                 # el stencil parte letras: umbral bajo
        flat = np.empty_like(box)
        flat[:] = tan_bgr.astype(np.uint8)                   # color plano y limpio
        return flat, alpha

    @staticmethod
    def _make_cracks(size: int = 1024, seed: int = 3) -> np.ndarray:
        """Grietas blancas procedurales (como la chaqueta de cuero gastada)."""
        rng = np.random.default_rng(seed)
        img = np.zeros((size, size), np.uint8)
        for _ in range(70):
            p = rng.uniform(0, size, 2)
            ang = np.pi / 2 + rng.normal(0, 0.7)  # mayormente verticales, como pintura cuarteada
            pts = [p.copy()]
            for _ in range(int(rng.integers(5, 22))):
                ang += rng.normal(0, 0.3)
                p = p + rng.uniform(4, 9) * np.array([np.cos(ang), np.sin(ang)])
                pts.append(p.copy())
                if rng.random() < 0.07:  # rama corta
                    q, a2 = p.copy(), ang + rng.choice([-1, 1]) * rng.uniform(0.6, 1.3)
                    br = [q.copy()]
                    for _ in range(int(rng.integers(3, 9))):
                        a2 += rng.normal(0, 0.5)
                        q = q + rng.uniform(4, 9) * np.array([np.cos(a2), np.sin(a2)])
                        br.append(q.copy())
                    cv2.polylines(img, [np.int32(br)], False, 150, 1, cv2.LINE_AA)
            cv2.polylines(img, [np.int32(pts)], False, int(rng.integers(110, 210)),
                          int(rng.choice([1, 1, 1, 2])), cv2.LINE_AA)
        return img

    # -- capas estáticas -----------------------------------------------------
    def build_static(self, w: int, h: int):
        L = self.LAYOUT
        patches: list[Patch] = []
        m = min(w, h)
        # Logo arriba a la derecha (46% del ancho, alto máx. 13% de la carta).
        lo = L["logo"]
        lh, lw = self.logo_a.shape
        size = fit_size(lw, lh, lo["max_w_rel"] * w, lo["max_h_rel"] * h)
        p = make_patch(self.logo_bgr, self.logo_a, size,
                       w - size[0] - int(lo["right_rel"] * w), int(lo["top_rel"] * h))
        if p:
            patches.append(p)
        # Título centrado abajo (63% del ancho, alto máx. 7.5%).
        ti = L["title"]
        th, tw = self.title_a.shape
        size = fit_size(tw, th, ti["max_w_rel"] * w, ti["max_h_rel"] * h)
        title_top = h - int(ti["bottom_rel"] * h) - size[1]
        p = make_patch(self.title_bgr, self.title_a, size,
                       int(ti["center_x_rel"] * w - size[0] / 2), title_top)
        if p:
            patches.append(p)
        # Sticker a la derecha, justo encima del título.
        st = L["sticker"]
        sp = self.sticker.patch(w, h, st["width_rel"], st["anchor"], st["mx_rel"], 0.0,
                                bottom=title_top - int(st["gap_rel"] * m))
        if sp:
            patches.append(sp)
        cracks = crop_to_fill(self.cracks, w, h).astype(np.float32) / 255.0 * L["crack_alpha"]
        paper = np.full((h, w, 3), L["paper_bgr"], np.uint8)
        crack_color = np.full((h, w, 3), L["crack_bgr"], np.uint8)
        return patches, cracks, paper, crack_color

    def render(self, crop, mask, t):
        h, w = crop.shape[:2]
        patches, cracks, paper, crack_color = self.static(w, h)
        gray = self.clahe.apply(cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY))
        toned = cv2.LUT(cv2.merge((gray, gray, gray)), self.lut)       # duotono cobre
        m = (soft_mask(mask, self.LAYOUT["mask_sigma_rel"]) if mask is not None
             else np.ones((h, w), np.float32))
        out = cv2.blendLinear(toned, paper, m, 1.0 - m)                 # persona sobre papel
        crack_a = cracks * m                                             # grietas solo en la persona
        out = cv2.blendLinear(out, crack_color, 1.0 - crack_a, crack_a)
        out = self.grain.apply(out, self.LAYOUT["grain"])
        return blend_patches(out, patches)


# --------------------------------------------------------------------------
# 03 · Silueta negra difusa sobre gradiente azul
# --------------------------------------------------------------------------
class SilhouetteArt(AlbumArt):
    needs_mask = True
    LAYOUT = {
        "ink_bgr": (14, 11, 12),
        "mask_sigma_rel": 0.035,   # silueta muy difusa
        "mask_gain": 1.3,          # núcleo sólido antes del desenfoque
        "vignette": 0.06,          # oscurecimiento lateral del degradado
        "grain": 9,
        "sticker": {"width_rel": 0.187, "anchor": "bl", "mx_rel": 0.041, "my_rel": 0.039},
    }

    def __init__(self, *args) -> None:
        super().__init__(*args)
        c0, c1 = SILHOUETTE_GRADIENT_COLS
        col = self.cover[:, c0:c1].astype(np.float32).mean(axis=1)  # (H, 3)
        self.gradient = cv2.GaussianBlur(col[:, None, :], (1, 0), sigmaX=1, sigmaY=6)

    def build_static(self, w: int, h: int):
        col = cv2.resize(self.gradient, (1, h), interpolation=cv2.INTER_LINEAR).reshape(h, 1, 3)
        bg = np.repeat(col, w, axis=1).astype(np.float32)
        # Leve viñeta lateral para que no sea un degradado plano.
        x = np.linspace(-1, 1, w, dtype=np.float32)[None, :, None]
        L = self.LAYOUT
        bg *= 1.0 - L["vignette"] * x ** 2
        ink = np.full((h, w, 3), L["ink_bgr"], np.uint8)
        st = L["sticker"]
        patches = [p for p in [self.sticker.patch(w, h, st["width_rel"], st["anchor"],
                                                  st["mx_rel"], st["my_rel"])] if p]
        return np.clip(bg, 0, 255).astype(np.uint8), ink, patches

    def render(self, crop, mask, t):
        h, w = crop.shape[:2]
        bg, ink, patches = self.static(w, h)
        if mask is None:
            mask = np.zeros((h, w), np.float32)
        L = self.LAYOUT
        sil = soft_mask(mask, L["mask_sigma_rel"], gain=L["mask_gain"])
        out = cv2.blendLinear(bg, ink, 1.0 - sil, sil)
        out = self.grain.apply(out, L["grain"])
        return blend_patches(out, patches)


# --------------------------------------------------------------------------
# 04 · Noche azul: figura luminosa en cian, fondo ultramar, mucho grano
# --------------------------------------------------------------------------
class NightArt(AlbumArt):
    needs_mask = True
    LAYOUT = {
        "lofi": 3,                 # se procesa a 1/3 de resolución (look de foto vieja)
        "sky_edge": 0.42,          # cielo más claro hasta el 42% superior
        "bg": {"base": 0.04, "gain": 0.22, "sky": 0.20},   # luminancia del fondo
        "figure": {"base": 0.40, "gain": 0.55},            # luminancia de la persona
        "mask_sigma_rel": 0.006,
        "bloom": {"threshold": 0.55, "gain": 0.6, "sigma_rel": 0.03},
        "grain": 16,
    }

    def __init__(self, *args) -> None:
        super().__init__(*args)
        self.lut = learn_luma_lut(self.cover).reshape(256, 1, 3)

    def build_static(self, w: int, h: int):
        sh = max(1, h // self.LAYOUT["lofi"])
        y = np.linspace(0, 1, sh, dtype=np.float32)[:, None]
        sky = smoothstep(self.LAYOUT["sky_edge"], 0.0, y)  # cielo más claro arriba
        return sky

    def render(self, crop, mask, t):
        L = self.LAYOUT
        h, w = crop.shape[:2]
        sw, sh = max(1, w // L["lofi"]), max(1, h // L["lofi"])
        sky = self.static(w, h)
        small = cv2.resize(crop, (sw, sh), interpolation=cv2.INTER_AREA)
        g = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255.0
        if mask is not None:
            m = cv2.resize(mask, (sw, sh), interpolation=cv2.INTER_AREA)
            m = cv2.GaussianBlur(m, (0, 0), max(0.6, L["mask_sigma_rel"] * min(sw, sh)))
        else:
            m = np.zeros_like(g)
        bg, fig, bl = L["bg"], L["figure"], L["bloom"]
        bg_l = bg["base"] + bg["gain"] * g + bg["sky"] * sky   # fondo: azules oscuros, cielo medio
        fig_l = fig["base"] + fig["gain"] * g                  # figura: azul claro → cian-blanco
        lum = bg_l * (1 - m) + fig_l * m
        bloom = cv2.GaussianBlur(np.clip(lum - bl["threshold"], 0, 1), (0, 0),
                                 max(1.0, bl["sigma_rel"] * min(sw, sh)))
        lum = np.clip(lum + bl["gain"] * bloom, 0, 1)
        l8 = (lum * 255).astype(np.uint8)
        colored = cv2.LUT(cv2.merge((l8, l8, l8)), self.lut)
        out = cv2.resize(colored, (w, h), interpolation=cv2.INTER_LINEAR)
        return self.grain.apply(out, L["grain"], mono=False)


# ==========================================================================
STYLE_CLASSES = {
    "mosaic": MosaicArt,
    "sepia": SepiaArt,
    "silhouette": SilhouetteArt,
    "night": NightArt,
}


def build_arts(albums) -> list[AlbumArt]:
    """Crea un renderer por disco de `config.ALBUMS` (en el mismo orden)."""
    sticker, grain = Sticker(), Grain()
    arts = []
    for album in albums:
        cover = cv2.imread(str(album.cover))
        if cover is None:
            raise FileNotFoundError(f"No se pudo leer la portada {album.cover}")
        arts.append(STYLE_CLASSES[album.style](cover, sticker, grain))
    return arts
