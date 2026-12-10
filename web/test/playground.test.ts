// Playground logic tests — run with: npm run test:web
//
// No DOM implementation is needed: the modules under test only touch `window` and
// `Image` inside functions we do not call here (`loadImageFromBlob`), and
// @napi-rs/canvas stands in for the browser canvas because the runtime only needs
// canvas semantics, not a browser.
//
// This deliberately avoids jsdom. jsdom requires @napi-rs/canvas@^1 and the project
// pins ^0.1, which makes `npm ci` fail with ERESOLVE — a test-only dependency is not
// worth a broken install.
//
// What this proves:
//   1. the compile worker's body produces the same result the CLI would
//   2. render.ts's drawFrame path accepts a canvas-like object and paints pixels
//   3. the samples all survive that round trip
//
// What it does NOT prove: Monaco renders, layout looks right, workers boot in a
// browser. Those need a real browser; see the note printed at the end.

import { createCanvas } from "@napi-rs/canvas";
import { SAMPLES } from "../src/samples.ts";
import { compile, makeNullLoader } from "../../packages/compiler/src/index.ts";
import { projectDuration } from "../../packages/runtime/src/index.ts";

// Minimal stubs for the globals the browser modules reference at call time. If a test
// ever needs real DOM behaviour, that is the signal to add a DOM *and* accept its
// dependency cost — not before.
(globalThis as any).window ??= globalThis;
(globalThis as any).Image ??= class {
  width = 0;
  height = 0;
  src = "";
};

let pass = 0;
let fail = 0;
function check(name: string, fn: () => void | Promise<void>) {
  return (async () => {
    try {
      await fn();
      console.log(`  PASS  ${name}`);
      pass++;
    } catch (e: any) {
      console.log(`  FAIL  ${name}\n        ${e.message}`);
      fail++;
    }
  })();
}

/** Re-implements the worker's response shape to verify it end to end. */
function workerBody(source: string) {
  const started = performance.now();
  const result = compile(source, "playground.vy", makeNullLoader(), true);
  const diagnostics = result.diagnostics.map((d) => ({
    code: d.code,
    severity: d.severity,
    message: d.message,
    line: d.span?.startLine,
    column: d.span?.startCol,
  }));
  const ok = !diagnostics.some((d) => d.severity === "error") && !!result.ir;
  return {
    ok,
    diagnostics,
    ir: result.ir,
    durationFrames: result.ir ? projectDuration(result.ir) : undefined,
    elapsedMs: performance.now() - started,
  };
}

/** A canvas-like adapter: the runtime needs canvas semantics, jsdom has none. */
function makeCanvasLike(width: number, height: number) {
  const canvas = createCanvas(width, height);
  const target: any = canvas;
  // render.ts calls getContext("2d") and toBlob; napi-rs canvas has the first.
  return { canvas, ctx: target.getContext("2d"), target };
}

