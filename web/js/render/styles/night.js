/**
 * 04 · Noche azul: figura luminosa en cian, fondo ultramar, bloom y grano
 * fuerte de color (port de NightArt en album_styles.py).
 *
 * Tres pasadas: luminancia a baja resolución (look de foto vieja) → blur de
 * las luces (bloom) → LUT aprendida de la portada + grano, a tamaño completo.
 */

import { Program } from "../gl.js";
import { HEADER, VS } from "../common.js";

const FS_LUM = `${HEADER}
uniform sampler2D u_video, u_soft;
uniform float u_lod, u_hasMask, u_skyEdge, u_thr;
uniform vec3 u_bg;   // base, ganancia, cielo
uniform vec2 u_fig;  // base, ganancia
void main() {
  float g = luma(textureLod(u_video, toVideo(lensPx()), u_lod).rgb);
  float m = u_hasMask > 0.5 ? texture(u_soft, v_local).r : 0.0;
  float sky = smoothstepAny(u_skyEdge, 0.0, v_local.y);      // cielo más claro arriba
  float bgL = u_bg.x + u_bg.y * g + u_bg.z * sky;              // fondo: azules oscuros
  float figL = u_fig.x + u_fig.y * g;                          // figura: cian-blanco
  float lum = mix(bgL, figL, m);
  o_color = vec4(lum, max(lum - u_thr, 0.0), 0.0, 1.0);        // R = luminancia, G = luces
}`;

const FS_FINAL = `${HEADER}
uniform sampler2D u_lum, u_bloom, u_lut;
uniform float u_bloomGain, u_grain;
void main() {
  float l = texture(u_lum, v_local).r + u_bloomGain * texture(u_bloom, v_local).g;
  vec3 col = lut(u_lut, clamp(l, 0.0, 1.0));
  col += grain(u_grain, false);
  o_color = finish(col);
}`;

export function createNight(r, L) {
  const lumProg = new Program(r.gl, VS, FS_LUM);
  const finalProg = new Program(r.gl, VS, FS_FINAL);

  return {
    needsMask: true,
    draw(card, key, t) {
      const [, , w, h] = card.src;
      const sw = Math.max(1, Math.floor(w / L.lofi)), sh = Math.max(1, Math.floor(h / L.lofi));
      const soft = r.softMask(key, card, L.mask_sigma_rel, t);

      // 1) luminancia a 1/3 de resolución
      const lum = r.target(`${key}:nL`).ensure(sw, sh);
      lumProg.use();
      r.common(lumProg, card, t);
      lumProg
        .tex("u_soft", soft)
        .set("u_lod", Math.log2(Math.max(1, L.lofi / r.videoScale)))
        .set("u_hasMask", r.hasMask ? 1 : 0)
        .set("u_skyEdge", L.sky_edge)
        .set("u_thr", L.bloom.threshold)
        .set("u_bg", [L.bg.base, L.bg.gain, L.bg.sky])
        .set("u_fig", [L.figure.base, L.figure.gain]);
      r.draw(lumProg, [0, 0, sw, sh], lum);

      // 2) bloom: copia de la luminancia desenfocada (se usa su canal G)
      const bloom = r.target(`${key}:nB`).ensure(sw, sh);
      const tmp = r.target(`${key}:nT`);
      copyInto(r, lum, bloom, card, t);
      r.blur(bloom, tmp, Math.max(1.0, L.bloom.sigma_rel * Math.min(sw, sh)), card, t);

      // 3) LUT + grano a tamaño completo
      finalProg.use();
      r.common(finalProg, card, t);
      finalProg
        .tex("u_lum", lum.tex)
        .tex("u_bloom", bloom.tex)
        .tex("u_lut", r.tex.lut_night)
        .set("u_bloomGain", L.bloom.gain)
        .set("u_grain", L.grain);
      r.draw(finalProg, card.dst);
    },
  };
}

/** Copia una textura a otro target (pasada de blur con sigma mínimo ≈ copia). */
function copyInto(r, src, dst, card, t) {
  const p = r.programs.blur.use();
  r.common(p, card, t);
  p.set("u_sigma", 0.01).set("u_step", [0, 0]).tex("u_tex", src.tex);
  r.draw(p, [0, 0, dst.w, dst.h], dst);
}
