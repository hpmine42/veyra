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
import { asVeyraName, freeName } from "./files.ts";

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
  tabs: $("tabs"),
  newFile: $("new-file"),
  openFiles: $("open-files"),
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

// --------------------------------------------------------------------- files --
// A program can be one file or several that import each other. Each file gets its own
// Monaco model, so switching tabs keeps undo history and cursor position per file, and
// the compile worker receives the whole project.
const MAIN_FILE = "playground.vy";
const files = new Map<string, monaco.editor.ITextModel>();

/** The path shown in an import statement that refers to a local file. */
function importPathFor(name: string): string {
  return name === MAIN_FILE ? name : `./${name}`;
}

function fileNames(): string[] {
  return [...files.keys()];
}

/** Every non-active file, keyed by the path an import would use. */
function otherFiles(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, model] of files) {
    if (name !== state.activeFile) out[importPathFor(name)] = model.getValue();
  }
  return out;
}

function ensureModel(name: string, content = ""): monaco.editor.ITextModel {
  const existing = files.get(name);
  if (existing) return existing;
  const model = monaco.editor.createModel(content, VEYRA_LANGUAGE_ID, monaco.Uri.parse(`inmemory://veyra/${name}`));
  files.set(name, model);
  return model;
}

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
  /** The file currently in the editor. */
  activeFile: string;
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
  activeFile: MAIN_FILE,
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

// Restore the main file. The older "veyra.source" key is still read so a program
// saved before multi-file support is not lost on the first load after the change.
const savedSource = (() => {
  try {
    return localStorage.getItem(`veyra.file.${MAIN_FILE}`) ?? localStorage.getItem("veyra.source");
  } catch {
    return null;
  }
})();

