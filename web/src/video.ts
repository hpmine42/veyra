// Video export in the browser, with no server and no ffmpeg.
//
// Approach: draw each frame onto a canvas, capture the canvas with MediaRecorder,
// and stop it after the timeline's duration. MediaRecorder emits WebM (VP8/VP9) or
// MP4 depending on the browser.
//
// The honest caveat: MediaRecorder captures in REAL TIME. A 10-second video takes
// 10 seconds to record, because the encoder is fed by a live canvas stream rather
// than by a frame-accurate muxer. That is the trade for having no dependencies.

export interface VideoExportOptions {
  fps: number;
  totalFrames: number;
  drawFrame: (frame: number) => void;
  onProgress?: (done: number, total: number) => void;
  /** Milliseconds to wait for the encoder to flush after the last frame. */
  flushMs?: number;
}

export interface VideoResult {
  blob: Blob;
  mimeType: string;
  extension: string;
  /** True when the browser could only offer a non-MP4 container. */
  fallback: boolean;
}

const CANDIDATES: Array<{ mime: string; ext: string; label: string }> = [
  { mime: "video/mp4;codecs=avc1.42E01E", ext: "mp4", label: "MP4 (H.264)" },
  { mime: "video/mp4", ext: "mp4", label: "MP4" },
  { mime: "video/webm;codecs=vp9", ext: "webm", label: "WebM (VP9)" },
  { mime: "video/webm;codecs=vp8", ext: "webm", label: "WebM (VP8)" },
  { mime: "video/webm", ext: "webm", label: "WebM" },
];

/** The best container this browser can actually produce. */
export function supportedFormat(): { mime: string; ext: string; label: string } | null {
  if (typeof MediaRecorder === "undefined") return null;
  for (const candidate of CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(candidate.mime)) return candidate;
    } catch {
      /* some browsers throw instead of returning false */
    }
  }
  return null;
}

/**
 * Record the timeline to a video.
 *
 * `drawFrame(frame)` is expected to paint the canvas synchronously, exactly like the
 * preview does, so the exported video is the same pixels you see.
 */
export async function recordVideo(
  canvas: HTMLCanvasElement,
  opts: VideoExportOptions,
): Promise<VideoResult> {
  const format = supportedFormat();
  if (!format) {
    throw new Error(
      "This browser cannot record video (MediaRecorder with a canvas stream is unavailable).",
    );
  }

  const stream = canvas.captureStream(0); // 0 = only capture when we ask
  const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;

  // Prefer a high bitrate: this is a short, high-motion clip, and VP8/9 degrade
  // visibly on flat gradients at the default rate.
  const recorder = new MediaRecorder(stream, {
    mimeType: format.mime,
    videoBitsPerSecond: 12_000_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const finished = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = (e: any) => reject(new Error(e?.error?.message ?? "recorder failed"));
  });

  recorder.start();

  const frameDurationMs = 1000 / opts.fps;
  const startedAt = performance.now();

  try {
    for (let frame = 0; frame < opts.totalFrames; frame++) {
      opts.drawFrame(frame);
      // Ask the capture track for this frame. `requestFrame` exists on canvas streams
      // and is what makes frame-stepping possible at all.
      track?.requestFrame?.();
      opts.onProgress?.(frame + 1, opts.totalFrames);

      // Pace against wall time so the recording lasts the right duration.
      const target = startedAt + (frame + 1) * frameDurationMs;
      const now = performance.now();
      if (now < target) await sleep(target - now);
    }

    // Hold the last frame briefly so it is not truncated, then flush the encoder.
    await sleep(opts.flushMs ?? 220);
  } finally {
    if (recorder.state !== "inactive") recorder.stop();
    stream.getTracks().forEach((t) => t.stop());
  }

  await finished;

  const blob = new Blob(chunks, { type: format.mime.split(";")[0] });
  return {
    blob,
    mimeType: format.mime,
    extension: format.ext,
    fallback: format.ext !== "mp4",
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Trigger a download for a blob. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
