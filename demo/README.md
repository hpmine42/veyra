# Veyra demo

A single 8-second project (`showcase.vy`) that exercises every feature the M1
renderer implements, plus a browser preview for scrubbing through it.

## Interactive preview

```bash
npm run demo          # http://localhost:5173
```

Drag the slider, press space to play. **Every frame is rasterised on demand by the
real runtime** from `vyir/1` IR — there is no video file. A frame takes ~30 ms, and
the page reports the render time after each one.

Controls: `space` play/pause, `←`/`→` step one frame.

## Contact sheet

```bash
npm run demo:sheet    # writes out/showcase_sheet.png (9 frames)
```

## Single frame / sequence

```bash
npm run render -- demo/showcase.vy --frame 150 --out out
npm run render -- demo/showcase.vy --out out/grid --step 15
```

## What each section shows

| Time | Section | Features |
|---|---|---|
| 0.0–2.0 s | Title card | solid layer, text, `Easing.OutBack` scale, fade + slide-in |
| 2.0–4.5 s | Photo shot | image asset, `fit: cover`, ellipse mask, feather |
| 4.5–6.0 s | Badge | image asset, `fit: contain`, `OutBack` scale, `Transition.slide` |
| 6.0–8.0 s | Outro | text fade |

## Editing it

`showcase.vy` is ordinary Veyra source. Change it, restart `npm run demo`, and the
server recompiles on start. If the program is invalid the server refuses to boot
and prints the diagnostics — the same codes `veyra validate` produces.

Assets resolve **relative to the `.vy` file**, so a project directory is movable.
Remote URIs are reported but never fetched, because a render must not depend on
the network.
