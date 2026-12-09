/**
 * Manos sintéticas (21 landmarks) para probar sin cámara — mismas formas que
 * tools/synthetic_hands.py. Coordenadas en "escalas de mano": muñeca en el
 * origen, dedos hacia arriba (-y), muñeca → nudillo medio = 1.
 */

export const OPEN = [
  [0, 0],
  [-0.35, -0.15], [-0.6, -0.35], [-0.8, -0.55], [-0.95, -0.75],    // pulgar
  [-0.3, -0.9], [-0.33, -1.3], [-0.35, -1.55], [-0.36, -1.8],      // índice
  [0, -1.0], [0, -1.45], [0, -1.7], [0, -1.95],                    // medio
  [0.25, -0.95], [0.28, -1.35], [0.3, -1.6], [0.31, -1.8],         // anular
  [0.5, -0.8], [0.55, -1.1], [0.58, -1.3], [0.6, -1.45],           // meñique
];

const withPoints = (base, changes) => base.map((p, i) => (i in changes ? changes[i] : p));

export const FIST = withPoints(OPEN, {
  6: [-0.33, -1.15], 7: [-0.32, -0.9], 8: [-0.3, -0.7],
  10: [0, -1.2], 11: [0, -0.95], 12: [0, -0.75],
  14: [0.28, -1.15], 15: [0.27, -0.9], 16: [0.25, -0.7],
  18: [0.52, -1.0], 19: [0.5, -0.8], 20: [0.45, -0.6],
  3: [-0.3, -0.5], 4: [0.1, -0.6],
});

export const PINCH = withPoints(OPEN, { 6: [-0.5, -1.2], 7: [-0.75, -1.1], 8: [-0.9, -0.85] });

/** Encuadre: pulgar e índice separados en "L" (perfil móvil). */
export const FRAME = withPoints(OPEN, {
  1: [-0.4, -0.1], 2: [-0.8, 0.05], 3: [-1.2, 0.15], 4: [-1.6, 0.25],
  10: [0.0, -1.1], 11: [0.05, -0.9], 12: [0.05, -0.75],
  14: [0.28, -1.05], 15: [0.3, -0.85], 16: [0.28, -0.7],
  18: [0.5, -0.95], 19: [0.5, -0.8], 20: [0.45, -0.65],
});

/** Ubica una forma con la muñeca en (cx, cy) px; `mirror` la refleja (mano derecha). */
export function makeHand(shape, cx, cy, scale = 80, mirror = false) {
  return shape.map(([x, y]) => [cx + (mirror ? -x : x) * scale, cy + y * scale]);
}
