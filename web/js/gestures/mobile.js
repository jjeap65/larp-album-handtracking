/**
 * Perfil MÓVIL: una mano sostiene el teléfono y la otra encuadra.
 *   - la yema del pulgar y la del índice de la mano visible son las esquinas
 *     opuestas del rectángulo verde ("encuadrar" como un fotógrafo),
 *   - un toque corto en la pantalla → "stamp" del encuadre actual
 *     (o del último encuadre válido de los últimos `tapGraceS` segundos,
 *     porque el toque suele mover el teléfono),
 *   - mantener presionado `holdS` → "reset".
 *
 * Los eventos de toque llegan por `pointerDown/Move/Up` (px del lienzo +
 * segundos) y se resuelven en el siguiente `update()`.
 */

import { INDEX_TIP, THUMB_TIP, ema, emptyState, handScale, rectFrom, rectIsValid } from "./geometry.js";

export class MobileGestures {
  /**
   * @param {object} cfg     `layout.gestures` (exportado desde config.py)
   * @param {object} touch   `MOBILE` de config.js
   */
  constructor(cfg, touch) {
    this.cfg = cfg;
    this.touch = touch;
    this.thumb = null;
    this.index = null;
    this.lastValid = null;   // { rect, t }
    this.lastRect = null;
    this.press = null;       // { x, y, t0, moved, consumed, cssScale }
    this.pendingTap = false;
  }

  resetTracking() {
    this.thumb = this.index = null;
    this.lastValid = null;
  }

  // -- toques ---------------------------------------------------------------
  /** @param {number} cssScale  px del lienzo por px CSS (para el umbral de movimiento) */
  pointerDown(x, y, t, cssScale = 1) {
    this.press = { x, y, t0: t, moved: false, consumed: false, cssScale };
  }

  pointerMove(x, y) {
    const p = this.press;
    if (p && Math.hypot(x - p.x, y - p.y) > this.touch.tapMaxMovePx * p.cssScale) p.moved = true;
  }

  pointerUp(x, y, t) {
    const p = this.press;
    this.press = null;
    if (!p || p.consumed || p.moved) return;
    if (t - p.t0 <= this.touch.tapMaxS) this.pendingTap = true;
  }

  pointerCancel() {
    this.press = null;
  }

  // -- frame ----------------------------------------------------------------
  /**
   * @param {Array} hands  manos en px del lienzo (se usa la más grande)
   * @param {number} t     segundos (mismo reloj que los toques)
   */
  update(hands, t) {
    const cfg = this.cfg;
    const st = emptyState();

    const hand = hands.length ? hands.reduce((a, b) => (handScale(b) > handScale(a) ? b : a)) : null;
    if (hand) {
      this.thumb = ema(this.thumb, hand[THUMB_TIP], cfg.corner_smoothing);
      this.index = ema(this.index, hand[INDEX_TIP], cfg.corner_smoothing);
      st.tips = [this.thumb, this.index];
      st.pinching = [false, false];
      st.rect = rectFrom(this.thumb, this.index);
      if (rectIsValid(st.rect, cfg)) {
        this.lastValid = { rect: st.rect, t };
        this.lastRect = st.rect;
      }
    } else {
      this.thumb = this.index = null;
    }

    // Toque → estampar el encuadre actual o el último válido reciente
    if (this.pendingTap) {
      this.pendingTap = false;
      let rect = rectIsValid(st.rect, cfg) ? st.rect : null;
      if (!rect && this.lastValid && t - this.lastValid.t <= this.touch.tapGraceS) rect = this.lastValid.rect;
      if (rect) {
        st.events.push("stamp");
        st.stampRect = rect;
      } else {
        st.events.push("hint"); // no hay encuadre: la app muestra cómo hacerlo
      }
    }

    // Mantener presionado → borrar, con arco de progreso bajo el dedo
    const p = this.press;
    if (p && !p.consumed && !p.moved) {
      const held = t - p.t0;
      if (held >= this.touch.ringDelayS) {
        const progress = Math.min(1, held / this.touch.holdS);
        st.rings.push({ x: p.x, y: p.y, progress, label: "CLEAR" });
        if (progress >= 1) {
          st.events.push("reset");
          p.consumed = true; // al soltar no cuenta como toque
        }
      }
    }
    return st;
  }
}
