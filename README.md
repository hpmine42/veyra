# Veyra

**A deterministic, AI-native language for describing video.**

Veyra compiles a small, statically typed language (`.vy`) into an intermediate
representation (`vyir/1`) that a browser runtime renders. The language is designed
so that a model can write it, and a compiler can prove it wrong — before a single
pixel is rendered.

> **Status: Milestones M0 and M1 complete.** The language is fully specified and
> executable as tooling (lexer, parser, semantic/type checker, IR lowerer, schema
> validation, CLI, 73-test suite) **and it renders**: `veyra render` turns a `.vy`
> file into real PNG frames — layers, animation, masks, transitions, effects, 3D
> projection. Rendering is deterministic byte for byte.

## Quick start

```bash
npm install

npm run validate           # validate the examples, print diagnostics + IR status
npm run render -- examples/example11_render.vy --frame 45 --out out
npm run test               # 73-assertion suite (IR content, easing, real pixels)
npm run typecheck          # tsc --noEmit, strict
npm run check              # typecheck + tests + schema self-check
```

`veyra render` takes either one frame or a whole range:

```bash
veyra render examples/example01_simple.vy --frame 60 --out out   # one PNG
veyra render examples/example01_simple.vy --out out/seq --step 30  # every 30th frame
veyra render examples/example01_simple.vy --out out/clip --from 0 --to 72
```

```console
$ npm run render -- examples/example11_render.vy --frame 45 --out out
Veyra render — examples/example11_render.vy
  1280x720 @ 30 fps, 120 frames
  wrote out/frame_045.png
```

### See it move

```bash
npm run demo          # http://localhost:5173 — scrub the timeline in a browser
npm run demo:sheet    # one contact-sheet PNG of the whole 8 s demo
```

`demo/showcase.vy` exercises every renderer feature (title, mask, transition,
image assets, outro). The preview server rasterises each frame on demand — there
is no video file, and a frame takes ~30 ms. See `demo/README.md`.

```console
$ npm run validate:examples
Veyra validator — checking 11 file(s)

• examples/example01_simple.vy       OK (0 warn)
...
Summary: 11 files, 0 errors, 2 warnings.
```

The two warnings are intentional: `titles.vy` and `example10_export.vy` are
library/snippet modules that lower as **fragment** IR (see below).

## Try the language

`examples/example01_simple.vy`:

```veyra
import veyra.core
import veyra.video
import veyra.timeline
import veyra.text

project "SimpleText" {
  resolution: 1280 x 720
  frameRate: 30 fps
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 8 s }
  let base = tl.addTrack(kind: TrackKind.Video, name: "base")

  base.add(SolidLayer { color: Color.fromHex("#101830"), start: 0 s, duration: 8 s })

  let title = TextLayer {
    content: "Hello, Veyra",
    font: Font { family: "Inter", size: 80, weight: 700 },
    color: Color.solid(1, 1, 1),
    alignment: Alignment.Center,
    start: 1 s, duration: 6 s,
    position: Vec2(640, 360)
  }
  title.transform.opacity = keyframes {
    at 1 s: 0.0
    at 2 s: 1.0
    easing: Easing.InOutQuad
  }
  base.add(title)
  return tl
}
```

## Repository layout

```
VEYRA_LANGUAGE_SPECIFICATION.md   normative language spec (VLS, chapters 1–21)
VEYRA_GRAMMAR.ebnf                normative grammar (single source of truth)
VEYRA_IR_SCHEMA.json              normative vyir/1 JSON Schema
VEYRA_ARCHITECTURE.md             how it is built; evaluates the tech stack
VEYRA_ROADMAP.md                  phases, exit criteria, current status
VEYRA_EXAMPLES.md                 the 10 canonical examples
VEYRA_GLOSSARY.md                 terminology

packages/core/                    IR types (mirror of the schema)
packages/compiler/src/lexer.ts    tokens with spans
packages/compiler/src/parser.ts   recursive descent -> AST
packages/compiler/src/typecheck.ts names, types, arity, units, animatability
packages/compiler/src/lower.ts    AST -> vyir/1 (+ structured warnings)
packages/runtime/src/compositor.ts frame clock, track ordering, masks, transitions
packages/runtime/src/layers.ts    per-clip drawing (solid/text/shape/image/3D) + effects
packages/runtime/src/animation.ts easing table, keyframe sampling, RuntimeExpr eval
packages/runtime/src/color.ts     hex/rgba/hsl -> CSS, deterministic rounding
packages/runtime/src/assets.ts    local image resolution (remote URIs never fetched)
packages/runtime/src/export.ts    PNG frame export
packages/cli/src/index.ts         `veyra validate` + `veyra render`
tests/                            test suite (compiler + renderer)
examples/                         the examples as real .vy files
```

