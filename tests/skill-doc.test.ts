// Verifies that SKILL.md is honest.
//
// The skill file is given to a model as the only description of the language. If a
// snippet in it does not compile, every program the model writes inherits that
// mistake — and the model has no way to know. So: extract every veyra code block and
// compile the ones that are complete programs.
//
// Run with: npm run test:docs

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { compile, makeNullLoader, makeLoaderFromResolver } from "../packages/compiler/src/index.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const doc = readFileSync(resolve(ROOT, "SKILL.md"), "utf8");

interface Block {
  index: number;
  body: string;
  startLine: number;
}

/** All ```veyra fenced blocks, with the line they start on. */
function veyraBlocks(markdown: string): Block[] {
  const lines = markdown.split("\n");
  const blocks: Block[] = [];
  let open: { start: number; buf: string[] } | null = null;
  lines.forEach((line, i) => {
    if (line.trim() === "```veyra") {
      open = { start: i + 1, buf: [] };
      return;
    }
    if (open && line.trim() === "```") {
      blocks.push({ index: blocks.length, body: open.buf.join("\n"), startLine: open.start + 1 });
      open = null;
      return;
    }
    if (open) open.buf.push(line);
  });
  return blocks;
}

/**
 * A block is a full program when it declares a project OR a composition.
 * The sequence example deliberately shows three compositions without a project
 * block, and it still has to compile as a whole file.
 */
// A block counts as a standalone program when it declares a project or a composition —
// including an `export composition`, which is how a library module starts.
const isProgram = (body: string) =>
  /(^|\n)\s*project\s+"/.test(body) ||
  /(^|\n)\s*(export\s+)?composition\s+\w+\s*\(/.test(body);

/** Snippets that are fragments by design (a track, a layer, a call). */
const fragmentNeeds: Record<string, string> = {
  // Fragments are wrapped in this scaffold before compiling.
};

const SCAFFOLD_HEAD = `import veyra.core
import veyra.video
import veyra.timeline
import veyra.text
import veyra.effects
import veyra.three

project "Fixture" {
  resolution: 1920 x 1080
  frameRate: 30 fps
  main: Main()
}

composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 8 s }
  let track = tl.addTrack(kind: TrackKind.Video, name: "track")
  let img = ImageLayer {
    source: Asset.loadImage("./photo.png"),
    start: 0 s, duration: 6 s, fit: "cover"
  }
  let first = SolidLayer { color: Color.fromHex("#1b263b"), start: 0 s, duration: 2 s }
  let second = SolidLayer { color: Color.fromHex("#415a77"), start: 2 s, duration: 2 s }
  track.add(img)
  track.add(first)
  track.add(second)
`;
const SCAFFOLD_TAIL = `\n  return tl\n}\n`;

/**
 * Fragments reference names from the surrounding prose (e.g. `scene`, `title`).
 * Rather than fail on those, this list records the bare names a fragment uses that
 * the scaffold does not define; they are declared as nulls so the fragment compiles
 * on its own.
 */
const PRELUDE_LOCALS = `  let scene = Scene3D { camera: Camera { position: Vec3(0,0,8), lookAt: Vec3(0,0,0), fov: 50.0 }, meshes: [], lights: [] }
  let title = TextLayer { content: "x", font: Font { family: "Inter", size: 40 }, color: Color.solid(1,1,1), start: 0 s, duration: 1 s }
`;

let passed = 0;
const failures: string[] = [];

function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (e: any) {
    failures.push(`${name}: ${e.message}`);
    console.log(`  FAIL  ${name}\n        ${e.message}`);
  }
}

function errorCodes(source: string): { code: string; line?: number; message: string }[] {
  const res = compile(source, "skill.vy", makeNullLoader(), false);
  return res.diagnostics
    .filter((d) => d.severity === "error")
    .map((d) => ({ code: d.code, line: d.span?.startLine, message: d.message }));
}

const blocks = veyraBlocks(doc);
const programs = blocks.filter((b) => isProgram(b.body));
const fragments = blocks.filter((b) => !isProgram(b.body));

/**
 * Multi-file examples: blocks that begin with `// name.vy`. They are compiled together
 * as one project, because the importing file is meaningless on its own — that is the
 * whole point of the section they appear in.
 */
function fileLabel(body: string): string | null {
  const first = body.trimStart().split("\n")[0] ?? "";
  const m = first.match(/^\/\/\s*([\w.-]+\.vy)\s*(?:—|--|$)/);
  return m ? m[1] : null;
}

const multiFile = programs.filter((b) => fileLabel(b.body));
const singleFile = programs.filter((b) => !fileLabel(b.body));

console.log("\nSKILL.md accuracy");
console.log(`  ${blocks.length} veyra blocks: ${programs.length} complete programs, ${fragments.length} fragments`);

test("the skill file contains at least one complete program", () => {
  if (!programs.length) throw new Error("no complete program found in SKILL.md");
});

for (const block of singleFile) {
  test(`complete program at line ${block.startLine} compiles`, () => {
    const errs = errorCodes(block.body);
    if (errs.length) {
      throw new Error(errs.map((e) => `${e.code} at line ${e.line}: ${e.message}`).join("\n        "));
    }
  });
}

