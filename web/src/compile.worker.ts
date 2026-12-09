// Compile worker.
//
// Runs the real compiler (the same packages/cli uses) inside a Web Worker so typing
// never blocks the UI thread. Nothing is reimplemented here: this file is glue.
//
// Veyra programs in the playground are single-file (imports of `veyra.*` modules are
// language built-ins, not local files), so the loader never has to resolve anything.

import { compile, makeNullLoader } from "../../packages/compiler/src/index.ts";
import { projectDuration } from "../../packages/runtime/src/index.ts";
import type { CompileResult } from "../../packages/compiler/src/index.ts";

export interface WorkerRequest {
  id: number;
  source: string;
}

export interface WorkerResponse {
  id: number;
  ok: boolean;
  diagnostics: Array<{
    code: string;
    severity: string;
    message: string;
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

ctx.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const { id, source } = event.data;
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
    result = compile(source, "playground.vy", makeNullLoader(), true);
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
