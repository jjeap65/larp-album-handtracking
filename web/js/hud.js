/**
 * Interfaz sobre el video (canvas 2D): timecode estilo TouchDesigner,
 * rectángulo verde de tracking, arcos de progreso y landmarks de debug.
 * Port de hud.py, escalado según el tamaño del lienzo y respetando el notch.
 */

const MONO = 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';
const SANS = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11],
  [11, 12], [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

const css = (c, a = 1) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;

/** Timecode HH:MM:SS:FF (FF a `fps`) y número de frame (TD cuenta desde 1). */
export function timecode(elapsed, fps) {
  const total = Math.floor(elapsed * fps);
  const ff = total % fps;
  const secs = Math.floor(total / fps);
  const p2 = (n) => String(n).padStart(2, "0");
  return { text: `${p2(Math.floor(secs / 3600))}:${p2(Math.floor(secs / 60) % 60)}:${p2(secs % 60)}:${p2(ff)}`, frame: total + 1 };
}

export class Hud {
  constructor(canvas, layout) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.app = layout.app;
    this.colors = layout.app.hud;
  }

  resize(W, H) {
    this.canvas.width = W;
    this.canvas.height = H;
  }

  /**
   * @param {object} s
   *   t, fps, nCards, nextLabel, profile, gesture (estado de gestos),
   *   hands (debug), showLandmarks, safe (márgenes en px del lienzo)
   */
  draw(s) {
    const { ctx, canvas } = this;
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    const k = Math.min(1.25, Math.max(0.7, Math.min(W, H) / 720)); // escala de la interfaz

    if (s.showLandmarks) this.drawLandmarks(s.hands, k);
    this.drawTracking(s.gesture, k);
    this.drawRings(s.gesture.rings, k);
    this.drawPanel(s, k);
  }

  drawPanel(s, k) {
    const { ctx } = this;
    const c = this.colors;
    const tc = timecode(s.t, this.app.tc_fps);
    const x = Math.round(14 * k + s.safe.left), y = Math.round(14 * k + s.safe.top);
    const big = `${Math.round(21 * k)}px ${MONO}`;
    ctx.font = big;
    const frameText = String(tc.frame).padStart(6, " ");
    const tcW = ctx.measureText(tc.text).width + 20 * k;
    const frW = ctx.measureText(frameText).width + 16 * k;
    const tabW = 92 * k, h = 74 * k;
    const panelW = tabW + tcW + frW + 30 * k;

    ctx.fillStyle = css(c.bg_rgb, 0.82);
    ctx.fillRect(x, y, panelW, h);
    ctx.strokeStyle = css(c.edge_rgb);
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, panelW, h);

    // Pestaña naranja "Timecode"
    ctx.fillStyle = css(c.orange_rgb);
    ctx.fillRect(x + 8 * k, y + 10 * k, tabW, 26 * k);
    ctx.fillStyle = "rgb(25,25,25)";
    ctx.font = `600 ${Math.round(13 * k)}px ${SANS}`;
    ctx.textBaseline = "middle";
    ctx.fillText("Timecode", x + 16 * k, y + 23 * k);

    // Cajas del timecode y del número de frame
    const box = (bx, bw, text) => {
      ctx.fillStyle = "rgb(16,16,16)";
      ctx.fillRect(bx, y + 6 * k, bw, 34 * k);
      ctx.strokeStyle = css(c.edge_rgb);
      ctx.strokeRect(bx + 0.5, y + 6 * k + 0.5, bw, 34 * k);
      ctx.fillStyle = css(c.text_rgb);
      ctx.font = big;
      ctx.fillText(text, bx + 9 * k, y + 24 * k);
    };
    const bx = x + 16 * k + tabW;
    box(bx, tcW, tc.text);
    box(bx + tcW + 6 * k, frW, frameText);

    // Línea de estado: etiquetas grises, valores en azul TD
    let sx = x + 10 * k;
    const sy = y + 60 * k;
    ctx.font = `${Math.round(12 * k)}px ${SANS}`;
    for (const [label, value] of [
      ["FPS:", s.fps.toFixed(1)],
      ["Cards:", `${s.nCards}/${this.app.max_cards}`],
      ["Next:", s.nextLabel],
    ]) {
      ctx.fillStyle = css(c.muted_rgb);
      ctx.fillText(label, sx, sy);
      sx += ctx.measureText(label).width + 5 * k;
      ctx.fillStyle = css(c.text_rgb);
      ctx.fillText(value, sx, sy);
      sx += ctx.measureText(value).width + 15 * k;
    }
  }

  drawTracking(g, k) {
    const { ctx } = this;
    const green = css(this.app.track_green_rgb);
    ctx.strokeStyle = green;
    ctx.fillStyle = green;
    ctx.lineWidth = Math.max(2, 2 * k);
    if (g.rect) {
      const [x0, y0, x1, y1] = g.rect;
      ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
      ctx.font = `${Math.round(12 * k)}px ${MONO}`;
      ctx.textBaseline = "alphabetic";
      ctx.fillText(`${x1 - x0}x${y1 - y0}`, x0 + 6 * k, Math.max(14 * k, y0 - 8 * k));
    }
    g.tips.forEach((tip, i) => {
      if (!tip) return;
      ctx.beginPath();
      if (g.pinching[i]) {
        ctx.arc(tip[0], tip[1], 8 * k, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.arc(tip[0], tip[1], 10 * k, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(tip[0], tip[1], 2 * k, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }

  drawRings(rings, k) {
    const { ctx } = this;
    for (const r of rings) {
      const rad = 36 * k;
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(r.x, r.y, rad, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 4 * k;
      ctx.beginPath();
      ctx.arc(r.x, r.y, rad, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * r.progress);
      ctx.stroke();
      ctx.fillStyle = "white";
      ctx.font = `600 ${Math.round(13 * k)}px ${SANS}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      ctx.fillText(r.label, r.x, r.y - rad - 8 * k);
      ctx.textAlign = "start";
    }
  }

  drawLandmarks(hands, k) {
    const { ctx } = this;
    ctx.strokeStyle = "rgba(200,200,200,0.9)";
    ctx.fillStyle = css(this.app.track_green_rgb);
    ctx.lineWidth = 1;
    for (const lm of hands) {
      ctx.beginPath();
      for (const [a, b] of HAND_CONNECTIONS) {
        ctx.moveTo(lm[a][0], lm[a][1]);
        ctx.lineTo(lm[b][0], lm[b][1]);
      }
      ctx.stroke();
      for (const p of lm) {
        ctx.beginPath();
        ctx.arc(p[0], p[1], 3 * k, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}
