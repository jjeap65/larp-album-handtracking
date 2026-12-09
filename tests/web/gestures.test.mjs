/**
 * Tests de los gestos web (escritorio y móvil) con manos sintéticas.
 *
 *     node --test tests/web/
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { countExtended, isOpenPalm, pinchRatio } from "../../web/js/gestures/geometry.js";
import { DesktopGestures } from "../../web/js/gestures/desktop.js";
import { MobileGestures } from "../../web/js/gestures/mobile.js";
import { MOBILE } from "../../web/js/config.js";
import { FIST, FRAME, OPEN, PINCH, makeHand } from "./synthetic_hands.mjs";

const layout = JSON.parse(readFileSync(new URL("../../web/assets/layout.json", import.meta.url)));
const CFG = layout.gestures;
const DT = 1 / 30;

// --------------------------------------------------------------------------
// Clasificación (igual que tests/test_gestures.py)
// --------------------------------------------------------------------------
test("clasifica mano abierta, puño y pellizco", () => {
  assert.equal(countExtended(OPEN), 5);
  assert.ok(isOpenPalm(OPEN, CFG));
  assert.ok(countExtended(FIST) <= 1 && !isOpenPalm(FIST, CFG));
  assert.ok(pinchRatio(PINCH) < CFG.pinch_on && !isOpenPalm(PINCH, CFG));
  assert.ok(pinchRatio(FRAME) > CFG.pinch_off, "el encuadre no es un pellizco");
});

// --------------------------------------------------------------------------
// Escritorio
// --------------------------------------------------------------------------
class DesktopRun {
  constructor() {
    this.g = new DesktopGestures(CFG);
    this.t = 0;
    this.stamps = 0;
    this.resets = 0;
    this.state = null;
  }
  frames(left, right, n, move = 0) {
    for (let i = 0; i < n; i++) {
      const hands = [];
      if (left) hands.push(makeHand(left, 400 + move * i, 500));
      if (right) hands.push(makeHand(right, 900 - move * i, 450, 80, true));
      this.state = this.g.update(hands, this.t);
      this.stamps += this.state.events.filter((e) => e === "stamp").length;
      this.resets += this.state.events.filter((e) => e === "reset").length;
      this.t += DT;
    }
    return this.state;
  }
}

test("escritorio: un STAMP por doble pellizco", () => {
  const r = new DesktopRun();
  let st = r.frames(OPEN, OPEN, 5, 8);
  assert.ok(st.rect && r.stamps === 0);
  r.frames(PINCH, PINCH, 15);
  assert.equal(r.stamps, 1);
  r.frames(PINCH, OPEN, 2, 5);
  r.frames(PINCH, PINCH, 5);
  assert.equal(r.stamps, 2);
  st = r.frames(PINCH, null, 10);
  assert.equal(r.stamps, 2);
  assert.equal(st.rect, null);
});

test("escritorio: RESET solo tras sostener las palmas", () => {
  const r = new DesktopRun();
  r.frames(OPEN, OPEN, Math.round(1.0 / DT));
  assert.equal(r.resets, 0, "1.0 s no alcanza");
  r.frames(OPEN, OPEN, Math.round(0.7 / DT));
  assert.equal(r.resets, 1, "1.7 s sí borra");
  r.frames(OPEN, OPEN, Math.round(2.0 / DT));
  assert.equal(r.resets, 1, "no se repite sin bajar las manos");
});

test("escritorio: palmas en movimiento no borran", () => {
  const g = new DesktopGestures(CFG);
  let resets = 0;
  for (let i = 0; i < 90; i++) {
    const x = 300 + 200 * Math.sin(i / 4);
    const st = g.update([makeHand(OPEN, x, 500), makeHand(OPEN, 1000 - x, 450, 80, true)], i * DT);
    resets += st.events.filter((e) => e === "reset").length;
  }
  assert.equal(resets, 0);
});

// --------------------------------------------------------------------------
// Móvil
// --------------------------------------------------------------------------
const frameHand = () => makeHand(FRAME, 360, 800, 120);

test("móvil: el rectángulo va del pulgar al índice", () => {
  const g = new MobileGestures(CFG, MOBILE);
  const st = g.update([frameHand()], 0);
  const h = frameHand();
  assert.deepEqual(st.rect, [
    Math.round(Math.min(h[4][0], h[8][0])), Math.round(Math.min(h[4][1], h[8][1])),
    Math.round(Math.max(h[4][0], h[8][0])), Math.round(Math.max(h[4][1], h[8][1])),
  ]);
  assert.equal(st.events.length, 0);
});

test("móvil: un toque corto estampa el encuadre", () => {
  const g = new MobileGestures(CFG, MOBILE);
  g.update([frameHand()], 0);
  g.pointerDown(100, 100, 0.1);
  g.pointerUp(102, 101, 0.25);
  const st = g.update([frameHand()], 0.26);
  assert.deepEqual(st.events, ["stamp"]);
  assert.deepEqual(st.stampRect, st.rect);
  assert.deepEqual(g.update([frameHand()], 0.3).events, [], "un toque = un solo stamp");
});

test("móvil: toque lento o con arrastre no estampa", () => {
  const g = new MobileGestures(CFG, MOBILE);
  g.update([frameHand()], 0);
  g.pointerDown(100, 100, 0.1);
  g.pointerUp(100, 100, 0.6); // 0,5 s: demasiado largo para ser toque
  assert.deepEqual(g.update([frameHand()], 0.61).events, []);
  g.pointerDown(100, 100, 1.0);
  g.pointerMove(160, 100);
  g.pointerUp(160, 100, 1.1);
  assert.deepEqual(g.update([frameHand()], 1.11).events, []);
});

test("móvil: si la mano se perdió hace poco, usa el último encuadre", () => {
  const g = new MobileGestures(CFG, MOBILE);
  const first = g.update([frameHand()], 0).rect;
  g.update([], 0.2); // el toque movió el teléfono y se perdió la mano
  g.pointerDown(50, 50, 0.25);
  g.pointerUp(50, 50, 0.3);
  const st = g.update([], 0.31);
  assert.deepEqual(st.events, ["stamp"]);
  assert.deepEqual(st.stampRect, first);
});

test("móvil: sin encuadre reciente el toque solo muestra ayuda", () => {
  const g = new MobileGestures(CFG, MOBILE);
  g.update([frameHand()], 0);
  g.update([], 1.0); // pasó más de tapGraceS
  g.pointerDown(50, 50, 1.0);
  g.pointerUp(50, 50, 1.1);
  assert.deepEqual(g.update([], 1.11).events, ["hint"]);
});

test("móvil: mantener presionado 1,5 s borra (y al soltar no estampa)", () => {
  const g = new MobileGestures(CFG, MOBILE);
  g.pointerDown(200, 300, 0);
  let resets = 0, ringSeen = false;
  for (let t = 0; t <= 2.0; t += DT) {
    const st = g.update([frameHand()], t);
    resets += st.events.filter((e) => e === "reset").length;
    if (st.rings.length) ringSeen = true;
    if (t < 1.4) assert.equal(resets, 0, `no antes de tiempo (t=${t.toFixed(2)})`);
  }
  assert.ok(ringSeen, "se ve el arco de progreso");
  assert.equal(resets, 1);
  g.pointerUp(200, 300, 2.0);
  assert.deepEqual(g.update([frameHand()], 2.01).events, []);
});
