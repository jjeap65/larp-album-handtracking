/**
 * 01 · Lienzo rojo + marco dorado con la lente pixelada en bloques
 * (port de MosaicArt en album_styles.py).
 */

import { Program } from "../gl.js";
import { HEADER, SizeCache, VS, coverUV, rgb01, stickerRect } from "../common.js";

const FS = `${HEADER}
uniform sampler2D u_video, u_canvasTex, u_sticker;
uniform vec2 u_size;        // tamaño de la carta (px)
uniform vec4 u_canvasUV;    // recorte "cover" del lienzo rojo
uniform vec4 u_frameBox;    // marco dorado (px de la carta)
uniform vec4 u_window;      // ventana interior con el mosaico
uniform vec2 u_cells;       // columnas, filas
uniform float u_lod;        // mipmap ≈ tamaño de una celda en px de video (promedio por celda)
uniform vec3 u_goldLight, u_goldDark;
uniform float u_sat, u_vgain, u_voff;
uniform vec4 u_stickerRect;

vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x);
}

vec3 hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}

bool inside(vec2 f) { return all(greaterThanEqual(f, vec2(0.0))) && all(lessThan(f, vec2(1.0))); }

void main() {
  vec2 p = v_local * u_size;
  vec3 col = texture(u_canvasTex, u_canvasUV.xy + v_local * u_canvasUV.zw).rgb;

  vec2 f = (p - u_frameBox.xy) / u_frameBox.zw;
  if (inside(f)) {
    // Gradiente diagonal del original: claro arriba-izq / abajo-der
    col = mix(u_goldLight, u_goldDark, abs(f.x - f.y));
    vec2 w = (p - u_window.xy) / u_window.zw;
    if (u_window.z > 2.0 && u_window.w > 2.0 && inside(w)) {
      // Toda la lente se reduce a una grilla de bloques
      vec2 cell = (floor(w * u_cells) + 0.5) / u_cells;
      vec3 c = textureLod(u_video, toVideo(u_src.xy + cell * u_src.zw), u_lod).rgb;
      vec3 hsv = rgb2hsv(c);
      hsv.y = clamp(hsv.y * u_sat, 0.0, 1.0);
      hsv.z = clamp(((hsv.z * 255.0 - 128.0) * u_vgain + u_voff) / 255.0, 0.0, 1.0);
      col = hsv2rgb(hsv);
    }
  }
  col = applyOverlay(col, overlayAt(u_sticker, u_stickerRect, p));
  o_color = finish(col);
}`;

export function createMosaic(r, L) {
  const prog = new Program(r.gl, VS, FS);
  const [cw, ch] = r.size.mosaic_canvas;
  const [sw, sh] = r.size.sticker;
  const minPx = r.layout.sticker_min_px;

  // Layout relativo para una carta de w×h (= MosaicArt.build_static)
  const layouts = new SizeCache((w, h) => {
    const m = Math.min(w, h);
    const fw = Math.max(8, Math.round(w * L.window_rel));
    const fh = Math.max(8, Math.round(h * L.window_rel));
    const fx = Math.floor((w - fw) / 2), fy = Math.floor((h - fh) / 2);
    const th = Math.max(L.frame_min_px, Math.round(L.frame_rel * m));
    const iw = fw - 2 * th, ih = fh - 2 * th;
    const n = L.cells;
    const [cols, rows] = iw >= ih ? [Math.max(1, Math.round((n * iw) / ih)), n] : [n, Math.max(1, Math.round((n * ih) / iw))];
    return {
      canvasUV: coverUV(cw, ch, w, h),
      frameBox: [fx, fy, fw, fh],
      window: [fx + th, fy + th, iw, ih],
      cells: [cols, rows],
      sticker: stickerRect(w, h, L.sticker, sw / sh, minPx),
    };
  });

  return {
    needsMask: false,
    draw(card, key, t) {
      const [, , w, h] = card.src;
      const lay = layouts.get(w, h);
      // Tamaño de una celda en px del video → nivel de mipmap que la promedia
      const cellVideoPx = Math.max(w / lay.cells[0], h / lay.cells[1]) / r.videoScale;
      prog.use();
      r.common(prog, card, t);
      prog
        .tex("u_canvasTex", r.tex.mosaic_canvas)
        .tex("u_sticker", r.tex.sticker)
        .set("u_size", [w, h])
        .set("u_canvasUV", lay.canvasUV)
        .set("u_frameBox", lay.frameBox)
        .set("u_window", lay.window)
        .set("u_cells", lay.cells)
        .set("u_lod", Math.log2(Math.max(1, cellVideoPx)))
        .set("u_goldLight", rgb01(L.gold_light_rgb))
        .set("u_goldDark", rgb01(L.gold_dark_rgb))
        .set("u_sat", L.saturation)
        .set("u_vgain", L.value_gain)
        .set("u_voff", L.value_offset)
        .set("u_stickerRect", lay.sticker);
      r.draw(prog, card.dst);
    },
  };
}
