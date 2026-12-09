# Veyra Roadmap

A realistic, sequenced plan to turn the Veyra Language Specification (VLS) into a
working product. Priority rule: **a complete, deterministic, end-to-end 2D video
workflow before any advanced feature.** Each phase has explicit entry/exit
criteria tied to the VLS chapters and the deliverables in this repository.

---

## Phase 0 — Foundation & Tooling (pre-MVP)

**Goal:** repo, schema, grammar, and a `veyra validate` CLI that parses and
type-checks the 10 examples.

- ✅ Author `VEYRA_GRAMMAR.ebnf`, `VEYRA_IR_SCHEMA.json`, `VEYRA_LANGUAGE_SPECIFICATION.md`,
  `VEYRA_ARCHITECTURE.md`, `VEYRA_ROADMAP.md`, `VEYRA_EXAMPLES.md`, `VEYRA_GLOSSARY.md`.
- ✅ Lexer + recursive-descent parser → untyped AST. (The production parser is
  Chevrotain-generated from the same grammar; M0 ships the reference parser so the
  grammar itself is exercised.)
- ✅ AST + source-map; span-anchored diagnostics.
- ✅ JSON Schema validator for `vyir/1` (compiled once, `additionalProperties:false`).
- ✅ `veyra validate examples/*.vy` green on all 11 example files (no rendering yet).
- ✅ Test suite `npm test` — 55 assertions covering validation, IR *content*,
  determinism, and the documented diagnostic codes.
- ✅ `npm run typecheck` clean under `strict`.

**Exit:** Compiler front-end parses and type-checks every example; IR emitted
(validated by schema). No pixels rendered.

**Status: MET.** The M0 gate is `npm run check` (typecheck + tests). Three
spec/IR inconsistencies were found and resolved by M0 — exactly what this
milestone is for:

1. **`AudioEffect` had no IR representation.** VLS §9.2/§19.5 declare
   `AudioEffect.reverb/eq/compressor/fade` as a separate stackable type
   (`effects?: AudioEffect[]`), but `vyir/1` only modelled the video `Effect`
   union, so valid audio programs failed schema validation. Resolution: audio
   effects are the same `Effect` node with `audio: true` and their own kind
   names (additive, keeps one ordered effect stack).
2. **Procedural `time()` animation could not be represented.** VLS §6.6/§14.7
   require `time()` to be evaluated per frame by the runtime, but the IR had no
   expression node, so a lowerer had to constant-fold it (freezing animation at
   frame 0). Resolution: additive `RuntimeExpr` definition plus an optional
   `Animation.expression`.
3. **Library/snippet modules had no IR form.** Example 10 (and `titles.vy`)
   intentionally omit the `project` block, yet the IR schema requires `project`.
   Resolution: additive `project.fragment` flag; such documents lower and are
   fully validated, but are marked as needing a host project.

Hardening fixes made while getting M0 green (each one was a silent-corruption
bug, not a cosmetic issue): named call arguments were dropped entirely;
`Vec2/Vec3` values were lost by a wrong field read; clip `source` was always
empty because a type name was compared against the IR clip type; masks, effects
and animations were attached to the wrapper instead of the IR record; keyframe
times were clamped to >= 1 (off-by-one) and evaluated in an empty scope;
`Asset.load*` duplicated assets and `Math.random` clip ids broke determinism.

---

## Phase 1 — MVP: End-to-End 2D Video (VLS v0.1 — *this spec*)

**Scope (Essential only, VLS §7.5):**
- Project/Composition/Timeline/Track/Clip model (§4, §5).
- Layers: Solid, Image, Video, Text, Shape (§7.1).
- Masks (rect/ellipse/path/image) + blend modes (§7.1, §10).
- Keyframe animation: opacity, position, scale, rotation, color; easing (§6).
- Essential effects: blur, glow, sharpen, noise, chromatic aberration, color
  correct/grade, motion blur (§10).
- Audio: tracks, music/SFX/VO, volume automation, fades, basic effects (§9).
- Transitions: cut/fade/dissolve/wipe/slide/zoom (§5.5, §10).
- Export: mp4 (h264), webm (vp9), png/jpeg sequence, wav; progress + cancel (§15).
- Structured diagnostics + `veyra validate` (§16).
- Veyra Studio core: Monaco editor, diagnostics, timeline view, preview, render
  panel (§18).

**Exit criteria:**
1. Each of the 10 examples renders to a correct, deterministic output.
2. Golden-image tests pass within tolerance on the reference composition.
3. A model can fix a `TYPE_MISMATCH`/`UNIT_MISMATCH` diagnostic autonomously
   (round-trip demo).
4. Export works in Chromium (WebGPU+WebCodecs) and degrades gracefully in
   Firefox/Safari (WebGL2+MediaRecorder/sequence).

---

## Phase 2 — Veyra 1.0

**Goal:** professional breadth on top of the MVP.

- **3D via `veyra.geometry`** properly: skeletal-free meshes, PBR material,
  multiple lights, multi-camera (VLS §7.3). Evaluate embedding Three.js behind
  the geometry backend (Architecture §4.2).
- **Custom WGSL effects & materials** in the vetted sandbox (§10.3, §17.2).
- **Transition & effect library** expansion; effect parameter animation UX.
- **Asset pipeline UI**: cache config, checksums, missing-asset placeholders,
  allow-list management (§8, §17.1).
