# Veyra Architecture

This document specifies the concrete system architecture for implementing the
Veyra Language Specification (VLS). It is the engineering companion to
`VEYRA_LANGUAGE_SPECIFICATION.md` and `VEYRA_GRAMMAR.ebnf`. Where the spec is
normative about *what* Veyra is, this document is normative about *how* it is
built, and it **critically evaluates** the initially suggested technology stack,
keeping or replacing each piece with justification.

---

## 1. System Overview

```
┌──────────────────────── Veyra Studio (browser SPA) ────────────────────────┐
│  Monaco Editor ──▶ Compiler Worker ──▶ IR (.vyir) ──▶ Runtime Workers       │
│       ▲                 │  (lex/parse/sem/type/lower)         │              │
│       │                 ▼                                    ▼              │
│  Diagnostics ◀── structured JSON                 Render Graph → Encoder      │
│  Timeline / Preview / Inspector / Asset Browser / Render Panel               │
└─────────────────────────────────────────────────────────────────────────────┘
```

Two hard boundaries:
1. **Compiler never renders.** It consumes `.vy` and emits IR + diagnostics.
2. **Runtime never parses source.** It consumes IR and emits frames/audio.

This separation (VLS §12 vs §14) is the backbone of testability and determinism.

---

## 2. Repository Layout

```
veyra/
  packages/
    core/            # language-agnostic IR types, schema, migration
    compiler/        # lexer, parser (Chevrotain), semantic, typecheck, lower
    runtime/         # WebGPU/WebGL2 render graph, audio graph, scheduler
    stdlib/          # veyra.* modules (TS implementations of §19 signatures)
    studio/          # React + Vite + Monaco IDE
    cli/             # `veyra validate`, `veyra build`, `veyra export`
  examples/          # the 10 examples from VEYRA_EXAMPLES.md as .vy files
  tests/             # lexer/parser/compiler/runtime/golden
  schemas/
    vyir-1.schema.json   # VEYRA_IR_SCHEMA.json
```

Each package is independently buildable and unit-tested; the compiler and runtime
share only the `core` IR types (no accidental coupling).

---

## 3. Compiler Pipeline (detail of VLS §12)

| Stage | Input → Output | Technology | Notes |
|---|---|---|---|
| Lexer | `string` → `Token[]` | Hand-written TS scanner | Unit literals are single tokens; emits a source map for spans. |
| Parser | `Token[]` → untyped AST | **Chevrotain** PEG (production) · reference recursive descent (M0) | See §3.1: M0 ships the reference parser, the production parser is generated from the same grammar. |
| Semantic | AST → Scoped AST | TS | Import DAG (reject cycles), name/scope resolution, `struct`/`enum`. |
| Type Check | Scoped AST → Typed AST | TS | Unit integrity, `@clip` validity, animatable assignment, lifetimes. |
| Lower | Typed AST → `vyir/1` | TS | Constant folding, `Duration`→frames, color normalization, inlining. |
| Optimize | `vyir/1` → `vyir/1` | TS | DCE, animation simplification, effect coalescing, determinism seed. |
| Emit | `vyir/1` → `.vyir` JSON | TS | Stable key order (diffable), optional `.vyd` diagnostics. |

All stages run inside a **Web Worker** so the Studio UI never blocks. The CLI runs
the same packages headlessly (Node), proving the compiler is environment-agnostic.

### 3.1 Why Chevrotain (and not a hand-rolled recursive-descent or ANTLR)
- Chevrotain is JS-native, fast, and supports **grammar-in-code** with precise
  error recovery — essential for the multi-diagnostic AI loop (VLS §16).
- ANTLR would force a Java/JS target mismatch and slower iteration in a TS shop.
- A from-scratch parser is feasible but re-implements recovery we get free.
- **Decision: keep Chevrotain for the production parser.** Grammar is frozen; the
  EBNF is the contract.

**M0 reality check.** Milestone M0 ships a ~700-line hand-written recursive-descent
parser (`packages/compiler/src/parser.ts`) instead of a Chevrotain grammar. The
reason is sequencing, not preference: M0's job is to prove the *specification*
coherent against its own examples, and a reference parser that can be edited in
place catches contradictions faster than regenerating a grammar per experiment.
It found three of them (see `VEYRA_ROADMAP.md`, Phase 0). The production
migration to Chevrotain stays on the plan, with one hard requirement: the
reference parser is the executable oracle the generated parser is diff-tested
against, statement for statement, on every example. No behavioural drift is
accepted silently.

**Consequences of a reference parser that the tests must carry.** Hand-written
parsing makes it easy to "fix" a disagreement by loosening the parser rather than
the spec — which is how a grammar stops meaning anything. `npm test` therefore
pins the contract in both directions: canonical examples must parse *without*
semicolons (VEYRA_GRAMMAR §9), correct programs must produce *zero* diagnostics,
and the documented diagnostic codes must actually fire.

### 3.2 AST and Semantic Model
The Typed AST nodes carry `span`, `type`, and `symbol` references. Animatable
properties are tagged `@animatable` via a capability table in `core`, so the type
checker rejects `clip.opacity = "x"` or `solid.color = keyframes{…}` on a
non-animatable field uniformly.

---

## 4. Runtime and Rendering Engine (detail of VLS §14)

