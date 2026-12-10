/**
 * Prueba end-to-end de la versión web con Chromium (Playwright) y una
 * cámara simulada (sin webcam real):
 *
 *   1. Escritorio: doble pellizco → cartas 01…04; palmas abiertas → borrar.
 *   2. Móvil vertical: encuadre + toque → carta; mantener presionado → borrar.
 *   3. Girar a horizontal: las cartas se reubican en proporción.
 *   4. Detección REAL de una mano con MediaPipe (frame con una mano).
 *
 *     python tools/make_fake_camera.py  (lo hace solo)  →  node tests/web/e2e.mjs
 *
 * Requiere Playwright con Chromium (`npm i -D playwright && npx playwright install chromium`)
 * y haber bajado MediaPipe: `node web/scripts/fetch_vendor.mjs`.
 * Guarda capturas en docs/web/.
 */

import { createServer } from "node:http";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

import { FRAME, OPEN, PINCH, makeHand } from "./synthetic_hands.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const WEB = join(ROOT, "web");
const SHOTS = join(ROOT, "docs", "web");
mkdirSync(SHOTS, { recursive: true });

// ---------------------------------------------------------------------------
// Servidor estático mínimo para web/ (localhost = contexto seguro para la cámara)
// ---------------------------------------------------------------------------
const MIME = {
  ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png",
  ".jpg": "image/jpeg", ".wasm": "application/wasm",
};
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^([/\\])+/, "");
  const file = join(WEB, path || "index.html");
  if (!file.startsWith(WEB) || !existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "Content-Type": MIME[extname(file)] ?? "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const BASE = `http://127.0.0.1:${server.address().port}/index.html`;

// ---------------------------------------------------------------------------
// Cámaras simuladas (.y4m): frame de prueba y frame con una mano
// ---------------------------------------------------------------------------
const tmp = mkdtempSync(join(tmpdir(), "albumlens-"));
const py = process.platform === "win32" ? "python" : "python3";
const standinY4m = join(tmp, "standin.y4m");
execFileSync(py, [join(ROOT, "tools", "make_fake_camera.py"), standinY4m], { stdio: "ignore" });

async function launch(y4m) {
  return chromium.launch({
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      `--use-file-for-fake-video-capture=${y4m}`,
      "--enable-unsafe-swiftshader",
      "--ignore-gpu-blocklist",
    ],
  });
}

async function open(browser, contextOpts, query) {
  const ctx = await browser.newContext(contextOpts);
  const page = await ctx.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => {
    if (/INVALID_|Feedback loop|Uncaught/.test(m.text())) problems.push(m.text());
  });
  await page.goto(`${BASE}?test=1&${query}`);
  await page.click("#btn-start");
  await page.waitForFunction(() => window.__albumLens?.ready, null, { timeout: 120000 });
  return { page, problems };
}

const state = (page) => page.evaluate(() => window.__albumLens.state());
const inject = (page, hands) => page.evaluate((h) => window.__albumLens.injectHands(h), hands);
/** Espera a que el loop procese ~`n` frames (sin GPU real puede ir a 1-2 fps). */
async function frames(page, n) {
  const fps = Math.max(0.5, (await state(page)).fps || 1);
  await page.waitForTimeout(Math.ceil((n / fps) * 1000) + 100);
}
const shot = (page, name) => page.screenshot({ path: join(SHOTS, name), type: "jpeg", quality: 85 });

let failures = 0;
async function step(name, fn) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failures++;
    console.log(`FAIL ${name}\n     ${err.message}`);
  }
}

// ---------------------------------------------------------------------------
const browser = await launch(standinY4m);

