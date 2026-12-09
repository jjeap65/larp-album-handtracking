/**
 * Medidas sobre los 21 landmarks de una mano (port de gestures.py).
 * Un landmark es [x, y] en píxeles del lienzo. Todo es invariante a
 * rotación y escala porque se normaliza por el tamaño de la mano.
 */

export const WRIST = 0;
export const THUMB_IP = 3;
export const THUMB_TIP = 4;
export const INDEX_TIP = 8;
export const MIDDLE_MCP = 9;
export const PINKY_MCP = 17;
const PALM_POINTS = [0, 5, 9, 13, 17];
// (punta, articulación PIP) de índice, medio, anular y meñique
const FINGERS = [[8, 6], [12, 10], [16, 14], [20, 18]];

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Tamaño de referencia: muñeca → nudillo del dedo medio. */
export const handScale = (lm) => Math.max(dist(lm[WRIST], lm[MIDDLE_MCP]), 1e-6);

/** Distancia pulgar-índice normalizada por el tamaño de la mano. */
export const pinchRatio = (lm) => dist(lm[THUMB_TIP], lm[INDEX_TIP]) / handScale(lm);

/** Cuántos dedos (0-5) están estirados. */
export function countExtended(lm) {
  const wrist = lm[WRIST];
  let n = 0;
  for (const [tip, pip] of FINGERS) if (dist(lm[tip], wrist) > 1.1 * dist(lm[pip], wrist)) n++;
  if (dist(lm[THUMB_TIP], lm[PINKY_MCP]) > dist(lm[THUMB_IP], lm[PINKY_MCP])) n++;
  return n;
}

export function palmCenter(lm) {
  let x = 0, y = 0;
  for (const i of PALM_POINTS) { x += lm[i][0]; y += lm[i][1]; }
  return [x / PALM_POINTS.length, y / PALM_POINTS.length];
}

export const isOpenPalm = (lm, cfg) => countExtended(lm) === 5 && pinchRatio(lm) > cfg.pinch_off;

/** Rectángulo [x0, y0, x1, y1] (enteros) a partir de dos esquinas opuestas. */
export const rectFrom = (a, b) => [
  Math.round(Math.min(a[0], b[0])), Math.round(Math.min(a[1], b[1])),
  Math.round(Math.max(a[0], b[0])), Math.round(Math.max(a[1], b[1])),
];

export const rectIsValid = (r, cfg) => !!r && r[2] - r[0] >= cfg.min_rect_size && r[3] - r[1] >= cfg.min_rect_size;

/** Suavizado exponencial de un punto (a = peso del valor nuevo). */
export const ema = (prev, next, a) => (prev ? [a * next[0] + (1 - a) * prev[0], a * next[1] + (1 - a) * prev[1]] : [...next]);

/** Estado vacío que entregan ambos perfiles de gestos. */
export const emptyState = () => ({
  tips: [],          // marcadores de esquina [[x, y], …]
  pinching: [],      // por marcador: ¿relleno? (pellizco activo)
  rect: null,        // rectángulo verde en vivo o null
  rings: [],         // arcos de progreso: [{ x, y, progress, label }]
  events: [],        // "stamp" | "reset" | "hint"
  stampRect: null,   // rectángulo a estampar cuando hay evento "stamp"
});