| Subsystem | Responsibility | Technology |
|---|---|---|
| Scheduler | Frame work queue, worker dispatch | Web Workers + `Atomics` counters |
| Render Graph | Per-frame DAG compile/exec | **WebGPU** (primary), **WebGL2** (fallback) |
| Composite | Track/clip blending, masks | GPU render passes |
| Audio | Decode, mix, effects, sync | **Web Audio API** |
| Encode | Frame→container | **WebCodecs** (Chromium); MediaRecorder/外部 fallback |
| Expression VM | `time()`, `noise`, math | Small sandboxed interpreter (bounded) |

### 4.1 GPU API Choice: WebGPU preferred, WebGL2 fallback
- **WebGPU** gives compute, render-pass composition, and `GPUExternalTexture`
  (zero-copy video sampling) — materially better for the VLS §7/§10 effect stack.
- **WebGL2** remains the universal fallback (Safari legacy). The runtime abstracts
  both behind a `Backend` interface; shaders exist in WGSL (WebGPU) and GLSL ES
  (WebGL2) variants, generated from one effect description.
- **Decision: keep WebGPU + WebGL2 fallback.** Do not depend on a single API.

### 4.2 Three.js: used as a *reference*, not a dependency for MVP
- The VLS §7 3D model (Scene3D/Camera/Light/Mesh/Material/Geometry) is
  deliberately simpler than Three.js's full scene graph. For MVP we render 3D with
  **a thin custom WebGPU renderer** for spheres/boxes/planes + standard PBR-lite,
  avoiding a heavy dependency and keeping the IR→GPU path auditable.
- Three.js is valuable later for advanced geometry/skinning; we keep the option to
  embed it behind the `veyra.geometry` backend. **Decision: defer Three.js; keep
  the door open.** This is an explicitly recorded architectural decision, not an
  oversight.

### 4.3 Determinism
- A single `meta.seed` drives all `random`/`noise` calls (seeded PRNG in `core`).
- Frame eviction order is fixed LRU; effect evaluation order is fixed by `order`.
- Float blending/encoding can differ across GPUs; golden-image tests use a
  tolerance band and assert *relative* stability (open question VLS §21 #6).

---

## 5. Technology Stack — Critical Evaluation

| Suggested | Verdict | Justification |
|---|---|---|
| **TypeScript** | ✅ Keep | Type safety across compiler+runtime+stdlib; single language for all packages. |
| **React + Vite** | ✅ Keep | Fast HMR, large ecosystem, component model fits Studio panels. |
| **Monaco** | ✅ Keep (with caveat) | VS Code-grade editing + tokenization API. Caveat: bundle size; lazy-load. Alternative considered: CodeMirror 6 (lighter, but weaker TS integration). Monaco retained. |
| **Chevrotain** | ✅ Keep | See §3.1. Alternative: Tree-sitter (great for highlighting, weak for error recovery in compile). |
| **Custom AST/semantic** | ✅ Keep | No off-the-shelf AST fits Veyra; bespoke is required and is the differentiator. |
| **Versioned JSON IR** | ✅ Keep | Diffable, schema-validatable, language-agnostic, streamable. No binary IR for MVP. |
| **WebGL2 / WebGPU** | ✅ Keep (WebGPU primary) | See §4.1. |
| **Three.js** | ⚠️ Defer | See §4.2 — reference only for now. |
| **WebCodecs** | ✅ Keep (feature-detected) | Best in-browser encode; graceful fallback to MediaRecorder/frame-sequence (VLS §15.5). |
| **Web Audio API** | ✅ Keep | Only viable in-browser audio graph. |
| **Web Workers** | ✅ Keep | Required for non-blocking compile + parallel frame compute. |

**Net:** the proposed stack is sound. Two refinements: (1) WebGPU is elevated to
primary with WebGL2 as fallback; (2) Three.js is explicitly deferred rather than
assumed.

---

## 6. Security Boundaries (VLS §17)

```
source .vy ─▶ compiler (trusted) ─▶ IR (validated by schema + sandbox scan)
                                              │
                              runtime (closed interpreter over IR)
                              ├─ asset policy: https(allowlist)/blob/data(capped)/asset://
                              ├─ no eval, no fetch outside policy, no FS
                              └─ shader WGSL subset (no host writes, bounded recursion)
```
Imported `.vyir`/`.vyproj` are re-validated on open; privilege cannot escalate.
All network egress is mediated by the asset policy; cloud encode (VLS §15.5)
requires explicit user grant.

---

## 7. Build, CI, and Testing

- **Build:** `tsc` + `vite` per package; `lerna`/npm workspaces for orchestration.
- **CI:** on every PR, run lexer/parser/compiler/runtime/golden tests; block on
  golden-image regression beyond tolerance; assert determinism (same seed → same
  hash) in headless WebGL2.
- **Browser matrix:** Chromium (WebGPU+WebCodecs full), Firefox/Safari
  (WebGL2 + MediaRecorder fallback) — see VLS §20.7.

---

## 8. Extensibility and Future Hooks

- **Custom effects/shaders** enter through `Effect.custom(wgsl)` with a vetted
  WGSL sandbox (VLS §10.3, §17.2).
- **New IR nodes** are additive within a `vyir` major; migrators shipped per
  major (VLS §13.6).
- **External modules** are ordinary `.vy` files; no plugin loader needed in MVP.
- **Non-browser runtime** (native/WASM server) is a long-term target and is
  enabled by the compiler/runtime split (it can reuse `core` IR types directly).
