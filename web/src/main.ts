// Veyra playground.
//
// Layout: editor on the left, live preview on the right, diagnostics underneath.
// Everything runs client-side — the page has no backend, which is why it can be
// served as static files from GitHub Pages.

import "./styles.css";
import * as monaco from "monaco-editor/editor/editor.api.js";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";
import { SAMPLES, DEFAULT_SAMPLE } from "./samples.ts";
import type { WorkerRequest, WorkerResponse } from "./compile.worker.ts";
import {
  drawFrame,
  collectImageAssets,
  frameToPng,
  frameSize,
  loadImageFromBlob,
  resourcesFrom,
} from "./render.ts";
import { recordVideo, supportedFormat, downloadBlob } from "./video.ts";
import type { VeyraIR } from "../../packages/core/src/types.ts";
import { IDE_DEFAULTS, VEYRA_LANGUAGE_ID, veyraTokensProvider, veyraLanguageConfig } from "./language.ts";

// Monaco needs a worker for basic editor services (word-based completions, links).
// Monaco runs its language services in a worker. The playground only needs the
// basic editor worker (no TypeScript/JSON services), which keeps the bundle small.
(self as any).MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};

// ------------------------------------------------------------------ elements --
const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing element #${id}`);
  return el as T;
};

const els = {
  status: $("status"),
  meta: $("meta"),
  cursor: $("cursor"),
  editorHost: $("editor"),

  canvas: $<HTMLCanvasElement>("frame"),
  empty: $("empty"),
  play: $("play"),
  playIcon: $("play-icon"),
  pauseIcon: $("pause-icon"),
  prev: $("prev"),
  next: $("next"),
  scrub: $<HTMLInputElement>("scrub"),
  timecode: $("timecode"),

  problems: $("problems"),
  problemsToggle: $("problems-toggle"),
  problemsCount: $("problems-count"),
  problemsList: $("problems-list"),
  compileTime: $("compile-time"),

  samples: $("samples"),
  copyIr: $("copy-ir"),
  exportToggle: $("export-toggle"),
  exportMenu: $("export-menu"),
  videoFormat: $("video-format"),

  progress: $("progress"),
  progressTitle: $("progress-title"),
  progressFill: $("progress-fill"),
  progressNote: $("progress-note"),
  progressCancel: $("progress-cancel"),

  assetsBar: $("assets-bar"),
  assetsList: $("assets-list"),
  toast: $("toast"),
};

// --------------------------------------------------------------------- state --
interface State {
  ir: VeyraIR | null;
  frame: number;
  total: number;
  fps: number;
  playing: boolean;
  timer: number | null;
  images: Record<string, HTMLImageElement>;
  compiledAt: number | null;
}

const state: State = {
  ir: null,
  frame: 0,
  total: 0,
  fps: 30,
  playing: false,
  timer: null,
  images: {},
  compiledAt: null,
};

// ------------------------------------------------------------------- toasts --
let toastTimer: number | null = null;
function toast(message: string) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  requestAnimationFrame(() => els.toast.classList.add("show"));
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    els.toast.classList.remove("show");
    toastTimer = window.setTimeout(() => (els.toast.hidden = true), 200);
  }, 1900);
}

// -------------------------------------------------------------------- editor --
monaco.languages.register({ id: VEYRA_LANGUAGE_ID });
monaco.languages.setMonarchTokensProvider(VEYRA_LANGUAGE_ID, veyraTokensProvider);
monaco.languages.setLanguageConfiguration(VEYRA_LANGUAGE_ID, veyraLanguageConfig);
monaco.editor.defineTheme("veyra", IDE_DEFAULTS);

const savedSource = (() => {
  try {
    return localStorage.getItem("veyra.source");
  } catch {
    return null;
  }
})();

