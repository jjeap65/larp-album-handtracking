/**
 * GLSL compartido y utilidades de layout (port de las de album_styles.py).
 */

/** Vertex shader único: dibuja un rectángulo en px (origen arriba-izquierda). */
export const VS = `#version 300 es
in vec2 a_pos;
uniform vec4 u_rect;    // x, y, w, h en px del destino
uniform vec2 u_target;  // tamaño del destino en px
uniform float u_yflip;  // 1 = pantalla, -1 = render target (fila 0 arriba)
out vec2 v_local;       // 0..1 dentro del rectángulo (0,0 = arriba-izquierda)
void main() {
  v_local = a_pos;
  vec2 p = u_rect.xy + a_pos * u_rect.zw;
  gl_Position = vec4(p.x / u_target.x * 2.0 - 1.0, (1.0 - p.y / u_target.y * 2.0) * u_yflip, 0.0, 1.0);
}`;

/** Cabecera de todos los fragment shaders. */
export const HEADER = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 v_local;
out vec4 o_color;

uniform vec2 u_canvas;   // tamaño del lienzo (px)
uniform vec4 u_vidMap;   // px del lienzo → uv del video: offset.xy, escala inversa.zw
uniform float u_mirror;  // 1 = cámara frontal (espejo)
uniform vec4 u_src;      // rectángulo de la lente en px del lienzo
uniform float u_time;
uniform float u_frame;
uniform float u_flash;   // destello blanco del "pop" (0..1)

vec2 lensPx() { return u_src.xy + v_local * u_src.zw; }

vec2 toVideo(vec2 p) {
  if (u_mirror > 0.5) p.x = u_canvas.x - p.x;
  return (p - u_vidMap.xy) * u_vidMap.zw;
}

// Luminancia con los pesos de OpenCV (BGR2GRAY)
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

float hash12(vec2 p) {
  uvec2 q = uvec2(ivec2(p)) * uvec2(1597334673u, 3812015801u);
  uint n = (q.x ^ q.y) * 1597334673u;
  return float(n) * (1.0 / 4294967295.0);
}

// Grano de película animado; desvío ≈ strength niveles (0-255), como Grain en Python.
vec3 grain(float strength, bool mono) {
  vec2 seed = gl_FragCoord.xy + vec2(mod(u_frame, 97.0) * 131.0, mod(u_frame, 89.0) * 71.0);
  float k = strength * 2.449 / 255.0;  // ruido triangular: desvío 1/sqrt(6)
  float a = hash12(seed) + hash12(seed + 17.0) - 1.0;
  if (mono) return vec3(a * k);
  float b = hash12(seed + 311.0) + hash12(seed + 523.0) - 1.0;
  float c = hash12(seed + 733.0) + hash12(seed + 911.0) - 1.0;
  return vec3(a, b, c) * k;
}

// Capa RGBA dentro de un rectángulo r (x, y, w, h) en px de la carta.
vec4 overlayAt(sampler2D tex, vec4 r, vec2 p) {
  if (r.z <= 0.0 || r.w <= 0.0) return vec4(0.0);
  vec2 uv = (p - r.xy) / r.zw;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThanEqual(uv, vec2(1.0)))) return vec4(0.0);
  return texture(tex, uv);
}

vec3 applyOverlay(vec3 col, vec4 o) { return mix(col, o.rgb, o.a); }

vec3 lut(sampler2D t, float l) {
  return texture(t, vec2((clamp(l, 0.0, 1.0) * 255.0 + 0.5) / 256.0, 0.5)).rgb;
}

// smoothstep que acepta bordes invertidos (como el de album_styles.py)
float smoothstepAny(float e0, float e1, float x) {
  float t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

vec4 finish(vec3 col) { return vec4(mix(clamp(col, 0.0, 1.0), vec3(1.0), u_flash), 1.0); }
`;

/** uv (offset.xy, escala.zw) para recortar una textura tipo "cover" (= crop_to_fill). */
export function coverUV(srcW, srcH, w, h) {
  const target = w / h, src = srcW / srcH;
  if (src > target) {
    const sx = target / src;
    return [(1 - sx) / 2, 0, sx, 1];
  }
  const sy = src / target;
  return [0, (1 - sy) / 2, 1, sy];
}

/** Escala (srcW, srcH) para caber en (maxW, maxH) manteniendo proporción (= fit_size). */
export function fitSize(srcW, srcH, maxW, maxH) {
  const s = Math.min(maxW / srcW, maxH / srcH);
  return [Math.max(1, Math.round(srcW * s)), Math.max(1, Math.round(srcH * s))];
}

/** Un parche demasiado chico no se dibuja (= make_patch). */
export const patchRect = (x, y, w, h) => (w < 6 || h < 4 ? [0, 0, 0, 0] : [x, y, w, h]);

/**
 * Sticker "Parental Advisory" anclado a una esquina (= Sticker.patch).
 * @param {object} st  { width_rel, anchor, mx_rel, my_rel }
 * @param {number|null} bottom  si se da, la base del sticker queda en esta y
 */
export function stickerRect(w, h, st, aspect, minPx, bottom = null) {
  const m = Math.min(w, h);
  const sw = Math.round(st.width_rel * m);
  const sh = Math.round(sw / aspect);
  if (sw < minPx) return [0, 0, 0, 0];
  const mx = Math.round(st.mx_rel * m);
  const my = Math.round((st.my_rel ?? 0) * m);
  const x = st.anchor.includes("r") ? w - mx - sw : mx;
  let y = st.anchor.includes("b") ? h - my - sh : my;
  if (bottom !== null) y = bottom - sh;
  return patchRect(x, y, sw, sh);
}

export const rgb01 = (c) => [c[0] / 255, c[1] / 255, c[2] / 255];

/** Caché de layouts por tamaño de carta (como la caché de capas estáticas en Python). */
export class SizeCache {
  constructor(build, max = 32) {
    this.build = build;
    this.max = max;
    this.map = new Map();
  }
  get(w, h) {
    const key = `${w}x${h}`;
    if (!this.map.has(key)) {
      if (this.map.size >= this.max) this.map.clear();
      this.map.set(key, this.build(w, h));
    }
    return this.map.get(key);
  }
}
