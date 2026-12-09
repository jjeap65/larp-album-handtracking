/**
 * Renderer WebGL2: webcam de fondo + collage de cartas (lentes en vivo).
 *
 * Por frame: se sube 1 textura de video (con mipmaps, para promediar
 * barato) y, si hace falta, 1 máscara de persona. Cada carta dibuja su placa,
 * su borde y su arte con el shader de su estilo.
 */

import { Program, Target, createGL, createQuad, createTexture, textureFromImage } from "./gl.js";
import { HEADER, VS, rgb01 } from "./common.js";
import { createMosaic } from "./styles/mosaic.js";
import { createSepia } from "./styles/sepia.js";
import { createSilhouette } from "./styles/silhouette.js";
import { createNight } from "./styles/night.js";

const STYLE_FACTORIES = {
  mosaic: createMosaic,
  sepia: createSepia,
  silhouette: createSilhouette,
  night: createNight,
};

const FS_BACKGROUND = `${HEADER}
uniform sampler2D u_video;
uniform float u_dim;
void main() { o_color = vec4(texture(u_video, toVideo(lensPx())).rgb * u_dim, 1.0); }`;

const FS_SOLID = `${HEADER}
uniform vec3 u_color;
void main() { o_color = vec4(u_color, 1.0); }`;

// Recorte de la máscara de persona bajo la lente (se dibuja a 1/4 de resolución)
const FS_MASK = `${HEADER}
uniform sampler2D u_mask;
uniform float u_hasMask;
void main() {
  float m = u_hasMask > 0.5 ? texture(u_mask, toVideo(lensPx())).r : 0.0;
  o_color = vec4(m, m, m, 1.0);
}`;

// Desenfoque gaussiano separable (una dirección por pasada)
const FS_BLUR = `${HEADER}
uniform sampler2D u_tex;
uniform vec2 u_step;    // 1 texel en la dirección del blur (uv)
uniform float u_sigma;  // en texels
void main() {
  float s = max(u_sigma, 0.5);
  float reach = ceil(3.0 * s);
  float stride = max(1.0, reach / 16.0);
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  for (int i = -16; i <= 16; i++) {
    float x = float(i) * stride;
    if (abs(x) > reach + 0.5) continue;
    float w = exp(-0.5 * x * x / (s * s));
    acc += w * texture(u_tex, v_local + u_step * x);
    wsum += w;
  }
  o_color = acc / wsum;
}`;

