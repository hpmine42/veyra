// Compile worker.
//
// Runs the real compiler (the same packages/cli uses) inside a Web Worker so typing
// never blocks the UI thread. Nothing is reimplemented here: this file is glue.
//
// A project can span several files. `import veyra.*` resolves to language built-ins,
// but `import "./lib.vy"` is a real file, and the compiler asks the loader for it.
// The playground keeps those extra files in a map and the loader reads from there —
// without it, any program that imports a local module failed to compile with no
// explanation beyond "cannot resolve".

import { compile, makeLoaderFromResolver } from "../../packages/compiler/src/index.ts";
import { projectDuration } from "../../packages/runtime/src/index.ts";
import type { CompileResult } from "../../packages/compiler/src/index.ts";

export interface WorkerRequest {
  id: number;
  /** The file being edited. */
  source: string;
  /** Other project files, keyed by the path used in import statements. */
  files?: Record<string, string>;
}

export interface WorkerResponse {
  id: number;
  ok: boolean;
  diagnostics: Array<{
    code: string;
    severity: string;
    message: string;
    /** The file the span came from; absent for whole-program problems. */
    file?: string;
    line?: number;
    column?: number;
    endLine?: number;
    endColumn?: number;
    suggestedFix?: string;
    notes?: string[];
  }>;
  /** Frames in the main composition, when compilation produced an IR. */
  durationFrames?: number;
  width?: number;
  height?: number;
  fps?: number;
  /** The IR, transferred to the main thread to drive the preview. */
  ir?: unknown;
  elapsedMs: number;
}

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (msg: WorkerResponse, transfer?: Transferable[]) => void;
};

/**
 * Resolve an import against the project's file map.
 *
 * Import paths are written relative to the importing file, so the lookup tries the
 * path as written, then normalises away "./" and "../" segments. A file may also be
 * addressed by its bare name, which is what a user gets when they drop several files
 * whose imports were written for a flat directory.
 */
function makeProjectLoader(files: Record<string, string> | undefined, mainFile: string) {
  const normalise = (path: string): string => {
    const out: string[] = [];
    for (const part of path.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") out.pop();
      else out.push(part);
    }
    return out.join("/");
  };

  if (!files || Object.keys(files).length === 0) {
    return makeLoaderFromResolver(() => null);
  }

  return makeLoaderFromResolver((importPath: string) => {
    const candidates = [normalise(importPath), normalise(`${mainFile}/${importPath}`)];
    // Last resort: match on the bare file name, so a flat set of dropped files works
    // even when their imports were written as "./lib.vy" and they sit at another path.
    const bare = importPath.split("/").pop() ?? importPath;
    for (const candidate of candidates) {
      if (files[candidate] !== undefined) return files[candidate];
    }
    for (const [key, value] of Object.entries(files)) {
      if (key.split("/").pop() === bare) return value;
    }
    return null;
  });
}

ctx.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const { id, source, files } = event.data;
  const started = performance.now();

  let result: CompileResult | null = null;
  let ir: unknown;
  let durationFrames: number | undefined;
  let width: number | undefined;
  let height: number | undefined;
  let fps: number | undefined;

  try {
    // Schema validation is on: the playground should refuse to preview an IR that
    // violates vyir/1, exactly like the CLI does.
    result = compile(source, "playground.vy", makeProjectLoader(files, "playground.vy"), true);
  } catch (err: any) {
    ctx.postMessage({
      id,
      ok: false,
      diagnostics: [{
        code: "COMPILER_CRASH",
        severity: "error",
        message: String(err?.message ?? err),
      }],
      elapsedMs: performance.now() - started,
    });
    return;
  }

  if (result.ir) {
    ir = result.ir;
    try {
      durationFrames = projectDuration(result.ir);
      width = result.ir.project.resolution.width;
      height = result.ir.project.resolution.height;
      fps = result.ir.project.frameRate;
    } catch {
      // A fragment IR has no renderable main composition; the UI explains that.
    }
  }

  const diagnostics = result.diagnostics.map((d) => ({
    code: d.code,
    severity: d.severity,
    message: d.message,
    file: d.span?.file,
    line: d.span?.startLine,
    column: d.span?.startCol,
    endLine: d.span?.endLine,
    endColumn: d.span?.endCol,
    suggestedFix: d.suggestedFix,
    notes: d.notes,
  }));

  const ok = !diagnostics.some((d) => d.severity === "error") && !!result.ir;

  const response: WorkerResponse = {
    id,
    ok,
    diagnostics,
    durationFrames,
    width,
    height,
    fps,
    ir,
    elapsedMs: performance.now() - started,
  };

  // Transfer the IR as a structured clone; it can be a few hundred KB.
  ctx.postMessage(response);
};