const editor = monaco.editor.create(els.editorHost, {
  value: savedSource ?? DEFAULT_SAMPLE.source,
  language: VEYRA_LANGUAGE_ID,
  theme: "veyra",
  automaticLayout: true,
  fontFamily: 'ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace',
  fontSize: 13,
  lineHeight: 21,
  fontLigatures: false,
  minimap: { enabled: false },
  scrollBeyondLastLine: false,
  renderLineHighlight: "line",
  lineNumbersMinChars: 3,
  padding: { top: 14, bottom: 20 },
  smoothScrolling: true,
  cursorBlinking: "smooth",
  cursorSmoothCaretAnimation: "on",
  tabSize: 2,
  wordWrap: "off",
  bracketPairColorization: { enabled: true },
  guides: { indentation: true, bracketPairs: false },
  suggest: { showWords: false },
  scrollbar: { verticalScrollbarSize: 9, horizontalScrollbarSize: 9, useShadows: false },
});

editor.onDidChangeCursorPosition((e) => {
  els.cursor.textContent = `${e.position.lineNumber}:${e.position.column}`;
});

// ---------------------------------------------------------------- compilation --
const worker = new Worker(new URL("./compile.worker.ts", import.meta.url), { type: "module" });
let requestId = 0;
let inFlight = 0;

type Diagnostic = WorkerResponse["diagnostics"][number];

/** Map diagnostics to Monaco markers so the editor underlines the problem. */
function setMarkers(diagnostics: Diagnostic[]) {
  const model = editor.getModel();
  if (!model) return;
  const severityFor = (s: string) =>
    s === "error" ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning;

  const markers = diagnostics
    .filter((d) => d.line !== undefined)
    .map((d) => ({
      severity: severityFor(d.severity),
      message: d.message + (d.suggestedFix ? `\n\nSuggested fix: ${d.suggestedFix}` : ""),
      startLineNumber: d.line ?? 1,
      startColumn: d.column ?? 1,
      endLineNumber: d.endLine ?? d.line ?? 1,
      endColumn: (d.endColumn ?? (d.column ?? 1) + 1) || 1,
      source: d.code,
    }));
  monaco.editor.setModelMarkers(model, "veyra", markers);
}

/** Render the diagnostics panel. */
function renderProblems(diagnostics: Diagnostic[]) {
  const errors = diagnostics.filter((d) => d.severity === "error");
  const warnings = diagnostics.filter((d) => d.severity !== "error");

  els.problemsCount.textContent = String(errors.length + warnings.length);
  els.problemsCount.classList.toggle("has-errors", errors.length > 0);

  if (!diagnostics.length) {
    els.problemsList.innerHTML = `<li class="problems-empty">No problems. The program compiles and the preview is driven by its IR.</li>`;
    return;
  }

  els.problemsList.innerHTML = "";
  for (const d of diagnostics.slice(0, 50)) {
    const li = document.createElement("li");
    li.className = `problem ${d.severity === "error" ? "error" : "warning"}`;
    const where = d.line ? `${d.line}:${d.column ?? 1}` : "";
    li.innerHTML = `
      <span class="sev">${d.severity === "error" ? "error" : "warning"}</span>
      <span class="code">${escapeHtml(d.code)}${where ? " " + where : ""}</span>
      <span class="msg">${escapeHtml(d.message)}${
        d.suggestedFix ? `<small>Fix: ${escapeHtml(d.suggestedFix)}</small>` : ""
      }</span>`;
    li.addEventListener("click", () => {
      if (!d.line) return;
      editor.revealLineInCenter(d.line);
      editor.setPosition({ lineNumber: d.line, column: d.column ?? 1 });
      editor.focus();
    });
    els.problemsList.appendChild(li);
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

function setStatus(kind: "ok" | "err" | "busy" | "idle", text: string) {
  els.status.textContent = text;
  els.status.className = `status ${kind === "idle" ? "" : kind}`.trim();
}

worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
  const msg = event.data;
  inFlight = Math.max(0, inFlight - 1);

  setMarkers(msg.diagnostics);
  renderProblems(msg.diagnostics);
  els.compileTime.textContent = `${msg.elapsedMs.toFixed(0)} ms · ${msg.width ?? 0}×${msg.height ?? 0} · ${msg.fps ?? 0} fps`;

  if (!msg.ok || !msg.ir) {
    state.ir = null;
    state.total = 0;
    stopPlayback();
    els.empty.hidden = false;
    els.meta.textContent = "—";
    els.scrub.max = "0";
    els.scrub.value = "0";
    els.timecode.textContent = "0 / 0";
    setStatus("err", `${msg.diagnostics.filter((d) => d.severity === "error").length} error(s)`);
    // Keep the old pixels off screen: a stale frame next to new errors is a lie.
    const ctx = els.canvas.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, els.canvas.width, els.canvas.height);
    return;
  }

  const ir = msg.ir as VeyraIR;
  state.ir = ir;
  state.total = Math.max(1, msg.durationFrames ?? 1);
  state.fps = msg.fps ?? 30;
  state.compiledAt = msg.elapsedMs;

  if (state.frame >= state.total) state.frame = 0;

  const { width, height } = frameSize(ir);
  els.empty.hidden = true;
  els.meta.textContent = `${width}×${height} · ${state.fps} fps · ${state.total} frames`;
  els.scrub.max = String(state.total - 1);
  els.scrub.value = String(state.frame);

  const warnings = msg.diagnostics.filter((d) => d.severity !== "error").length;
  setStatus("ok", `compiled in ${msg.elapsedMs.toFixed(0)} ms${warnings ? ` · ${warnings} warning(s)` : ""}`);

  syncAssets(ir);
  paint();
};

