/**
 * Helpers mínimos de WebGL2: programas, texturas, render targets y el quad.
 */

export function createGL(canvas) {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: false,
    powerPreference: "high-performance",
  });
  if (!gl) throw new Error("Este navegador no soporta WebGL2.");
  gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  return gl;
}

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    const numbered = src.split("\n").map((l, i) => `${String(i + 1).padStart(3)} ${l}`).join("\n");
    throw new Error(`Error de shader:\n${log}\n${numbered}`);
  }
  return sh;
}

export class Program {
  constructor(gl, vs, fs) {
    this.gl = gl;
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, "a_pos");
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    this.program = p;
    this.locs = new Map();
    this.unit = 0;
  }

  use() {
    this.gl.useProgram(this.program);
    this.unit = 0;
    return this;
  }

  loc(name) {
    if (!this.locs.has(name)) this.locs.set(name, this.gl.getUniformLocation(this.program, name));
    return this.locs.get(name);
  }

  /** Uniform float/vecN según la cantidad de valores. */
  set(name, v) {
    const gl = this.gl, l = this.loc(name);
    if (l === null) return this;
    if (typeof v === "number") gl.uniform1f(l, v);
    else if (v.length === 2) gl.uniform2f(l, v[0], v[1]);
    else if (v.length === 3) gl.uniform3f(l, v[0], v[1], v[2]);
    else gl.uniform4f(l, v[0], v[1], v[2], v[3]);
    return this;
  }

  /** Asocia una textura a la siguiente unidad libre. */
  tex(name, texture) {
    const gl = this.gl, l = this.loc(name);
    if (l === null) return this;
    gl.activeTexture(gl.TEXTURE0 + this.unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(l, this.unit++);
    return this;
  }
}

export function createTexture(gl, { width = 1, height = 1, format = "rgba", data = null, mipmap = false, filter = "linear" } = {}) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  const internal = format === "r" ? gl.R8 : gl.RGBA8;
  const fmt = format === "r" ? gl.RED : gl.RGBA;
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, width, height, 0, fmt, gl.UNSIGNED_BYTE, data);
  setFilter(gl, filter, mipmap);
  return tex;
}

export function setFilter(gl, filter, mipmap) {
  const mag = filter === "nearest" ? gl.NEAREST : gl.LINEAR;
  const min = mipmap ? gl.LINEAR_MIPMAP_LINEAR : mag;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mag);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

/** Textura desde una imagen ya cargada (PNG/JPG de assets). */
export function textureFromImage(gl, img, { mipmap = true, filter = "linear" } = {}) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
  if (mipmap) gl.generateMipmap(gl.TEXTURE_2D);
  setFilter(gl, filter, mipmap);
  return tex;
}

/** Render target (framebuffer + textura RGBA8) que se redimensiona a demanda. */
export class Target {
  constructor(gl) {
    this.gl = gl;
    this.w = this.h = 0;
    this.tex = createTexture(gl);
    this.fb = gl.createFramebuffer();
  }

  ensure(w, h) {
    w = Math.max(1, Math.round(w));
    h = Math.max(1, Math.round(h));
    if (w === this.w && h === this.h) return this;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.w = w;
    this.h = h;
    return this;
  }
}

/** VAO con un quad unitario (0..1) en el atributo 0. */
export function createQuad(gl) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  return vao;
}