export class Renderer {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{layout: object, albums: Array, images: Object<string, HTMLImageElement>}} opts
   */
  constructor(canvas, { layout, albums, images }) {
    this.canvas = canvas;
    this.gl = createGL(canvas);
    this.layout = layout;
    this.albums = albums;
    this.quad = createQuad(this.gl);
    this.W = canvas.width;
    this.H = canvas.height;
    this.frame = 0;
    this.mirror = true;
    this.dim = 1.0;
    this.vidMap = [0, 0, 1, 1];
    this.videoScale = 1;
    this.hasMask = false;
    this.targets = new Map();

    const gl = this.gl;
    this.programs = {
      bg: new Program(gl, VS, FS_BACKGROUND),
      solid: new Program(gl, VS, FS_SOLID),
      mask: new Program(gl, VS, FS_MASK),
      blur: new Program(gl, VS, FS_BLUR),
    };
    this.videoTex = createTexture(gl, { mipmap: true });
    this.maskTex = createTexture(gl, { format: "r", mipmap: true });

    // Texturas de assets (exportadas desde Python)
    const noMip = new Set(["lut_sepia", "lut_night", "silhouette_gradient"]);
    this.tex = {};
    this.size = {};
    for (const [name, img] of Object.entries(images)) {
      this.tex[name] = textureFromImage(gl, img, { mipmap: !noMip.has(name) });
      this.size[name] = [img.naturalWidth, img.naturalHeight];
    }

    // Un renderer por estilo (cada uno con su shader y su caché de layout)
    this.styles = {};
    for (const style of new Set(albums.map((a) => a.style))) {
      const factory = STYLE_FACTORIES[style];
      if (!factory) throw new Error(`Estilo sin implementación web: ${style}`);
      this.styles[style] = factory(this, layout.styles[style]);
    }
  }

  needsMask(albumIndex) {
    return this.styles[this.albums[albumIndex].style].needsMask;
  }

  resize(W, H) {
    this.canvas.width = this.W = W;
    this.canvas.height = this.H = H;
  }

  /** Sube el frame de video y calcula el recorte "cover" (= crop_to_fill). */
  setVideo(video, mirror) {
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, video);
    gl.generateMipmap(gl.TEXTURE_2D);
    const vw = video.videoWidth, vh = video.videoHeight;
    const s = Math.max(this.W / vw, this.H / vh);
    this.videoScale = s;
    this.vidMap = [(this.W - vw * s) / 2, (this.H - vh * s) / 2, 1 / (vw * s), 1 / (vh * s)];
    this.mirror = mirror;
    this.frame++;
  }

  /** @param {{data: Uint8Array, width: number, height: number}|null} mask */
  setMask(mask) {
    if (!mask) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, mask.width, mask.height, 0, gl.RED, gl.UNSIGNED_BYTE, mask.data);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.hasMask = true;
  }

  // ------------------------------------------------------------------------
  // Utilidades para los estilos
  // ------------------------------------------------------------------------
  target(key) {
    if (!this.targets.has(key)) this.targets.set(key, new Target(this.gl));
    return this.targets.get(key);
  }

  /** Uniforms comunes + textura de video. */
  common(prog, card, t) {
    prog
      .set("u_canvas", [this.W, this.H])
      .set("u_vidMap", this.vidMap)
      .set("u_mirror", this.mirror ? 1 : 0)
      .set("u_src", card.src)
      .set("u_time", t)
      .set("u_frame", this.frame)
      .set("u_flash", card.flash ?? 0);
    prog.tex("u_video", this.videoTex);
    return prog;
  }

  /** Dibuja el quad del programa activo en `rect`, en pantalla o en un target. */
  draw(prog, rect, target = null) {
    const gl = this.gl;
    if (target) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
      gl.viewport(0, 0, target.w, target.h);
      prog.set("u_target", [target.w, target.h]).set("u_yflip", -1);
    } else {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.W, this.H);
      prog.set("u_target", [this.W, this.H]).set("u_yflip", 1);
    }
    prog.set("u_rect", rect);
    gl.bindVertexArray(this.quad);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  /** Blur separable de `a` (resultado en `a`, usando `b` de apoyo). */
  blur(a, b, sigma, card, t) {
    // Redimensionar ANTES de enlazar texturas: ensure() usa la unidad activa
    // y dejaría el destino enlazado como entrada (feedback loop).
    b.ensure(a.w, a.h);
    const p = this.programs.blur;
    p.use();
    this.common(p, card, t);
    p.set("u_sigma", sigma).set("u_step", [1 / a.w, 0]).tex("u_tex", a.tex);
    this.draw(p, [0, 0, b.w, b.h], b);
    p.use();
    this.common(p, card, t);
    p.set("u_sigma", sigma).set("u_step", [0, 1 / b.h]).tex("u_tex", b.tex);
    this.draw(p, [0, 0, a.w, a.h], a);
  }

  /**
   * Máscara de persona bajo la carta, desenfocada a 1/4 de resolución
   * (= soft_mask de Python). Devuelve la textura.
   */
  softMask(key, card, sigmaRel, t) {
    const [, , w, h] = card.src;
    const qw = Math.max(1, Math.floor(w / 4)), qh = Math.max(1, Math.floor(h / 4));
    const a = this.target(`${key}:mA`).ensure(qw, qh);
    const b = this.target(`${key}:mB`);
    const p = this.programs.mask.use();
    this.common(p, card, t);
    p.set("u_hasMask", this.hasMask ? 1 : 0).tex("u_mask", this.maskTex);
    this.draw(p, [0, 0, qw, qh], a);
    this.blur(a, b, Math.max(0.5, (sigmaRel * Math.min(w, h)) / 4), card, t);
    return a.tex;
  }

  // ------------------------------------------------------------------------
  /** @param {Array} cards  salida de Collage.layout() */
  render(cards, t) {
    const gl = this.gl;
    gl.disable(gl.BLEND);

    const full = { src: [0, 0, this.W, this.H], flash: 0 };
    const bg = this.programs.bg.use();
    this.common(bg, full, t).set("u_dim", this.dim);
    this.draw(bg, [0, 0, this.W, this.H]);

    cards.forEach((card, i) => {
      const solid = this.programs.solid;
      solid.use();
      this.common(solid, card, t).set("u_color", rgb01(card.color));
      this.draw(solid, card.plate);
      this.draw(solid, card.border);
      this.styles[this.albums[card.album].style].draw(card, `c${i}`, t);
    });
  }
}
