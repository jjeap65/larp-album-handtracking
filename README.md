# Album Lens

Pieza interactiva en Python (OpenCV + MediaPipe). Con las manos dibujas rectángulos sobre la webcam; cada rectángulo que fijas se convierte en una **lente en vivo** que re-renderiza lo que la cámara ve detrás con el arte de un disco. Los discos se acumulan como un collage.

![preview](docs/preview.png)

*El preview usa un frame de prueba en lugar de la webcam y manos simuladas para mostrar el rectángulo verde.*

## Instalación

Requiere Python 3.10–3.13, una webcam y git.

```bash
git clone https://github.com/jjeap65/larp-album-handtracking.git
cd larp-album-handtracking
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

## Ejecutar

```bash
python main.py                   # webcam 0
python main.py --camera 1        # otra webcam
python main.py --fullscreen
python main.py --camera clip.mp4 # un video en loop en vez de la webcam
```

La primera vez se descargan solos los modelos de MediaPipe en `models/` (~8 MB).

Para actualizar a la última versión: `git pull`.

## Gestos

| Gesto | Qué hace |
|---|---|
| Mostrar las dos manos | Las yemas de los **índices** son las esquinas de un **rectángulo verde** en vivo |
| **Doble pellizco**: índice + pulgar en ambas manos | Fija el rectángulo y **estampa el siguiente disco** (01→02→03→04→01…) |
| Volver a pellizcar | Estampa otro disco en el rectángulo actual; los anteriores quedan debajo |
| **Ambas palmas abiertas**, quietas ~1.5 s | Borra el collage; un arco blanco sobre cada palma muestra el progreso |

## Teclas

| Tecla | Acción |
|---|---|
| `Q` / `Esc` | Salir |
| `F` | Pantalla completa |
| `Espacio` | Estampar con el teclado (usa el último rectángulo verde o uno centrado) |
| `C` | Limpiar el collage |
| `D` | Mostrar u ocultar el esqueleto de las manos |

## Los discos

Cada estilo se adapta a cualquier rectángulo: ancho, alto, cuadrado o chico. Los elementos visuales salen de las portadas en `assets/covers/`: texturas, sticker, tipografías, gradientes y LUTs de color aprendidas.

| # | Estilo | Arte simulado | Marco |
|---|---|---|---|
| 01 | Mosaico | Lienzo rojo, marco dorado con gradiente diagonal y la cámara pixelada en bloques dentro | Cian |
| 02 | Sepia | Persona en duotono cobre sobre papel blanco, grietas en la ropa, logo, título y sticker | Lavanda |
| 03 | Silueta | La persona como silueta negra difusa sobre el degradado azul de la portada, con grano | Rojo |
| 04 | Noche azul | Figura luminosa en cian sobre ultramar, con bloom y grano fuerte de color | Verde ácido |

Los estilos 02, 03 y 04 usan la segmentación de persona de MediaPipe. Esta solo se calcula mientras hay en pantalla una carta que la necesite.

## Agregar un disco

1. Guarda la portada como `assets/covers/NN.jpg`.
2. Crea su estilo en `album_styles.py`: una subclase de `AlbumArt` registrada en `STYLE_CLASSES`.
3. Agrégalo a `ALBUMS` en `config.py` con su color de marco.
4. Revisa el resultado con `python tools/contact_sheet.py` y `python tools/preview.py`.

El detalle está en `CLAUDE.md`. También puedes pedírselo a Claude en una sesión con este repo: adjunta la portada y describe qué debe simular.

## Verificar sin webcam

```bash
python tests/test_gestures.py      # tests de gestos con manos sintéticas
python tools/contact_sheet.py      # docs/contact_sheet.jpg: cada estilo en 4 rectángulos
python tools/preview.py            # docs/preview.png: collage completo con manos simuladas
python tools/smoke_main.py         # abre la ventana real y la cierra sola (Linux sin pantalla: xvfb-run -a ...)
```

![contact sheet](docs/contact_sheet.jpg)

## Estructura

```
main.py          main(): cámara → App.step() → ventana; teclado
config.py        resolución, discos y colores, umbrales de gestos
vision.py        HandLandmarker (2 manos) y segmentador de persona (MediaPipe Tasks)
gestures.py      rectángulo entre índices, pellizco, palmas abiertas → eventos STAMP/RESET
album_styles.py  los 4 estilos de arte simulado
collage.py       cartas: lente en vivo, placa de color desplazada, borde y animación "pop"
hud.py           timecode estilo TouchDesigner, rectángulo de tracking, progreso del reset
tools/           frame de prueba, manos sintéticas, contact sheet, preview, smoke test
tests/           tests de gestos
```

## Ajustes útiles (`config.py`)

- `RESET_HOLD_S`: súbelo si el collage se borra sin querer al dibujar con las palmas abiertas.
- `PINCH_ON` / `PINCH_OFF`: sensibilidad del pellizco.
- `CORNER_SMOOTHING`: con valores más bajos el rectángulo tiembla menos, pero reacciona más lento.
- `BACKGROUND_DIM`: oscurece la webcam de fondo.
- `MAX_CARDS`: cuántas cartas guarda el collage.
- `ALBUMS`: orden de los discos y color de cada marco (en BGR).

## Problemas comunes

- **"No se pudo abrir la fuente de video".**
  - Cierra otras apps que usen la cámara o prueba `--camera 1`.
  - En macOS, da permiso de cámara a tu terminal o a VS Code en *Ajustes del Sistema → Privacidad y seguridad → Cámara*.
- **Error al importar `cv2`.** Seguramente hay dos paquetes de OpenCV instalados a la vez. Ejecuta `pip uninstall -y opencv-python opencv-contrib-python` y después `pip install -r requirements.txt`.
- **FPS bajos.** Cierra otras apps o usa rectángulos más chicos. Los estilos con segmentación (02–04) son los más pesados.

## Créditos

Las portadas en `assets/covers/` pertenecen a sus respectivos artistas y sellos. Se incluyen solo como referencia visual de este proyecto personal y sin fines comerciales.
