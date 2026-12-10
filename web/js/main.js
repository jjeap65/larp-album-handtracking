/**
 * Album Lens · versión web.
 *
 * Perfil ESCRITORIO: dos manos (índices = rectángulo, doble pellizco = estampar,
 * palmas abiertas = borrar). Perfil MÓVIL: encuadre con pulgar e índice de una
 * mano, toque = estampar, mantener presionado = borrar. Al girar el teléfono
 * el lienzo cambia de orientación y las cartas se reubican en proporción.
 */

import { MOBILE, MOBILE_SEGMENT_EVERY, loadConfig } from "./config.js";
import {
  TEST_MODE, canvasSize, detectProfile, initialFacing, isIOS, isStandalone, safeAreaInsets, saveProfile,
} from "./device.js";
import { Camera } from "./camera.js";
import { Collage } from "./collage.js";
import { Hud } from "./hud.js";
import { DesktopGestures } from "./gestures/desktop.js";
import { MobileGestures } from "./gestures/mobile.js";
import { rectIsValid } from "./gestures/geometry.js";
import { Renderer } from "./render/renderer.js";

const $ = (id) => document.getElementById(id);

const IMAGES = [
  "sticker.png", "mosaic_canvas.jpg", "sepia_logo.png", "sepia_title.png", "sepia_cracks.png",
  "lut_sepia.png", "lut_night.png", "silhouette_gradient.png",
];

const HOWTO = {
  desktop: `<div class="mode">PERFIL ESCRITORIO · DOS MANOS</div><ul>
    <li>Las yemas de los <b>índices</b> de ambas manos dibujan el rectángulo verde.</li>
    <li><b>Pellizca con las dos manos</b> (índice + pulgar) para estampar el siguiente disco.</li>
    <li><b>Ambas palmas abiertas</b> y quietas 1,5 s borran el collage.</li>
    <li>Teclas: <b>Espacio</b> estampar · <b>C</b> limpiar · <b>F</b> pantalla completa · <b>D</b> landmarks.</li></ul>`,
  mobile: `<div class="mode">PERFIL MÓVIL · TÁCTIL</div><ul>
    <li>Apoya <b>dos dedos en la pantalla</b> (pulgar e índice): son las esquinas del rectángulo verde. Ábrelos, ciérralos o muévelos.</li>
    <li><b>Al soltar los dos dedos</b> se estampa el siguiente disco.</li>
    <li>También puedes <b>encuadrar con la mano</b> frente a la cámara y <b>tocar la pantalla</b> para estampar.</li>
    <li><b>Un dedo presionado 1,5 s</b> borra el collage.</li>
    <li>Gira el teléfono cuando quieras: todo se reacomoda.</li></ul>`,
};

let toastTimer = 0;
function toast(msg, ms = 2200) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), ms);
}

function loadImage(name) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`No se pudo cargar assets/${name}`));
    img.src = new URL(`../assets/${name}`, import.meta.url).href;
  });
}

class App {
  constructor(config) {
    this.config = config;
    this.layout = config.layout;
    this.profile = detectProfile();
    this.gestures = this.makeGestures();
    this.camera = new Camera($("video"));
    this.vision = null;
    this.renderer = null;
    this.hud = null;
    this.collage = null;
    this.W = this.H = 0;
    this.fps = 0;
    this.lastNow = 0;
    this.frameNo = 0;
    this.lastVideoTime = -1;
    this.hands = [];
    this.injectedHands = null;
    this.showLandmarks = false;
    this.manualStamp = false;
    this.safe = { top: 0, right: 0, bottom: 0, left: 0 };
    this.lastState = null;
    this.eventLog = [];
  }

  makeGestures() {
    return this.profile === "mobile"
      ? new MobileGestures(this.layout.gestures, MOBILE)
      : new DesktopGestures(this.layout.gestures);
  }

