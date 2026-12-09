/**
 * 03 · Silueta negra difusa sobre el degradado azul de la portada
 * (port de SilhouetteArt en album_styles.py).
 */

import { Program } from "../gl.js";
import { HEADER, SizeCache, VS, rgb01, stickerRect } from "../common.js";

const FS = `${HEADER}
uniform sampler2D u_soft, u_gradient, u_sticker;
uniform vec2 u_size;
uniform float u_hasMask, u_gain, u_vignette, u_grain;
uniform vec3 u_ink;
uniform vec4 u_stickerRect;

void main() {
  vec2 p = v_local * u_size;
  vec3 bg = texture(u_gradient, vec2(0.5, v_local.y)).rgb;
  float x = v_local.x * 2.0 - 1.0;
  bg *= 1.0 - u_vignette * x * x;                     // leve viñeta lateral
  float sil = u_hasMask > 0.5 ? clamp(texture(u_soft, v_local).r * u_gain, 0.0, 1.0) : 0.0;
  vec3 col = mix(bg, u_ink, sil);
  col += grain(u_grain, true);
  col = applyOverlay(col, overlayAt(u_sticker, u_stickerRect, p));
  o_color = finish(col);
}`;

export function createSilhouette(r, L) {
  const prog = new Program(r.gl, VS, FS);
  const [sw, sh] = r.size.sticker;
  const minPx = r.layout.sticker_min_px;
  const layouts = new SizeCache((w, h) => ({ sticker: stickerRect(w, h, L.sticker, sw / sh, minPx) }));

  return {
    needsMask: true,
    draw(card, key, t) {
      const [, , w, h] = card.src;
      const lay = layouts.get(w, h);
      const soft = r.softMask(key, card, L.mask_sigma_rel, t);
      prog.use();
      r.common(prog, card, t);
      prog
        .tex("u_soft", soft)
        .tex("u_gradient", r.tex.silhouette_gradient)
        .tex("u_sticker", r.tex.sticker)
        .set("u_size", [w, h])
        .set("u_hasMask", r.hasMask ? 1 : 0)
        .set("u_gain", L.mask_gain)
        .set("u_vignette", L.vignette)
        .set("u_grain", L.grain)
        .set("u_ink", rgb01(L.ink_rgb))
        .set("u_stickerRect", lay.sticker);
      r.draw(prog, card.dst);
    },
  };
}