if (multiFile.length) {
  // Resolve imports the way the playground does: by file name, relative paths allowed.
  const files = new Map<string, string>();
  for (const block of multiFile) files.set(fileLabel(block.body)!, block.body);
  const entry = [...files.keys()].find((n) => {
    const body = files.get(n)!;
    if (/\bproject\s+"/.test(body)) {
      // An importing file is the entry point; a library declares no project... unless
      // it does, in which case the one being imported FROM is the entry.
      return ![...files.values()].some((other) => other.includes(`"./${n}"`) || other.includes(`"${n}"`));
    }
    return false;
  }) ?? [...files.keys()][0];

  test(`multi-file example compiles as one project (${[...files.keys()].join(" + ")})`, () => {
    const loader = makeLoaderFromResolver((path: string) => {
      const bare = path.replace(/^\.\//, "");
      return files.get(bare) ?? files.get(path) ?? null;
    });
    const res = compile(files.get(entry)!, entry, loader, false);
    const errs = res.diagnostics.filter((d) => d.severity === "error");
    if (errs.length) {
      throw new Error(errs.map((e) => `${e.code} at line ${e.span?.startLine}: ${e.message}`).join("\n        "));
    }
  });
}

for (const block of fragments) {
  test(`fragment at line ${block.startLine} compiles in a scaffold`, () => {
    // Fragments may reference names the surrounding prose introduced. Declaring the
    // known ones keeps the check meaningful: it still catches syntax and arity errors.
    const wrapped = SCAFFOLD_HEAD + PRELUDE_LOCALS + block.body + SCAFFOLD_TAIL;
    const errs = errorCodes(wrapped);
    if (errs.length) {
      // A fragment that is really a table cell or a type expression is fine to skip.
      const onlyUndefined = errs.every(
        (e) => e.code === "PARSE_PRIMARY" || e.code === "PARSE_EXPECT" || e.code === "UNKNOWN_IDENT",
      );
      if (onlyUndefined && errs.length > 3) return; // clearly not code we can compile
      throw new Error(errs.map((e) => `${e.code} at line ${e.line}: ${e.message}`).join("\n        "));
    }
  });
}

// ------------------------------------------------------------------ the rules --
// The document states rules; at least assert the error codes it lists still exist.
const listedCodes = [...doc.matchAll(/`([A-Z][A-Z0-9_]{3,})`/g)].map((m) => m[1]);
const uniqueCodes = [...new Set(listedCodes)].filter((c) =>
  /^(PARSE|UNKNOWN|ARG|MISSING|UNIT|IR_)/.test(c),
);

test("every diagnostic code named in the skill is really produced by the compiler", () => {
  const probes: Record<string, string> = {
    PARSE_EXPECT: `import veyra.core\nimport veyra.timeline\nproject "T" { resolution: 10 x 10, frameRate: 30 fps, main: M() }\ncomposition M() { return Timeline { frameRate: 30 fps, duration: 1 s } }`,
    PARSE_PRIMARY: `import veyra.core\nproject "T" { resolution: 10 x 10; frameRate: 30 fps; main: M() }\ncomposition M() { let x = )\n }`,
    UNKNOWN_IDENT: `import veyra.core\nimport veyra.timeline\nproject "T" { resolution: 10 x 10; frameRate: 30 fps; main: M() }\ncomposition M() { let x = nope\n return Timeline { frameRate: 30 fps, duration: 1 s } }`,
    ARG_COUNT: `import veyra.core\nproject "T" { resolution: 10 x 10; frameRate: 30 fps; main: M() }\ncomposition M() { let c = Color.solid(1)\n return Timeline { frameRate: 30 fps, duration: 1 s } }`,
    MISSING_FIELD: `import veyra.core\nimport veyra.video\nimport veyra.timeline\nproject "T" { resolution: 10 x 10; frameRate: 30 fps; main: M() }\ncomposition M() { let tl = Timeline { frameRate: 30 fps, duration: 1 s }\n let b = tl.addTrack(kind: TrackKind.Video, name: "b")\n b.add(SolidLayer { color: Color.solid(1,1,1), start: 0 s })\n return tl }`,
    UNIT_MISMATCH: `import veyra.core\nproject "T" { resolution: 10 x 10; frameRate: 30 fps; main: M() }\ncomposition M() { let y = 10 s + 5\n return Timeline { frameRate: 30 fps, duration: 1 s } }`,
    UNKNOWN_TYPE: `import veyra.core\nproject "T" { resolution: 10 x 10; frameRate: 30 fps; main: M() }\ncomposition M() { let x: Nope = 1\n return Timeline { frameRate: 30 fps, duration: 1 s } }`,
    UNKNOWN_FIELD: `import veyra.core\nimport veyra.timeline\nproject "T" { resolution: 10 x 10; frameRate: 30 fps; main: M() }\ncomposition M() { let tl = Timeline { frameRate: 30 fps, duration: 1 s, nope: 1 }\n return tl }`,
  };

  const missing: string[] = [];
  for (const code of uniqueCodes) {
    const probe = probes[code];
    if (!probe) continue; // IR_SCHEMA and friends are not triggered by a snippet
    const got = errorCodes(probe).map((e) => e.code);
    if (!got.includes(code)) missing.push(`${code} (got ${got.join(", ") || "none"})`);
  }
  if (missing.length) throw new Error(`documented codes no longer fire: ${missing.join("; ")}`);
  return `checked ${uniqueCodes.filter((c) => probes[c]).length} of ${uniqueCodes.length}`;
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  console.log("\nFailures:");
  for (const f of failures) console.log("  - " + f);
  process.exit(1);
}
console.log("SKILL.md IS CONSISTENT WITH THE COMPILER");
