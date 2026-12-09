/**
 * Configuración de la versión web.
 *
 * Los discos (`albums.json`) y todos los valores de layout/gestos (`layout.json`)
 * se exportan desde la versión Python con `python tools/export_web_assets.py`,
 * así que Python y web comparten una sola fuente de verdad.
 * Aquí solo viven los valores exclusivos de la web (toques en el móvil).
 */

/** Gestos táctiles del perfil móvil. */
export const MOBILE = {
  tapMaxS: 0.3,        // un toque dura menos de esto…
  tapMaxMovePx: 14,    // …y se mueve menos de esto (px CSS)
  tapGraceS: 0.5,      // si la mano se perdió, se usa el último encuadre de los últimos 0,5 s
  holdS: 1.5,          // mantener presionado para borrar el collage
  ringDelayS: 0.2,     // el arco de progreso aparece recién tras este tiempo
};

/** En móvil la segmentación corre cada N frames para ahorrar batería y CPU. */
export const MOBILE_SEGMENT_EVERY = 2;

export async function loadConfig() {
  const base = new URL("../assets/", import.meta.url);
  const get = (name) =>
    fetch(new URL(name, base)).then((r) => {
      if (!r.ok) throw new Error(`No se pudo cargar ${name}`);
      return r.json();
    });
  const [albums, layout] = await Promise.all([get("albums.json"), get("layout.json")]);
  return { albums, layout };
}
