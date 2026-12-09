// Veyra live preview server.
//
// Renders demo/showcase.vy on demand and serves the frames to a scrubber UI, so
// you can drag through the timeline in a browser instead of exporting files.
//
//   npm run demo          ->  http://localhost:5173
//
// The server is intentionally tiny and dependency-free (node:http). Frames are
// cached in memory by frame number: rendering is deterministic, so a cached frame
// is always identical to a fresh one.

import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { createCanvas } from "@napi-rs/canvas";
import { compile } from "../packages/compiler/src/index.ts";
import { makeLoader } from "../packages/compiler/src/node-io.ts";
import { renderFrame, projectDuration } from "../packages/runtime/src/index.ts";
import { loadAssets } from "../packages/runtime/src/assets.ts";

const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const SRC = `${ROOT}/demo/showcase.vy`;
const PORT = Number(process.env.PORT ?? 5173);

// Compile once. Asset loading is async, so it happens before the server starts.
const compiled = compile(readFileSync(SRC, "utf8"), SRC, makeLoader(ROOT));
if (!compiled.ir || compiled.diagnostics.some((d) => d.severity === "error")) {
  console.error("compile failed:");
  for (const d of compiled.diagnostics) console.error(`  ${d.severity} ${d.code}: ${d.message}`);
  process.exit(1);
}
const ir: any = compiled.ir;
const assets = await loadAssets(ir, { baseDir: `${ROOT}/demo` });
const { width, height } = ir.project.resolution;
const total = projectDuration(ir);
const fps = ir.project.frameRate;

const cache = new Map<number, Buffer>();