function compileNow() {
  if (!editor.getModel()) return;
  inFlight++;
  setStatus("busy", "compiling…");
  const req: WorkerRequest = { id: ++requestId, source: editor.getValue() };
  worker.postMessage(req);
}

// Debounce while typing, but compile immediately when idle for a moment.
let compileTimer: number | null = null;
function scheduleCompile(delay = 260) {
  if (compileTimer) clearTimeout(compileTimer);
  compileTimer = window.setTimeout(compileNow, delay);
}

editor.onDidChangeModelContent(() => {
  try {
    localStorage.setItem("veyra.source", editor.getValue());
  } catch {
    /* private mode: not being able to persist is fine */
  }
  scheduleCompile();
});

// ------------------------------------------------------------------ rendering --
function paint() {
  if (!state.ir) return;
  const resources = resourcesFrom(state.images);
  try {
    drawFrame(els.canvas, state.ir, state.frame, resources);
  } catch (err: any) {
    setStatus("err", `render failed: ${err?.message ?? err}`);
    return;
  }
  const seconds = (state.frame / state.fps).toFixed(2);
  els.timecode.textContent = `${state.frame} / ${state.total - 1} · ${seconds}s`;
}

function setFrame(n: number) {
  if (!state.ir) return;
  state.frame = Math.max(0, Math.min(state.total - 1, Math.round(n)));
  els.scrub.value = String(state.frame);
  paint();
}

// ---------------------------------------------------------------- playback ----
/**
 * The transport button is the only place that has to know which icon means what, so
 * that "playing" cannot drift out of sync with what is drawn. Before this the button
 * kept the play triangle and only tinted itself, which read as a highlighted play
 * button rather than a pause control.
 */
function syncPlayButton() {
  const playing = state.playing;
  els.playIcon.hidden = playing;
  els.pauseIcon.hidden = !playing;
  els.play.setAttribute("aria-label", playing ? "Pause" : "Play");
  els.play.setAttribute("aria-pressed", String(playing));
  els.play.classList.toggle("active", playing);
}

function stopPlayback() {
  state.playing = false;
  if (state.timer !== null) {
    clearInterval(state.timer);
    state.timer = null;
  }
  syncPlayButton();
}

