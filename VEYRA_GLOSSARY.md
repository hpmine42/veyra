# Veyra Glossary

Canonical terminology for the Veyra language, compiler, and runtime. Terms are
cross-referenced to the chapters of the **Veyra Language Specification (VLS)**.

---

## A

**Anchor** — The pivot point of a transform, expressed in the layer's local
coordinate space. Rotation and scale are applied around the anchor.
(VLS §6, §7)

**Animation** — A time-varying value bound to an animatable property, defined by
keyframes and an interpolation/easing policy. Lowers to an `Animation` IR node.
(VLS §6, §13)

**Animatable property** — Any property the type system marks `@animatable`
(e.g. `transform.opacity`, `transform.position`, `color`). Assigning an
`Animation` value to it is type-checked. (VLS §3, §6)

**Asset** — An external media resource (video, image, audio, font, model,
texture) referenced by a clip or material. Represented by an `Asset` IR node and
subject to sandbox validation. (VLS §8, §17)

**AST (Abstract Syntax Tree)** — The typed, source-level tree produced by the
parser and enriched by semantic analysis. (VLS §12)

---

## B

**Bitrate** — The target number of bits per second for encoded video/audio,
expressed with a unit suffix (`kbps`, `Mbps`). (VLS §15)

**Blending mode** — The compositing operator used when a layer overlaps another
(`normal`, `add`, `multiply`, `screen`, `overlay`, `difference`, …).
(VLS §7, §10)

**Block comment** — A `/* … */` comment. Does not nest in MVP. (Grammar)

---

## C

**Camera** — A 3D viewpoint defined by position, look-at target, field of view,
and near/far planes. Animatable for cinematic moves. (VLS §6, §7)

**Reference parser** — The hand-written recursive-descent parser shipped in M0
(`packages/compiler/src/parser.ts`). It is the executable oracle the production
Chevrotain grammar is diff-tested against.

**Chevrotain** — The recommended PEG/parser-generator foundation for the Veyra
lexer/parser. (VLS §12, §18)

**Clip** — A time-bounded instance of media or a generator placed on a track.
Discriminated by `type` (`solid`, `image`, `video`, `text`, `shape`, `audio`,
`graphics`, `scene3d`, `null`). (VLS §5, §13)

**Codec** — An encoder/decoder for compressed media (`h264`, `hevc`, `vp9`,
`av1`, `aac`, `opus`, `pcm`). Browser support is feature-detected at runtime.
(VLS §15)

**Color** — A value type with explicit color space (`rgba`, `hsla`, `hex`).
(VLS §3)

**Color space** — The quantitative color model of a project or asset
(`srgb`, `linear-srgb`, `rec709`, `rec2020`, `p3`, `acescg`). (VLS §4, §8)

**Composition** — A reusable, parameterised timeline template that returns a
`Timeline` (or `Sequence`). The project's `main` references one. (VLS §4, §11)

**Compositing** — The layered combination of rendered layers into a frame,
governed by blend modes, opacity, and masks. (VLS §7, §14)

**const** — Immutable top-level or block-scoped binding. (Grammar, VLS §2)

---

## D

**Determinism** — The property that identical source, assets, seed, and render
settings yield byte-identical (or bit-exact within codec constraints) output.
(VLS §3, §14)

**Diagnostic** — A machine-readable compiler message with a stable `code`,
`severity`, source `span`, and optional `suggestedFix`. Designed for AI repair.
(VLS §12, §16)

**Duration** — A time type measured in seconds at the source level; stored as
frames in the IR. Unit-suffixed literals (`10 s`, `500 ms`). (VLS §3)

---

## E

**Easing** — A per-keyframe or per-segment rate curve (`linear`, `inOutQuad`,
`elastic`, `bounce`, `steps`, custom cubic bezier). (VLS §6)

**EBNF** — Extended Backus–Naur Form; the formal grammar notation for Veyra.
(`VEYRA_GRAMMAR.ebnf`)

**Effect** — A modular, parameterised image or audio processor (`blur`, `glow`,
`colorGrade`, `distortion`, …). Stackable and order-sensitive. (VLS §10)