function framePng(frame: number): Buffer {
  const f = Math.max(0, Math.min(Math.round(frame), total - 1));
  const hit = cache.get(f);
  if (hit) return hit;
  const canvas = createCanvas(width, height);
  renderFrame(canvas.getContext("2d"), { ir, frame: f }, { resources: assets.resources });
  const png = canvas.toBuffer("image/png");
  cache.set(f, png);
  return png;
}

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Veyra live preview</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    background: #070b16; color: #e8eefc;
    font: 14px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  }
  .wrap { width: min(94vw, 1100px); padding: 24px 0 40px; }
  header { display: flex; align-items: baseline; gap: 12px; margin-bottom: 14px; }
  h1 { font-size: 17px; margin: 0; letter-spacing: .02em; }
  .meta { color: #7c8aa5; font-size: 12px; font-variant-numeric: tabular-nums; }
  .stage {
    position: relative; background: #000; border-radius: 12px; overflow: hidden;
    box-shadow: 0 24px 60px -20px rgba(0,0,0,.9), 0 0 0 1px #1b2740;
  }
  .stage img { display: block; width: 100%; height: auto; }
  .bar { display: flex; gap: 14px; align-items: center; margin-top: 16px; }
  button {
    flex: 0 0 auto; width: 46px; height: 46px; border-radius: 11px; cursor: pointer;
    background: #14203a; color: #dbe6ff; border: 1px solid #24355a; font-size: 15px;
  }
  button:hover { background: #1b2b4d; }
  button:active { transform: translateY(1px); }
  button.primary { background: #ffb703; color: #1a1200; border-color: #ffb703; font-weight: 700; }
  input[type=range] { flex: 1 1 auto; accent-color: #ffb703; height: 26px; }
  .readout { display: flex; gap: 18px; margin-top: 10px; color: #8fa0bd; font-size: 12px;
             font-variant-numeric: tabular-nums; flex-wrap: wrap; }
  code { background: #0f1a2e; padding: 1px 6px; border-radius: 5px; color: #b9cdf0; }
  .hint { margin-top: 22px; color: #6f7e99; font-size: 12px; line-height: 1.7; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>Veyra live preview</h1>
    <span class="meta">demo/showcase.vy &middot; ${width}&times;${height} &middot; ${fps} fps &middot; ${total} frames</span>
  </header>

  <div class="stage"><img id="frame" alt="rendered frame" src="/frame/0.png"></div>

  <div class="bar">
    <button class="primary" id="play" title="Play / pause (space)">&#9654;</button>
    <button id="prev" title="Previous frame (&larr;)">&#8592;</button>
    <button id="next" title="Next frame (&rarr;)">&#8594;</button>
    <input type="range" id="scrub" min="0" max="${total - 1}" value="0" step="1">
  </div>

  <div class="readout">
    <span>frame <b id="rf">0</b> / ${total - 1}</span>
    <span>t = <b id="rt">0.000</b> s</span>
    <span id="lat"></span>
  </div>

  <p class="hint">
    Every frame is rendered on demand by the real runtime from <code>vyir/1</code> IR &mdash;
    no video file exists. Drag the slider: the server rasterises that exact frame.
    Same input, same bytes, every time.
  </p>
</div>

<script>
const total = ${total};
const fps = ${fps};
const img = document.getElementById('frame');
const scrub = document.getElementById('scrub');
const rf = document.getElementById('rf');
const rt = document.getElementById('rt');
const lat = document.getElementById('lat');
const playBtn = document.getElementById('play');

let frame = 0;
let playing = false;
let timer = null;

// Only request a frame once the previous one has loaded, so dragging never queues
// a backlog of images.
let pending = null;
let busy = false;

function setFrame(n) {
  frame = Math.max(0, Math.min(total - 1, Math.round(n)));
  scrub.value = String(frame);
  rf.textContent = String(frame);
  rt.textContent = (frame / fps).toFixed(3);
  pending = frame;
  load();
}

function load() {
  if (busy || pending === null) return;
  const want = pending;
  pending = null;
  busy = true;
  const t0 = performance.now();
  const next = new Image();
  next.onload = () => {
    img.src = next.src;
    busy = false;
    lat.textContent = 'render ' + Math.round(performance.now() - t0) + ' ms';
    if (pending !== null) load();
  };
  next.onerror = () => { busy = false; };
  next.src = '/frame/' + want + '.png';
}

scrub.addEventListener('input', () => setFrame(Number(scrub.value)));

document.getElementById('prev').onclick = () => { stop(); setFrame(frame - 1); };
document.getElementById('next').onclick = () => { stop(); setFrame(frame + 1); };

function stop() {
  playing = false;
  playBtn.innerHTML = '&#9654;';
  if (timer) { clearInterval(timer); timer = null; }
}

function play() {
  playing = true;
  playBtn.innerHTML = '&#10073;&#10073;';
  const interval = 1000 / fps;
  let last = performance.now();
  timer = setInterval(() => {
    const now = performance.now();
    // Advance by elapsed wall time so playback keeps 30 fps even if rendering lags.
    const steps = Math.max(1, Math.round((now - last) / interval));
    last = now;
    let next = frame + steps;
    if (next >= total) next = 0;
    frame = next;
    scrub.value = String(frame);
    rf.textContent = String(frame);
    rt.textContent = (frame / fps).toFixed(3);
    busy = false;
    pending = frame;
    load();
  }, interval);
}

playBtn.onclick = () => (playing ? stop() : play());

window.addEventListener('keydown', (e) => {
  if (e.code === 'Space') { e.preventDefault(); playing ? stop() : play(); }
  if (e.code === 'ArrowLeft') { stop(); setFrame(frame - 1); }
  if (e.code === 'ArrowRight') { stop(); setFrame(frame + 1); }
});

setFrame(0);
</script>
</body>
</html>`;

const server = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");

  if (url.pathname === "/" || url.pathname === "/index.html") {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    res.end(PAGE);
    return;
  }

  const m = /^\/frame\/(\d+)\.png$/.exec(url.pathname);
  if (m) {
    const png = framePng(Number(m[1]));
    res.writeHead(200, {
      "content-type": "image/png",
      "content-length": String(png.length),
      // A given frame is immutable, so the browser may cache it aggressively.
      "cache-control": "public, max-age=31536000, immutable",
    });
    res.end(png);
    return;
  }

  res.writeHead(404, { "content-type": "text/plain" });
  res.end("not found");
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Veyra live preview on http://localhost:${PORT}`);
  console.log(`  ${width}x${height} @ ${fps} fps, ${total} frames, ${assets.loaded} asset(s)`);
  console.log(`  source: demo/showcase.vy (re-run to pick up edits)`);
});