  // ------------------------------------------------------------------------
  async start() {
    const status = $("status");
    const btn = $("btn-start");
    btn.disabled = true;
    status.classList.remove("error");
    try {
      status.textContent = "Encendiendo cámara…";
      await this.camera.start(initialFacing());

      status.textContent = "Cargando modelos de MediaPipe…";
      let VisionModule;
      try {
        VisionModule = await import("./vision.js");
      } catch {
        throw new Error("Faltan los archivos de MediaPipe. Ejecuta: node web/scripts/fetch_vendor.mjs");
      }
      const [vision, images] = await Promise.all([
        VisionModule.Vision.create({ numHands: this.profile === "mobile" ? 1 : 2 }),
        Promise.all(IMAGES.map(loadImage)),
      ]);
      this.vision = vision;

      const imageMap = Object.fromEntries(IMAGES.map((n, i) => [n.replace(/\.(png|jpg)$/, ""), images[i]]));
      this.renderer = new Renderer($("gl"), { layout: this.layout, albums: this.config.albums, images: imageMap });
      this.hud = new Hud($("hud"), this.layout);
      this.collage = new Collage(this.config.albums, this.layout.app, (i) => this.renderer.needsMask(i));

      $("start").hidden = true;
      $("toolbar").hidden = false;
      this.updateToolbar();
      this.bindInput();
      this.t0 = performance.now() / 1000;
      requestAnimationFrame(() => this.loop());
      if (TEST_MODE) this.exposeTestHooks();
    } catch (err) {
      console.error(err);
      btn.disabled = false;
      status.classList.add("error");
      status.textContent =
        err.name === "NotAllowedError"
          ? "Permiso de cámara denegado. Habilítalo en los ajustes del navegador y vuelve a intentar."
          : err.message || String(err);
    }
  }

  // ------------------------------------------------------------------------
  checkResize() {
    const { w, h } = canvasSize(this.layout.app.long_side);
    if (w === this.W && h === this.H) return;
    this.W = w;
    this.H = h;
    this.renderer.resize(w, h);
    this.hud.resize(w, h);
    this.gestures.resetTracking(); // el encuadre anterior ya no corresponde
    const s = w / window.innerWidth;
    const ins = safeAreaInsets();
    this.safe = { top: ins.top * s, right: ins.right * s, bottom: ins.bottom * s, left: ins.left * s };
  }

  /** Landmark normalizado del video → px del lienzo (recorte "cover" + espejo). */
  videoToCanvas([x, y]) {
    const [ox, oy, ix, iy] = this.renderer.vidMap;
    const px = x / ix + ox;
    return [this.camera.mirror ? this.W - px : px, y / iy + oy];
  }

  loop() {
    const now = performance.now() / 1000;
    const t = now - this.t0;
    if (this.lastNow) {
      const inst = 1 / Math.max(1e-3, now - this.lastNow);
      this.fps = this.fps ? 0.9 * this.fps + 0.1 * inst : inst;
    }
    this.lastNow = now;
    this.checkResize();

    if (this.camera.ready) {
      const video = this.camera.video;
      this.renderer.setVideo(video, this.camera.mirror);
      const newFrame = video.currentTime !== this.lastVideoTime;
      this.lastVideoTime = video.currentTime;

      // 1) manos → gestos → eventos del collage
      if (this.injectedHands) this.hands = this.injectedHands;
      else if (newFrame) this.hands = this.vision.detectHands(video, now * 1000).map((lm) => lm.map((p) => this.videoToCanvas(p)));
      const g = this.gestures.update(this.hands, now);
      for (const ev of g.events) this.handleEvent(ev, g, t);
      if (this.manualStamp) {
        this.manualStamp = false;
        this.collage.stamp(this.manualRect(), this.W, this.H, t);
      }
      this.lastState = g;

      // 2) máscara de persona solo si alguna carta la usa (en móvil, frames alternos)
      if (this.collage.needsMask() && newFrame) {
        const every = this.profile === "mobile" ? MOBILE_SEGMENT_EVERY : 1;
        if (this.frameNo % every === 0 || !this.renderer.hasMask) this.renderer.setMask(this.vision.segment(video, now * 1000));
      }

      // 3) composición
      this.renderer.render(this.collage.layout(this.W, this.H, t), t);
      const next = this.collage.nextIndex;
      this.hud.draw({
        t,
        fps: this.fps,
        nCards: this.collage.cards.length,
        nextLabel: `${String(next + 1).padStart(2, "0")} ${this.config.albums[next].label}`,
        gesture: g,
        hands: this.hands,
        showLandmarks: this.showLandmarks,
        safe: this.safe,
      });
      this.frameNo++;
    }
    requestAnimationFrame(() => this.loop());
  }

  handleEvent(ev, g, t) {
    this.eventLog.push(ev);
    if (ev === "stamp") this.collage.stamp(g.stampRect, this.W, this.H, t);
    else if (ev === "reset") {
      this.collage.clear();
      toast("Collage borrado");
    } else if (ev === "hint") toast("Apoya dos dedos en la pantalla para dibujar el rectángulo");
  }

  /** Rectángulo para estampar con teclado: el último verde o uno centrado. */
  manualRect() {
    const last = this.gestures.lastRect;
    if (rectIsValid(last, this.layout.gestures)) return last;
    const w = Math.round(this.W * 0.375), h = Math.round(this.H * 0.5);
    const x = Math.round((this.W - w) / 2), y = Math.round((this.H - h) / 2);
    return [x, y, x + w, y + h];
  }

