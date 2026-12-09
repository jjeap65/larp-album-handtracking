/**
 * MediaPipe Tasks Vision en el navegador: manos + segmentación de persona.
 *
 * El bundle, el wasm y los modelos se sirven desde `web/vendor/`
 * (ver `web/scripts/fetch_vendor.mjs`), sin depender de una CDN.
 */

import { FilesetResolver, HandLandmarker, ImageSegmenter } from "../vendor/mediapipe/vision_bundle.mjs";

const VENDOR = new URL("../vendor/", import.meta.url);

export class Vision {
  static async create({ numHands = 2 } = {}) {
    const fileset = await FilesetResolver.forVisionTasks(new URL("mediapipe/wasm", VENDOR).href);
    const handModel = new URL("models/hand_landmarker.task", VENDOR).href;
    const segModel = new URL("models/selfie_segmenter.tflite", VENDOR).href;

    const build = (delegate) =>
      Promise.all([
        HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: handModel, delegate },
          runningMode: "VIDEO",
          numHands,
          minHandDetectionConfidence: 0.6,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        }),
        ImageSegmenter.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: segModel, delegate },
          runningMode: "VIDEO",
          outputConfidenceMasks: true,
          outputCategoryMask: false,
        }),
      ]);

    // GPU es mucho más rápido; si el navegador no lo soporta, se usa CPU.
    let delegate = "GPU";
    let tasks;
    try {
      tasks = await build("GPU");
    } catch (err) {
      console.warn("MediaPipe GPU no disponible, usando CPU:", err);
      delegate = "CPU";
      tasks = await build("CPU");
    }
    return new Vision(tasks[0], tasks[1], delegate);
  }

  constructor(hands, segmenter, delegate) {
    this.hands = hands;
    this.segmenter = segmenter;
    this.delegate = delegate;
    this._lastTs = -1;
    this._maskBuf = null;
  }

  /** MediaPipe exige timestamps estrictamente crecientes. */
  _ts(ms) {
    this._lastTs = Math.max(Math.round(ms), this._lastTs + 1);
    return this._lastTs;
  }

  async setNumHands(n) {
    await this.hands.setOptions({ numHands: n });
  }

  /** Manos detectadas: arreglos de 21 puntos [x, y] normalizados al frame de video. */
  detectHands(video, ms) {
    const res = this.hands.detectForVideo(video, this._ts(ms));
    return (res.landmarks ?? []).map((lms) => lms.map((p) => [p.x, p.y]));
  }

  /**
   * Máscara de persona como Uint8Array (0-255) del tamaño del frame de video.
   * El buffer se reutiliza entre frames.
   */
  segment(video, ms) {
    const res = this.segmenter.segmentForVideo(video, this._ts(ms));
    try {
      const masks = res.confidenceMasks ?? [];
      const mask = masks[masks.length - 1];
      if (!mask) return null;
      const f = mask.getAsFloat32Array();
      if (!this._maskBuf || this._maskBuf.length !== f.length) this._maskBuf = new Uint8Array(f.length);
      const out = this._maskBuf;
      for (let i = 0; i < f.length; i++) out[i] = f[i] * 255;
      return { data: out, width: mask.width, height: mask.height };
    } finally {
      res.close(); // libera la memoria de las máscaras en el wasm/GPU
    }
  }

  close() {
    this.hands.close();
    this.segmenter.close();
  }
}