ensureModel(MAIN_FILE, savedSource ?? DEFAULT_SAMPLE.source);
const editor = monaco.editor.create(els.editorHost, {
  model: files.get(MAIN_FILE)!,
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

// ------------------------------------------------------------- file handling --
function renderTabs() {
  els.tabs.innerHTML = "";
  for (const name of fileNames()) {
    const active = name === state.activeFile;
    const tab = document.createElement("button");
    tab.type = "button";
    tab.className = `tab${active ? " active" : ""}`;
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(active));
    tab.title = name === MAIN_FILE ? "The entry file" : `import "${importPathFor(name)}"`;
    tab.textContent = name;

    // Only extra files can be removed; the entry file always exists.
    if (name !== MAIN_FILE) {
      const close = document.createElement("span");
      close.className = "tab-close";
      close.setAttribute("role", "button");
      close.setAttribute("aria-label", `Close ${name}`);
      close.textContent = "\u00d7";
      close.addEventListener("click", (e) => {
        e.stopPropagation();
        removeFile(name);
      });
      tab.appendChild(close);
    }

    tab.addEventListener("click", () => switchTo(name));
    els.tabs.appendChild(tab);
  }
}

function switchTo(name: string) {
  const model = files.get(name);
  if (!model || name === state.activeFile) return;
  state.activeFile = name;
  editor.setModel(model);
  renderTabs();
  compileNow();
}

function removeFile(name: string) {
  if (name === MAIN_FILE) return;
  const model = files.get(name);
  files.delete(name);
  model?.dispose();
  try {
    localStorage.removeItem(`veyra.file.${name}`);
  } catch {
    /* storage may be unavailable; the file is still gone for this session */
  }
  if (state.activeFile === name) {
    state.activeFile = MAIN_FILE;
    editor.setModel(files.get(MAIN_FILE)!);
  }
  renderTabs();
  compileNow();
}

/** Add a file, returning false when the name is already taken. */
function addFile(name: string, content = ""): boolean {
  if (files.has(name)) return false;
  ensureModel(name, content);
  renderTabs();
  return true;
}

els.newFile.addEventListener("click", () => {
  // Suggest a free name rather than prompting: a dialog in the middle of editing is
  // more disruption than help, and the tab is renameable by re-adding.
  let i = 1;
  while (files.has(`untitled${i}.vy`)) i++;
  const name = `untitled${i}.vy`;
  addFile(name, `// ${name}\n`);
  switchTo(name);
  toast(`Created ${name}`);
});

els.openFiles.addEventListener("click", () => {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.accept = ".vy,.txt,.text,text/plain,text/markdown";
  input.onchange = async () => {
    await importFiles(Array.from(input.files ?? []));
  };
  input.click();
});


async function importFiles(selected: File[]) {
  const accepted: Array<{ name: string; file: File }> = [];
  const rejected: string[] = [];

  for (const file of selected) {
    const name = asVeyraName(file.name);
    if (name) accepted.push({ name, file });
    else rejected.push(file.name);
  }

  if (!accepted.length) {
    return toast(rejected.length === 1 ? `Cannot read ${rejected[0]}` : "Those files are not .vy or .txt");
  }

  // A single file replaces the editor contents when there is nothing else to lose: that
  // is what "open a file" means. Several files become a project.
  if (accepted.length === 1 && files.size === 1) {
    const text = await accepted[0].file.text();
    files.get(MAIN_FILE)!.setValue(text);
    toast(`Opened ${accepted[0].name}`);
    compileNow();
    return;
  }

  const opened: string[] = [];
  for (const { name, file } of accepted) {
    const final = freeName(name, (n) => files.has(n));
    if (addFile(final, await file.text())) opened.push(final);
  }

  renderTabs();
  if (opened.length) {
    switchTo(opened[opened.length - 1]);
    const renamed = opened.filter((n) => !accepted.some((a) => a.name === n));
    toast(
      opened.length === 1
        ? `Added ${opened[0]}${renamed.length ? " (name already taken)" : ""}`
        : `Added ${opened.length} files`,
    );
  }
  if (rejected.length) toast(`Skipped ${rejected.length}: not .vy or .txt`);
  compileNow();
}

// ---------------------------------------------------------------- compilation --
const worker = new Worker(new URL("./compile.worker.ts", import.meta.url), { type: "module" });
let requestId = 0;
let inFlight = 0;

type Diagnostic = WorkerResponse["diagnostics"][number];

/**
 * The file a diagnostic belongs to, as a project file name.
 *
 * The compiler stamps spans with the path it was handed; the worker sees the same names
 * the tabs use, but a diagnostic can also carry `./lib.vy` or an absolute-ish path. Those
 * are reduced to the bare name, which is what a model is keyed by.
 */
function fileForDiagnostic(d: Diagnostic, activeName: string): string {
  const raw = d.file;
  if (!raw || raw === activeName) return activeName;
  const bare = raw.split("/").pop() ?? raw;
  return files.has(bare) ? bare : activeName;
}

/** Map diagnostics to Monaco markers so the editor underlines the problem. */
function setMarkers(diagnostics: Diagnostic[]) {
  const byFile = new Map<string, monaco.editor.IMarkerData[]>();
  for (const name of fileNames()) byFile.set(name, []);

  for (const d of diagnostics) {
    const owner = fileForDiagnostic(d, state.activeFile);
    if (d.line === undefined) continue;
    byFile.get(owner)?.push({
      severity: d.severity === "error" ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
      message: d.message + (d.suggestedFix ? `\n\nSuggested fix: ${d.suggestedFix}` : ""),
      startLineNumber: d.line,
      startColumn: d.column ?? 1,
      endLineNumber: d.endLine ?? d.line,
      endColumn: d.endColumn ?? (d.column ?? 1) + 1,
      source: d.code,
    });
  }

  // Every file gets its own marker set: a problem in an imported file belongs on that
  // file's tab, not underlined on whatever happens to be open.
  for (const [name, markers] of byFile) {
    const model = files.get(name);
    if (model) monaco.editor.setModelMarkers(model, "veyra", markers);
  }
}

/** Render the diagnostics panel. */
function renderProblems(diagnostics: Diagnostic[]) {
  const errors = diagnostics.filter((d) => d.severity === "error");
  const warnings = diagnostics.filter((d) => d.severity !== "error");

  els.problemsCount.textContent = String(errors.length + warnings.length);
  els.problemsCount.classList.toggle("has-errors", errors.length > 0);

  if (!diagnostics.length) {
    els.problemsList.innerHTML = `<li class="problems-empty">No problems.</li>`;
    return;
  }

  els.problemsList.innerHTML = "";
  for (const d of diagnostics.slice(0, 50)) {
    const li = document.createElement("li");
    li.className = `problem ${d.severity === "error" ? "error" : "warning"}`;
    // With several files, "5:3" alone is ambiguous: name the file when the fault is not
    // in the one on screen.
    const owner = fileForDiagnostic(d, state.activeFile);
    const where = d.line
      ? `${owner === state.activeFile ? "" : owner + " "}${d.line}:${d.column ?? 1}`
      : "";
    li.innerHTML = `
      <span class="sev">${d.severity === "error" ? "error" : "warning"}</span>
      <span class="code">${escapeHtml(d.code)}${where ? " " + escapeHtml(where) : ""}</span>
      <span class="msg">${escapeHtml(d.message)}${
        d.suggestedFix ? `<small>Fix: ${escapeHtml(d.suggestedFix)}</small>` : ""
      }</span>`;
    li.addEventListener("click", () => {
      if (!d.line) return;
      // Open the file the error is in before moving the caret, otherwise the editor
      // scrolls to a line number that means something else in the visible file.
      if (owner !== state.activeFile) switchTo(owner);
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
  // An empty status should take no room at all; the bar is centred by flex, so a hidden
  // element still leaves the wordmark where it belongs.
  els.status.hidden = text === "";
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
    const errors = msg.diagnostics.filter((d) => d.severity === "error").length;
    setStatus("err", `${errors} error${errors === 1 ? "" : "s"}`);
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

  // The compile time already sits in the diagnostics strip with the resolution and frame
  // rate. Repeating it beside the wordmark made the top-left corner look like it had a
  // stray label in it, so a clean compile says nothing and the bar stays quiet.
  const warnings = msg.diagnostics.filter((d) => d.severity !== "error").length;
  setStatus("idle", warnings ? `${warnings} warning${warnings === 1 ? "" : "s"}` : "");

  syncAssets(ir);
  paint();
};

function compileNow() {
  if (!editor.getModel()) return;
  inFlight++;
  setStatus("busy", "compiling…");
  const req: WorkerRequest = { id: ++requestId, source: editor.getValue(), files: otherFiles() };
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
    localStorage.setItem(`veyra.file.${state.activeFile}`, editor.getValue());
    localStorage.setItem("veyra.files", JSON.stringify(fileNames()));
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

// Drop .vy files anywhere on the page. One file opens it; several become a project.
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", async (e) => {
  e.preventDefault();
  const dropped = Array.from(e.dataTransfer?.files ?? []);
  if (!dropped.length) return;
  await importFiles(dropped);
});

// -------------------------------------------------------------------- start ----
// Restore the project: the main file is created above, extras are re-created here so
// a reload does not silently lose the second half of a project.
try {
  const names: string[] = JSON.parse(localStorage.getItem("veyra.files") ?? "[]");
  for (const name of names) {
    if (name === MAIN_FILE || files.has(name)) continue;
    const content = localStorage.getItem(`veyra.file.${name}`);
    if (content !== null) ensureModel(name, content);
  }
  renderTabs();
} catch {
  /* a corrupt entry must not stop the editor from starting */
}

// Establish the button state from the same function that later updates it, so the
// initial render cannot disagree with `state.playing`.
syncPlayButton();
compileNow();
els.problems.dataset.collapsed = "false";
