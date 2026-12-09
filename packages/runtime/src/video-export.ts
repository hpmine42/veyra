// Video export with ffmpeg (Node only).
//
// The browser exports through MediaRecorder (see web/src/video.ts). For anything
// longer than a few seconds, or when MP4/H.264 is required, ffmpeg is the right tool:
// frames are rendered once, piped in as raw RGBA, and encoded losslessly from the
// timeline's own timing — no real-time capture, no dropped frames.
//
// ffmpeg is an OPTIONAL external binary. Nothing is bundled, and a missing ffmpeg is
// reported clearly instead of failing obscurely.

import { spawn, spawnSync } from "node:child_process";
import type { VeyraIR } from "../../core/src/types.ts";
import { createCanvas } from "@napi-rs/canvas";
import { renderFrame, projectDuration } from "./index.ts";
import type { ResourceTable } from "./layers.ts";

export interface FfmpegInfo {
  available: boolean;
  version?: string;
  path?: string;
}

/** Is ffmpeg on PATH, and which version? */
export function detectFfmpeg(binary = "ffmpeg"): FfmpegInfo {
  const res = spawnSync(binary, ["-version"], { encoding: "utf8" });
  if (res.error || res.status !== 0) return { available: false };
  const first = (res.stdout ?? "").split("\n")[0] ?? "";
  const version = /ffmpeg version (\S+)/.exec(first)?.[1];
  return { available: true, version, path: binary };
}

export interface VideoExportOptions {
  /** Destination path, e.g. "out/clip.mp4". */
  outFile: string;
  /** H.264 in MP4 by default; pass e.g. "webm" for VP9. */
  container?: "mp4" | "webm";
  /** Constant rate factor: lower is better and bigger. 18 is visually lossless. */
  crf?: number;
  /** Override the ffmpeg binary (e.g. "/usr/local/bin/ffmpeg"). */
  ffmpegPath?: string;
  resources?: ResourceTable;
  /** Called with the number of frames written. */
  onProgress?: (frame: number, total: number) => void;
}

export interface VideoExportResult {
  outFile: string;
  frames: number;
  width: number;
  height: number;
  fps: number;
  bytes: number;
  ffmpegVersion?: string;
}

/**
 * Render the project and encode it to a video file.
 *
 * Frames are streamed to ffmpeg's stdin as `rawvideo` (rgba), so no intermediate PNGs
 * touch the disk. Encoding is deterministic in the pixels; the container's muxing
 * timestamps are ffmpeg's business.
 */
export async function exportVideo(ir: VeyraIR, opts: VideoExportOptions): Promise<VideoExportResult> {
  const ffmpeg = detectFfmpeg(opts.ffmpegPath ?? "ffmpeg");
  if (!ffmpeg.available) {
    throw new Error(
      "ffmpeg is not installed.\n" +
        "  Install it (brew install ffmpeg / apt install ffmpeg), or export a PNG sequence\n" +
        "  and encode it later, or use the browser playground which records WebM/MP4 directly.",
    );
  }

  const { width, height } = ir.project.resolution;
  const fps = ir.project.frameRate;
  const total = projectDuration(ir);
  const container = opts.container ?? "mp4";
  const crf = String(opts.crf ?? 18);

  const args =
    container === "webm"
      ? [
          "-y",
          "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${width}x${height}`, "-r", String(fps),
          "-i", "-",
          "-c:v", "libvpx-vp9", "-crf", String(Math.min(63, Number(crf) + 12)), "-b:v", "0",
          "-pix_fmt", "yuv420p",
          opts.outFile,
        ]
      : [
          "-y",
          "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${width}x${height}`, "-r", String(fps),
          "-i", "-",
          // even dimensions are required for yuv420p; scale keeps odd sizes valid
          "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2",
          "-c:v", "libx264", "-preset", "medium", "-crf", crf,
          "-pix_fmt", "yuv420p",
          "-movflags", "+faststart",
          opts.outFile,
        ];

  const child = spawn(opts.ffmpegPath ?? "ffmpeg", args, { stdio: ["pipe", "ignore", "pipe"] });

  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => {
    stderr += chunk;
    // Keep the log bounded; ffmpeg is chatty.
    if (stderr.length > 20000) stderr = stderr.slice(-20000);
  });

  const exited = new Promise<number>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => resolve(code ?? -1));
  });

  const canvas = createCanvas(width, height);
  const ctx: any = canvas.getContext("2d");

  try {
    for (let frame = 0; frame < total; frame++) {
      renderFrame(ctx, { ir, frame }, { resources: opts.resources });
      // getImageData returns premultiplied-free RGBA in the right byte order for ffmpeg.
      const pixels = ctx.getImageData(0, 0, width, height).data;
      const buffer = Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength);
      if (!child.stdin.write(buffer)) {
        await new Promise((resolve) => child.stdin.once("drain", resolve));
      }
      opts.onProgress?.(frame + 1, total);
    }
    child.stdin.end();
  } catch (err) {
    child.kill("SIGKILL");
    throw err;
  }

  const code = await exited;
  if (code !== 0) {
    throw new Error(`ffmpeg exited with ${code}:\n${stderr.split("\n").slice(-12).join("\n")}`);
  }

  const { statSync } = await import("node:fs");
  let bytes = 0;
  try {
    bytes = statSync(opts.outFile).size;
  } catch {
    /* reported as 0; ffmpeg's own success already told us it wrote something */
  }

  return { outFile: opts.outFile, frames: total, width, height, fps, bytes, ffmpegVersion: ffmpeg.version };
}
