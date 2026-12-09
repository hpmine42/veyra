// Browser rendering.
//
// The compositor, layers, animation and colour code are exactly the modules the CLI
// uses — this file only supplies the canvas and the platform bits:
//
//   Node                Browser
//   @napi-rs/canvas  →  HTMLCanvasElement.getContext("2d")
//   loadImage(path)  →  Image() + object URL
//
// Keeping this thin is the point: one renderer, two hosts.

import { renderFrame, projectDuration } from "../../packages/runtime/src/index.ts";
import type { VeyraIR } from "../../packages/core/src/types.ts";
import type { ResourceTable } from "../../packages/runtime/src/layers.ts";

export interface ImageAsset {
  id: string;
  uri: string;
  kind: string;
}

/** Every asset the project references, so the UI can offer uploads. */
export function collectImageAssets(ir: VeyraIR): ImageAsset[] {
  const out: ImageAsset[] = [];
  for (const asset of Object.values(ir.assets ?? {}) as any[]) {
    if (asset.kind === "image") out.push({ id: asset.id, uri: asset.uri, kind: asset.kind });
  }
  return out;
}

const imageCache = new Map<string, HTMLImageElement>();

/**
 * Decode an image file into a drawable element, cached by asset id.
 * `blob` is what the user dropped or an SVG/PNG they fetched.
 */
export function loadImageFromBlob(assetId: string, blob: Blob): Promise<HTMLImageElement> {
  const cached = imageCache.get(assetId);
  if (cached) return Promise.resolve(cached);
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      imageCache.set(assetId, img);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`could not decode image for ${assetId}`));
    };
    img.src = url;
  });
}

export function resourcesFrom(images: Record<string, HTMLImageElement>): ResourceTable {
  return { images: { ...images } };
}

/** Size of the frame canvas for a project. */
export function frameSize(ir: VeyraIR): { width: number; height: number } {
  return { width: ir.project.resolution.width, height: ir.project.resolution.height };
}

/** Draw one frame into an existing canvas. */
export function drawFrame(
  canvas: HTMLCanvasElement,
  ir: VeyraIR,
  frame: number,
  resources: ResourceTable,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas is unavailable in this browser");
  const { width, height } = frameSize(ir);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  renderFrame(ctx as any, { ir, frame }, { resources });
}

/** Render a frame to a PNG blob (used by the export button). */
export function frameToPng(
  canvas: HTMLCanvasElement,
  ir: VeyraIR,
  frame: number,
  resources: ResourceTable,
): Promise<Blob> {
  drawFrame(canvas, ir, frame, resources);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("toBlob failed"))), "image/png");
  });
}

export { projectDuration };