async function main() {
  console.log("\nWeb app logic (no browser)");

  await check("every sample compiles in the worker's code path", () => {
    for (const s of SAMPLES) {
      const r = workerBody(s.source);
      if (!r.ok) {
        const errs = r.diagnostics.filter((d) => d.severity === "error");
        throw new Error(`${s.id}: ${errs.map((e) => `${e.code} L${e.line}`).join(", ")}`);
      }
      if (!r.durationFrames || r.durationFrames < 1) throw new Error(`${s.id}: no duration`);
    }
    console.log(`        ${SAMPLES.length} samples ok`);
  });

  await check("a syntax error is reported with a line number", () => {
    const r = workerBody(SAMPLES[0].source.replace("let tl =", "let tl = ="));
    if (r.ok) throw new Error("broken source compiled successfully");
    const withLine = r.diagnostics.filter((d) => d.severity === "error" && d.line !== undefined);
    if (!withLine.length) throw new Error(`no diagnostic carried a line: ${JSON.stringify(r.diagnostics)}`);
    console.log(`        ${withLine[0].code} at line ${withLine[0].line}`);
  });

  await check("an unknown identifier is reported", () => {
    const r = workerBody(SAMPLES[0].source.replace("Color.fromHex(\"#0b1120\")", "NotAColor(1)"));
    if (r.ok) throw new Error("unknown identifier compiled");
    console.log(`        ${r.diagnostics.find((d) => d.severity === "error")?.code}`);
  });

  await check("a bare unknown call is an ERROR, not a warning (regression)", () => {
    // The playground surfaced this: `NotAColor(1)` used to be a warning, so a program
    // with an undefined constructor compiled "successfully" and rendered nonsense.
    const r = workerBody(SAMPLES[0].source.replace('Color.fromHex("#0b1120")', "NotAColor(1)"));
    if (r.ok) throw new Error("unknown call still compiles");
    const err = r.diagnostics.find((d) => d.severity === "error" && d.code === "UNKNOWN_IDENT");
    if (!err) throw new Error(`expected UNKNOWN_IDENT error, got ${JSON.stringify(r.diagnostics)}`);

    // A method on an untyped value must stay a warning, so one bad type does not
    // cascade into a wall of errors.
    const method = workerBody(SAMPLES[0].source.replace(
      "base.add(title)",
      'base.add(title)\n  unknownThing.someMethod(1)',
    ));
    const warnings = method.diagnostics.filter((d) => d.code === "CALL_UNRESOLVED");
    if (!warnings.length) throw new Error("method on unknown receiver should warn");
    console.log(`        ${err.code} for a bare call, ${warnings[0].code} for a method`);
  });

  await check("render.ts paints a frame through a canvas-like target", async () => {
    // Import lazily so the DOM globals above are installed first.
    const { drawFrame, resourcesFrom, frameSize } = await import("../src/render.ts");
    const r = workerBody(SAMPLES[0].source);
    const ir = r.ir!;
    const { width, height } = frameSize(ir);
    const { ctx } = makeCanvasLike(width, height);

    // drawFrame expects an HTMLCanvasElement; the runtime only needs canvas semantics,
    // so hand it a shim that reports the right size and forwards to napi-rs.
    const shim: any = {
      width,
      height,
      getContext: () => ctx,
    };
    drawFrame(shim, ir, 45, resourcesFrom({}));

    const data = ctx.getImageData(0, 0, width, height).data;
    let nonBackground = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (Math.abs(data[i] - 11) > 12 || Math.abs(data[i + 2] - 32) > 12) nonBackground++;
    }
    if (nonBackground < 2000) throw new Error(`frame looks empty (${nonBackground} differing pixels)`);
    console.log(`        ${nonBackground} content pixels at 1280x720`);
  });

  await check("image assets are collected for the upload UI", async () => {
    const { collectImageAssets } = await import("../src/render.ts");
    const withImage = `import veyra.core
import veyra.video
import veyra.timeline
project "A" { resolution: 640 x 360; frameRate: 30 fps; main: Main() }
composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 1 s }
  let t = tl.addTrack(kind: TrackKind.Video, name: "t")
  t.add(ImageLayer { source: Asset.loadImage("hero.png"), start: 0 s, duration: 1 s })
  return tl
}`;
    const r = workerBody(withImage);
    if (!r.ok) throw new Error(`sample failed: ${JSON.stringify(r.diagnostics)}`);
    const assets = collectImageAssets(r.ir!);
    if (assets.length !== 1) throw new Error(`expected 1 image asset, got ${assets.length}`);
    console.log(`        ${assets.length} asset → one upload control`);
  });

  await check("hidden elements stay hidden despite their display rules", async () => {
    // Regression test for a real bug: `.progress-overlay { display: grid }` is an
    // author declaration, so it beats the UA stylesheet's `[hidden] { display: none }`.
    // The progress overlay therefore rendered on every page load, permanently showing
    // its default title "Recording". `.empty` and `.assets` had the same defect.
    //
    // The fix is a single `[hidden] { display: none !important }` rule. Assert on the
    // source of that rule rather than on a rendering, because no CSS engine runs here.
    const { readFileSync } = await import("node:fs");
    // Strip comments first: the rule's own explanation mentions `[hidden]{display:none}`,
    // and matching that text instead of the declaration would make this test lie.
    const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "");

    const hideRule = css.match(/\[hidden\]\s*\{[^}]*\}/)?.[0] ?? "";
    if (!/display\s*:\s*none/.test(hideRule)) {
      throw new Error("styles.css has no [hidden] display:none rule");
    }
    if (!/!important/.test(hideRule)) {
      throw new Error("[hidden] rule must use !important — author `display` declarations win otherwise");
    }

    // Every element the page hides with the attribute must be covered by that rule,
    // and no per-element patch should be needed.
    const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
    const hiddenIds = [...html.matchAll(/id="([^"]+)"[^>]*\shidden(?=[\s>])/g)].map((m) => m[1]);
    if (hiddenIds.length < 3) throw new Error(`expected several hidden elements, found ${hiddenIds.length}`);

    // The bug specifically hits classes with a display declaration.
    for (const cls of ["progress-overlay", "empty", "assets"]) {
      const rule = css.match(new RegExp(`\\.${cls}\\s*\\{[^}]*\\}`))?.[0] ?? "";
      if (!/display\s*:/.test(rule)) continue;
      if (!/!important/.test(hideRule)) throw new Error(`.${cls} sets display but [hidden] is not !important`);
    }

    console.log(`        ${hiddenIds.join(", ")} are hidden by one rule`);
  });

  await check("the transport button swaps to a pause icon while playing", async () => {
    // Regression test for a real report: the button kept its play triangle and only
    // tinted itself, which reads as a highlighted play button, not a pause control.
    const { readFileSync } = await import("node:fs");
    const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
    const main = readFileSync(new URL("../src/main.ts", import.meta.url), "utf8");

    const playIcon = /id="play-icon"/.test(html);
    const pauseIcon = /id="pause-icon"/.test(html);
    if (!playIcon || !pauseIcon) throw new Error("both a play and a pause icon must exist in the markup");

    // The pause icon is two bars; the play icon is a triangle.
    const pauseBlock = html.match(/id="pause-icon"[\s\S]*?<\/svg>/)?.[0] ?? "";
    if (!/rect/.test(pauseBlock)) throw new Error("pause icon should be drawn as two bars");
    if (/path/.test(pauseBlock) && !/rect/.test(pauseBlock)) throw new Error("pause icon looks like a triangle");

    // One function owns the swap, and it toggles both icons.
    if (!/function syncPlayButton/.test(main)) throw new Error("expected a single syncPlayButton()");
    if (!/playIcon\.hidden\s*=\s*playing/.test(main)) throw new Error("play icon must hide while playing");
    if (!/pauseIcon\.hidden\s*=\s*!playing/.test(main)) throw new Error("pause icon must show while playing");
    if (!/aria-label.*Pause/s.test(main)) throw new Error("aria-label must switch to Pause");
    console.log("        play/pause icons swap through one function");
  });

  await check("a project split across files compiles", async () => {
    // The worker used to compile with makeNullLoader(), so any program importing a
    // local file failed with "cannot resolve" and no hint that multi-file was
    // unsupported. Files now travel to the worker and are resolved there.
    const { compile, makeLoaderFromResolver } = await import("../../packages/compiler/src/index.ts");

    const lib = `import veyra.core
import veyra.timeline
import veyra.video
export composition Card(fill: string) {
  let tl = Timeline { frameRate: 30 fps, duration: 1 s }
  let t = tl.addTrack(kind: TrackKind.Video, name: "bg")
  t.add(SolidLayer { color: Color.fromHex(fill), start: 0 s, duration: 1 s })
  return tl
}`;
    const main = `import veyra.core
import veyra.timeline
import veyra.video
import { Card } from "./lib.vy"
project "P" { resolution: 320 x 180; frameRate: 30 fps; main: Main() }
composition Main() {
  let tl = Sequence { frameRate: 30 fps, compositions: [Card("#ff0000")] }
  return tl
}`;

    const files: Record<string, string> = { "lib.vy": lib };
    const loader = makeLoaderFromResolver((p: string) => files[p.replace(/^\.\//, "")] ?? null);
    const res: any = compile(main, "playground.vy", loader, true);
    const errors = res.diagnostics.filter((d: any) => d.severity === "error");
    if (errors.length) throw new Error(`expected a clean compile, got ${errors[0].code}: ${errors[0].message}`);
    if (!res.ir) throw new Error("no IR for the multi-file program");

    // Without the extra file the import cannot resolve: this is the behaviour the
    // worker produced for every project before the change.
    const bare = compile(main, "playground.vy", makeLoaderFromResolver(() => null), true);
    if (!bare.diagnostics.some((d: any) => d.severity === "error")) {
      throw new Error("an unresolved local import should be an error");
    }
    console.log("        import { Card } from \"./lib.vy\" resolves; missing file errors");
  });

  await check("editing an imported file recompiles with the new content", async () => {
    // The module cache was module-global and keyed by import path alone. Editing an
    // imported file and recompiling kept serving the first version, so the preview
    // silently disagreed with the editor.
    const { compile, makeLoaderFromResolver } = await import("../../packages/compiler/src/index.ts");

    const lib = (hex: string) => `import veyra.core
import veyra.timeline
import veyra.video
export composition Card() {
  let tl = Timeline { frameRate: 30 fps, duration: 1 s }
  let t = tl.addTrack(kind: TrackKind.Video, name: "bg")
  t.add(SolidLayer { color: Color.fromHex("${hex}"), start: 0 s, duration: 1 s })
  return tl
}`;
    const main = `import veyra.core
import veyra.timeline
import veyra.video
import { Card } from "./lib.vy"
project "P" { resolution: 320 x 180; frameRate: 30 fps; main: Main() }
composition Main() { let tl = Sequence { frameRate: 30 fps, compositions: [Card()] } return tl }`;

    const colourAfterCompiling = (hex: string): string => {
      const res: any = compile(main, "playground.vy", makeLoaderFromResolver(() => lib(hex)), true);
      return JSON.stringify(res.ir).match(/#[0-9a-f]{6}/i)?.[0] ?? "none";
    };

    const first = colourAfterCompiling("#ff0000");
    const second = colourAfterCompiling("#00ff00");
    if (first === second) throw new Error(`recompiling reused the stale module: still ${second}`);
    if (second !== "#00ff00") throw new Error(`expected the edited colour, got ${second}`);
    console.log(`        ${first} then ${second} — the edit is visible`);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  console.log("\nNot covered here (needs a real browser): Monaco rendering, worker boot, layout.");
  if (fail) process.exit(1);
}

main();