function startPlayback() {
  if (!state.ir || state.total <= 1) return;
  state.playing = true;
  syncPlayButton();
  const interval = 1000 / state.fps;
  let last = performance.now();
  state.timer = window.setInterval(() => {
    if (!state.ir) return stopPlayback();
    const now = performance.now();
    // Advance by elapsed time so playback keeps real speed if a frame is slow.
    const steps = Math.max(1, Math.round((now - last) / interval));
    last = now;
    const next = state.frame + steps;
    setFrame(next >= state.total ? 0 : next);
  }, interval);
}

els.play.addEventListener("click", () => (state.playing ? stopPlayback() : startPlayback()));
els.prev.addEventListener("click", () => {
  stopPlayback();
  setFrame(state.frame - 1);
});
els.next.addEventListener("click", () => {
  stopPlayback();
  setFrame(state.frame + 1);
});
els.scrub.addEventListener("input", () => {
  stopPlayback();
  setFrame(Number(els.scrub.value));
});

// ------------------------------------------------------------------- assets ----
/** Show an upload control for every image the project references. */
function syncAssets(ir: VeyraIR) {
  const assets = collectImageAssets(ir);
  if (!assets.length) {
    els.assetsBar.hidden = true;
    return;
  }
  els.assetsBar.hidden = false;
  els.assetsList.innerHTML = "";

  for (const asset of assets) {
    const chip = document.createElement("div");
    chip.className = "asset" + (state.images[asset.id] ? " ready" : "");

    const preview = state.images[asset.id]
      ? `<img src="${state.images[asset.id].src}" alt="">`
      : `<span class="ph">?</span>`;

    chip.innerHTML = `${preview}<span class="name">${escapeHtml(shortUri(asset.uri))}</span>`;

    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.hidden = true;
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        state.images[asset.id] = await loadImageFromBlob(asset.id, file);
        syncAssets(ir);
        paint();
        toast(`Loaded ${file.name}`);
      } catch (err: any) {
        toast(`Could not read that image: ${err?.message ?? err}`);
      }
    });

    const pick = document.createElement("button");
    pick.type = "button";
    pick.textContent = state.images[asset.id] ? "replace" : "upload";
    pick.addEventListener("click", () => input.click());

    chip.append(pick, input);
    els.assetsList.appendChild(chip);
  }
}

function shortUri(uri: string): string {
  const name = uri.split("/").pop() ?? uri;
  return name.length > 28 ? name.slice(0, 25) + "…" : name;
}

// -------------------------------------------------------------- top-bar acts --
els.problemsToggle.addEventListener("click", () => {
  const collapsed = els.problems.dataset.collapsed === "true";
  els.problems.dataset.collapsed = collapsed ? "false" : "true";
  els.problemsToggle.setAttribute("aria-expanded", collapsed ? "true" : "false");
});

// Samples menu: a plain popover, no framework.
els.samples.addEventListener("click", () => {
  const existing = document.getElementById("samples-menu");
  if (existing) {
    existing.remove();
    els.samples.setAttribute("aria-expanded", "false");
    return;
  }
  const menu = document.createElement("div");
  menu.id = "samples-menu";
  menu.setAttribute("role", "listbox");
  Object.assign(menu.style, {
    position: "absolute",
    top: "52px",
    right: "16px",
    zIndex: "50",
    background: "#141f33",
    border: "1px solid #1e2b42",
    borderRadius: "10px",
    padding: "6px",
    minWidth: "250px",
    boxShadow: "0 20px 40px -20px rgba(0,0,0,.9)",
  } as CSSStyleDeclaration);

  for (const sample of SAMPLES) {
    const item = document.createElement("button");
    item.type = "button";
    item.style.cssText =
      "display:block;width:100%;text-align:left;background:none;border:none;color:#e6edf8;" +
      "padding:8px 10px;border-radius:7px;font-size:13px;";
    item.innerHTML = `<div style="font-weight:560">${sample.name}</div>
      <div style="color:#8494ad;font-size:12px;margin-top:1px">${sample.blurb}</div>`;
    item.addEventListener("mouseenter", () => (item.style.background = "#1b2b4d"));
    item.addEventListener("mouseleave", () => (item.style.background = "none"));
    item.addEventListener("click", () => {
      editor.setValue(sample.source);
      menu.remove();
      els.samples.setAttribute("aria-expanded", "false");
      compileNow();
    });
    menu.appendChild(item);
  }

  document.body.appendChild(menu);
  els.samples.setAttribute("aria-expanded", "true");

  const close = (e: MouseEvent) => {
    if (menu.contains(e.target as Node)) return;
    menu.remove();
    els.samples.setAttribute("aria-expanded", "false");
    document.removeEventListener("mousedown", close);
  };
  setTimeout(() => document.addEventListener("mousedown", close), 0);
});

