/**
 * Perfil de gestos según el dispositivo, y utilidades de pantalla.
 *
 * Prioridad: parámetro `?mode=mobile|desktop` > elección manual guardada >
 * detección automática (pantalla táctil, puntero "grueso" y pantalla chica).
 */

const STORAGE_KEY = "albumlens.mode";
const params = new URLSearchParams(location.search);

export const TEST_MODE = params.get("test") === "1";

export function detectProfile() {
  const forced = params.get("mode");
  if (forced === "mobile" || forced === "desktop") return forced;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "mobile" || saved === "desktop") return saved;
  } catch { /* modo privado de Safari: sin localStorage */ }
  const coarse = matchMedia("(pointer: coarse)").matches;
  const touch = navigator.maxTouchPoints > 0;
  const small = Math.min(screen.width, screen.height) <= 900;
  return coarse && touch && small ? "mobile" : "desktop";
}

export function saveProfile(profile) {
  try { localStorage.setItem(STORAGE_KEY, profile); } catch { /* sin almacenamiento */ }
}

export function initialFacing() {
  return params.get("camera") === "back" ? "environment" : "user";
}

export const isIOS = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export const isStandalone = () =>
  matchMedia("(display-mode: fullscreen), (display-mode: standalone)").matches ||
  navigator.standalone === true;

/**
 * Tamaño lógico del lienzo: misma proporción que la pantalla, con el lado
 * largo fijo (1280 px). Vertical en el teléfono vertical, horizontal si no.
 */
export function canvasSize(longSide) {
  const vw = Math.max(1, window.innerWidth);
  const vh = Math.max(1, window.innerHeight);
  if (vw >= vh) return { w: longSide, h: Math.round((longSide * vh) / vw) };
  return { w: Math.round((longSide * vw) / vh), h: longSide };
}

/** Márgenes del notch (env(safe-area-inset-*)) en px CSS. */
export function safeAreaInsets() {
  let probe = document.getElementById("safe-probe");
  if (!probe) {
    probe = document.createElement("div");
    probe.id = "safe-probe";
    document.body.appendChild(probe);
  }
  const cs = getComputedStyle(probe);
  const px = (v) => parseFloat(v) || 0;
  return { top: px(cs.paddingTop), right: px(cs.paddingRight), bottom: px(cs.paddingBottom), left: px(cs.paddingLeft) };
}