// 1) Escritorio -------------------------------------------------------------
await step("escritorio: doble pellizco estampa 01→04 y las palmas abiertas borran", async () => {
  const { page, problems } = await open(browser, { viewport: { width: 1280, height: 720 } }, "mode=desktop");
  // Rectángulos deseados (px). Con la mano en PINCH la yema del índice queda en
  // muñeca + (∓63, -60) px (escala 70), así que se ubican las muñecas en consecuencia.
  const rects = [[690, 60, 1010, 330], [70, 250, 450, 690], [350, 20, 700, 400], [880, 330, 1235, 650]];
  const hands = (shape, [x0, y0, x1, y1]) => [makeHand(shape, x0 + 63, y0 + 60, 70), makeHand(shape, x1 - 63, y1 + 60, 70, true)];
  for (const r of rects) {
    await inject(page, hands(OPEN, r));
    await frames(page, 3);
    await inject(page, hands(PINCH, r));
    await frames(page, 5);
  }
  let s = await state(page);
  assert.deepEqual(s.cards.map((c) => c.album), [0, 1, 2, 3], `cartas: ${JSON.stringify(s.cards)}`);
  await inject(page, hands(PINCH, [300, 470, 820, 560]));
  await frames(page, 3);
  await shot(page, "desktop.jpg"); // collage + rectángulo verde en vivo (pellizcando)
  await inject(page, [makeHand(OPEN, 300, 560, 70), makeHand(OPEN, 980, 560, 70, true)]);
  await frames(page, 4);
  await page.waitForTimeout(1600); // > 1,5 s con las palmas quietas
  await frames(page, 2);
  s = await state(page);
  assert.equal(s.cards.length, 0, "el collage se borró");
  assert.ok(s.events.includes("reset"));
  assert.deepEqual(problems, []);
  await page.context().close();
});

// 2) y 3) Móvil vertical → horizontal ----------------------------------------
await step("móvil: dos dedos estampan al soltar, encuadre + toque, girar reubica, presionar borra", async () => {
  const phone = { viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
  const { page, problems } = await open(browser, phone, "mode=mobile");
  let s = await state(page);
  assert.ok(s.H > s.W, `lienzo vertical (${s.W}x${s.H})`);

  // Multitáctil real: Chromium convierte estos toques en pointer events con un id por dedo
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, pts = []) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  /** Dos dedos (px CSS): apoyar, abrir en 3 pasos hasta [a, b] y (opcional) soltar. */
  async function twoFingers(a, b, release = true) {
    const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    await touch("touchStart", [mid.map((v) => v - 10), mid.map((v) => v + 10)]);
    for (const k of [0.33, 0.66, 1]) {
      const lerp = (p, q) => [q[0] + (p[0] - q[0]) * k, q[1] + (p[1] - q[1]) * k];
      await touch("touchMove", [lerp(a, mid), lerp(b, mid)]);
      await frames(page, 1);
    }
    if (release) await touch("touchEnd");
  }

  // 1) Rectángulo táctil con dos dedos → al soltar se estampa con esa posición
  await inject(page, []);
  await twoFingers([40, 90], [230, 330]);
  await frames(page, 3);
  s = await state(page);
  assert.equal(s.cards.length, 1, `cartas tras soltar los dedos: ${s.cards.length}`);
  const want = [40 / 393, 90 / 852, 230 / 393, 330 / 852];
  s.cards[0].nrect.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 0.01, `nrect ${s.cards[0].nrect} ≈ ${want}`));
  await twoFingers([210, 40], [370, 280]);
  await frames(page, 3);
  assert.equal((await state(page)).cards.length, 2);

  // 2) Encuadre con la mano frente a la cámara + toque con un dedo (se mantiene)
  await inject(page, [makeHand(FRAME, 420, 1150, 120)]);
  await frames(page, 3);
  await page.touchscreen.tap(30, 30);
  await frames(page, 3);
  await inject(page, []);
  s = await state(page);
  assert.equal(s.cards.length, 3, `cartas tras el toque con encuadre: ${s.cards.length}`);
  await page.evaluate(() => window.__albumLens.stamp([0.5, 0.42, 0.95, 0.62]));

  // Captura con un rectángulo táctil en vivo (dos dedos apoyados); luego se cancela
  await twoFingers([90, 470], [300, 640], false);
  await frames(page, 2);
  s = await state(page);
  assert.ok(s.rect, "rectángulo verde en vivo con dos dedos");
  await shot(page, "mobile_portrait.jpg");
  await touch("touchCancel");
  await frames(page, 2);
  assert.equal((await state(page)).cards.length, 4, "cancelar no estampa");
  const before = await state(page);

  // Girar a horizontal
  await page.setViewportSize({ width: 852, height: 393 });
  await inject(page, []);
  await frames(page, 4);
  s = await state(page);
  assert.ok(s.W > s.H, `lienzo horizontal (${s.W}x${s.H})`);
  assert.deepEqual(s.cards.map((c) => c.nrect), before.cards.map((c) => c.nrect), "mismas posiciones relativas");
  s.layout.forEach((c, i) => {
    const n = before.cards[i].nrect;
    assert.ok(Math.abs(c.src[0] - n[0] * s.W) <= 1 && Math.abs(c.src[2] - (n[2] - n[0]) * s.W) <= 2, "reubicada en proporción");
  });
  await shot(page, "mobile_landscape.jpg");

  // Mantener presionado 1,5 s → borrar
  await page.mouse.move(300, 200);
  await page.mouse.down();
  await page.waitForTimeout(800);
  await frames(page, 1);
  const mid = await state(page);
  assert.ok(mid.rings.length === 1, "se ve el arco de progreso");
  await page.waitForTimeout(1300);
  await frames(page, 2);
  await page.mouse.up();
  await frames(page, 2);
  s = await state(page);
  assert.equal(s.cards.length, 0, "el collage se borró");
  assert.deepEqual(problems, []);
  await page.context().close();
});
await browser.close();