els.copyIr.addEventListener("click", async () => {
  if (!state.ir) return toast("Nothing compiled yet");
  try {
    await navigator.clipboard.writeText(JSON.stringify(state.ir, null, 2));
    toast("IR copied as JSON");
  } catch {
    toast("Clipboard is blocked by the browser");
  }
});

// ------------------------------------------------------------------- export ----
let cancelRequested = false;

function openExportMenu(open: boolean) {
  els.exportMenu.hidden = !open;
  els.exportToggle.setAttribute("aria-expanded", open ? "true" : "false");
  if (open) {
    const format = supportedFormat();
    els.videoFormat.textContent = format
      ? `${format.label} · records in real time`
      : "not supported in this browser";
    const videoItem = els.exportMenu.querySelector<HTMLButtonElement>('[data-export="video"]');
    if (videoItem) videoItem.disabled = !format;
  }
}

els.exportToggle.addEventListener("click", (e) => {
  e.stopPropagation();
  openExportMenu(els.exportMenu.hidden);
});

document.addEventListener("mousedown", (e) => {
  if (els.exportMenu.hidden) return;
  if (els.exportMenu.contains(e.target as Node) || els.exportToggle.contains(e.target as Node)) return;
  openExportMenu(false);
});

document.addEventListener("keydown", (e) => {
  if (e.code === "Escape" && !els.exportMenu.hidden) openExportMenu(false);
});

els.exportMenu.addEventListener("click", async (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-export]");
  if (!btn) return;
  openExportMenu(false);
  if (!state.ir) return toast("Nothing compiled yet");

  if (btn.dataset.export === "frame") await exportFrame();
  if (btn.dataset.export === "frames") await exportSequence();
  if (btn.dataset.export === "video") await exportVideo();
});

async function exportFrame() {
  try {
    const blob = await frameToPng(els.canvas, state.ir!, state.frame, resourcesFrom(state.images));
    downloadBlob(blob, `veyra-frame-${String(state.frame).padStart(String(state.total).length, "0")}.png`);
    toast(`Saved frame ${state.frame}`);
  } catch (err: any) {
    toast(`Export failed: ${err?.message ?? err}`);
  }
}

/**
 * Write every frame as a PNG.
 *
 * The whole sequence has to be created in the page: browsers allow only one
 * download prompt per user gesture, so this needs the user to accept a multi-file
 * download, or it silently saves only the last file. We therefore stream them
 * through one archive-less approach and say so.
 */
