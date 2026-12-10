/**
 * Perfil MÓVIL. Dos formas de dibujar el rectángulo verde:
 *
 *   1. TÁCTIL (principal): dos dedos sobre la pantalla (pulgar e índice) son
 *      las esquinas opuestas del rectángulo; se puede abrir, cerrar y mover.
 *      Al levantar los dos dedos → "stamp". Si se levanta uno solo, el
 *      rectángulo queda congelado hasta soltar el otro (o se sigue ajustando
 *      si vuelve a bajar un segundo dedo). Un `pointercancel` lo descarta.
 *
 *   2. CON LA MANO frente a la cámara: la yema del pulgar y la del índice de la
 *      mano visible encuadran; un toque corto con un dedo → "stamp" del
 *      encuadre actual (o del último válido de los últimos `tapGraceS`
 *      segundos, porque el toque suele mover el teléfono).
 *
 * Un solo dedo quieto `holdS` segundos → "reset" (con arco de progreso).
 *
 * Los toques llegan por `pointerDown/Move/Up/Cancel` (id del puntero, px del
 * lienzo, segundos) y se resuelven en el siguiente `update()`.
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
    // encuadre con la mano
    this.thumb = null;
    this.index = null;
    this.lastValid = null;     // { rect, t }
    this.lastRect = null;      // último rectángulo válido (para estampar con teclado)
    // toques
    this.pointers = new Map(); // pointerId → [x, y] (en orden de llegada)
    this.press = null;         // un solo dedo: { id, x, y, t0, moved, consumed, cssScale }
    this.multi = false;        // gesto de dos dedos en curso
    this.touchRect = null;     // rectángulo táctil (en vivo o congelado)
    this.pendingTap = false;
    this.pendingStamp = null;  // rectángulo táctil listo para estampar
  }

  /** Olvida el estado (p. ej. al girar la pantalla: las coordenadas cambian). */
  resetTracking() {
    this.thumb = this.index = null;
    this.lastValid = null;
    this.pointers.clear();
    this.press = null;
    this.multi = false;
    this.touchRect = null;
  }

  // -- toques ---------------------------------------------------------------
  _updateTouchRect() {
    const [a, b] = this.pointers.values(); // los dos primeros dedos; el resto se ignora
    this.touchRect = rectFrom(a, b);
  }

  /** @param {number} cssScale  px del lienzo por px CSS (para el umbral de movimiento) */
  pointerDown(id, x, y, t, cssScale = 1) {
    this.pointers.set(id, [x, y]);
    if (this.pointers.size >= 2) {
      // Segundo dedo: empieza (o continúa) el rectángulo táctil y se anulan
      // el toque y el borrado del primer dedo.
      this.multi = true;
      this.press = null;
      this._updateTouchRect();
    } else if (!this.multi) {
      this.press = { id, x, y, t0: t, moved: false, consumed: false, cssScale };
    }
  }

  pointerMove(id, x, y) {
    if (!this.pointers.has(id)) return;
    this.pointers.set(id, [x, y]);
    const p = this.press;
    if (p && p.id === id && Math.hypot(x - p.x, y - p.y) > this.touch.tapMaxMovePx * p.cssScale) p.moved = true;
    if (this.multi && this.pointers.size >= 2) this._updateTouchRect();
  }

  pointerUp(id, x, y, t) {
    if (!this.pointers.has(id)) return;
    if (this.multi) {
      if (this.pointers.size >= 2) {
        this.pointers.set(id, [x, y]); // posición final del dedo que se levanta
        this._updateTouchRect();
      }
      this.pointers.delete(id);
      if (this.pointers.size === 0) {
        // Se levantaron todos los dedos: estampar si el rectángulo sirve
        if (rectIsValid(this.touchRect, this.cfg)) this.pendingStamp = this.touchRect;
        this.multi = false;
        this.touchRect = null;
      }
      return; // con un dedo aún apoyado, el rectángulo queda congelado
    }
    this.pointers.delete(id);
    const p = this.press;
    this.press = null;
    if (!p || p.id !== id || p.consumed || p.moved) return;
    if (t - p.t0 <= this.touch.tapMaxS) this.pendingTap = true;
  }

  pointerCancel(id) {
    if (this.multi) {
      // Gesto interrumpido (p. ej. por el sistema): se descarta sin estampar
      this.multi = false;
      this.touchRect = null;
      this.pointers.clear();
    } else {
      this.pointers.delete(id);
    }
    if (this.press?.id === id) this.press = null;
  }

  // -- frame ----------------------------------------------------------------
  /**
   * @param {Array} hands  manos en px del lienzo (se usa la más grande)
   * @param {number} t     segundos (mismo reloj que los toques)
   */
  update(hands, t) {
    const cfg = this.cfg;
    const st = emptyState();

    // Encuadre con la mano frente a la cámara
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
    const handRect = st.rect;

    // El rectángulo táctil tiene prioridad sobre el de la mano
    if (this.multi && this.touchRect) {
      st.rect = this.touchRect;
      st.tips = [...this.pointers.values()].slice(0, 2);
      st.pinching = st.tips.map(() => true); // dedos apoyados: marcadores rellenos
    }

    // Dos dedos levantados → estampar el rectángulo táctil
    if (this.pendingStamp) {
      st.events.push("stamp");
      st.stampRect = this.pendingStamp;
      this.lastRect = this.pendingStamp;
      this.pendingStamp = null;
    }

    // Toque con un dedo → estampar el encuadre de la mano (actual o reciente)
    if (this.pendingTap) {
      this.pendingTap = false;
      let rect = rectIsValid(handRect, cfg) ? handRect : null;
      if (!rect && this.lastValid && t - this.lastValid.t <= this.touch.tapGraceS) rect = this.lastValid.rect;
      if (rect) {
        st.events.push("stamp");
        st.stampRect = rect;
      } else {
        st.events.push("hint"); // sin encuadre: la app muestra cómo dibujar el rectángulo
      }
    }

    // Un dedo quieto → borrar, con arco de progreso bajo el dedo
    const p = this.press;
    if (p && !this.multi && !p.consumed && !p.moved) {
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
