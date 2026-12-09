// Veyra runtime entry point (M1).
//
// The runtime is a closed interpreter over vyir/1 (VLS §14.1): it cannot parse
// Veyra source, cannot eval, and cannot touch the network. It receives IR, a
// frame number and a drawing surface, and produces pixels.

import type { CompositionIR, TimelineIR, VeyraIR } from "../../core/src/types.ts";
import { renderTimeline, compositionDuration, locateFrame, type Ctx, type RenderOptions } from "./compositor.ts";

export * from "./compositor.ts";
export * from "./animation.ts";
export * from "./color.ts";
export * from "./layers.ts";

// Node-only modules are NOT re-exported here. The browser build imports this file
// for the compositor, and `export *` from export.ts/assets.ts would bundle
// node:fs and @napi-rs/canvas into it. Node consumers import them directly:
//   import { exportFrames } from "packages/runtime/src/export.ts";
//   import { loadAssets } from "packages/runtime/src/assets.ts";

export interface FrameRequest {
  ir: VeyraIR;
  /** Absolute frame index in `ir.project.main`. */
  frame: number;
  /** Overrides the project's background (used by the PNG exporter). */
  background?: string;
}

export interface RenderResult {
  frame: number;
  durationFrames: number;
  fps: number;
  /** Composition that was actually drawn (differs from main inside a sequence). */
  compositionId: string;
  localFrame: number;
}

/** Background color of the project, as a CSS string. */
export function projectBackground(ir: VeyraIR): string {
  const bg = ir.project.backgroundColor;
  if (!bg) return "#000000";
  if (bg.space === "hex" && typeof bg.value === "string") {
    const v = bg.value.startsWith("#") ? bg.value : `#${bg.value}`;
    return v;
  }
  if (Array.isArray(bg.value)) {
    const [r = 0, g = 0, b = 0, a = 1] = bg.value;
    return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${a})`;
  }
  return "#000000";
}

/** Total frames of the project's main composition. */
export function projectDuration(ir: VeyraIR): number {
  return Math.max(1, compositionDuration(ir, ir.project.main));
}

/**
 * Render one frame into a 2D context that is already sized to the project
 * resolution. Returns what was drawn so callers can build frame-accurate logs.
 */
export function renderFrame(ctx: Ctx, req: FrameRequest, opts: RenderOptions = {}): RenderResult {
  const { ir } = req;
  const durationFrames = projectDuration(ir);
  const frame = Math.max(0, Math.min(Math.round(req.frame), durationFrames - 1));

  // Sequences map an absolute frame onto (child composition, local frame).
  const { compId, localFrame } = locateFrame(ir, ir.project.main, frame);
  const comp: CompositionIR | undefined = ir.compositions[compId];

  const { width, height } = ctx.canvas;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = req.background ?? projectBackground(ir);
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  if (comp?.kind === "timeline" && comp.timeline) {
    const fps = comp.timeline.frameRate || ir.project.frameRate;
    renderTimeline(ctx, comp.timeline, localFrame, fps, opts);
  }

  return {
    frame,
    durationFrames,
    fps: ir.project.frameRate,
    compositionId: compId,
    localFrame,
  };
}

/** Convenience: the timeline a frame of `main` resolves to (used by exporters). */
export function timelineAt(ir: VeyraIR, frame: number): { timeline: TimelineIR; localFrame: number } | null {
  const { compId, localFrame } = locateFrame(ir, ir.project.main, frame);
  const comp = ir.compositions[compId];
  if (comp?.kind !== "timeline" || !comp.timeline) return null;
  return { timeline: comp.timeline, localFrame };
}
