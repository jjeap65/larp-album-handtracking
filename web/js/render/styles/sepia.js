/**
 * 02 · Retrato sepia/cobre sobre papel blanco, grietas, logo, título y sticker
 * (port de SepiaArt en album_styles.py).
 *
 * El CLAHE de OpenCV se aproxima con contraste local: cada píxel se aleja del
 * promedio de su zona (un nivel de mipmap alto del video).
 */

import { Program } from "../gl.js";
import { HEADER, SizeCache, VS, coverUV, fitSize, patchRect, rgb01, stickerRect } from "../common.js";

const FS = `${HEADER}
uniform sampler2D u_video, u_soft, u_lut, u_cracks, u_logo, u_title, u_sticker;
uniform vec2 u_size;
uniform float u_hasMask;
uniform float u_localLod, u_localK, u_contrast;
uniform vec3 u_paper, u_crack;
uniform float u_crackAlpha, u_grain;
uniform vec4 u_cracksUV, u_logoRect, u_titleRect, u_stickerRect;

void main() {
  vec2 p = v_local * u_size;
  vec2 uv = toVideo(lensPx());
  float g = luma(texture(u_video, uv).rgb);
  float mean = luma(textureLod(u_video, uv, u_localLod).rgb);
  float ge = clamp(0.5 + (g - 0.5) * u_contrast + u_localK * (g - mean), 0.0, 1.0);
  vec3 toned = lut(u_lut, ge);                                  // duotono cobre
  float m = u_hasMask > 0.5 ? texture(u_soft, v_local).r : 1.0;
  vec3 col = mix(u_paper, toned, m);                            // persona sobre papel
  float ca = texture(u_cracks, u_cracksUV.xy + v_local * u_cracksUV.zw).r * u_crackAlpha * m;
  col = mix(col, u_crack, ca);                                  // grietas solo en la persona
  col += grain(u_grain, true);
  col = applyOverlay(col, overlayAt(u_logo, u_logoRect, p));
  col = applyOverlay(col, overlayAt(u_title, u_titleRect, p));
  col = applyOverlay(col, overlayAt(u_sticker, u_stickerRect, p));
  o_color = finish(col);
}`;

export function createSepia(r, L) {
  const prog = new Program(r.gl, VS, FS);
  const [lw, lh] = r.size.sepia_logo;
  const [tw, th] = r.size.sepia_title;
  const [sw, sh] = r.size.sticker;
  const [kw, kh] = r.size.sepia_cracks;
  const minPx = r.layout.sticker_min_px;

  // = SepiaArt.build_static
  const layouts = new SizeCache((w, h) => {
    const m = Math.min(w, h);
    const lo = L.logo, ti = L.title;
    const [lsw, lsh] = fitSize(lw, lh, lo.max_w_rel * w, lo.max_h_rel * h);
    const logo = patchRect(w - lsw - Math.trunc(lo.right_rel * w), Math.trunc(lo.top_rel * h), lsw, lsh);
    const [tsw, tsh] = fitSize(tw, th, ti.max_w_rel * w, ti.max_h_rel * h);
    const titleTop = h - Math.trunc(ti.bottom_rel * h) - tsh;
    const title = patchRect(Math.trunc(ti.center_x_rel * w - tsw / 2), titleTop, tsw, tsh);
    const st = { ...L.sticker, my_rel: 0 };
    const sticker = stickerRect(w, h, st, sw / sh, minPx, titleTop - Math.trunc(L.sticker.gap_rel * m));
    return { logo, title, sticker, cracksUV: coverUV(kw, kh, w, h) };
  });

  return {
    needsMask: true,
    draw(card, key, t) {
      const [, , w, h] = card.src;
      const lay = layouts.get(w, h);
      const soft = r.softMask(key, card, L.mask_sigma_rel, t);
      // Zona para el contraste local ≈ una baldosa del CLAHE (lado menor / nº de baldosas)
      const tileVideoPx = Math.min(w, h) / L.clahe_tiles / r.videoScale;
      prog.use();
      r.common(prog, card, t);
      prog
        .tex("u_soft", soft)
        .tex("u_lut", r.tex.lut_sepia)
        .tex("u_cracks", r.tex.sepia_cracks)
        .tex("u_logo", r.tex.sepia_logo)
        .tex("u_title", r.tex.sepia_title)
        .tex("u_sticker", r.tex.sticker)
        .set("u_size", [w, h])
        .set("u_hasMask", r.hasMask ? 1 : 0)
        .set("u_localLod", Math.log2(Math.max(1, tileVideoPx)))
        .set("u_localK", 0.9)
        .set("u_contrast", 1.15)
        .set("u_paper", rgb01(L.paper_rgb))
        .set("u_crack", rgb01(L.crack_rgb))
        .set("u_crackAlpha", L.crack_alpha)
        .set("u_grain", L.grain)
        .set("u_cracksUV", lay.cracksUV)
        .set("u_logoRect", lay.logo)
        .set("u_titleRect", lay.title)
        .set("u_stickerRect", lay.sticker);
      r.draw(prog, card.dst);
    },
  };
}