- **Golden-image CI** as a required gate; determinism tolerance policy finalized
  (VLS §20.4, §21 #6).
- **Project inspection API** (`ProjectInspector`) for AI read-back (§16.6).
- **Exception model decision** (resolve VLS §21 #1): likely a constrained
  `try`/`catch` over asset/IO only, not render math.

---

## Phase 3 — Veyra 2.0

- **GPU particles & emitters** (VLS §7.4 advanced).
- **Higher-order functions & generics** (resolve §21 #2).
- **Multi-machine / cloud render** with signed policy (§15.5, §17.4) —
  resolves open question #4.
- **Collaborative editing** (CRDT over IR diffs).
- **Procedural expression DSL** with bounded loops (resolve §21 #3).
- **Audio bus/mixer** UI and advanced effects (multiband, convolution reverb).

---

## Phase 4 — Long-term Capabilities

- **Generative asset APIs**: `Asset.generate(...)` for procedural images/audio,
  sandboxed and deterministic (§16.7).
- **Plugin marketplace** for vetted effects/shaders.
- **Non-browser runtimes**: native/WASM server renderer reusing `core` IR types
  (Architecture §8).
- **Formal verification** of timing/sync properties for safety-critical AV.
- **OCIO-style color configurability** (resolve §21 #5) for cinema pipelines.

---

## Prioritized Implementation Plan (next actions)

| # | Action | Phase | Depends on |
|---|---|---|---|
| 1 | ✅ Stand up `packages/core` IR types + schema loader | 0 | Deliverables |
| 2 | Lexer + Chevrotain parser → AST | 0 | 1 |
| 3 | Semantic + type checker + diagnostics | 0 | 2 |
| 4 | Lowerer → `vyir/1` + schema validation | 0 | 3 |
| 5 | ✅ `veyra validate` CLI green on all examples | 0 | 4 |
| 6 | ✅ CPU 2D backend (canvas) — WebGL2 deferred, see §M1 result | 1 | 5 |
| 7 | ✅ Render graph: layers, masks, blend, composite | 1 | 6 |
| 8 | ✅ Animation + easing interpreter | 1 | 7 |
| 9 | ✅ Essential effects + transitions | 1 | 7 |
| 10 | Web Audio mix + export (WebCodecs/MediaRecorder) | 1 | 7 |
| 11 | Veyra Studio (Monaco + panels + preview) | 1 | 6–10 |
| 12 | Golden-image CI + determinism gate | 1 | 10 |
| 13 | WebGPU backend (primary) + WGSL shaders | 1→2 | 7 |
| 14 | 3D scene backend (geometry/material/light/camera) | 2 | 13 |

---

## Recommended First Implementation Milestone

**Milestone M0 (end of Phase 0): a green `veyra validate`.**
Implement packages `core` → `compiler` (lexer → parser → semantic → type check →
lower → emit) and the CLI, then validate all 10 examples in `VEYRA_EXAMPLES.md`.
This delivers the entire language *definition* as executable tooling **without
rendering a single frame**, de-risking the spec's internal consistency (the
MVP's biggest unknown) before any GPU work begins. It is the highest-leverage
first step and directly exercises every VLS chapter 2–13.

Only after M0 is green do we start the runtime (Milestone M1: "hello layer" — a
solid color + text rendering one frame).

---

## Milestone M1 result — the runtime actually draws (DONE)

**Status: MET.** `veyra render` turns a `.vy` file into PNG frames; the runtime
draws real pixels, not placeholders.

What landed:

| Area | Implementation | File |
|---|---|---|
| Backend | CPU raster via `@napi-rs/canvas` (Skia). Deterministic, no GPU, no display | `packages/runtime/src/export.ts` |
| Frame clock | Composition timeline, sequence concatenation, absolute→local frame mapping | `compositor.ts` |
| Layers | Solid, Text (multi-line, alignment), Shape (rect/circle/ellipse/polygon + fill/stroke/gradient), Image (contain/cover), Scene3D (software projection), Null | `layers.ts` |
| Animation | Easing table (linear, quad/cubic, back, sine, elastic, bounce, steps), keyframe sampling, per-keyframe easing, procedural `RuntimeExpr` (`sin`, `cos`, `clamp`, …) | `animation.ts` |
| Colour | hex / rgb(a) / hsl(a) → RGBA, CSS with 3-decimal alpha for byte-stability | `color.ts` |
| Masks | rect / ellipse with centre geometry, feather (rounded rect), invert (even-odd) | `compositor.ts` |
| Transitions | cut, fade, dissolve, wipe, slide, zoom — all as a pure `transitionState()` | `compositor.ts` |
| Effects | noise (deterministic LCG), glow, colour-correct/grade, chromatic aberration | `layers.ts` |
| CLI | `veyra render <file> --frame N --out DIR`, or a whole range with `--step` | `packages/cli` |

**Why CPU and not WebGL2?** The roadmap assumed a browser backend. For a
headless, testable, byte-deterministic milestone a CPU rasteriser is strictly
better: no display, no driver variance, and `png(md5)` can be asserted in CI.
The IR is backend-neutral, so a WebGL2/WebGPU backend can replace `layers.ts`
without touching the compiler.

Known gaps, stated rather than hidden:

- 3D is an **approximation**: geometry ids (`geometry://sphere`) carry no radius in
  `vyir/1`, so the renderer uses unit-ish dimensions and projects bounding shapes.
  Real meshes need IR + a depth-buffered backend.
- `Mask.path` / `Mask.image` are parsed and lowered but not rendered (no path/
  luminance pass in canvas 2D).
- Blur, sharpen, distortion, motion blur and custom effects are intentionally
  no-ops: canvas 2D cannot express them, and faking blur would be worse than
  admitting the gap.
- Video clips draw their poster/first frame through the image path; decoding real
  video needs ffmpeg (M2).
- Image assets are not resolved from disk yet — a missing asset draws the
  documented red placeholder, which is why the examples render with placeholders.