## What M0 actually verifies

Schema validity alone is a weak guarantee — an empty clip `source: {}` is
schema-valid and renders nothing. `npm test` therefore asserts IR **content**:

- every clip carries real source data (text content, colors, assets, shapes);
- keyframe frames are 0-based and valued; vectors survive lowering;
- `time()`-driven animation stays a runtime expression (never constant-folded);
- audio effects are marked `audio: true` with their parameters;
- assets are deduplicated; clip/sequence ids are content-addressed;
- lowering the same source twice produces **byte-identical IR** (determinism).

## Three things M0 found in the spec

De-risking the spec was M0's purpose. Three inconsistencies were found and
resolved additively in `vyir/1`:

1. **`AudioEffect` had no IR representation.** VLS §9.2/§19.5 define
   `AudioEffect.reverb/eq/compressor/fade` as their own stackable type, but the
   schema only knew the video `Effect` union — so valid audio programs failed
   validation. → audio effects are `Effect` nodes with `audio: true`.
2. **Procedural `time()` could not be represented.** §6.6/§14.7 require
   per-frame evaluation, yet the IR had no expression node, forcing a lowerer to
   fold `time()` to 0 and freeze the animation. → additive `RuntimeExpr` and
   `Animation.expression`.
3. **Library/snippet modules had no IR form.** Example 10 and `titles.vy`
   intentionally omit `project`, which the schema requires. → additive
   `project.fragment` flag; such documents are validated but never rendered
   standalone.

## Design principles

1. **Compiler never renders; runtime never parses source.** The IR is the only
   contract between them.
2. **Determinism is a feature.** Same source + same seed → same frames, and same
   source → byte-identical IR.
3. **Diagnostics are the product for AI authors.** Stable codes
   (`UNIT_MISMATCH`, `MISSING_FIELD`, …), spans, and suggested fixes.
4. **Additive IR evolution.** New nodes never break an existing `vyir` major.

## What M1 actually verifies

`npm test` draws frames and inspects **pixels**, because an IR-only test would not
notice that nothing is ever painted:

- every frame corner carries the project background colour (the whole frame is filled);
- text produces glyph pixels, and a fade genuinely starts empty;
- easing curves hit their endpoints exactly and `OutBack` really overshoots;
- `transform.position.y` (component animations) actually moves the clip;
- sequences map absolute frames onto the right child composition and background;
- masks clip: an inset rect leaves the corner untouched, an ellipse keeps top-centre;
- slide/fade/wipe transitions are verified as pure functions (`transitionState`);
- the 3D camera projection centres a sphere on its look-at target;
- two renders of one frame are **byte-identical**, including across processes;
- missing assets draw the documented placeholder instead of an empty frame;
- out-of-range frame numbers clamp instead of throwing;
- local image assets load and honour `fit: contain` (letterbox bars stay background).

## Milestone M1: what renders, and what does not

Rendered by the CPU canvas backend: solid, text (multi-line, alignment), shapes
(rect/circle/ellipse/polygon with fill, gradient, stroke), images (`contain`/`cover`),
null layers, 2D transforms + animation, masks (rect/ellipse, feather, invert),
transitions (cut, fade, dissolve, wipe, slide, zoom), blend modes, and these
effects: noise (deterministic), glow, colour-correct/grade, chromatic aberration.
3D scenes are **projected** (camera, lambert shading, ground plane) but not meshed.

Deliberately not implemented, and stated rather than faked: `Mask.path`/`Mask.image`,
blur/sharpen/distortion/motion-blur, real video decoding (needs ffmpeg), and live
remote assets. See the M1 section of `VEYRA_ROADMAP.md`.

## Next: Milestone M2

Video/audio decode and mux (ffmpeg), a real 3D backend, and a WebGL2/WebGPU
rasteriser behind the same IR so the same project renders in a browser preview.
