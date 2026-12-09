/**
 * Perfil ESCRITORIO (port 1:1 de gestures.py):
 *   - las yemas de los índices de ambas manos dibujan el rectángulo verde,
 *   - doble pellizco sostenido → "stamp" (una vez por pellizco),
 *   - ambas palmas abiertas y quietas `reset_hold_s` → "reset".
 */

import {
  INDEX_TIP, WRIST, dist, ema, emptyState, handScale, isOpenPalm, palmCenter, pinchRatio, rectFrom, rectIsValid,
} from "./geometry.js";

class Slot {
  constructor() { this.reset(); }
  reset() {
    this.tip = null;
    this.palm = null;
    this.speed = 0;
    this.pinching = false;
    this.lastT = 0;
  }
}

export class DesktopGestures {
  /** @param {object} cfg  `layout.gestures` exportado desde config.py */
  constructor(cfg) {
    this.cfg = cfg;
    this.slots = [new Slot(), new Slot()];
    this.bothPinchFrames = 0;
    this.stampArmed = true;
    this.resetT0 = null;
    this.resetArmed = true;
    this.lastRect = null;
  }

  /** Olvida el suavizado (p. ej. al girar la pantalla). */
  resetTracking() {
    this.slots.forEach((s) => s.reset());
    this.bothPinchFrames = 0;
    this.resetT0 = null;
  }

  _assign(hands) {
    hands = [...hands].sort((a, b) => a[WRIST][0] - b[WRIST][0]).slice(0, 2);
    if (hands.length === 2) return [[this.slots[0], hands[0]], [this.slots[1], hands[1]]];
    if (hands.length === 1) {
      const tip = hands[0][INDEX_TIP];
      const d = this.slots.map((s) => (s.tip ? dist(s.tip, tip) : Infinity));
      const idx = d[0] === Infinity && d[1] === Infinity ? 0 : d[0] <= d[1] ? 0 : 1;
      this.slots[1 - idx].reset();
      return [[this.slots[idx], hands[0]]];
    }
    this.slots.forEach((s) => s.reset());
    return [];
  }

  _updateSlot(slot, lm, t) {
    slot.tip = ema(slot.tip, lm[INDEX_TIP], this.cfg.corner_smoothing);
    const palm = palmCenter(lm);
    if (slot.palm && t > slot.lastT) {
      const inst = dist(palm, slot.palm) / handScale(lm) / (t - slot.lastT);
      slot.speed = 0.6 * slot.speed + 0.4 * inst;
    }
    slot.palm = palm;
    slot.lastT = t;
    const r = pinchRatio(lm); // histéresis
    slot.pinching = slot.pinching ? r < this.cfg.pinch_off : r < this.cfg.pinch_on;
  }

  /**
   * @param {Array} hands  manos en px del lienzo (arreglos de 21 [x, y])
   * @param {number} t     segundos
   */
  update(hands, t) {
    const cfg = this.cfg;
    const pairs = this._assign(hands);
    for (const [slot, lm] of pairs) this._updateSlot(slot, lm, t);

    const st = emptyState();
    st.tips = pairs.map(([s]) => s.tip);
    st.pinching = pairs.map(([s]) => s.pinching);

    if (pairs.length === 2) {
      st.rect = rectFrom(pairs[0][0].tip, pairs[1][0].tip);
      this.lastRect = st.rect;
    }

    // STAMP: doble pellizco sostenido, una vez por pellizco
    const bothPinch = pairs.length === 2 && pairs.every(([s]) => s.pinching);
    if (bothPinch) this.bothPinchFrames++;
    else {
      this.bothPinchFrames = 0;
      this.stampArmed = true;
    }
    if (this.stampArmed && this.bothPinchFrames >= cfg.pinch_frames && rectIsValid(st.rect, cfg)) {
      st.events.push("stamp");
      st.stampRect = st.rect;
      this.stampArmed = false;
    }

    // RESET: ambas palmas abiertas y quietas
    const bothOpen =
      pairs.length === 2 &&
      pairs.every(([s, lm]) => isOpenPalm(lm, cfg) && !s.pinching && s.speed < cfg.reset_max_speed);
    if (bothOpen) {
      if (this.resetT0 === null) this.resetT0 = t;
      if (this.resetArmed) {
        const progress = Math.min(1, (t - this.resetT0) / cfg.reset_hold_s);
        st.rings = pairs.map(([s]) => ({ x: s.palm[0], y: s.palm[1], progress, label: "CLEAR" }));
        if (progress >= 1) {
          st.events.push("reset");
          this.resetArmed = false;
        }
      }
    } else {
      this.resetT0 = null;
      this.resetArmed = true;
    }
    return st;
  }
}
