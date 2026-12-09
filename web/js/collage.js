/**
 * Collage de cartas (port de collage.py).
 *
 * Cada carta guarda su rectángulo NORMALIZADO (0..1 del lienzo): al girar el
 * teléfono el lienzo cambia de tamaño y las cartas se reubican en proporción;
 * cada estilo recompone su arte para el nuevo ancho × alto.
 */

// Direcciones de la placa de color desplazada; se alternan para dar ritmo.
const PLATE_DIRS = [[-1, 1], [1, -1], [1, 1], [-1, -1]];

export class Collage {
  /**
   * @param {Array} albums  `albums.json`
   * @param {object} app    `layout.app` (bordes, placa, pop, máximo de cartas)
   * @param {Function} needsMask  (albumIndex) => boolean
   */
  constructor(albums, app, needsMask) {
    this.albums = albums;
    this.app = app;
    this.needsMaskFor = needsMask;
    this.cards = [];
    this.nextIndex = 0;
    this.stamped = 0;
  }

  /**
   * Estampa `rect` (px del lienzo W×H) con el siguiente disco del mazo.
   * `album` permite forzar un disco (solo para pruebas).
   */
  stamp(rect, W, H, t, album = null) {
    const [x0, y0, x1, y1] = rect;
    const card = {
      nrect: [x0 / W, y0 / H, x1 / W, y1 / H],
      album: album ?? this.nextIndex,
      born: t,
      plateDir: PLATE_DIRS[this.stamped % PLATE_DIRS.length],
    };
    this.cards.push(card);
    if (this.cards.length > this.app.max_cards) this.cards.shift();
    this.nextIndex = (this.nextIndex + 1) % this.albums.length;
    this.stamped++;
    return card;
  }

  /** Borra todas las cartas; el mazo sigue desde el disco en que iba. */
  clear() {
    this.cards = [];
  }

  needsMask() {
    return this.cards.some((c) => this.needsMaskFor(c.album));
  }

  /**
   * Geometría de cada carta para el lienzo actual: rectángulo de la lente
   * (`src`), rectángulo dibujado con el "pop" (`dst`), borde y placa.
   */
  layout(W, H, t) {
    const a = this.app;
    const out = [];
    for (const card of this.cards) {
      const x0 = Math.max(0, Math.round(card.nrect[0] * W));
      const y0 = Math.max(0, Math.round(card.nrect[1] * H));
      const x1 = Math.min(W, Math.round(card.nrect[2] * W));
      const y1 = Math.min(H, Math.round(card.nrect[3] * H));
      const w = x1 - x0, h = y1 - y0;
      if (w < 2 || h < 2) continue;

      // "Pop": escala 0.9 → 1.0 con easing y destello blanco
      const k = Math.min(1, Math.max(0, (t - card.born) / a.pop_duration_s));
      const ease = 1 - (1 - k) ** 3;
      let dw = w, dh = h, dx = x0, dy = y0;
      if (ease < 1) {
        const s = 0.9 + 0.1 * ease;
        dw = Math.max(2, Math.trunc(w * s));
        dh = Math.max(2, Math.trunc(h * s));
        dx = x0 + Math.trunc((w - dw) / 2);
        dy = y0 + Math.trunc((h - dh) / 2);
      }
      const m = Math.min(dw, dh);
      const bt = Math.max(a.border_min_px, Math.round(a.border_rel * m));
      const [omin, omax] = a.plate_offset_px;
      const off = Math.min(omax, Math.max(omin, Math.round(a.plate_offset_rel * m)));
      const color = this.albums[card.album].frame_rgb;
      out.push({
        album: card.album,
        src: [x0, y0, w, h],
        dst: [dx, dy, dw, dh],
        border: [dx - bt, dy - bt, dw + 2 * bt, dh + 2 * bt],
        plate: [dx - bt + card.plateDir[0] * off, dy - bt + card.plateDir[1] * off, dw + 2 * bt, dh + 2 * bt],
        color,
        flash: 1 - ease,
      });
    }
    return out;
  }
}