**enum** — A user-defined enumerated type. (Grammar, VLS §3)

**Export** — The act of encoding a rendered project to a file/stream
(`mp4`, `webm`, frame sequences, audio). (VLS §15)

**Expression statement** — A statement consisting of a single expression
(typically a call or assignment) terminated by `;`. (Grammar)

---

## F

**Field of view (FOV)** — The vertical angle, in degrees, subtended by a 3D
camera. (VLS §7)

**File extension** — Veyra source `.vy`; project file `.vyproj`; IR `.vyir`.
(VLS §1)

**Frame** — One discrete image in a timeline. The `Frame` type is an integer
frame index. (VLS §3, §4)

**Frame rate** — Frames per second of a project or timeline, a unit-suffixed
literal (`30 fps`). (VLS §4)

**Frame scheduling** — The runtime subsystem that orders frame computation
across workers and the GPU. (VLS §14)

---

## G

**Geometry** — 3D surface data (`sphere`, `box`, `plane`, or asset-derived).
(VLS §7)

**Golden image** — A reference render used in regression testing; differences
are measured within a tolerance. (VLS §20)

**Grammar** — The formal syntax rules of Veyra. (`VEYRA_GRAMMAR.ebnf`)

---

## H

**Hierarchy (parent–child)** — A transform relationship where a child layer
inherits its parent's transform. (VLS §6)

---

## I

**Identifier** — A name matching `[A-Za-z_][A-Za-z0-9_]*`. (Grammar)

**Import** — A module-binding declaration (`import veyra.core`). (Grammar, VLS §2)

**Inline comment** — A `//` line comment. (Grammar)

**Interpolation** — The method of computing values between keyframes
(`linear`, `step`, `smooth`, `bezier`). (VLS §6)

**IR (Intermediate Representation)** — The versioned JSON model all source
lowers to (`vyir/1`). (`VEYRA_IR_SCHEMA.json`, VLS §13)

---

## K

**Keyframe** — A single timed sample of an animated property, with an easing.
(VLS §6)

**Keyword** — A reserved identifier that cannot be reused as a name. (Grammar)

---

## L

**Layer** — A renderable element on a track (clip + transform + effects).
Colloquially synonymous with clip in 2D contexts. (VLS §4, §7)

**Lexer** — The front-end stage that turns source text into tokens. (VLS §12)

**Line comment** — A `//` comment to end of line. (Grammar)

**Literal** — A constant value: numeric, string, bool, null, or unit-suffixed
(`10 s`, `30 fps`, `90 deg`, `1920 x 1080`). (Grammar)

---

## M

**Mask** — A shape or image that constrains where a layer is visible
(`rect`, `ellipse`, `path`, `image`), with optional inversion and feather.
(VLS §7)

**Material** — The surface appearance of a 3D mesh (`standard`, `emissive`,
`unlit`, `physical`) with color, roughness, metalness, and texture. (VLS §7)

**match** — A pattern-dispatching statement (MVP: literal/enum patterns).
(Grammar, VLS §2)

**Mesh** — A geometry + material pair placed in a 3D scene. (VLS §7)

**Module** — A compilation unit (one `.vy` file) that exports declarations.
(VLS §2, §11)