  // ------------------------------------------------------------------------
  bindInput() {
    const stage = $("stage");
    const toCanvas = (e) => [(e.clientX * this.W) / window.innerWidth, (e.clientY * this.H) / window.innerHeight];
    const nowS = () => performance.now() / 1000;
    const mobile = () => (this.profile === "mobile" ? this.gestures : null);

    // Cada dedo es un puntero distinto (pointerId): dos dedos = rectángulo táctil
    stage.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const [x, y] = toCanvas(e);
      mobile()?.pointerDown(e.pointerId, x, y, nowS(), this.W / window.innerWidth);
    });
    stage.addEventListener("pointermove", (e) => {
      const [x, y] = toCanvas(e);
      mobile()?.pointerMove(e.pointerId, x, y);
    });
    stage.addEventListener("pointerup", (e) => {
      const [x, y] = toCanvas(e);
      mobile()?.pointerUp(e.pointerId, x, y, nowS());
    });
    stage.addEventListener("pointercancel", (e) => mobile()?.pointerCancel(e.pointerId));
    stage.addEventListener("contextmenu", (e) => e.preventDefault());

    window.addEventListener("keydown", (e) => {
      if (e.repeat) return;
      if (e.code === "Space") {
        e.preventDefault();
        this.manualStamp = true;
      } else if (e.key === "c" || e.key === "C") this.collage.clear();
      else if (e.key === "f" || e.key === "F") this.toggleFullscreen();
      else if (e.key === "d" || e.key === "D") this.showLandmarks = !this.showLandmarks;
    });

    $("btn-camera").addEventListener("click", async () => {
      try {
        await this.camera.toggle();
        toast(this.camera.facing === "user" ? "Cámara frontal" : "Cámara trasera");
      } catch (err) {
        toast(`No se pudo cambiar de cámara: ${err.message}`);
      }
    });
    $("btn-mode").addEventListener("click", () => this.setProfile(this.profile === "mobile" ? "desktop" : "mobile"));
    $("btn-fullscreen").addEventListener("click", () => this.toggleFullscreen());
  }

  async setProfile(profile) {
    this.profile = profile;
    saveProfile(profile);
    this.gestures = this.makeGestures();
    this.updateToolbar();
    await this.vision?.setNumHands(profile === "mobile" ? 1 : 2);
    toast(profile === "mobile" ? "Perfil móvil: dos dedos en la pantalla y suelta para estampar" : "Perfil escritorio: dos manos, doble pellizco");
  }

  updateToolbar() {
    $("btn-mode").textContent = this.profile === "mobile" ? "Modo: móvil" : "Modo: escritorio";
    $("btn-camera").hidden = this.profile !== "mobile";
    const fsOK = document.fullscreenEnabled || document.webkitFullscreenEnabled;
    $("btn-fullscreen").hidden = !fsOK;
  }

  toggleFullscreen() {
    const d = document;
    const el = d.documentElement;
    if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
    else (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el);
  }

  // ------------------------------------------------------------------------
  /** Solo con ?test=1: control desde Playwright sin cámara ni manos reales. */
  exposeTestHooks() {
    window.__albumLens = {
      ready: true,
      injectHands: (hands) => { this.injectedHands = hands; },
      stamp: (nrect, album = null) => {
        const r = [nrect[0] * this.W, nrect[1] * this.H, nrect[2] * this.W, nrect[3] * this.H];
        this.collage.stamp(r, this.W, this.H, performance.now() / 1000 - this.t0, album);
      },
      clear: () => this.collage.clear(),
      setProfile: (p) => this.setProfile(p),
      state: () => ({
        profile: this.profile,
        W: this.W,
        H: this.H,
        delegate: this.vision.delegate,
        cards: this.collage.cards.map((c) => ({ album: c.album, nrect: c.nrect })),
        layout: this.collage.layout(this.W, this.H, performance.now() / 1000 - this.t0).map((c) => ({ src: c.src, album: c.album })),
        nextIndex: this.collage.nextIndex,
        rect: this.lastState?.rect ?? null,
        rings: this.lastState?.rings ?? [],
        indexTips: this.hands.map((lm) => lm[8]),
        events: [...this.eventLog],
        fps: this.fps,
        hasMask: this.renderer.hasMask,
      }),
    };
  }
}

async function main() {
  const config = await loadConfig();
  const app = new App(config);
  $("howto").innerHTML = HOWTO[app.profile];
  $("ios-hint").hidden = !(isIOS() && !isStandalone());
  $("btn-start").addEventListener("click", () => app.start());
}

main().catch((err) => {
  $("status").textContent = err.message;
  $("status").classList.add("error");
});
