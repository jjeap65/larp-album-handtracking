#!/usr/bin/env node
/**
 * Descarga a web/vendor/ lo que la versión web necesita y no se versiona en git:
 *   - MediaPipe Tasks Vision (bundle JS + wasm), desde el registro de npm
 *   - los modelos de manos y de segmentación, desde Google
 *
 * Todo queda servido desde el mismo sitio (sin CDN en tiempo de ejecución).
 * Funciona igual en macOS, Windows y Linux (solo requiere Node 18+):
 *
 *     node web/scripts/fetch_vendor.mjs
 *
 * Detrás de un proxy (Node >= 22.21): NODE_USE_ENV_PROXY=1 node web/scripts/fetch_vendor.mjs
 */

import { gunzipSync } from "node:zlib";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MP_VERSION = process.env.MP_VERSION ?? "1.3.0";
const WEB = join(dirname(fileURLToPath(import.meta.url)), "..");
const VENDOR = join(WEB, "vendor");

const MODELS = {
  "hand_landmarker.task":
    "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task",
  "selfie_segmenter.tflite":
    "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite",
};

// Archivos del paquete npm que se copian (ruta dentro del tar → destino en vendor/)
const PACKAGE_FILES = {
  "package/vision_bundle.mjs": "mediapipe/vision_bundle.mjs",
  "package/wasm/vision_wasm_internal.js": "mediapipe/wasm/vision_wasm_internal.js",
  "package/wasm/vision_wasm_internal.wasm": "mediapipe/wasm/vision_wasm_internal.wasm",
  "package/LICENSE": "mediapipe/LICENSE",
};

async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} al descargar ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Lector mínimo de .tar (formato ustar): devuelve Map<nombre, Buffer>. */
function untar(buf) {
  const files = new Map();
  let off = 0;
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break; // fin del archivo
    const field = (start, len) => header.subarray(start, start + len).toString("utf8").replace(/\0.*$/s, "");
    const prefix = field(345, 155);
    const name = prefix ? `${prefix}/${field(0, 100)}` : field(0, 100);
    const size = parseInt(field(124, 12).trim() || "0", 8);
    const type = field(156, 1);
    off += 512;
    if (type === "0" || type === "") files.set(name, buf.subarray(off, off + size));
    off += Math.ceil(size / 512) * 512;
  }
  return files;
}

function save(rel, data) {
  const dest = join(VENDOR, rel);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, data);
  console.log(`  ${rel.padEnd(42)} ${(data.length / 1024 / 1024).toFixed(2)} MB`);
}

async function main() {
  console.log(`MediaPipe Tasks Vision ${MP_VERSION} → web/vendor/`);
  const meta = JSON.parse((await download(`https://registry.npmjs.org/@mediapipe/tasks-vision/${MP_VERSION}`)).toString());
  const files = untar(gunzipSync(await download(meta.dist.tarball)));
  for (const [src, dest] of Object.entries(PACKAGE_FILES)) {
    const data = files.get(src);
    if (!data) throw new Error(`El paquete no trae ${src}`);
    save(dest, data);
  }
  for (const [name, url] of Object.entries(MODELS)) {
    const rel = `models/${name}`;
    const dest = join(VENDOR, rel);
    if (existsSync(dest) && statSync(dest).size > 0) {
      console.log(`  ${rel.padEnd(42)} (ya estaba)`);
      continue;
    }
    save(rel, await download(url));
  }
  console.log("listo.");
}

main().catch((err) => {
  console.error("Error:", err.message);
  process.exit(1);
});
