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
const mobile = () => new MobileGestures(CFG, MOBILE);
const count = (st, ev) => st.events.filter((e) => e === ev).length;

// --- rectángulo táctil con dos dedos ---------------------------------------
test("móvil táctil: dos dedos dibujan el rectángulo y al soltarlos se estampa", () => {
  const g = mobile();
  g.pointerDown(1, 100, 200, 0);
  g.pointerDown(2, 400, 600, 0.05);
  let st = g.update([], 0.1);
  assert.deepEqual(st.rect, [100, 200, 400, 600]);
  assert.equal(st.tips.length, 2);
  assert.deepEqual(st.events, []);
  g.pointerMove(2, 500, 700);                   // abrir los dedos
  g.pointerMove(1, 80, 150);
  st = g.update([], 0.2);
  assert.deepEqual(st.rect, [80, 150, 500, 700]);
  g.pointerUp(1, 80, 150, 0.3);
  g.pointerUp(2, 500, 700, 0.3);
  st = g.update([], 0.35);
  assert.deepEqual(st.events, ["stamp"]);
  assert.deepEqual(st.stampRect, [80, 150, 500, 700]);
  assert.equal(st.rect, null, "sin dedos no queda rectángulo táctil");
  assert.deepEqual(g.update([], 0.4).events, [], "un gesto = un solo stamp");
});

test("móvil táctil: soltar un dedo congela el rectángulo hasta soltar el otro", () => {
  const g = mobile();
  g.pointerDown(1, 100, 100, 0);
  g.pointerDown(2, 300, 400, 0);
  g.pointerUp(2, 320, 420, 0.5);                // se levanta primero el índice
  let st = g.update([], 0.55);
  assert.deepEqual(st.rect, [100, 100, 320, 420]);
  assert.deepEqual(st.events, [], "todavía hay un dedo apoyado");
  g.pointerMove(1, 10, 10);                     // el dedo restante se mueve: no cambia nada
  st = g.update([], 2.5);                       // y no cuenta como presión para borrar
  assert.deepEqual(st.rect, [100, 100, 320, 420]);
  assert.equal(count(st, "reset"), 0);
  assert.equal(st.rings.length, 0);
  g.pointerUp(1, 10, 10, 2.6);
  st = g.update([], 2.65);
  assert.deepEqual(st.events, ["stamp"]);
  assert.deepEqual(st.stampRect, [100, 100, 320, 420]);
});

test("móvil táctil: rectángulo muy chico o gesto cancelado no estampan", () => {
  const g = mobile();
  g.pointerDown(1, 100, 100, 0);
  g.pointerDown(2, 120, 400, 0);                // 20 px de ancho: menos que min_rect_size
  g.pointerUp(1, 100, 100, 0.2);
  g.pointerUp(2, 120, 400, 0.2);
  assert.deepEqual(g.update([], 0.25).events, []);
  g.pointerDown(3, 100, 100, 1);
  g.pointerDown(4, 400, 400, 1);
  g.pointerCancel(3);                           // p. ej. un gesto del sistema de iOS
  g.pointerUp(4, 400, 400, 1.2);
  assert.deepEqual(g.update([], 1.25).events, []);
});

test("móvil táctil: el segundo dedo anula el toque y el borrado del primero", () => {
  const g = mobile();
  g.pointerDown(1, 200, 200, 0);
  g.update([], 1.0);                            // ya va 1 s presionado…
  g.pointerDown(2, 500, 600, 1.0);              // …y llega el segundo dedo
  let resets = 0;
  for (let t = 1.0; t <= 3.0; t += DT) resets += count(g.update([], t), "reset");
  assert.equal(resets, 0, "no borra");
  g.pointerUp(1, 200, 200, 3.0);
  g.pointerUp(2, 500, 600, 3.0);
  assert.deepEqual(g.update([], 3.05).events, ["stamp"], "estampa el rectángulo, no un toque");
});

test("móvil táctil: tiene prioridad sobre el encuadre de la mano", () => {
  const g = mobile();
  const handRect = g.update([frameHand()], 0).rect;
  g.pointerDown(1, 50, 60, 0.1);
  g.pointerDown(2, 250, 360, 0.1);
  const st = g.update([frameHand()], 0.15);
  assert.deepEqual(st.rect, [50, 60, 250, 360]);
  assert.notDeepEqual(st.rect, handRect);
});

// --- encuadre con la mano + toque (se mantiene) ----------------------------
test("móvil mano: el rectángulo va del pulgar al índice", () => {
  const g = mobile();
  const st = g.update([frameHand()], 0);
  const h = frameHand();
  assert.deepEqual(st.rect, [
    Math.round(Math.min(h[4][0], h[8][0])), Math.round(Math.min(h[4][1], h[8][1])),
    Math.round(Math.max(h[4][0], h[8][0])), Math.round(Math.max(h[4][1], h[8][1])),
  ]);
  assert.equal(st.events.length, 0);
});

test("móvil mano: un toque corto estampa el encuadre", () => {
  const g = mobile();
  g.update([frameHand()], 0);
  g.pointerDown(1, 100, 100, 0.1);
  g.pointerUp(1, 102, 101, 0.25);
  const st = g.update([frameHand()], 0.26);
  assert.deepEqual(st.events, ["stamp"]);
  assert.deepEqual(st.stampRect, st.rect);
  assert.deepEqual(g.update([frameHand()], 0.3).events, [], "un toque = un solo stamp");
});

test("móvil mano: toque lento o con arrastre no estampa", () => {
  const g = mobile();
  g.update([frameHand()], 0);
  g.pointerDown(1, 100, 100, 0.1);
  g.pointerUp(1, 100, 100, 0.6); // 0,5 s: demasiado largo para ser toque
  assert.deepEqual(g.update([frameHand()], 0.61).events, []);
  g.pointerDown(2, 100, 100, 1.0);
  g.pointerMove(2, 160, 100);
  g.pointerUp(2, 160, 100, 1.1);
  assert.deepEqual(g.update([frameHand()], 1.11).events, []);
});

test("móvil mano: si la mano se perdió hace poco, usa el último encuadre", () => {
  const g = mobile();
  const first = g.update([frameHand()], 0).rect;
  g.update([], 0.2); // el toque movió el teléfono y se perdió la mano
  g.pointerDown(1, 50, 50, 0.25);
  g.pointerUp(1, 50, 50, 0.3);
  const st = g.update([], 0.31);
  assert.deepEqual(st.events, ["stamp"]);
  assert.deepEqual(st.stampRect, first);
});

test("móvil: un toque sin rectángulo solo muestra ayuda", () => {
  const g = mobile();
  g.update([frameHand()], 0);
  g.update([], 1.0); // pasó más de tapGraceS
  g.pointerDown(1, 50, 50, 1.0);
  g.pointerUp(1, 50, 50, 1.1);
  assert.deepEqual(g.update([], 1.11).events, ["hint"]);
});

test("móvil: un dedo presionado 1,5 s borra (y al soltar no estampa)", () => {
  const g = mobile();
  g.pointerDown(1, 200, 300, 0);
  let resets = 0, ringSeen = false;
  for (let t = 0; t <= 2.0; t += DT) {
    const st = g.update([frameHand()], t);
    resets += count(st, "reset");
    if (st.rings.length) ringSeen = true;
    if (t < 1.4) assert.equal(resets, 0, `no antes de tiempo (t=${t.toFixed(2)})`);
  }
  assert.ok(ringSeen, "se ve el arco de progreso");
  assert.equal(resets, 1);
  g.pointerUp(1, 200, 300, 2.0);
  assert.deepEqual(g.update([frameHand()], 2.01).events, []);
});
