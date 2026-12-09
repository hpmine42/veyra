// `veyra validate` CLI (M0). Validates Veyra sources: parses, type-checks, lowers
// to IR, and validates the IR against the vyir/1 schema. Exits non-zero on errors.

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { compile, makeLoader } from "../../compiler/src/index.ts";
import type { Diagnostic } from "../../core/src/types.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../../..");

function collectVy(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    const st = statSync(p);
    if (st.isDirectory()) collectVy(p, out);
    else if (e.endsWith(".vy")) out.push(p);
  }
  return out;
}

function printDiag(d: Diagnostic, indent = "    ") {
  const loc = d.span ? ` [${d.span.file}:${d.span.startLine}:${d.span.startCol}]` : "";
  console.log(`${indent}${d.severity.toUpperCase()} ${d.code}: ${d.message}${loc}`);
  if (d.suggestedFix) console.log(`${indent}  → suggested fix: ${d.suggestedFix}`);
}

function validateFiles(files: string[]): number {
  const loader = makeLoader(ROOT);
  let totalErr = 0;
  let totalWarn = 0;
  console.log(`Veyra validator — checking ${files.length} file(s)\n`);
  for (const f of files.sort()) {
    const rel = f.replace(ROOT + "/", "");
    const src = readFileSync(f, "utf8");
    const res = compile(src, f, loader);
    const errs = res.diagnostics.filter((d) => d.severity === "error");
    const warns = res.diagnostics.filter((d) => d.severity !== "error");
    totalErr += errs.length;
    totalWarn += warns.length;
    const status = errs.length ? `FAIL (${errs.length} err, ${warns.length} warn)` : `OK (${warns.length} warn)`;
    console.log(`• ${rel.padEnd(34)} ${status}`);
    if (errs.length) errs.forEach((d) => printDiag(d));
    if (warns.length && !errs.length) warns.slice(0, 4).forEach((d) => printDiag(d));
    if (errs.length === 0 && res.ir) {
      console.log(`    → IR: vyir ${res.ir.vyir}, ${Object.keys(res.ir.compositions).length} composition(s), ` +
        `schema ${res.schemaValid ? "valid" : "INVALID"}`);
      if (res.schemaErrors) res.schemaErrors.slice(0, 3).forEach((m) => console.log("      schema: " + m));
    }
  }
  console.log(`\nSummary: ${files.length} files, ${totalErr} errors, ${totalWarn} warnings.`);
  return totalErr;
}

function runSelfTest(): number {
  console.log("Self-test: documented diagnostic codes\n");
  const loader = makeLoader(ROOT);
  const header = `import veyra.core\nimport veyra.video\nimport veyra.timeline\nimport veyra.text\n`;

  const cases: { name: string; src: string; expect: string }[] = [
    {
      name: "UNKNOWN_IDENT",
      src: `project "T" { resolution: 1920 x 1080; frameRate: 30 fps; main: Main() }\ncomposition Main() {\n  let x = undefinedThing\n  return Timeline { frameRate: 30 fps, duration: 1 s }\n}`,
      expect: "UNKNOWN_IDENT",
    },
    {
      name: "UNIT_MISMATCH",
      src: `project "T" { resolution: 1920 x 1080; frameRate: 30 fps; main: Main() }\ncomposition Main() {\n  let y = 10 s + 5\n  return Timeline { frameRate: 30 fps, duration: 1 s }\n}`,
      expect: "UNIT_MISMATCH",
    },
    {
      name: "MISSING_FIELD",
      src: `import veyra.video\nimport veyra.timeline\nproject "T" { resolution: 1920 x 1080; frameRate: 30 fps; main: Main() }\ncomposition Main() {\n  let tl = Timeline { frameRate: 30 fps, duration: 1 s }\n  let b = tl.addTrack(kind: TrackKind.Video, name: "b")\n  b.add(SolidLayer { color: Color.solid(1,1,1), start: 0 s })\n  return tl\n}`,
      expect: "MISSING_FIELD",
    },
    {
      name: "ARG_COUNT",
      src: `import veyra.core\nproject "T" { resolution: 1920 x 1080; frameRate: 30 fps; main: Main() }\ncomposition Main() {\n  let c = Color.solid(1, 2)\n  return Timeline { frameRate: 30 fps, duration: 1 s }\n}`,
      expect: "ARG_COUNT",
    },
    {
      name: "UNKNOWN_TYPE",
      src: `project "T" { resolution: 1920 x 1080; frameRate: 30 fps; main: Main() }\ncomposition Main() {\n  let x: NoSuchType = 1\n  return Timeline { frameRate: 30 fps, duration: 1 s }\n}`,
      expect: "UNKNOWN_TYPE",
    },
  ];

  let failures = 0;
  for (const c of cases) {
    const res = compile(header + c.src, "<selftest>", loader, false);
    const codes = res.diagnostics.map((d) => d.code);
    const ok = codes.includes(c.expect);
    console.log(`${ok ? "PASS" : "FAIL"}  ${c.name.padEnd(18)} expected ${c.expect}  got [${codes.join(", ")}]`);
    if (!ok) failures++;
  }
  // Also assert a correct program yields no errors
  const good = compile(header + `project "T" { resolution: 1920 x 1080; frameRate: 30 fps; main: Main() }\ncomposition Main() {\n  let tl = Timeline { frameRate: 30 fps, duration: 2 s }\n  let b = tl.addTrack(kind: TrackKind.Video, name: "b")\n  b.add(SolidLayer { color: Color.solid(1,1,1), start: 0 s, duration: 2 s })\n  return tl\n}`, "<selftest>", loader, false);
  const goodErrs = good.diagnostics.filter((d) => d.severity === "error").length;
  const okGood = goodErrs === 0;
  console.log(`${okGood ? "PASS" : "FAIL"}  clean-program        expected 0 errors  got ${goodErrs}`);
  if (!okGood) failures++;
  console.log(`\nSelf-test: ${failures === 0 ? "ALL PASS" : failures + " FAILURE(S)"}`);
  return failures;
}

const args = process.argv.slice(2);
if (args.includes("--self-test")) {
  process.exit(runSelfTest() === 0 ? 0 : 1);
}
const target = args.find((a) => !a.startsWith("--")) ?? "examples";
const dir = resolve(ROOT, target);
const files = collectVy(dir);
if (!files.length) {
  console.error(`No .vy files found in ${dir}`);
  process.exit(2);
}
process.exit(validateFiles(files) === 0 ? 0 : 1);
