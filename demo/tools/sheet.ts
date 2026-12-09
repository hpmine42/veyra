// Builds the demo contact sheet: nine frames of demo/showcase.vy side by side.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas } from "@napi-rs/canvas";
import { compile } from "../../packages/compiler/src/index.ts";
import { makeLoader } from "../../packages/compiler/src/node-io.ts";
import { renderFrame } from "../../packages/runtime/src/index.ts";
import { loadAssets } from "../../packages/runtime/src/assets.ts";

// Same rule as the tests: derive the repository root from this file's location.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const src = readFileSync(`${ROOT}/demo/showcase.vy`, "utf8");
const res = compile(src, `${ROOT}/demo/showcase.vy`, makeLoader(ROOT));
if (!res.ir) {
  console.error(res.diagnostics);
  process.exit(1);
}
const ir: any = res.ir;
const assets = await loadAssets(ir, { baseDir: `${ROOT}/demo` });
const { width, height } = ir.project.resolution;

const frames = [15, 45, 75, 110, 135, 150, 165, 185, 230];
const TW = 426;
const TH = Math.round((TW * height) / width);
const HEAD = 20;
const COLS = 3;
const rows = Math.ceil(frames.length / COLS);
const sheet = createCanvas(TW * COLS, (TH + HEAD) * rows);
const sc: any = sheet.getContext("2d");
sc.fillStyle = "#050505";
sc.fillRect(0, 0, sheet.width, sheet.height);

frames.forEach((f, i) => {
  const c = createCanvas(width, height);
  renderFrame(c.getContext("2d"), { ir, frame: f }, { resources: assets.resources });
  const x = (i % COLS) * TW;
  const y = Math.floor(i / COLS) * (TH + HEAD);
  sc.drawImage(c, x, y + HEAD, TW, TH);
  sc.fillStyle = "#7fd4ff";
  sc.font = "13px sans-serif";
  sc.fillText(`t=${(f / 30).toFixed(2)}s  frame ${f}`, x + 5, y + 14);
});

writeFileSync(`${ROOT}/out/showcase_sheet.png`, sheet.toBuffer("image/png"));
console.log(`wrote out/showcase_sheet.png ${sheet.width}x${sheet.height}, ${assets.loaded} asset(s) loaded`);