// 4) Detección real de una mano ---------------------------------------------
// HAND_FRAME = imagen 1280x720 con una mano visible; HAND_TIP = "x,y" de la yema
// del índice en esa imagen (sin espejo). Con la cámara frontal debe aparecer
// reflejada: x → 1280 - x.
const handPng = process.env.HAND_FRAME;
if (handPng && existsSync(handPng)) {
  const handY4m = join(tmp, "hand.y4m");
  execFileSync(py, [join(ROOT, "tools", "make_fake_camera.py"), handY4m, handPng], { stdio: "ignore" });
  const b2 = await launch(handY4m);
  await step("detección real: MediaPipe encuentra la mano (cámara frontal en espejo)", async () => {
    const { page, problems } = await open(b2, { viewport: { width: 1280, height: 720 } }, "mode=desktop&camera=front");
    await page.evaluate(() => (document.getElementById("toolbar").hidden = true));
    await page.keyboard.press("d"); // landmarks visibles en la captura
    let tips = [];
    for (let i = 0; i < 30 && !tips.length; i++) {
      await page.waitForTimeout(500);
      tips = (await state(page)).indexTips;
    }
    assert.ok(tips.length >= 1, "MediaPipe detectó al menos una mano");
    if (process.env.HAND_TIP) {
      const [ex, ey] = process.env.HAND_TIP.split(",").map(Number);
      const d = Math.min(...tips.map(([x, y]) => Math.hypot(x - (1280 - ex), y - ey)));
      assert.ok(d < 40, `yema detectada a ${d.toFixed(0)} px de la esperada (espejo)`);
    }
    await frames(page, 2);
    // La imagen con la mano puede ser de terceros: la captura va a una carpeta temporal, no a docs/.
    await page.screenshot({ path: join(tmp, "detection.jpg"), type: "jpeg", quality: 85 });
    console.log(`     captura de la detección: ${join(tmp, "detection.jpg")}`);
    assert.deepEqual(problems, []);
    await page.context().close();
  });
  await b2.close();
} else {
  console.log("skip detección real (define HAND_FRAME=ruta/a/frame_con_mano.png)");
}

server.close();
console.log(failures ? `\n${failures} prueba(s) fallaron` : "\nE2E OK");
process.exit(failures ? 1 : 0);