async function exportSequence() {
  if (!state.ir) return;
  const total = state.total;
  if (total > 900) {
    // 30 s at 30 fps. Beyond that the browser will block, and the user should use
    // the CLI (`veyra render --out DIR`) instead.
    toast("Too many frames for the browser — use the CLI for long sequences");
    return;
  }

  els.progress.hidden = false;
  els.progressTitle.textContent = `Writing ${total} PNG frames`;
  els.progressFill.style.width = "0%";
  els.progressNote.textContent = "Your browser may ask permission to download several files.";
  cancelRequested = false;

  for (let f = 0; f < total && !cancelRequested; f++) {
    const blob = await frameToPng(els.canvas, state.ir, f, resourcesFrom(state.images));
    downloadBlob(blob, `frame_${String(f).padStart(String(total).length, "0")}.png`);
    els.progressFill.style.width = `${((f + 1) / total) * 100}%`;
    els.progressNote.textContent = `frame ${f + 1} / ${total}`;
    // Give the browser a chance to breathe and show the progress bar.
    if (f % 4 === 3) await new Promise((r) => setTimeout(r, 0));
  }

  els.progress.hidden = true;
  // Restore the frame the user was looking at.
  paint();
  toast(cancelRequested ? "Sequence cancelled" : `Saved ${total} frames`);
}

async function exportVideo() {
  if (!state.ir) return;
  const format = supportedFormat();
  if (!format) return toast("This browser cannot record video");

  const seconds = (state.total / state.fps).toFixed(1);
  els.progress.hidden = false;
  els.progressTitle.textContent = `Recording ${seconds}s of video`;
  els.progressFill.style.width = "0%";
  els.progressNote.textContent = "Recording in real time — this takes as long as the video.";
  cancelRequested = false;

  // Remember where the user was, so playback does not move their preview.
  const resumeFrame = state.frame;
  stopPlayback();

  try {
    const result = await recordVideo(els.canvas, {
      fps: state.fps,
      totalFrames: state.total,
      drawFrame: (f) => {
        state.frame = f;
        paint();
        els.scrub.value = String(f);
      },
      onProgress: (done, total) => {
        els.progressFill.style.width = `${(done / total) * 100}%`;
        els.progressNote.textContent = `frame ${done} / ${total}`;
        if (cancelRequested) throw new Error("cancelled");
      },
    });

    downloadBlob(result.blob, `veyra-${Date.now()}.${result.extension}`);
    toast(`Saved ${format.label} (${(result.blob.size / 1024 / 1024).toFixed(1)} MB)`);
    if (result.fallback) {
      els.progressNote.textContent = "Saved as WebM: this browser cannot encode MP4.";
      await new Promise((r) => setTimeout(r, 1400));
    }
  } catch (err: any) {
    toast(err?.message === "cancelled" ? "Recording cancelled" : `Recording failed: ${err?.message ?? err}`);
  } finally {
    els.progress.hidden = true;
    state.frame = resumeFrame;
    paint();
    els.scrub.value = String(state.frame);
  }
}

els.progressCancel.addEventListener("click", () => {
  cancelRequested = true;
  els.progressNote.textContent = "cancelling…";
});

// ---------------------------------------------------------------- shortcuts ----
window.addEventListener("keydown", (e) => {
  const inEditor = document.activeElement?.closest(".monaco-editor");
  if (e.code === "Space" && !inEditor) {
    e.preventDefault();
    state.playing ? stopPlayback() : startPlayback();
  }
  if (e.code === "ArrowLeft" && !inEditor) {
    e.preventDefault();
    stopPlayback();
    setFrame(state.frame - 1);
  }
  if (e.code === "ArrowRight" && !inEditor) {
    e.preventDefault();
    stopPlayback();
    setFrame(state.frame + 1);
  }
  if ((e.metaKey || e.ctrlKey) && e.code === "Enter") {
    e.preventDefault();
    compileNow();
  }
});

// Drag a .vy file anywhere on the page to load it.
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", async (e) => {
  e.preventDefault();
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  if (!file.name.endsWith(".vy")) return toast("Drop a .vy file");
  editor.setValue(await file.text());
  compileNow();
  toast(`Loaded ${file.name}`);
});

// -------------------------------------------------------------------- start ----
// Establish the button state from the same function that later updates it, so the
// initial render cannot disagree with `state.playing`.
syncPlayButton();
compileNow();
els.problems.dataset.collapsed = "false";
