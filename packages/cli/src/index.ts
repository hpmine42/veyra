// Veyra CLI.
//
//   veyra validate [dir]         parse, type-check, lower, schema-validate
//   veyra render <file> [...]    render frames to PNG (M1)
//   veyra --self-test            assert the documented diagnostics still fire

import { readFileSync, readdirSync, statSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { compile } from "../../compiler/src/index.ts";
import { makeLoader } from "../../compiler/src/node-io.ts";
import type { Diagnostic, VeyraIR } from "../../core/src/types.ts";
import { projectDuration } from "../../runtime/src/index.ts";
import { renderPng, exportFrames } from "../../runtime/src/export.ts";
import { loadAssets } from "../../runtime/src/assets.ts";
import { exportVideo, detectFfmpeg } from "../../runtime/src/video-export.ts";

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

/** `veyra render <file> [--frame N | --out DIR] [--step N] [--from A] [--to B]` */
async function runRender(argv: string[]): Promise<number> {
  // Flags that consume a value; everything else that does not start with "--" is a
  // positional argument. Without tracking consumed values, "--out out/seq" made
  // "out/seq" look like the source file.
  const VALUE_FLAGS = new Set([
    "--frame", "--out", "--step", "--from", "--to", "--pattern",
    "--video", "--crf", "--container",
  ]);
  const values = new Map<string, string>();
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (VALUE_FLAGS.has(a)) {
      values.set(a, argv[i + 1]);
      i++;
    } else if (a.startsWith("--")) {
      values.set(a, "true");
    } else {
      positional.push(a);
    }
  }
  const flag = (name: string) => values.get(name);
  const file = positional[0];
  if (!file) {
    console.error(
      "usage: veyra render <file.vy> [--frame N] [--out DIR] [--step N] [--from A] [--to B]\n" +
      "       veyra render <file.vy> --video out.mp4 [--crf 18] [--container mp4|webm]",
    );
    return 2;
  }

  const path = resolve(ROOT, file);
  if (!existsSync(path)) {
    console.error(`No such file: ${path}`);
    return 2;
  }

  const res = compile(readFileSync(path, "utf8"), path, makeLoader(ROOT));
  const errs = res.diagnostics.filter((d) => d.severity === "error");
  if (errs.length || !res.ir) {
    errs.forEach((d) => printDiag(d));
    console.error(`\nRefusing to render: ${errs.length} error(s).`);
    return 1;
  }
  if (!res.schemaValid) {
    console.error("Refusing to render: IR failed schema validation.");
    res.schemaErrors?.slice(0, 5).forEach((m) => console.error("  " + m));
    return 1;
  }

  const ir: VeyraIR = res.ir;
  const duration = projectDuration(ir);
  const res_ = ir.project.resolution;
  console.log(`Veyra render — ${file.replace(ROOT + "/", "")}`);
  console.log(`  ${res_.width}x${res_.height} @ ${ir.project.frameRate} fps, ${duration} frames`);

  // Assets resolve relative to the .vy file, so a project is relocatable.
  const assets = await loadAssets(ir, { baseDir: dirname(path) });
  if (assets.loaded) console.log(`  loaded ${assets.loaded} image asset(s)`);
  for (const u of assets.unresolved) {
    console.log(`  asset ${u.id} unresolved (${u.reason}) — placeholder will be drawn`);
  }

  // ---- video: one call renders the timeline and pipes it through ffmpeg ----------
  const videoOut = flag("--video");
  if (videoOut !== undefined) {
    const ffmpeg = detectFfmpeg();
    if (!ffmpeg.available) {
      console.error(
        "ffmpeg is not installed, so --video cannot run.\n" +
        "  Install ffmpeg, or use the browser playground (npm run dev:web), " +
        "which records WebM/MP4 without any external binary.",
      );
      return 2;
    }
    const outFile = resolve(ROOT, videoOut);
    mkdirSync(dirname(outFile), { recursive: true });
    const container = (flag("--container") ?? (outFile.endsWith(".webm") ? "webm" : "mp4")) as "mp4" | "webm";
    console.log(`  encoding ${duration} frames with ffmpeg ${ffmpeg.version ?? ""} → ${videoOut}`);

    const result = await exportVideo(ir, {
      outFile,
      container,
      crf: flag("--crf") ? Number(flag("--crf")) : undefined,
      resources: assets.resources,
      onProgress: (frame: number, total: number) => {
        if (frame % 30 === 0 || frame === total) process.stdout.write(`  frame ${frame}/${total}\r`);
      },
    });
    process.stdout.write(" ".repeat(40) + "\r");
    console.log(`  wrote ${videoOut} (${(result.bytes / 1024 / 1024).toFixed(2)} MB, ${result.width}x${result.height} @ ${result.fps} fps)`);
    return 0;
  }

  const single = flag("--frame");
  if (single !== undefined) {
    const frame = Number(single);
    if (!Number.isFinite(frame)) {
      console.error(`--frame expects a number, got "${single}"`);
      return 2;
    }
    const out = flag("--out");
    if (out) {
      const dir = resolve(ROOT, out);
      mkdirSync(dir, { recursive: true });
      const outPath = join(dir, `frame_${String(frame).padStart(String(duration).length, "0")}.png`);
      writeFileSync(outPath, renderPng(ir, frame, assets.resources));
      console.log(`  wrote ${outPath.replace(ROOT + "/", "")}`);
    } else {
      const png = renderPng(ir, frame, assets.resources);
      const outPath = resolve(ROOT, `frame_${frame}.png`);
      writeFileSync(outPath, png);
      console.log(`  wrote ${outPath.replace(ROOT + "/", "")} (${png.length} bytes)`);
    }
    return 0;
  }

  const outDir = resolve(ROOT, flag("--out") ?? "out/frames");
  const result = exportFrames(ir, {
    outDir,
    resources: assets.resources,
    from: flag("--from") ? Number(flag("--from")) : undefined,
    to: flag("--to") ? Number(flag("--to")) : undefined,
    step: flag("--step") ? Number(flag("--step")) : undefined,
    onFrame: (f: number) => {
      if (f % 30 === 0 || f === duration - 1) process.stdout.write(`  frame ${f}/${duration - 1}\r`);
    },
  });
  process.stdout.write(" ".repeat(40) + "\r");
  console.log(`  wrote ${result.files.length} PNG(s) to ${outDir.replace(ROOT + "/", "")}`);
  console.log(`  frames ${result.frames[0] ?? "-"}..${result.frames[result.frames.length - 1] ?? "-"}`);
  return 0;
}

const args = process.argv.slice(2);
if (args[0] === "render") {
  // Top-level await keeps the CLI linear; the render path needs async asset loading.
  process.exit(await runRender(args.slice(1)));
}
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
