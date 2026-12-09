// Veyra test suite (M0 compiler + M1 renderer).
//
// The roadmap's M0 exit criterion is a green `veyra validate` on every example.
// Schema validity alone is NOT enough (an empty clip source is schema-valid but
// wrong), so these tests also assert IR *content*, determinism, and the
// documented diagnostic codes.
//
// Run with: npm test

import { readFileSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

import Ajv from "ajv";

import { compile } from "../packages/compiler/src/index.ts";
import { makeLoader } from "../packages/compiler/src/node-io.ts";
import type { VeyraIR } from "../packages/core/src/types.ts";
import { renderTests } from "./render-tests.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EXAMPLES = resolve(ROOT, "examples");

let passed = 0;
const failures: string[] = [];

/** Supports sync and async test bodies; results are counted when they settle. */
async function check(name: string, fn: () => string | void | Promise<string | void>) {
  try {
    const msg = await fn();
    passed++;
    console.log(`  PASS  ${name}${msg ? ` — ${msg}` : ""}`);
  } catch (e: any) {
    failures.push(`${name}: ${e.message}`);
    // Print the message on one indented line (machine-readable by CI annotations) and
    // the first stack frames after it: a native module error has no useful message
    // without them.
    console.log(`  FAIL  ${name}\n        ${e.message}`);
    const frames = String(e?.stack ?? "")
      .split("\n")
      .slice(1, 4)
      .filter(Boolean);
    for (const frame of frames) console.log(`        ${frame.trim()}`);
  }
}
function assert(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
}
function eq(actual: unknown, expected: unknown, what: string) {
  const a = JSON.stringify(actual), b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${what}: expected ${b}, got ${a}`);
}

const files = readdirSync(EXAMPLES).filter((f) => f.endsWith(".vy")).sort();
const compileFile = (f: string) => {
  const p = resolve(EXAMPLES, f);
  return compile(readFileSync(p, "utf8"), p, makeLoader(ROOT));
};
const mainTimeline = (ir: VeyraIR): any => {
  const comp: any = (ir.compositions as any)[ir.project.main];
  return comp?.timeline;
};
const allClips = (ir: VeyraIR): any[] => {
  const out: any[] = [];
  for (const c of Object.values(ir.compositions) as any[]) for (const t of c.timeline?.tracks ?? []) out.push(...(t.clips ?? []));
  return out;
};

// ---------------------------------------------------------------- examples ----
console.log("\nExamples: validation");
check(`${files.length} example files present`, () => {
  // Assert the examples that must exist rather than a fragile count, so adding a
  // new example never needs a test edit — but deleting one still fails.
  const required = [
    "example01_simple.vy", "example02_cinematic.vy", "example03_documentary.vy",
    "example04_overlap.vy", "example05_animated.vy", "example06_3d.vy",
    "example07_audio.vy", "example08_masked.vy", "example09_library.vy",
    "example10_export.vy", "example11_render.vy", "titles.vy",
  ];
  const missing = required.filter((f) => !files.includes(f));
  assert(missing.length === 0, `missing example(s): ${missing.join(", ")}`);
  return `${files.length} files`;
});

for (const f of files) {
  check(`${f} validates without errors`, () => {
    const res = compileFile(f);
    const errs = res.diagnostics.filter((d) => d.severity === "error");
    assert(errs.length === 0, errs.map((d) => `${d.code}: ${d.message}`).join("; "));
    assert(res.ir, "no IR emitted");
    assert(res.schemaValid !== false, `IR failed schema: ${(res.schemaErrors ?? []).join("; ")}`);
    return `warnings=${res.diagnostics.length}`;
  });
}

// ------------------------------------------------------------ IR integrity ----
console.log("\nIR integrity");
for (const f of files) {
  check(`${f}: clips carry real content`, () => {
    const res = compileFile(f);
    if (!res.ir) return "skipped (no IR)";
    const problems: string[] = [];
    for (const c of Object.values(res.ir.compositions) as any[]) {
      const tl = c.timeline;
      if (!tl) continue;
      if (!(tl.durationFrames > 0)) problems.push(`${c.id}: durationFrames=${tl.durationFrames}`);
      for (const t of tl.tracks ?? []) {
        if (!t.id?.startsWith("track://")) problems.push(`track id ${t.id}`);
        if (!t.kind) problems.push(`track '${t.name}' has no kind`);
        for (const clip of t.clips ?? []) {
          if (!clip.id?.startsWith("clip://")) problems.push(`clip id ${clip.id}`);
          if (!(clip.durationFrames >= 1)) problems.push(`${clip.id}: durationFrames<1`);
          if (!(clip.startFrame >= 0)) problems.push(`${clip.id}: negative startFrame`);
          // The bug this test exists for: `source: {}` passes the schema but renders nothing.
          if (clip.type !== "null" && Object.keys(clip.source ?? {}).length === 0) {
            problems.push(`${clip.id} (${clip.type}): empty source`);
          }
          for (const a of clip.animations ?? []) {
            if (!a.property) problems.push(`${clip.id}: animation without property`);
            if (!a.keyframes?.length && !a.expression) problems.push(`${clip.id}: '${a.property}' has no keyframes/expression`);
            for (const k of a.keyframes ?? []) {
              if (!("value" in k)) problems.push(`${clip.id}: '${a.property}' keyframe@${k.frame} has no value`);
            }
          }
        }
      }
    }
    assert(problems.length === 0, problems.slice(0, 4).join(" | "));
  });
}

check("example01: text clip keeps content, font and color", () => {
  const ir = compileFile("example01_simple.vy").ir!;
  const text = allClips(ir).find((c) => c.type === "text");
  eq(text.source.content, "Hello, Veyra", "content");
  eq(text.source.font.family, "Inter", "font family");
  eq(text.source.font.size, 80, "font size");
  eq(text.source.color.space, "rgba", "color space");
  eq(text.transform.position, [640, 360], "position");
});

check("example01: opacity keyframes are 0-based frames", () => {
  const ir = compileFile("example01_simple.vy").ir!;
  const clip = allClips(ir).find((c) => c.type === "text");
  const anim = clip.animations.find((a: any) => a.property === "transform.opacity");
  eq(anim.keyframes.map((k: any) => k.frame), [30, 60], "keyframe frames (1 s, 2 s @ 30 fps)");
  eq(anim.keyframes.map((k: any) => k.value), [0, 1], "keyframe values");
});

check("example02: vectors survive lowering", () => {
  const ir = compileFile("example02_cinematic.vy").ir!;
  const logo = allClips(ir).find((c) => c.source.content === "VEYRA");
  const anim = logo.animations.find((a: any) => a.property === "transform.scale");
  eq(anim.keyframes.map((k: any) => k.value), [[0.6, 0.6], [1, 1]], "Vec2 keyframe values");
});

check("example03: sequences reference existing compositions once", () => {
  const ir = compileFile("example03_documentary.vy").ir!;
  const seq: any = Object.values(ir.compositions).find((c: any) => c.kind === "sequence");
  assert(seq, "no sequence composition emitted");
  const seqs = Object.values(ir.compositions).filter((c: any) => c.kind === "sequence");
  assert(seqs.length === 1, `expected 1 sequence, found ${seqs.length}`);
  for (const id of seq.sequence) assert((ir.compositions as any)[id], `dangling composition ref ${id}`);
  eq(ir.project.main, seq.id, "project.main points at the sequence");
  eq(ir.project.durationFrames, 375, "sequence duration = 100+200+75 frames");
});

check("example03: parameterised composition keeps its arguments", () => {
  const ir = compileFile("example03_documentary.vy").ir!;
  const chapter: any = Object.values(ir.compositions).find((c: any) => c.id.startsWith("composition://chapter:"));
  assert(chapter, "parameterised chapter composition missing");
  const text = chapter.timeline.tracks[0].clips.find((c: any) => c.type === "text");
  eq(text.source.content, "The Ocean", "chapter title argument");
});

check("example04: transition carries duration and clips carry assets", () => {
  const ir = compileFile("example04_overlap.vy").ir!;
  const videoTrack = mainTimeline(ir).tracks.find((t: any) => t.name === "video");
  eq(videoTrack.transitions.length, 1, "transition count");
  eq(videoTrack.transitions[0].kind, "slide", "transition kind");
  eq(videoTrack.transitions[0].durationFrames, 30, "transition duration (1 s @ 30 fps)");
  for (const clip of videoTrack.clips) assert(clip.source.assetId, "video clip lost its asset id");
  const shape = mainTimeline(ir).tracks.flatMap((t: any) => t.clips).find((c: any) => c.type === "shape");
  eq(shape.source.shape, { kind: "circle", r: 60 }, "circle shape");
  eq(shape.source.fill.kind, "solid", "fill");
});

check("example05: time()-driven animation stays procedural", () => {
  const ir = compileFile("example05_animated.vy").ir!;
  const anim = allClips(ir).flatMap((c) => c.animations ?? []).find((a: any) => a.property === "transform.scale");
  assert(anim.expression, "procedural animation was constant-folded away (VLS §6.6)");
  assert(JSON.stringify(anim.expression).includes('"time"'), "runtime expression lost time()");
});

check("example06: scene has camera animation, lights and meshes", () => {
  const ir = compileFile("example06_3d.vy").ir!;
  const scene = allClips(ir).find((c) => c.type === "scene3d").source.scene;
  eq(scene.lights.length, 2, "light count");
  eq(scene.meshes.length, 2, "mesh count");
  assert(scene.meshes.every((m: any) => m.geometry.startsWith("geometry://")), "mesh geometry ids");
  assert(scene.meshes.every((m: any) => m.material && m.material.kind === "standard"), "mesh materials");
  const camAnim = scene.camera.animations?.find((a: any) => a.property === "position");
  assert(camAnim, "camera position animation missing");
  eq(camAnim.keyframes.map((k: any) => k.frame), [0, 120, 240], "camera keyframe frames");
  eq(scene.camera.fov, 50, "fov in degrees");
});

check("example07: audio effects are marked and assets deduplicated", () => {
  const ir = compileFile("example07_audio.vy").ir!;
  const clips = mainTimeline(ir).tracks.flatMap((t: any) => t.clips);
  const fx = clips.flatMap((c: any) => c.effects ?? []);
  assert(fx.length >= 3, `expected audio effects, found ${fx.length}`);
  assert(fx.every((e: any) => e.audio === true), "audio effects must set audio:true (VLS §19.5)");
  const compressor = fx.find((e: any) => e.kind === "compressor");
  eq(compressor.params, { threshold: -18, ratio: 3 }, "compressor params from named args");
  const uris = (Object.values(ir.assets ?? {}) as any[]).map((a) => a.uri);
  eq(uris.length, new Set(uris).size, `duplicate assets loaded (${uris.length} entries)`);
  const music = clips.find((c: any) => c.animations?.some((a: any) => a.property === "volume"));
  assert(music, "volume automation missing");
});

check("example08: mask survives feathering, effect kinds are camelCase", () => {
  const ir = compileFile("example08_masked.vy").ir!;
  const clip = allClips(ir)[0];
  eq(clip.mask.shape, "ellipse", "mask shape after Mask.feather");
  eq(clip.mask.feather, 40, "feather radius");
  const kinds = clip.effects.map((e: any) => e.kind);
  eq(kinds, ["blur", "glow", "chromaticAberration", "colorGrade", "motionBlur"], "effect kinds");
  eq(clip.effects[1].params, { intensity: 0.4, radius: 30 }, "glow named args");
});

check("example09: imported library functions are inlined", () => {
  const ir = compileFile("example09_library.vy").ir!;
  const texts = allClips(ir).filter((c) => c.type === "text");
  assert(texts.length === 2, `expected 2 title cards from titles.vy, found ${texts.length}`);
  eq(texts.map((t) => t.source.content), ["Welcome to Veyra", "Build video with code"], "title contents");
  assert(texts.every((t) => t.source.font.family === "Inter"), "font from the library module");
});

check("example10: export config is lowered and validated", () => {
  const res = compileFile("example10_export.vy");
  const ir = res.ir!;
  const exp = ir.export;
  assert(!!exp, "no export block in IR");
  eq(exp!.format, "mp4", "format");
  eq(exp!.bitrate, "8 Mbps", "bitrate");
  eq(exp!.rangeFrames, [0, 300], "rangeFrames");
  eq(exp!.quality, 85, "quality");
  assert(ir.project.fragment === true, "snippet module must be marked as a fragment");
});

check("titles.vy: library module lowers as a fragment", () => {
  const res = compileFile("titles.vy");
  assert(res.ir?.project.fragment === true, "library module must be marked as a fragment");
});

// ------------------------------------------------------------ determinism ----
console.log("\nDeterminism");
for (const f of files) {
  check(`${f}: lowering twice yields identical IR`, () => {
    const strip = (ir: unknown) => JSON.stringify(ir, (k, v) => (k === "created" ? "<ts>" : v));
    const a = compileFile(f), b = compileFile(f);
    eq(strip(a.ir), strip(b.ir), "IR differs between runs");
  });
}

// ------------------------------------------------------------- diagnostics ----
console.log("\nDiagnostics (documented codes)");
const header = `import veyra.core\nimport veyra.video\nimport veyra.timeline\nimport veyra.text\n`;
const codesOf = (src: string) =>
  compile(header + src, "<test>", makeLoader(ROOT), false).diagnostics.map((d) => d.code);
const project = `project "T" { resolution: 1920 x 1080; frameRate: 30 fps; main: Main() }\n`;

const cases: { code: string; src: string }[] = [
  { code: "UNKNOWN_IDENT", src: `composition Main() {\n  let x = undefinedThing\n  return Timeline { frameRate: 30 fps, duration: 1 s }\n}` },
  { code: "UNIT_MISMATCH", src: `composition Main() {\n  let y = 10 s + 5\n  return Timeline { frameRate: 30 fps, duration: 1 s }\n}` },
  { code: "ARG_COUNT", src: `composition Main() {\n  let c = Color.solid(1, 2)\n  return Timeline { frameRate: 30 fps, duration: 1 s }\n}` },
  { code: "UNKNOWN_TYPE", src: `composition Main() {\n  let x: NoSuchType = 1\n  return Timeline { frameRate: 30 fps, duration: 1 s }\n}` },
  { code: "MISSING_FIELD", src: `composition Main() {\n  let tl = Timeline { frameRate: 30 fps, duration: 1 s }\n  let b = tl.addTrack(kind: TrackKind.Video, name: "b")\n  b.add(SolidLayer { color: Color.solid(1,1,1), start: 0 s })\n  return tl\n}` },
];
for (const c of cases) {
  check(`${c.code} is reported`, () => {
    const codes = codesOf(project + c.src);
    assert(codes.includes(c.code), `expected ${c.code}, got [${codes.join(", ")}]`);
  });
}

check("a correct program produces no diagnostics", () => {
  const codes = codesOf(project + `composition Main() {\n  let tl = Timeline { frameRate: 30 fps, duration: 2 s }\n  let b = tl.addTrack(kind: TrackKind.Video, name: "b")\n  b.add(SolidLayer { color: Color.solid(1,1,1), start: 0 s, duration: 2 s })\n  return tl\n}`);
  eq(codes, [], "unexpected diagnostics");
});

check("parser accepts semicolon-free source (VEYRA_GRAMMAR §10)", () => {
  const src = `project "T" {\n  resolution: 1920 x 1080\n  frameRate: 30 fps\n  main: Main()\n}\ncomposition Main() {\n  let tl = Timeline { frameRate: 30 fps, duration: 2 s }\n  return tl\n}\n`;
  const codes = compile(src, "<test>", makeLoader(ROOT), false).diagnostics.filter((d) => d.severity === "error").map((d) => d.code);
  eq(codes, [], "semicolon-free source must parse");
});

check("'x' is a usable identifier, not only a resolution separator", () => {
  const src = project + `composition Main() {\n  let x = 5\n  let pos = Vec2(x, x)\n  let res = 1920 x 1080\n  return Timeline { frameRate: 30 fps, duration: 1 s }\n}`;
  const codes = codesOf(src);
  assert(!codes.includes("PARSE_EXPECT") && !codes.includes("PARSE_STMT"), `parse failed: [${codes.join(", ")}]`);
});

check("multi-line constructs are not cut short by ASI", () => {
  const src = `project "T" { resolution: 1920 x 1080
  frameRate: 30 fps
  main: Main() }
composition Main() {
  let fx = Effect.colorGrade(lift: Vec3(0.02, 0.0, 0.04),
                             gamma: Vec3(1.0, 1.0, 1.0),
                             gain: Vec3(1.1, 1.05, 1.0))
  let a = 1
  let b = a +
          2
  let tl = Timeline {
    frameRate: 30 fps,
    duration: 2 s
  }
  return tl
}`;
  const errs = compile(src, "<asi>", makeLoader(ROOT), false).diagnostics.filter((d) => d.severity === "error");
  eq(errs.map((e) => e.code), [], "multi-line source must parse");
});

check("explicit semicolons still work on one line", () => {
  const src = project + `composition Main() {
  let a = 1; let b = 2; let c = a + b
  return Timeline { frameRate: 30 fps, duration: 2 s }
}`;
  eq(codesOf(src).filter((c) => c.startsWith("PARSE")), [], "semicolon-separated statements");
});

// ------------------------------------------------------------ schema itself ----
console.log("\nSchema self-consistency");
check("examples embedded in VEYRA_IR_SCHEMA.json validate", () => {
  const schema = JSON.parse(readFileSync(resolve(ROOT, "VEYRA_IR_SCHEMA.json"), "utf8"));
  const ajv = new Ajv({ allErrors: true, strict: false });
  ajv.addFormat("date-time", /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
  const validate = ajv.compile(schema);
  const examples: unknown[] = schema.examples ?? [];
  assert(examples.length > 0, "schema has no embedded examples");
  for (const [i, ex] of examples.entries()) {
    assert(validate(ex), `examples[${i}]: ${JSON.stringify(validate.errors)}`);
  }
  return `${examples.length} document(s)`;
});

// --------------------------------------------------------------- rendering ----
console.log("\nRendering (M1): pixels from the IR");
for (const t of renderTests) {
  await check(t.name.replace(/^render: /, ""), async () => {
    await t.run();
  });
}

// ------------------------------------------------------------------ report ----
console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log("\nFailures:");
  for (const f of failures) console.log("  - " + f);
  process.exit(1);
}
console.log("ALL TESTS PASS");
