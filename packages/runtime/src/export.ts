// Frame export (M1).
//
// Turns a compiled project into PNG files. The exporter is deliberately simple:
// one deterministic frame at a time, no worker pool, no clock. A later milestone
// can parallelise it and pipe frames into ffmpeg; the contract here is that
// `exportFrames(ir, 7)` twice produces identical bytes.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import type { VeyraIR } from "../../core/src/types.ts";
import { renderFrame, projectDuration } from "./index.ts";
import { loadAssets, type AssetLoadResult } from "./assets.ts";

export interface ExportOptions {
  outDir: string;
  /** First frame (inclusive). Default 0. */
  from?: number;
  /** Last frame (inclusive). Default: last frame of the project. */
  to?: number;
  /** Step between exported frames. Default 1. */
  step?: number;
  /** File name pattern; `{frame}` is replaced with the zero-padded number. */
  pattern?: string;
  /** Called after each written frame (progress reporting). */
  onFrame?: (frame: number, path: string) => void;
  /** Directory asset URIs resolve against. Omit to render with placeholders. */
  baseDir?: string;
  /** Pre-loaded resources (skips asset loading entirely when provided). */
  resources?: import("./layers.ts").ResourceTable;
}

export interface ExportResult {
  frames: number[];
  files: string[];
  durationFrames: number;
  width: number;
  height: number;
  assets?: AssetLoadResult;
}

/** Render and write a range of frames as PNGs. */
export function exportFrames(ir: VeyraIR, opts: ExportOptions): ExportResult {
  const durationFrames = projectDuration(ir);
  const { width, height } = ir.project.resolution;
  const from = Math.max(0, opts.from ?? 0);
  const to = Math.min(durationFrames - 1, opts.to ?? durationFrames - 1);
  const step = Math.max(1, Math.floor(opts.step ?? 1));
  const pattern = opts.pattern ?? "frame_{frame}.png";
  const pad = String(durationFrames).length;

  mkdirSync(opts.outDir, { recursive: true });

  const frames: number[] = [];
  const files: string[] = [];
  const resources = opts.resources;
  for (let f = from; f <= to; f += step) {
    const canvas = createCanvas(width, height);
    const ctx: any = canvas.getContext("2d");
    renderFrame(ctx, { ir, frame: f }, { resources });
    const name = pattern.replace("{frame}", String(f).padStart(pad, "0"));
    const path = join(opts.outDir, name);
    writeFileSync(path, canvas.toBuffer("image/png"));
    frames.push(f);
    files.push(path);
    opts.onFrame?.(f, path);
  }
  return { frames, files, durationFrames, width, height };
}

/** Render a single frame and return the PNG bytes. */
export function renderPng(
  ir: VeyraIR,
  frame: number,
  resources?: import("./layers.ts").ResourceTable,
): Buffer {
  const { width, height } = ir.project.resolution;
  const canvas = createCanvas(width, height);
  const ctx: any = canvas.getContext("2d");
  renderFrame(ctx, { ir, frame }, { resources });
  return canvas.toBuffer("image/png");
}

/**
 * Load a project's assets and render a whole range in one call.
 * This is the high-level entry point the CLI uses.
 */
export async function exportProject(
  ir: VeyraIR,
  opts: ExportOptions,
): Promise<ExportResult & { assets?: AssetLoadResult }> {
  const assets = opts.resources
    ? undefined
    : await loadAssets(ir, { baseDir: opts.baseDir ?? process.cwd() });
  const result = exportFrames(ir, { ...opts, resources: opts.resources ?? assets?.resources });
  return { ...result, assets };
}
