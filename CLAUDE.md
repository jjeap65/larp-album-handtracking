# Album Lens: notas para Claude

Pieza de arte digital interactivo de Juanjo con dos versiones que comparten el arte: **Python** (OpenCV + MediaPipe Tasks, en la raíz) y **web** (WebGL2 + MediaPipe Tasks para JS, en `web/`, publicada en GitHub Pages). Responde siempre en **español**; los comentarios y docstrings del código también van en español.

## Qué hace (decisiones ya tomadas con Juanjo; no cambiarlas sin preguntar)
- La webcam en espejo, a 1280x720, es el **fondo**.
- Las yemas de los **índices de ambas manos** dibujan un **rectángulo verde** en vivo, que siempre está activo.
- El **doble pellizco** (índice + pulgar en las dos manos) fija el rectángulo y **estampa el siguiente disco** del mazo, que es cíclico.
- Cada carta es una **lente en vivo**: re-renderiza la webcam cruda que tiene detrás con el arte del álbum.
- Las cartas se **acumulan como collage**, hasta `MAX_CARDS`.
- **Ambas palmas abiertas y quietas** durante `RESET_HOLD_S` borran el collage.
- Cada arte se adapta a **cualquier rectángulo**: sin tope de tamaño y no necesariamente cuadrado.
- Cada disco tiene un **color de marco**: borde más una placa sólida desplazada detrás.
- **Timecode estilo TouchDesigner** (`HH:MM:SS:FF` a 60 fps + n° de frame) arriba a la izquierda.

### Solo en la versión web
- **Dos perfiles de gestos**, elegidos automáticamente según el dispositivo y cambiables con el botón *Modo*:
  - **escritorio**: el de Python
  - **móvil (táctil)**: **dos dedos sobre la pantalla** (pulgar e índice) son las esquinas del rectángulo y se pueden abrir, cerrar y mover; **al soltar los dos dedos** se estampa. Si se levanta uno, el rectángulo queda congelado hasta soltar el otro; `pointercancel` descarta.
  - **móvil (con la mano)**: también se puede encuadrar con pulgar e índice frente a la cámara y estampar con un **toque** de un dedo. Si la mano se perdió hace menos de 0,5 s, se usa el último encuadre válido.
  - **borrar en móvil**: **un dedo** quieto 1,5 s. El segundo dedo anula el toque y el borrado.
- Los dedos se siguen por `pointerId` (`web/js/gestures/mobile.js`). El rectángulo táctil tiene prioridad sobre el de la mano.
- **Orientación:** al girar el teléfono **todo se reacomoda**. El lienzo sigue la proporción de la pantalla (lado largo 1280), las cartas guardan su rect **normalizado** y se reubican en proporción, y cada estilo recompone su layout para el nuevo w×h.
- **Cámara móvil:** frontal por defecto (en espejo), con botón para la trasera (sin espejo).

## Arquitectura
| Archivo | Rol |
|---|---|
| `main.py` | `App.step(frame, t) → canvas` (testeable sin cámara) y `main()` (captura, ventana, teclas) |
| `config.py` | Constantes: resolución, URLs de modelos, `ALBUMS` (estilo, etiqueta, portada, color BGR), umbrales |
| `vision.py` | `HandTracker` (HandLandmarker, VIDEO, 2 manos) y `PersonSegmenter` (selfie segmenter). Descarga de modelos |
| `gestures.py` | Lógica pura: pellizco con histéresis, palma abierta, slots por mano, eventos `STAMP`/`RESET` |
| `album_styles.py` | Un `AlbumArt` por estilo; capas estáticas cacheadas por `(w, h)`; utilidades (LUT aprendida, grano, parches RGBA) |
| `collage.py` | `Card` / `Collage`: render de cada lente, placa, borde y animación "pop" |
| `hud.py` | Panel de timecode, rectángulo verde, arco de reset, landmarks de debug |
| `tools/`, `tests/` | Verificación sin webcam (ver abajo) |
| `tools/export_web_assets.py` | Exporta a `web/assets/` las texturas, LUTs, `albums.json` y `layout.json` (todos los `LAYOUT` + config) |
| `web/js/gestures/` | `geometry.js` (port de gestures.py), `desktop.js` (dos manos), `mobile.js` (encuadre + toques). Lógica pura, testeada con `node:test` |
| `web/js/render/` | `renderer.js` (WebGL2: video de fondo, placa/borde, máscara suavizada, blur), `common.js` (GLSL compartido y port de layout) y un archivo por estilo en `styles/` |
| `web/js/main.js` | Loop, perfiles, toques, teclado, orientación, hooks de test (`?test=1`) |
| `web/vendor/` | MediaPipe JS + wasm + modelos. **No se versiona**: `node web/scripts/fetch_vendor.mjs` |

`mp.solutions` **no existe** en las versiones actuales de mediapipe: usar siempre la API de Tasks.

**Una sola fuente de verdad:** cada estilo de Python tiene un diccionario `LAYOUT` con todos sus valores relativos. La web los lee desde `web/assets/layout.json`. Al cambiar un `LAYOUT`, `config.py` o una portada, ejecuta `python tools/export_web_assets.py` y commitea `web/assets/`.

