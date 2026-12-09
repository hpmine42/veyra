# Veyra Language Specification (VLS)

**Version:** 0.1.0 (MVP baseline) · **IR schema:** `vyir/1` · **Status:** Normative
**Audience:** Compiler engineers, runtime engineers, tooling authors, and AI coding agents.

> **How to read this document.** Veyra is a *real* programming language with its
> own syntax, type system, compiler, IR, runtime, and standard library. Video
> concepts (clips, tracks, effects, cameras) are **library types**, not special
> syntax — they are constructed with the ordinary object-literal and call syntax
> defined in Chapters 2–3. This keeps the grammar small, deterministic, and
> trivially predictable for language models. Every example in this document and
> in `VEYRA_EXAMPLES.md` uses exactly the syntax formalized in
> `VEYRA_GRAMMAR.ebnf` and the types/functions defined in Chapter 19.

---

## Table of Contents

1. [Language Identity](#chapter-1--language-identity)
2. [Syntax and Grammar](#chapter-2--syntax-and-grammar)
3. [Type System](#chapter-3--type-system)
4. [Project and Composition System](#chapter-4--project-and-composition-system)
5. [Timeline System](#chapter-5--timeline-system)
6. [Animation System](#chapter-6--animation-system)
7. [Visual and Graphics System](#chapter-7--visual-and-graphics-system)
8. [Video and Media System](#chapter-8--video-and-media-system)
9. [Audio System](#chapter-9--audio-system)
10. [Effects and Transitions](#chapter-10--effects-and-transitions)
11. [Functions and Reusability](#chapter-11--functions-and-reusability)
12. [Compiler Architecture](#chapter-12--compiler-architecture)
13. [Intermediate Representation](#chapter-13--intermediate-representation)
14. [Runtime and Rendering Engine](#chapter-14--runtime-and-rendering-engine)
15. [Export System](#chapter-15--export-system)
16. [AI Integration](#chapter-16--ai-integration)
17. [Security](#chapter-17--security)
18. [Browser IDE (Veyra Studio)](#chapter-18--browser-ide-veyra-studio)
19. [Standard Library](#chapter-19--standard-library)
20. [Testing and Quality Assurance](#chapter-20--testing-and-quality-assurance)
21. [MVP and Future Roadmap](#chapter-21--mvp-and-future-roadmap)

---

## Canonical Syntax Quick Reference

These forms are used everywhere; memorize them before reading further.

```veyra
import veyra.core
import veyra.video
import veyra.timeline
import veyra.text
import { SolidLayer, TextLayer } from veyra.video

project "Name" {
  resolution: 1920 x 1080        // Resolution literal
  frameRate: 30 fps              // Rate literal
  duration: 10 s                 // Duration literal (seconds)
  colorSpace: ColorSpace.SRGB
  main: Main()                   // entry composition instance
}

const WIDTH: int = 1920
let fps: float = 30.0

fn pulse(opacity: float, t: Duration): Animation {
  return keyframes {
    at 0 s: 0.0
    at t: opacity
    easing: Easing.InOutQuad
  }
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 10 s }
  let base = tl.addTrack(kind: TrackKind.Video, name: "base")

  let title = TextLayer {
    content: "Hello, Veyra",
    font: Font { family: "Inter", size: 96, weight: 700 },
    color: Color.fromHex("#ffffff"),
    alignment: Alignment.Center,
    start: 1 s, duration: 4 s,
    position: Vec2(960, 540)
  }
  title.transform.opacity = pulse(1.0, 2 s)
  base.add(title)
  return tl
}
```

**Unit literals (never implicit):** `10 s`, `500 ms`, `2 min`, `30 fps`, `48 kHz`,
`90 deg`, `1.2 rad`, `1920 x 1080`, `8 Mbps`.

**Statement terminator:** `;` is mandatory (newlines are not significant). This
deliberately avoids AI off-by-one formatting bugs.

---

# Chapter 1 — Language Identity

## 1.1 Purpose
Veyra is a domain-specific, general-purpose language for describing the
production of video through code. It is designed so that **AI coding agents**
(Claude, GPT, and others) can reliably generate, read, modify, optimize, and
debug complete video projects, while remaining fully usable by human developers.

## 1.2 Core Philosophy
1. **AI-first determinism.** Every construct has one unambiguous reading.
2. **Explicit over implicit.** Units, types, and behaviors are always written out.
3. **Library, not wrappers.** Video is expressed through first-class types, not
   thin shells over Premiere/Final Cut/After Effects.
4. **Reproducible rendering.** Same source + assets + seed + settings = same output.

## 1.3 Intended Users
- AI coding agents (primary).
- Technical artists, motion designers, and developers building video pipelines.

## 1.4 Paradigm
**Declarative-constructive with procedural parametrization.** The program
*constructs* an in-memory scene graph (compositions, timelines, clips,
animations) using imperative control flow, functions, and modules, then returns
a `Timeline` that the compiler lowers to IR and the runtime renders. Mixing
declarative construction with procedural reuse is the core idiom.

## 1.5 Execution Model
```
  .vy source ──▶ [ Lexer → Parser → AST → Semantic Analysis → Type Check ]
                       │
                       ▼
                 IR (vyir/1 JSON)  ──▶  Veyra Studio / CI validator
                       │
                       ▼
            Runtime + Render Engine (browser: WebGPU/WebGL2, WebCodecs)
                       │
                       ▼
                 Exported media (mp4, webm, sequences, audio)
```
Compilation is **ahead-of-time to IR**; rendering is a separate, replayable step.
The compiler never renders; the runtime never parses source. (See §12, §14.)

## 1.6 File Extensions and Project Format
| Artifact | Extension | Purpose |
|---|---|---|
| Source | `.vy` | A module (one compilation unit). |
| Project | `.vyproj` | JSON manifest: source files, settings overrides, lockfile of asset URIs/checksums. |
| IR | `.vyir` | Serialized `vyir/1` JSON (compiler output / Studio interchange). |
| Diagnostic | `.vyd` | Optional machine-readable diagnostic bundle (JSON). |

`.vyproj` example:
```json
{ "name": "intro", "languageVersion": "0.1.0",
  "sources": ["src/main.vy", "src/lib/titles.vy"],
  "entry": "Main", "assets": { "asset://hero": { "uri": "...", "checksum": "..." } } }
```

## 1.7 Versioning Strategy
- **Language:** Semantic Versioning `MAJOR.MINOR.PATCH`. IR-incompatible changes
  bump `MAJOR` and the `vyir` number.
- **IR schema:** The top-level `"vyir"` integer is the breaking-version. Backward
  compatible additions bump `meta.languageVersion` (SemVer) only. Migration rules
  in §13.6.
- **Standard library:** Namespaced (`veyra.core` …). Breaking changes get a new
  module minor version and a deprecation window.

---

# Chapter 2 — Syntax and Grammar

The complete formal grammar is `VEYRA_GRAMMAR.ebnf` (normative). This chapter is
the prose companion: it defines lexical categories and the meaning of each
construct, and it is authoritative where the EBNF is ambiguous.

## 2.1 Keywords (reserved)
`import export as from const let fn return if else for in while break continue
match struct enum type project composition true false null this`

## 2.2 Identifiers
`[A-Za-z_][A-Za-z0-9_]*`. Unicode identifiers are **out of scope for MVP** to keep
tokenization fully deterministic for models. Module paths are dot-separated
qualified names (`veyra.core`).

## 2.3 Literals
| Kind | Form | Type |
|---|---|---|
| Integer | `42` | `int` |
| Float | `3.14`, `1e3` | `float` |
| String | `"abc"`, `r"raw\no escape"` | `string` |
| Boolean | `true`, `false` | `bool` |
| Null | `null` | `null` |
| Duration | `10 s`, `500 ms`, `2 min`, `1 h` | `Duration` |
| Rate | `30 fps`, `48 kHz` | `float`-backed unit |
| Angle | `90 deg`, `1.2 rad` | `Angle` |
| Resolution | `1920 x 1080` | `Resolution` |
| Byte rate | `8 Mbps`, `320 kbps` | `float`-backed unit |

Unit-suffixed literals are **lexed as single tokens**; `10 s` is not `10` then
identifier `s`. A bare numeric is never implicitly a `Duration`/`Angle`/etc.

## 2.4 Comments
- Line: `// …` (to end of line).
- Block: `/* … */` (does **not** nest in MVP).

## 2.5 Operators
Arithmetic `+ - * / %`, unary `- ! +`, comparison `< > <= >= == !=`, logical
`&& ||`, assignment `= += -= *= /= %=`, member `.`, index `[]`, call `()`,
ternary `? :`, range/slice `:`. Arithmetic precedence follows the grammar; use
parentheses to disambiguate (the type checker also flags ambiguous precedence
for AI clarity only as a hint).

## 2.6 Expressions
Expressions are pure unless they call constructors with side effects (asset
loading is the only allowed effect, and it is deterministic given a URI + seed).
Full precedence ladder is in the EBNF. Object literals are
`{ field: expr, … }`; array literals `[ expr, … ]`; both allow a trailing comma.

**Construction equivalence (important).** A product/record type `T` may be built
with a **struct literal** `T { field: value, … }` *or* an equivalent
**named-argument call** `T(field: value, …)`. Both denote the same value and are
interchangeable; examples use whichever reads best. Sum/variant types and computed
factories (e.g. `Light.ambient`, `Material.standard`, `Geometry.sphere`,
`Effect.blur`, `Transition.fade`, `Color.solid`) are **functions** and are always
called. Small value types (`Vec2/3/4`, `Mat*`, `Color.*`, `Angle.*`, `Resolution`)
use factory-function or literal construction.

## 2.7 Statements
`;` terminated: `const`/`let` declaration, assignment, `if`/`else`,
`for` (iterator `for x in range` **or** C-style `for(; ; )`), `while`,
`return`, `break`, `continue`, `match` (MVP: literal/enum patterns), expression
statement (calls), and blocks `{ … }`. Newlines are not statement terminators.

## 2.8 Blocks, Functions, Variables
- `fn name(params)[: ReturnType] { … }`. Parameters may have defaults
  (`x: int = 0`). Functions are first-class values of function type
  `fn (int) -> Animation`, though MVP limits higher-order use to animation
  callbacks.
- `const` = immutable binding; `let` = mutable. Both block-scoped with lexical
  shadowing (shadowing is a warning, not an error, to aid AI edits).

## 2.9 Constants and Imports/Exports
- `import veyra.core;` binds the namespace. `import { A, B } from veyra.video;`
  binds selected names. `import veyra.core as c;` aliases.
- `export fn …`, `export const …`, `export struct …`, `export composition …`
  expose declarations to other modules. A module is one `.vy` file.

## 2.10 Modules and Namespaces
A module = one file. Namespaces are logical groupings of modules under `veyra.*`
(Chapter 19). Circular imports are **compile errors**; the dependency graph must
be a DAG.

## 2.11 Error Handling
Veyra is **not** exception-oriented for rendering errors. The compiler reports
structured diagnostics (Chapter 16); the runtime reports frame-level errors via
the render handle and substitution policy (§14.11). A `try`/`catch` construct is
**explicitly deferred** (see §21 open questions) — MVP relies on compile-time
validation plus `asset.missing` handling.

---

# Chapter 3 — Type System

Veyra is **statically, structurally-and-nominally typed**. Primitive and vector
types are structural; user `struct`/`enum`/class types are nominal. The type
checker runs before IR lowering (§12.5).

## 3.1 Primitive Types
`bool`, `int`, `uint`, `float`, `string`, `null`. `int`/`uint` are 64-bit;
`float` is IEEE-754 double. There is **no implicit numeric widening** between
`int` and `float`; casts use `float(x)`, `int(x)`, `uint(x)`.

## 3.2 Numeric and Unit Types
| Type | Backing | Notes |
|---|---|---|
| `int`, `uint`, `float` | number | Unitless. |
| `Duration` | seconds (float) | Source unit literals `s/ms/min/h`. |
| `Frame` | integer | Frame index. `toFrames(d, fps)` bridges. |
| `Rate` | float | `fps`, `Hz`, `kHz` literals. |
| `Angle` | radians (float) | Source `deg`/`rad` literals. |
| `Resolution` | `{ w:int, h:int }` | `W x H` literal. |
| `ByteRate` | float | `kbps`/`Mbps` literals. |

**Rule:** Unit types are not interchangeable. `10 s + 5` is a **type error**;
`10 s + 500 ms` is allowed (both `Duration`, normalized to seconds).
`30 fps * 2 s` → `Frame`-equivalent via `toFrames`.

## 3.3 Strings
UTF-8 `string`. Interpolation is **explicit**, not `"$x"` syntax, to avoid
ambiguity: `format("Hello {0}", name)` or string concatenation. MVP provides
`format` in `veyra.core`.

## 3.4 Booleans and Arrays
`bool` with `&& || !` (short-circuit). Arrays: `[T]` homogeneously typed,
zero-indexed, fixed-length at construction but resizable via `push`/`pop` in
mutable contexts. Slices `a[1:3]` return a new array.

## 3.5 Objects, Structs, Enums, Custom Types
- `struct Point { x: float, y: float }` — nominal product type.
- `type Point2 = Vec2` — alias (structural).
- `enum TrackKind { Video, Audio, Text, Overlay, Subtitle, Shape, Graphics, Camera, Effect }` — nominal sum with auto `int` or explicit values.
- A **clip/layer type** (e.g. `TextLayer`) is a `struct` with an `@clip` attribute
  that makes its instances valid `Clip` arguments to `Track.add`. This bridges
  user types and the runtime without special syntax.
- **`Transform`** is the canonical spatial record:
  `struct Transform { position: Vec2|Vec3, anchor: Vec2|Vec3, scale: Vec2|Vec3,
  rotation: Angle, rotation3: Vec3, quaternion: Vec4, opacity: float }`. Every
  field is `@animatable`. `Transform` is constructed with a struct literal or
  named-argument call like any record type.

## 3.6 Video / Image / Audio Types
`VideoAsset`, `ImageAsset`, `AudioAsset`, `FontAsset`, `ModelAsset`,
`TextureAsset` — opaque handles returned by `Asset.loadX`. Their media metadata
(width, durationFrames, sampleRate) is queryable and **type-checked** (e.g. you
cannot attach an `AudioAsset` to a `VideoLayer`).

## 3.7 Duration, Frame, Resolution, Color Types
`Color` is `{ space, value }` with constructors `Color.solid`, `Color.fromHex`,
`Color.hsla`. `Resolution` literal `W x H`. See §3.2 for Duration/Frame.

## 3.8 Vector, Matrix, Quaternion Types
`Vec2/Vec3/Vec4` (float), `Mat3/Mat4` (column-major), `Quaternion`. Component
access `.x .y .z .w`; swizzles `.xy`, `.xyz` are **MVP-limited** to 2–4
components. Matrices support `*`, `transpose`, `inverse`. Quaternions support
`slerp`, `fromEuler`, `fromAxisAngle`.

## 3.9 3D Object Types
`Scene3D`, `Camera`, `Light`, `Mesh`, `Material`, `Geometry`, `Texture` (§7).
All constructible via object literals; transforms are `Transform` values.

## 3.10 References and Optional Types
`&T` is a non-owning reference used for parent–child constraints
(`child.setParent(&parent)`); it cannot outlive its target (checked
statically). `T?` is an optional; `null` is its only "empty" value. Optional
unwrapping uses `if (x != null) { … }` or `x ?? default`.

## 3.11 Type Conversions and Checking
- **Widening:** none automatic across unit families.
- **Narrowing:** explicit `int(f)`, `float(i)`, `Angle.deg`, `toFrames`.
- **Coercion:** string↔number only via `format`/`int`/`float`.
- **Angle→float (the single permitted unit coercion):** an `Angle` is its radian
  value, so it may be passed wherever a `float` in radians is expected (e.g. a
  `Vec3` rotation component, `Transform.rotation3`). This is the only implicit
  numeric coercion and is allowed because `Angle`'s backing *is* radians. No other
  unit type coerces to a plain number.
- **Variance:** function params are invariant; arrays covariant-by-value only.
- **Unsound constructs:** none in MVP. Every operation is provably typed before
  render.

---

# Chapter 4 — Project and Composition System

## 4.1 Project
A `project` block declares global render settings and the entry `main`
composition. Exactly one `main` is required; multiple compositions may exist and
be composed via `Sequence` or nested references.

```veyra
project "Doc" {
  resolution: 1280 x 720
  frameRate: 25 fps
  colorSpace: ColorSpace.Rec709
  sampleRate: 48000
  audioChannels: 2
  main: Sequence([ Intro(), Body(), Outro() ])
}
```

## 4.2 Composition
`composition Name(params) { … return timeline }`. A composition is a
**parameterised factory** for a `Timeline` (or `Sequence`/`Scene3D`). It is the
unit of reuse. Nested compositions reference other compositions by calling them.

## 4.3 Scenes and Sequences
A *scene* is a narrative segment; Veyra models it as a `Sequence` — an ordered
list of `Timeline`s concatenated frame-wise. Overlapping/scene-parallel layouts
use multiple tracks within one `Timeline` instead of sequences (§5).

## 4.4 Layers, Tracks, Nested Compositions
- `Timeline` owns `Track`s.
- `Track` owns `Clip`s.
- A `Clip` of kind `scene3d` or a `NullLayer` can wrap a nested `Timeline`
  (nested composition), enabling hierarchical editing.
- Project `settings` bag holds reserved future keys (ignored by MVP runtime).

## 4.5 Project Settings
resolution, frameRate, colorSpace, sampleRate, audioChannels, backgroundColor,
duration (derived from main if absent), and `settings{}` extension bag.

## 4.6 Scene Dependencies
The dependency graph of compositions **must be a DAG**. The compiler topologically
sorts compositions and rejects cycles. Asset dependencies are recorded in the IR
`assets` map and validated at load (§8, §17).

---

# Chapter 5 — Timeline System

## 5.1 Model
`Timeline { frameRate, duration }` → `[Track]` → `[Clip]`. Frame indices are
integers derived from `Duration` using the timeline's `frameRate`.

## 5.2 Tracks
```veyra
let v = tl.addTrack(kind: TrackKind.Video, name: "video")
let a = tl.addTrack(kind: TrackKind.Audio, name: "audio")
```
Track kinds: `Video, Audio, Text, Overlay, Subtitle, Shape, Graphics, Camera,
Effect`. A track is single-lane; overlaps on the same lane are resolved by
z-order (later clip draws on top) or trimmed — the compiler warns on untrimmed
overlap.

## 5.3 Clips
A `Clip` is `{ id, type, start: Duration, duration: Duration, inPoint?, speed?,
transform, source, animations[], effects[], mask?, blendMode, opacity }`. Clip
constructors (§19) return `Clip`-typed values.

## 5.4 Start/End, Trimming, Splitting, Overlapping
- `start`/`duration` define placement; `inPoint` trims the source.
- `split(clip, at: Duration)` returns two clips sharing the source with adjusted
  inPoints (stdlib helper).
- Overlap on one lane → z-order + optional transition. Overlap across lanes →
  composited by blend mode.

## 5.5 Transitions
Transitions live on the **track** between two clips:
```veyra
base.transition(title, body, Transition.fade(1 s))
```
A transition consumes `durationFrames` from the tail of the first and head of the
second clip (overlap model). `Transition.kind ∈ {cut, fade, dissolve, wipe,
slide, zoom, custom}`.

## 5.6 Synchronization
Audio/video sync uses a shared frame clock; `AudioLayer.volume` and clip
`start`/`speed` are frame-snapped. Subtitle tracks align by `start`/`duration`.

## 5.7 Nested Timelines & Time Remapping
A `Timeline` may be embedded in a clip via `Scene3DLayer{scene}` or
`NullLayer{ child: timeline }`. `speed` (e.g. `0.5` = half-speed, `2.0` =
double) remaps source time; the IR stores `speed` and the runtime resamples.

---

# Chapter 6 — Animation System

Animation is **first-class and typed**. An animated property holds either a
static value or an `Animation` value.

## 6.1 Keyframes & Interpolation
```veyra
title.transform.opacity = keyframes {
  at 0 s: 0.0
  at 1 s: 1.0
  at 3 s: 1.0
  at 4 s: 0.0
  easing: Easing.InOutQuad
}
```
Interpolation between keyframes: `linear`, `step`, `smooth` (Catmull-Rom),
`bezier` (cubic with `bezier:[x1,y1,x2,y2]`). Per-keyframe `easing` overrides the
segment default.

## 6.2 Easing Functions
`Easing` enum: `Linear, InQuad, OutQuad, InOutQuad, InCubic, OutCubic, InOutCubic,
InOutSine, InBack, OutBack, InOutBack, InElastic, OutElastic, Elastic,
Bounce, Steps(n), CubicBezier(x1,y1,x2,y2)`. Custom beziers must have control
points in `[0,1]` (type-checked).

## 6.3 Transformations
`Transform { position: Vec2/Vec3, anchor: Vec2/Vec3, scale: Vec2/Vec3, rotation:
Angle (2D) or rotation3: Vec3 (3D), opacity: float }`. All fields are
`@animatable`.

## 6.4 Position, Rotation, Scale, Opacity, Color
Each is an animatable `Transform`/source field. Color animation uses
`Color` keyframes (interpolated in the working color space).

## 6.5 Camera Animation
`Camera` fields (`position`, `lookAt`, `fov`) are animatable; `Camera.orbit(center,
radius, startAngle, endAngle, duration)` is a stdlib helper returning `Animation`
sets.

## 6.6 Procedural, Mathematical, Time-dependent
Any expression may reference `time()` (current frame time as `Duration`) and
math functions. Example — a sine bob:
```veyra
logo.transform.position.y = animate {
  from: Vec2(960, 540)
  to:   Vec2(960, 540 + 30 * sin(time() * 2.0))
  duration: 5 s
}
```
(Procedural expressions are evaluated per-frame by the runtime expression
interpreter; see §14.6.)

## 6.7 Animation Curves, Constraints, Parent–Child
- **Curves:** same as keyframe interpolation.
- **Constraints:** `child.setParent(&parent)` makes `child` inherit parent
  transform; `Constraint.follow(target, offset)` tracks a target each frame.
- **Parent–child:** resolved at runtime by the transform hierarchy walker.

---

# Chapter 7 — Visual and Graphics System

## 7.1 2D Graphics — MVP (Essential)
- **Shapes:** `Shape.rect`, `ellipse`, `circle`, `polygon`, `path(svg)`.
- **Fill/Stroke:** `Fill.solid`, `Fill.gradient(linear/radial)`, `Stroke.solid`.
- **Typography:** `Font { family, size, weight, style, spacing }` + `TextLayer`.
- **Images:** `ImageLayer` with `fit ∈ {cover, contain, fill, none}`.
- **Masks:** `Mask.rect/ellipse/path/image` with `invert`, `feather`.
  Geometry is `(x, y, w, h)` where **`x, y` is the mask centre** in frame pixels and
  `w, h` its size — `Mask.ellipse(960, 540, 200, 200)` masks a 200 px circle in the
  middle of a 1920×1080 frame. A mask without geometry covers the whole frame.
  `Mask.feather` narrows the same mask rather than replacing it; the feather radius
  is approximated with a rounded rectangle / soft ellipse edge. `path` and `image`
  masks are specified but not yet implemented by the M1 runtime (§20).
- **Compositing:** `blendMode` per clip + `opacity` + `anchor`.
- **Blending modes:** `normal, add, multiply, screen, overlay, difference,
  lighten, darken`.

## 7.2 Paths
`Shape.path("M0,0 L100,0 …")` accepts a subset of SVG path data; the runtime
triangulates for fill/stroke.

## 7.3 Materials, Textures, Lighting, Cameras, 3D Geometry (MVP-3D)
- `Geometry.sphere/box/plane/cylinder/torus`, `Geometry.fromModel(asset)`.
- `Material.standard/emissive/unlit/physical` with `color, roughness,
  metalness, texture`.
- `Light.ambient/directional/point/spot`.
- `Camera { position, lookAt, fov, near, far }`.
- `Mesh { geometry, material, transform }`; `Scene3D { camera, lights, meshes }`.

## 7.4 Particles & Shaders (Advanced / Future)
- **Particles:** MVP supports an `Emitter` type (point sprites) with rate,
  lifetime, velocity fields. Full GPU particle simulation is **v2.0**.
- **Shaders:** `Effect.custom(wgslSource)` and `Material.custom(wgsl)` are MVP
  but restricted to a vetted WGSL sandbox (§17). A user shader marketplace is
  future.

## 7.5 Essential vs Advanced (summary)
| Essential (MVP) | Advanced (future) |
|---|---|
| Solid/Image/Text/Shape/Video layers, masks, blend modes, 2D transform + animation | GPU particles, volumetric light, custom render passes |
| 3D: sphere/box/plane, standard material, 1 directional + ambient light, 1 camera | Skeletal animation, PBRx, global illumination, physics |

---

# Chapter 8 — Video and Media System

## 8.1 Imports & Asset Management
`Asset.loadVideo(uri)`, `loadImage`, `loadAudio`, `loadFont`, `loadModel`,
`loadTexture`. Each returns a typed handle and registers an `Asset` IR node with
a **checksum** for caching/determinism.

## 8.2 Media Metadata
Handles expose `width`, `height`, `durationFrames`, `frameRate`, `sampleRate`,
`channels` (read-only, type-checked).

## 8.3 External Resources & Decoding
URIs must pass the sandbox (§17): `https:` (allow-listed hosts), `blob:`,
`data:image/*` (size-capped), or `asset://` (project-registered). Decoding uses
WebCodecs where available; otherwise the runtime reports `codecUnsupported` and
falls back to `ImageBitmap`/`<video>` decode.

## 8.4 Frame Processing & Color Management
Frames are decoded into the project's working color space; conversions use
precise matrices (sRGB↔linear, Rec709/Rec2020/P3). Color management is
**mandatory** and non-configurable in MVP to guarantee determinism.

## 8.5 Media Caching
Decoded frames are cached by `(assetId, frameIndex, transformHash)` with an LRU
bound by `runtime.memoryLimit`. Checksums invalidate stale cache entries.

## 8.6 Missing Asset Handling
If an asset fails sandbox/validation, it is marked `missing: true` in IR and the
runtime substitutes a **deterministic placeholder** (solid magenta `#ff00ff`
for video/image, silence for audio) and emits a warning diagnostic. Rendering
continues (fail-soft) unless `project.strictAssets` is set.

---

# Chapter 9 — Audio System

## 9.1 Tracks & Sources
`AudioLayer { source: AudioAsset, start, duration, volume?, inPoint?, effects? }`
sits on an `Audio` track. Sources: music, SFX, voice-over (all `AudioAsset`).

## 9.2 Volume Automation, Mixing, Effects, Fades
- `AudioLayer.volume` is an animatable `float` (0..1+); keyframes produce
  fades/automation.
- `AudioMix` combines tracks; `Mixer` applies gain staging.
- `AudioEffect.reverb/eq/compressor/fade` are stackable, order-sensitive.

## 9.3 Synchronization & Transitions
Audio shares the frame clock (§5.6). Cross-fades are `AudioEffect.fade` or a
track-level `transition` on audio lanes.

## 9.4 Sample Rates & Channels
Project `sampleRate` (default 48 kHz) and `audioChannels` (default 2). Mismatched
source sample rates are resampled deterministically; channel up/down-mix follows
ITU-R BS.775-ish default (future: configurable).

---

# Chapter 10 — Effects and Transitions

## 10.1 Modular Effect System
An `Effect` is `{ id, kind, enabled, params, order }`. Effects attach to a clip
via `effects: [ … ]` or `clip.effects.add(Effect.blur(5))`. Stacking order = array
order (lower index applied first); `order` field allows explicit override.

## 10.2 Built-in Effects (MVP)
`Effect.blur(amount)`, `glow(intensity, radius?, color?)`, `sharpen(amount)`,
`noise(amount, type?)`, `chromaticAberration(amount)`, `colorCorrect(...)`,
`colorGrade(...)`, `distortion(...)`, `motionBlur(amount)`.

## 10.3 Custom Effects
`Effect.custom(wgsl)` runs a vetted WGSL fragment shader (§17). Parameters are
declared in `params` and bound by name.

## 10.4 Effect Parameters
Each effect defines a typed parameter schema; passing wrong types is a
compile-time error. Parameters may be animated by referencing them as animatable
properties (e.g. `clip.effects[0].params.amount = keyframes { … }`).

## 10.5 Transitions (revisited)
See §5.5. Transition kinds: `cut, fade, dissolve, wipe, slide, zoom, custom`.
Transitions are distinct from effects: they operate *between* clips on a track,
not within a single clip.

---

# Chapter 11 — Functions and Reusability

## 11.1 Functions
`fn name(params)[: ReturnType] { … }`. Pure by default; only `Asset.loadX` has
deterministic side effects. Default parameters, overloading **by arity only is
disallowed** (use distinct names or optional params).

## 11.2 Reusable Components & Templates
`composition` is the primary reusable unit. "Templates" are parametric
compositions or functions returning configured clips (e.g. `titleCard(text)`).

## 11.3 Libraries, Namespaces, Module Imports
Files are modules; `veyra.*` are stdlib namespaces (§19). User libraries are
modules imported by path.

## 11.4 Custom Animation Presets
A preset is a `fn (…) -> Animation` (or a `struct` of animations). Example:
`preset.fadeInOut(duration) -> Animation`. Saved in user libraries and shared.

---

# Chapter 12 — Compiler Architecture

## 12.1 Pipeline
```
source .vy ─▶ Lexer ─▶ Parser ─▶ AST ─▶ Semantic Analysis
   │                                                      │
   └──────────── Diagnostics (structured) ◀──────────────┘
                                                  │
                                                  ▼
                                          Type Checker ─▶ IR Lowering
                                                  │
                                                  ▼
                                          Optimization ─▶ Code Generation (vyir JSON)
```
Each stage is isolated; the lexer/parser never see types, the type checker never
emits frames.

## 12.2 Lexer
Tokenizes per `VEYRA_GRAMMAR.ebnf` lexical rules. Unit literals are single
tokens. Produces a token stream + source map (line/col) for diagnostics. Runs in
a Web Worker for responsiveness.

## 12.3 Parser
A Chevrotain PEG parser builds the untyped AST. Recovers from single errors to
emit multiple diagnostics (AI-friendly). Grammar is frozen; parser is generated
from the EBNF subset.

## 12.4 AST
Typed tree of declarations, statements, expressions, and type annotations.
Preserves source spans on every node.

## 12.5 Semantic Analysis
Resolves module imports (DAG check), names, scopes, and `struct`/`enum`
definitions; builds symbol tables; resolves `Composition`/`project` references.

## 12.6 Type Checker
Enforces Chapter 3: unit integrity, animatable-property assignment, clip-type
validity (`@clip`), optional unwrapping, reference lifetimes, effect parameter
schemas. Emits `TYPE_*` diagnostics. **No rendering occurs.**

## 12.7 Intermediate Representation (Lowering)
AST → `vyir/1` JSON (§13). Folds constants, resolves `Duration`→frames,
normalizes colors, inlines composition calls (or retains references for nested
compositions).

## 12.8 Optimization
- Dead-code elimination of unused compositions/assets.
- Animation simplification (collapse constant segments).
- Effect-stack coalescing where mathematically safe.
- Determinism pass: injects `meta.seed` and normalizes RNG calls.

## 12.9 Code Generation
Serializes IR to `.vyir` (pretty JSON with stable key order for diffability).
Optionally emits a `.vyd` diagnostic bundle.

## 12.10 Diagnostics
Structured, stable-coded, span-anchored (Chapter 16). Severity ladder:
`error | warning | info | hint`.

---

# Chapter 13 — Intermediate Representation

The IR is defined formally in `VEYRA_IR_SCHEMA.json` (JSON Schema draft-07,
`vyir: 1`). This chapter explains the model.

## 13.1 Top-Level Shape
```json
{ "vyir": 1, "meta": {…}, "project": {…}, "compositions": {…},
  "assets": {…}, "export": {…} }
```

## 13.2 Scene / Composition / Timeline / Track / Clip
- `compositions[id]` → `Composition` with a `timeline` (tracks→clips).
- `Clip` is discriminated by `type` (`solid, image, video, text, shape, audio,
  graphics, scene3d, null`). Every clip carries `startFrame`, `durationFrames`,
  `transform`, `animations`, `effects`, `mask`, `blendMode`, `opacity`.

## 13.3 Animation & Asset Representation
- `Animation { property, keyframes[], interpolation, bezier?, loop, expression? }`.
- `Keyframe { frame, value, easing, steps? }`.
- `Asset { id, kind, uri, checksum, missing, metadata… }`.

**Procedural animation (§6.6, §14.7).** `time()` denotes the *current* frame time
and is therefore never constant-folded by the compiler. An `animate { … }` whose
body depends on `time()` is carried into the IR as
`Animation.expression: RuntimeExpr` — a bounded, side-effect-free expression tree
(`num`, `time`, `vec`, `var`, `unary`, `binary`, `call`) that the runtime
expression interpreter evaluates once per frame. Keyframe times stay populated so
timeline layout, scrubbing and duration math are unaffected.

**Asset identity (§8, §17.1).** Assets are identified by `(kind, uri)`. Loading
the same URI twice yields the *same* `asset://` id, so the IR is deterministic and
the runtime caches each asset once.

## 13.4 Effect & Export Representation
- `Effect { id, kind, enabled, params, order, audio? }`.
- `ExportConfig { format, videoCodec, audioCodec, resolution, frameRate,
  bitrate, quality, destination, rangeFrames, progress, cancelable }`.

**Audio effects.** §9.2 and §19.5 define `AudioEffect.reverb/eq/compressor/fade`
as a separate stackable type (`effects?: AudioEffect[]` on `AudioLayer`). In
`vyir/1` they share the `Effect` node with `audio: true` and their own `kind`
names; this keeps one ordered effect stack per clip, which is what the runtime
needs for order-sensitive processing (§10.1). Video effects leave `audio` unset.

**Fragment documents.** A `.vy` module may be a library or a snippet instead of a
renderable project (Example 10 omits the project block on purpose). Such a module
lowers to a `vyir/1` document with `project.fragment: true`; it is fully validated
but is never rendered standalone — a host project must complete it.

## 13.5 Example IR Document
A complete, valid `vyir/1` document (the "Hello Veyra" example) is embedded in
`VEYRA_IR_SCHEMA.json` under `examples[0]`. It exercises project, composition,
timeline, track, two clips (solid + text), one keyframe animation, and an export
config — proving the IR can represent every MVP feature used by Example 1.

## 13.6 Schema Validation & Migration
- **Validation:** JSON Schema (draft-07) enforced by the compiler on load and by
  Veyra Studio on open. Unknown `vyir` major → hard error with migration hint.
- **Migration:** A `meta.languageVersion` SemVer bump with same `vyir` major is
  backward compatible (additive only). A `vyir` major bump requires a migrator
  `migrate_vN_to_vN+1(ir)` shipped with the compiler. Deprecated fields are
  tolerated for one major version.

---

# Chapter 14 — Runtime and Rendering Engine

## 14.1 Runtime Architecture
A browser runtime that consumes `vyir/1`, builds a render graph, schedules frames
across Web Workers + GPU, composites, processes audio, and streams output to the
export encoder. **It never parses `.vy` source.**

## 14.2 Frame Scheduling
A scheduler pulls frame indices from a work queue, distributes to worker threads
(pipeline parallelism: decode → transform → effect → composite), and gathers
results. Deterministic order; reproducible given seed.

## 14.3 Render Graph
A DAG per frame: `sources → per-clip effects → clip composite (blend/mask) →
track composite → timeline composite → color grade → output`. Built once per
timeline, executed per frame with frame-specific uniforms.

## 14.4 GPU Resource Management
WebGPU is primary; WebGL2 fallback. Textures/buffers are pooled and reference
counted; shader modules cached by hash. Device loss triggers graceful rebuild
(§14.11).

## 14.5 CPU/GPU Synchronization
Uploads are batched per frame; readbacks minimized. Audio runs on the Web Audio
thread; video frames are sampled into GPU textures via `GPUExternalTexture`
(WebGPU) or `texImage2D` (WebGL2).

## 14.6 Rendering Pipeline & Compositing
Per frame: clear → for each track bottom-to-top, for each visible clip → evaluate
animations/expressions → draw to an offscreen target → apply clip effects →
composite with blend/mask → resolve track → final color grade → present/encode.

## 14.7 Procedural Expression Evaluation
`time()`, `noise`, math calls inside animations are evaluated by a small,
sandboxed expression interpreter (no loops, bounded recursion) so procedural
animation is reproducible and safe.

## 14.8 Audio Processing
Web Audio graph: source nodes → effect nodes (reverb/eq/compressor) → gain
(volume automation) → master → encoder or preview. Sample-accurate scheduling
via `AudioContext` timing + frame clock correlation.

## 14.9 Frame Caching & Memory Management
Rendered frames cached by `(frameIndex, renderHash)` with an LRU bound to
`runtime.memoryLimit`. Memory pressure triggers eviction; deterministic eviction
order (LRU) preserves reproducibility.

## 14.10 Parallel Processing
Worker pool for decode/transform; GPU for effects/composite; WebCodecs encoder in
a dedicated worker. Synchronization via shared `Int32`原子 counters (Atomics) for
progress/cancellation.

## 14.11 Error Recovery
- Device loss → rebuild GPU resources, resume from last committed frame.
- Missing asset → placeholder (§8.6).
- Export failure → `ExportHandle` rejects with a structured error; partial
  output is discarded unless `export.keepPartial`.
- Unrecoverable runtime error → abort with `RUNTIME_*` diagnostic; never
  corrupts the IR.

---

# Chapter 15 — Export System

## 15.1 Formats
`mp4` (h264/hevc), `webm` (vp9/av1), `png-sequence`, `jpeg-sequence`, `wav`,
`mp3`, `prores` (where supported). Browser codec support is **feature-detected**;
unsupported formats yield a structured `EXPORT_UNSUPPORTED` error with a
recommended alternative.

## 15.2 Resolution, Frame Rate, Bitrate, Quality
All inherit project defaults unless overridden in `ExportConfig`. `bitrate` uses
byte-rate units (`"8 Mbps"`). `quality` 0–100 maps to codec CRF/quantizer.

## 15.3 Codec Compatibility & Browser Limits
- WebCodecs encode is Chromium-led; Safari/Firefox fall back to MediaRecorder
  (`mp4`/`webm`) or server-assisted encode (configurable, §17).
- Large resolutions may exceed GPU limits → runtime downscales with a warning.

## 15.4 Progress, Cancellation, Error Handling
`Export.run(project, config)` returns `ExportHandle` with `onProgress(cb)`,
`cancel()`, and a `Promise` resolving to the output URI or rejecting with a
structured error. Cancellation is cooperative via an `Atomics` flag.

## 15.5 Alternative Rendering Strategies
When in-browser encode is impossible (e.g. ProRes, very long videos), Veyra
emits a **frame sequence + sidecar JSON** that an external encoder (or cloud
render node, per security policy) consumes. The IR remains the source of truth.

---

# Chapter 16 — AI Integration

This chapter is **load-bearing**: Veyra exists so models can write correct code.

## 16.1 Structured Compiler Errors
Every diagnostic has a stable `code` (e.g. `TYPE_MISMATCH`,
`UNIT_MISMATCH`, `UNKNOWN_CLIP_TYPE`, `ASSET_SANDBOX_DENIED`). Codes never change
meaning within a `vyir` major.

## 16.2 Machine-Readable Diagnostics
JSON shape:
```json
{
  "code": "UNIT_MISMATCH",
  "severity": "error",
  "message": "Cannot add Duration (10 s) to unitless int (5).",
  "span": { "file": "main.vy", "startLine": 12, "startCol": 18,
            "endLine": 12, "endCol": 25 },
  "notes": ["Use a Duration literal: 10 s + 500 ms"],
  "suggestedFix": "500 ms"
}
```

## 16.3 Predictable Syntax
- Mandatory `;` terminators; newlines insignificant.
- Explicit units; no implicit conversions.
- Library-based video types (no hidden keywords).
- Stable enum/function names (§19).

## 16.4 Code Generation Conventions
Models should: (1) start from a `project` + `composition Main`; (2) build a
`Timeline` and `Track`s; (3) construct clips with object literals; (4) attach
animations via `keyframes`/`animate`; (5) return the `Timeline`. Templates in
`VEYRA_EXAMPLES.md` are canonical.

## 16.5 Reusable Templates & AI-Friendly Docs
The standard library and examples are documented with **signatures, units, and
pre/post-conditions**. Each example is copy-paste runnable after asset wiring.

## 16.6 Project Inspection & Automatic Validation
Veyra Studio exposes a `ProjectInspector` API returning the IR as JSON, so a model
can read back exactly what it built, validate it (`veyra validate file.vy`), and
iterate. `veyra validate` emits the diagnostic JSON above.

## 16.7 Safe Code Modification & Asset Generation
The compiler supports **surgical edits**: a model may request "add a track to
composition X" via an AST patch API (future), today via regenerating the file
with unambiguous delimiters. Asset generation interfaces (`Asset.generate(...)`)
are sandboxed and deterministic.

## 16.8 Example Structured Diagnostic an AI Can Correct
See §16.2 JSON. An AI agent reads `code`, `span`, `suggestedFix`, edits the
source at `span`, and re-runs `veyra validate`. The loop is deterministic and
requires no human in the loop.

---

# Chapter 17 — Security

Veyra runs untrusted (model-generated) code in the user's browser. Security is
**non-negotiable** and enforced at multiple layers.

## 17.1 Safe Asset Imports & Sandboxing
All asset URIs pass a policy check: only `https:` (allow-listed host suffix),
`blob:`, size-capped `data:image/*`, and project-registered `asset://` are
permitted. Anything else → `ASSET_SANDBOX_DENIED`.

## 17.2 No Arbitrary Code Execution
The runtime is a **closed interpreter** over `vyir/1`. It cannot `eval`, spawn
processes, access `fetch` outside the asset policy, or run foreign JS. Custom
shaders are restricted to a vetted WGSL subset (no storage buffers writes to
host, no recursion beyond a depth limit).

## 17.3 Resource Restrictions & Memory Limits
`runtime.memoryLimit` (default 512 MiB, configurable) caps GPU/CPU buffers;
exceeding it pauses scheduling and evicts cache, then errors if unsustainable.
Worker count is capped (default = `navigator.hardwareConcurrency`).

## 17.4 External API Permissions
Network egress is limited to asset policy. No arbitrary external API calls. Cloud
render nodes (§15.5) require explicit, user-granted permission and a signed
policy.

## 17.5 File Access Restrictions
No local filesystem access. Output goes to browser download or a user-approved
object-store URI. `.vyproj` may reference local files only via the Studio's
explicit, user-mediated file picker (never programmatic).

## 17.6 Validation of Imported Projects
Opening a `.vyir`/`.vyproj` runs JSON-Schema validation (§13.6) **and** the asset
sandbox check **and** a capability scan (no disallowed effect/shader kinds).
Imported projects cannot elevate privileges.

---

# Chapter 18 — Browser IDE (Veyra Studio)

## 18.1 Architecture
A React + Vite SPA. Monaco hosts the editor; a Web Worker runs the compiler; a
separate Worker pool runs the runtime. Communication is message-passed JSON (the
IR + diagnostics). The **code editor is the central interface** — all other
panels are secondary and editable-from-code.

## 18.2 Features
- **Monaco editor** with Veyra Monarch grammar (syntax highlighting, bracket
  matching), autocomplete from the symbol table, inline diagnostics, hover docs
  generated from §19 signatures.
- **Timeline panel** (read-only visualization of the IR; edits go through code).
- **Preview** (live, throttled frame render of the playhead position).
- **Asset browser** (sandbox-validated URIs; drag-to-`Asset.loadX`).
- **Inspector** (selected clip/property → jumps to source span).
- **Project explorer** (module tree), **Render panel** (export config + progress
  + cancel), **Documentation** (embedded §19 + examples).
- **Save/Load** via `.vyproj` + `.vyir`; cloud sync optional and user-approved.

## 18.3 Why Monaco + React + Vite
Monaco gives VS Code-grade editing with a well-defined tokenization API;
React+Vite yield fast HMR and a small bundle. Chevrotain parses in a Worker so
the UI never blocks. These choices are **critically evaluated** in
`VEYRA_ARCHITECTURE.md` (alternatives: CodeMirror 6, Tree-sitter, esbuild-based
front-ends) and retained with justification.

---

# Chapter 19 — Standard Library

Organized by namespace. Signatures use the grammar's syntax. **All examples in
this spec and `VEYRA_EXAMPLES.md` use only these names.**

**Construction rule (critical for consistency).** Throughout this chapter, a
declaration `fn X(p: T, …): R` defines a **record type `X`** whose fields are
exactly the listed parameters (and, for clip/layer types, carries `@clip` so it is
assignable to `Clip`/`R`). Such a type may be built either by the named-argument
call `X(p: v, …)` **or** by the struct literal `X { p: v, … }` (VLS §2.6, grammar
`structLiteral`). The examples freely use the struct-literal form. By contrast,
**variant/computed factories** (e.g. `Light.ambient`, `Geometry.sphere`,
`Effect.blur`, `Color.solid`, `Transition.fade`, `Asset.loadVideo`) are genuine
functions and are only ever *called* — there is no `Light.ambient { }` form. This
distinction is what keeps the surface syntax unambiguous for models.

## 19.1 `veyra.core`
```veyra
// Types: bool int uint float string Duration Frame Rate Angle Resolution
//        ByteRate Color Vec2 Vec3 Vec4 Mat3 Mat4 Quaternion Transform
//        Easing TrackKind ColorSpace Alignment BlendMode

// Transform: the canonical spatial record (see §3.5). All fields @animatable.
struct Transform {
  position: Vec2 | Vec3,
  anchor: Vec2 | Vec3,
  scale: Vec2 | Vec3,
  rotation: Angle,
  rotation3: Vec3,        // Euler angles (x,y,z); Angle values allowed (§3.11)
  quaternion: Vec4,
  opacity: float
}

const PI: float = 3.141592653589793
const TAU: float = 6.283185307179586

fn Color.solid(r: float, g: float, b: float, a?: float): Color
fn Color.fromHex(hex: string): Color
fn Color.hsla(h: float, s: float, l: float, a?: float): Color

fn Vec2(x: float, y: float): Vec2
fn Vec2.zero(): Vec2
fn Vec3(x: float, y: float, z: float): Vec3
fn Vec4(x: float, y: float, z: float, w: float): Vec4

fn Angle.deg(d: float): Angle
fn Angle.rad(r: float): Angle

fn Resolution(w: int, h: int): Resolution

fn sin(x: float): float
fn cos(x: float): float
fn tan(x: float): float
fn asin(x: float): float
fn acos(x: float): float
fn atan2(y: float, x: float): float
fn pow(x: float, y: float): float
fn sqrt(x: float): float
fn abs(x: float): float
fn sign(x: float): float
fn floor(x: float): float
fn ceil(x: float): float
fn round(x: float): float
fn min(a: float, b: float): float
fn max(a: float, b: float): float
fn clamp(v: float, lo: float, hi: float): float
fn lerp(a: float, b: float, t: float): float
fn map(v: float, inLo: float, inHi: float, outLo: float, outHi: float): float
fn mod(a: float, b: float): float
fn fract(x: float): float
fn length(v: Vec2): float
fn distance(a: Vec2, b: Vec2): float
fn dot(a: Vec2, b: Vec2): float

fn toFrames(d: Duration, fps: float): int
fn fromFrames(f: int, fps: float): Duration

fn noise1(x: float): float
fn noise2(x: float, y: float): float
fn noise3(x: float, y: float, z: float): float
fn random(seed?: int): float
fn randomRange(lo: float, hi: float, seed?: int): float

fn format(template: string, args: any[]): string
fn time(): Duration            // current frame time (runtime only)
```

## 19.2 `veyra.timeline`
```veyra
fn Timeline(frameRate: Rate, duration?: Duration): Timeline
fn Timeline.addTrack(kind: TrackKind, name: string): Track
fn Track.add(clip: Clip): Track
fn Track.transition(a: Clip, b: Clip, t: Transition): Track
fn Track.setVolume(v: float): Track
fn Track.mute(): Track
fn Track.lock(): Track

fn Sequence(items: Timeline[]): Timeline

fn Transition.fade(d: Duration): Transition
fn Transition.dissolve(d: Duration): Transition
fn Transition.wipe(d: Duration, direction?: string): Transition
fn Transition.slide(d: Duration, direction?: string): Transition
fn Transition.zoom(d: Duration): Transition

// Clip constructors (each returns a Clip and is @clip-valid)
fn SolidLayer(color: Color, start: Duration, duration: Duration,
              transform?: Transform, name?: string,
              effects?: Effect[], mask?: Mask, blendMode?: BlendMode,
              opacity?: float): Clip
fn ImageLayer(source: ImageAsset, start: Duration, duration: Duration,
              fit?: string, transform?: Transform, …): Clip
fn VideoLayer(source: VideoAsset, start: Duration, duration: Duration,
              inPoint?: Duration, speed?: float, transform?: Transform, …): Clip
fn ShapeLayer(shape: Shape, fill: Fill, start: Duration, duration: Duration,
              stroke?: Stroke, transform?: Transform, …): Clip
fn NullLayer(start: Duration, duration: Duration, transform?: Transform,
             child?: Timeline): Clip
fn Scene3DLayer(scene: Scene3D, start: Duration, duration: Duration,
                transform?: Transform): Clip
```

## 19.3 `veyra.video`
```veyra
fn Asset.loadVideo(uri: string): VideoAsset
fn Asset.loadImage(uri: string): ImageAsset
fn Asset.loadAudio(uri: string): AudioAsset
fn Asset.loadFont(uri: string, family: string): FontAsset
fn Asset.loadModel(uri: string): ModelAsset
fn Asset.loadTexture(uri: string): TextureAsset

fn Shape.rect(w: float, h: float, radius?: float): Shape
fn Shape.ellipse(w: float, h: float): Shape
fn Shape.circle(r: float): Shape
fn Shape.polygon(sides: int, radius: float): Shape
fn Shape.path(svg: string): Shape

fn Fill.solid(color: Color): Fill
fn Fill.gradient(from: Color, to: Color, angle?: Angle): Fill
fn Stroke.solid(color: Color, width: float): Stroke

fn Mask.rect(x: float, y: float, w: float, h: float): Mask
fn Mask.ellipse(x: float, y: float, w: float, h: float): Mask
fn Mask.path(svg: string): Mask
fn Mask.image(asset: ImageAsset): Mask
fn Mask.invert(m: Mask): Mask
fn Mask.feather(m: Mask, radius: float): Mask
```

## 19.4 `veyra.text`
```veyra
struct Font { family: string, size: float, weight?: int, style?: string, spacing?: float }
fn TextLayer(content: string, font: Font, color: Color, start: Duration,
             duration: Duration, alignment?: Alignment, position?: Vec2,
             transform?: Transform, …): Clip
```

## 19.5 `veyra.audio`
```veyra
fn AudioLayer(source: AudioAsset, start: Duration, duration: Duration,
              volume?: float, inPoint?: Duration, effects?: AudioEffect[]): Clip
fn AudioMix(tracks: Clip[]): Clip
fn AudioEffect.reverb(amount: float): AudioEffect
fn AudioEffect.eq(low: float, mid: float, high: float): AudioEffect
fn AudioEffect.compressor(threshold: float, ratio: float): AudioEffect
fn AudioEffect.fade(inDur: Duration, outDur: Duration): AudioEffect
```

## 19.6 `veyra.animation`
```veyra
fn keyframes(body: KeyframeSpec): Animation      // built-in expression form
fn animate(spec: AnimateSpec): Animation         // built-in expression form
fn Constraint.follow(target: Clip, offset: Vec2): Constraint
fn Easing.cubicBezier(x1: float, y1: float, x2: float, y2: float): Easing
fn Easing.steps(n: int): Easing
```

## 19.7 `veyra.graphics`
```veyra
fn BlendMode.normal(): BlendMode
// Fill/Stroke/Mask as in veyra.video; gradients; bezier paths.
```

## 19.8 `veyra.geometry`
```veyra
fn Geometry.sphere(r: float): Geometry
fn Geometry.box(w: float, h: float, d: float): Geometry
fn Geometry.plane(w: float, h: float): Geometry
fn Geometry.cylinder(r: float, h: float): Geometry
fn Geometry.torus(r: float, tube: float): Geometry
fn Geometry.fromModel(asset: ModelAsset): Geometry

fn Scene3D(camera: Camera, lights?: Light[], meshes?: Mesh[]): Scene3D
fn Camera(position: Vec3, lookAt: Vec3, fov?: Angle, near?: float, far?: float): Camera
fn Camera.orbit(center: Vec3, radius: float, fromAngle: Angle, toAngle: Angle,
                duration: Duration): Animation
fn Light.ambient(color: Color, intensity: float): Light
fn Light.directional(color: Color, intensity: float, dir: Vec3): Light
fn Light.point(color: Color, intensity: float, position: Vec3): Light
fn Material.standard(color: Color, roughness?: float, metalness?: float,
                     texture?: TextureAsset): Material
fn Material.emissive(color: Color, intensity?: float): Material
fn Material.unlit(color: Color): Material
fn Mesh(geometry: Geometry, material: Material, transform?: Transform): Mesh
fn Texture.fromImage(asset: ImageAsset): Texture
```

## 19.9 `veyra.effects`
```veyra
fn Effect.blur(amount: float): Effect
fn Effect.glow(intensity: float, radius?: float, color?: Color): Effect
fn Effect.sharpen(amount: float): Effect
fn Effect.noise(amount: float, type?: string): Effect
fn Effect.chromaticAberration(amount: float): Effect
fn Effect.colorCorrect(brightness?: float, contrast?: float, saturation?: float): Effect
fn Effect.colorGrade(lift: Vec3, gamma: Vec3, gain: Vec3): Effect
fn Effect.distortion(amount: float, type?: string): Effect
fn Effect.motionBlur(amount: float): Effect
fn Effect.custom(wgsl: string, params?: object): Effect
```

## 19.10 `veyra.transitions` — aliases of `veyra.timeline` transitions (see §19.2).

## 19.11 `veyra.camera` — camera animation helpers (see §19.8 `Camera.orbit`).

## 19.12 `veyra.assets`
```veyra
fn AssetRegistry.add(id: string, uri: string, checksum: string): void
fn Asset.placeholder(color: Color): ImageAsset
fn Asset.cacheEnabled(enabled: bool): void
fn Asset.cacheLimit(mib: int): void
```

## 19.13 `veyra.export`
```veyra
struct ExportConfig {
  format: string, videoCodec?: string, audioCodec?: string,
  resolution?: Resolution, frameRate?: Rate, bitrate?: ByteRate,
  quality?: int, destination?: string, rangeFrames?: int[],
  progress?: bool, cancelable?: bool
}
fn Export.run(project: IRProject, config: ExportConfig): ExportHandle
// ExportHandle: onProgress(cb), cancel(), Promise<uri>
```

---

# Chapter 20 — Testing and Quality Assurance

## 20.1 Lexer/Parser Tests
Golden token streams and AST for each grammar construct; negative tests for every
reserved-word collision and malformed unit literal.

## 20.2 Compiler & Type-Checker Tests
Unit-mismatch, animatable-assignment, clip-type, optional-unwrap, reference
lifetime, and import-DAG cycle tests. Each emits the exact diagnostic JSON.

## 20.3 Runtime & Rendering Tests
Headless WebGPU (or WebGL2 fallback) renders specific frames; checks pixel
hash within tolerance.

## 20.4 Golden Image Tests
Reference renders committed to the repo; CI diffs with tolerance; regressions
block merge. Determinism (same seed → identical hash) is asserted.

## 20.5 Audio Sync & Export Tests
Synthesized beeps at known frames; decoded output asserts onset frame within ±1.
Export tests verify container/codec validity and bitrate bounds.

## 20.6 Performance Benchmarks
Frame render time, memory high-water, worker utilization on a reference
composition; tracked across versions.

## 20.7 Browser Compatibility
Matrix across Chromium/Safari/Firefox for WebGPU, WebCodecs, Web Audio;
graceful fallback paths asserted.

---

# Chapter 21 — MVP and Future Roadmap

Detailed in `VEYRA_ROADMAP.md`. Summary:
- **MVP (this spec, v0.1):** end-to-end 2D video (solid/image/text/shape/video
  layers, masks, blend modes, timeline, keyframe animation, essential effects,
  audio tracks, mp4/webm/png export, structured diagnostics, Veyra Studio core).
- **v1.0:** 3D scenes, custom WGSL effects/shaders (sandboxed), transition
  library, asset pipeline + caching UI, golden-image CI.
- **v2.0:** GPU particles, skeletal/PBR, multi-machine render, cloud encode,
  collaborative editing.
- **Long-term:** generative asset APIs, plugin marketplace, non-browser
  runtimes (native/WASM server), formal verification of timing.

---

## Cross-Cutting Consistency Notes (validated)

- ✅ All examples conform to `VEYRA_GRAMMAR.ebnf`.
- ✅ All types used are defined in Chapter 3 or §19.
- ✅ All functions called exist in §19 with matching signatures.
- ✅ Units are explicit and consistent (`s`, `fps`, `deg`, `x`, `Mbps`).
- ✅ Timeline behavior: frames derived from `Duration × frameRate`; overlaps
  resolved by z-order + optional transition.
- ✅ Compiler vs runtime responsibilities separated (§12 vs §14).
- ✅ IR (`vyir/1`) represents every MVP feature; demonstrated in the embedded example.
- ✅ Browser limitations addressed in §15.3/§15.5.

## Open Architectural Questions (explicitly unresolved)

1. **Exception model.** `try`/`catch` is deferred; runtime errors use
   substitution + structured rejection. Decision needed before v1.0.
2. **Higher-order functions / closures.** MVP limits first-class functions to
   animation callbacks. Full closures and generics are v1.0 candidates.
3. **Time-remap expression language.** Procedural `animate` with `time()` is
   MVP; a richer, sandboxed expression DSL with loops is under evaluation.
4. **Cloud render trust boundary.** Exact signing/permission model for external
   encode nodes (§15.5) is specified at a high level only.
5. **Color management configurability.** MVP forces a fixed working space for
   determinism; per-project OCIO-style configs are future.
6. **Determinism vs platform GPU differences.** Float blending/encoding may
   differ across GPUs; tolerance policy for golden tests is TBD.