**Monaco** — The browser code editor (VS Code's engine) used by Veyra Studio.
(VLS §18)

---

## N

**Namespace** — A logical grouping of standard-library modules (`veyra.core`,
`veyra.video`, …). (VLS §11, §19)

**Nested composition** — A composition referenced inside another, enabling
reuse and hierarchical timelines. (VLS §4, §5)

**Noise** — A deterministic pseudo-random field (`noise`, `random(seed)`) used
for procedural animation. Seeded for determinism. (VLS §6, §19)

---

## O

**Object literal** — A `{ field: value, … }` expression that constructs a
value of a struct or class type. (Grammar)

**Opacity** — A layer's alpha in 0..1, animatable. (VLS §6, §7)

**Optional type** — A type annotated with `?` denoting presence or absence.
(VLS §3)

---

## P

**Parser** — The stage that builds the AST from tokens, according to the
grammar. (VLS §12)

**Project** — The top-level render configuration: resolution, frame rate,
color space, audio, and the entry `main` composition. (VLS §4)

**Project file** — A `.vyproj` JSON document referencing source files and
settings. (VLS §1)

---

## Q

**Quaternion** — A 4-component rotation representation used for 3D orientation,
avoiding gimbal lock. (VLS §3, §7)

---

## R

**Render graph** — A DAG of render operations (sources → effects → composite →
output) executed per frame. (VLS §14)

**Resolution** — Frame dimensions, a unit-literal `W x H` (`1920 x 1080`).
(VLS §3, §4)

**Rotation** — Angular orientation; radians in IR, degrees or radians in
source (`90 deg`). (VLS §6)

**Runtime** — The in-browser engine that executes the IR to produce frames and
audio. (VLS §14)

---

## S

**Sample rate** — Audio sampling frequency in Hz (`44100`, `48000`). (VLS §9, §15)

**Sandboxing** — The security boundary preventing Veyra code from arbitrary
network, filesystem, or code-execution access. (VLS §17)

**Scale** — A 2D/3D size multiplier, animatable. (VLS §6)

**Scene** — A narrative or spatial segment; in Veyra a `Sequence` orders
compositions/scenes linearly or by overlap. (VLS §4, §5)

**Scene3D** — A 3D world of cameras, lights, and meshes, rendered to a layer.
(VLS §7)

**Semantic analysis** — The compiler pass that resolves names, types, and
module imports after parsing. (VLS §12)

**Shader** — A GPU program for custom materials/effects (WGSL in MVP).
(VLS §7, §10)

**Source point / In-point** — The trim offset into a clip's source media.
(VLS §5)

**struct** — A user-defined product type with named fields. (Grammar, VLS §3)

**Syntax highlighting** — Editor colouring of tokens; driven by the Veyra
TextMate/Monarch grammar. (VLS §18)

---

## T

**Timeline** — The core editable model: frame rate, duration, and ordered
tracks of clips. (VLS §5)

**Track** — A single lane of clips of one `kind` (video, audio, text, overlay,
…). Holds clips and transitions. (VLS §4, §5)

**TrackKind** — The category of a track/clip lane. (VLS §5, §19)

**Transition** — A short cross-effect between two adjacent clips (`fade`,
`dissolve`, `wipe`, `slide`, `zoom`). (VLS §5, §10)

**Transform** — The combined spatial state of a layer: position, anchor, scale,
rotation, opacity. (VLS §6, §7)

**Type checker** — The pass that enforces the type system before lowering.
(VLS §3, §12)

**TypeExpr** — The grammatical form of a type annotation. (Grammar)

---

## U

**Unit** — An explicit suffix disambiguating numeric meaning (`s`, `ms`, `min`,
`h`, `fps`, `Hz`, `kHz`, `deg`, `rad`, `x`, `kbps`, `Mbps`). Never implicit.
(VLS §3)

---

## V

**vec2 / vec3 / vec4** — Fixed-size vector value types for 2D/3D math.
(VLS §3)

**Veyra** — The programming language described by this specification.

**Veyra Studio** — The browser IDE (Monaco + preview + timeline + inspector).
(VLS §18)

**VLS** — Veyra Language Specification (this document set).

**VLF / Veyra Language Foundation** — The runtime/standard-library substrate.

**vyir** — The IR schema version token (`"vyir": 1`). (VLS §13)

**.vy / .vyproj / .vyir** — Source, project, and IR file extensions. (VLS §1)

---

## W

**Web Audio API** — The browser audio-graph used for mixing and effects.
(VLS §9, §14)

**WebCodecs** — The browser API for efficient video/audio encode/decode.
(VLS §8, §15)

**WebGPU / WebGL2** — The browser GPU APIs used for rendering. WebGPU is
preferred; WebGL2 is the fallback. (VLS §7, §14)

**Web Worker** — A background thread for parsing, asset decoding, and frame
compute. (VLS §12, §14)

---

## X, Y, Z

**x / y / z** — Spatial axes; `z` is depth in 3D and unused in 2D.