## Receta: agregar un disco
1. Guardar la portada como `assets/covers/NN.jpg`, con el siguiente número.
2. Medir en la portada los elementos que se reutilizan (cajas de texto o sticker, franjas de textura, colores) con scripts temporales en el scratchpad. Revisar los recortes visualmente y guardar las coordenadas como constantes al inicio de `album_styles.py`.
3. Crear una subclase de `AlbumArt` en `album_styles.py`:
   - `build_static(w, h)`: capas que no cambian (fondos, textos, sticker), con tamaños **relativos** a `w`, `h` o `min(w, h)`.
   - `render(crop, mask, t)`: devuelve uint8 BGR del mismo `w×h`. Para el rendimiento, usar ops de OpenCV (`cv2.LUT`, `cv2.blendLinear`, `addWeighted`) en vez de flotantes de numpy a resolución completa.
   - `needs_mask = True` si usa la máscara de persona.
   - Reutilizar `learn_luma_lut`, `crop_to_fill`, `soft_mask`, `Grain`, `Sticker.patch`, `make_patch` y `blend_patches`.
4. Registrarla en `STYLE_CLASSES` y agregar un `Album(...)` en `config.ALBUMS`, con un color de marco que contraste con la portada (en BGR).
5. Verificar con las herramientas de abajo, revisar el contact sheet y mandarle a Juanjo el contact sheet y el preview.
6. **Web:**
   - Ejecutar `python tools/export_web_assets.py`. Si el estilo usa texturas nuevas, agregarlas al exportador y a `IMAGES` en `web/js/main.js`.
   - Crear `web/js/render/styles/<estilo>.js`, que porta `build_static` (con `SizeCache` y los helpers de `common.js`) y `render` en GLSL. Registrarlo en `STYLE_FACTORIES` de `renderer.js`.
   - Comparar con Python: contact sheet web vs Python con los mismos rectángulos, usando `?camera=back` para que no haya espejo.
7. Actualizar la tabla de discos del README.

## Dónde estás corriendo
Este repo se trabaja en dos lugares. Antes de instalar o probar algo, identifica cuál es:

- **Local:** Claude Code en VS Code, en el computador de Juanjo (Mac o PC), **con webcam**.
- **Nube:** sesión de claude.ai/code en un contenedor Linux, **sin webcam y sin pantalla**.

Si hay dudas, la señal es `uname`: Linux con el entorno `larp-album-handtracking` es la nube. En macOS o Windows, es local.

## Verificación común (sirve en ambos lugares)
```bash
python tests/test_gestures.py                  # → ALL GESTURE TESTS PASSED
python tools/contact_sheet.py                  # → docs/contact_sheet.jpg (revisar visualmente)
python tools/preview.py                        # → docs/preview.png (pipeline real con manos simuladas)
```
El frame de prueba (`tools/standin.py`) es la foto de la portada 02 en gris; no es la cámara de Juanjo.

## Local (VS Code, con webcam)
- Usar el entorno virtual del repo:
  ```bash
  python -m venv .venv
  source .venv/bin/activate            # Windows: .venv\Scripts\activate
  pip install -r requirements.txt
  ```
- **No** ejecutar `apt-get` ni Xvfb: no hacen falta y en Mac o Windows no existen.
- La prueba real es `python main.py`: abre la webcam y una ventana. Juanjo prueba los gestos con sus manos. Cierra con `Q`.
- `python tools/smoke_main.py` abre la ventana unos segundos y se cierra sola. Sirve para confirmar que `main()` corre sin errores.
- En macOS, si la cámara no abre, VS Code necesita permiso en *Ajustes del Sistema → Privacidad y seguridad → Cámara*.

## Nube (claude.ai/code, sin webcam)
- El entorno `larp-album-handtracking` ya trae `libegl1`, `libgles2`, `xvfb`, las dependencias y los modelos. Si faltara algo:
  ```bash
  apt-get install -y libegl1 libgles2 xvfb
  pip install -r requirements.txt
  ```
- Sin `libEGL`, mediapipe falla al importar las Tasks. Sin Xvfb, `cv2.imshow` no puede abrir ventana.
- `python main.py` con webcam no es posible aquí. Para probar el loop real: `xvfb-run -a python tools/smoke_main.py` → `main() returned cleanly after 95 frames`.
- Mandarle a Juanjo el contact sheet o el preview para que valide el look. Los gestos los confirma él en local.

## Verificación de la web
```bash
node --test "tests/web/*.test.mjs"      # gestos escritorio + móvil
node web/scripts/fetch_vendor.mjs       # una vez (en la nube: NODE_USE_ENV_PROXY=1 node …)
node tests/web/e2e.mjs                  # Chromium + cámara simulada → capturas en docs/web/
python -m http.server 8000 --directory web   # para mirarla a mano en http://localhost:8000
```
- Parámetros de URL para pruebas:
  - `?mode=mobile|desktop` (perfil)
  - `?camera=front|back`
  - `?test=1`: expone `window.__albumLens` con `injectHands`, `stamp(nrect, album)`, `clear`, `setProfile` y `state()`
- El e2e necesita Playwright:
  - **Nube:** ya viene instalado.
  - **Local:** `npm i -D playwright && npx playwright install chromium`.
- Sin GPU real, Chromium renderiza por software y corre a 1–20 fps. No sirve para medir rendimiento; eso solo se valida en un iPhone real.
- **Publicación:** cada push a `main` que toque `web/` corre `.github/workflows/pages.yml` y publica en https://jjeap65.github.io/larp-album-handtracking/.

## Git
- Repo: `jjeap65/larp-album-handtracking`, público.
- Juanjo pidió **commits directo a `main`**, sin PR.
- Hay dos lugares de trabajo: `git pull` antes de empezar y `git push` al terminar, para no pisar cambios.
- No subir `models/*.task|*.tflite` (se descargan solos), `web/vendor/`, `node_modules/`, `.venv/` ni `__pycache__`.
