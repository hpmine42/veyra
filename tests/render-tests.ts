// Veyra render tests (M1).
//
// These tests assert on real pixels, not on the IR. The point of M1 is that the
// runtime can turn data into a picture; a test suite that only inspects the IR
// would not notice that nothing is ever drawn.

import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { compile, makeNullLoader } from "../packages/compiler/src/index.ts";
import { makeLoader } from "../packages/compiler/src/node-io.ts";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import {
  renderFrame,
  projectDuration,
  resolveTransform,
  sampleAnimation,
  transitionState,
} from "../packages/runtime/src/index.ts";
import { loadAssets, resolveAssetPath } from "../packages/runtime/src/assets.ts";

export interface RenderTest {
  name: string;
  run: () => void | Promise<void>;
}

// Resolved from this file, never hardcoded: CI checks the repository out at a
// different path, and a fixed path made every render test fail with ENOENT while
// passing locally.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function build(rel: string): any {
  const path = `${ROOT}/${rel}`;
  const res = compile(readFileSync(path, "utf8"), path, makeLoader(ROOT));
  if (!res.ir) throw new Error(`no IR for ${rel}: ${JSON.stringify(res.diagnostics?.slice(0, 3))}`);
  return res.ir;
}

function render(ir: any, frame: number) {
  const { width, height } = ir.project.resolution;
  const canvas = createCanvas(width, height);
  const ctx: any = canvas.getContext("2d");
  const info = renderFrame(ctx, { ir, frame });
  return { canvas, ctx, info, width, height, data: ctx.getImageData(0, 0, width, height).data };
}

function px(data: any, width: number, x: number, y: number): [number, number, number, number] {
  const i = (Math.round(y) * width + Math.round(x)) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
}

function near(actual: number, expected: number, tol = 8): boolean {
  return Math.abs(actual - expected) <= tol;
}

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

/** Count pixels that differ from `bg` by more than `threshold`. */
function contentPixels(data: any, bg: [number, number, number], threshold = 20): number {
  let n = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (
      Math.abs(data[i] - bg[0]) > threshold ||
      Math.abs(data[i + 1] - bg[1]) > threshold ||
      Math.abs(data[i + 2] - bg[2]) > threshold
    ) n++;
  }
  return n;
}

/**
 * A one-clip composition used to test rendering features in isolation.
 * The clip is a white solid spanning the whole 640x360 frame.
 */
function synthetic(opts: { mask?: any }): any {
  return {
    vyir: "1",
    project: {
      name: "synthetic",
      resolution: { width: 640, height: 360 },
      frameRate: 30,
      main: "composition://main",
      backgroundColor: { space: "hex", value: "#000000" },
    },
    assets: [],
    compositions: {
      "composition://main": {
        id: "composition://main",
        kind: "timeline",
        timeline: {
          id: "timeline://main",
          durationFrames: 10,
          frameRate: 30,
          tracks: [
            {
              id: "track://1",
              name: "t",
              kind: "video",
              clips: [
                {
                  id: "clip://1",
                  type: "solid",
                  name: "white",
                  startFrame: 0,
                  durationFrames: 10,
                  source: { color: { space: "hex", value: "#ffffff" } },
                  ...(opts.mask ? { mask: opts.mask } : {}),
                },
              ],
            },
          ],
        },
      },
    },
  };
}

/** A solid-colour PNG, used to test asset loading without shipping a fixture. */
function renderSyntheticPng(w: number, h: number): Buffer {
  const c = createCanvas(w, h);
  const ctx: any = c.getContext("2d");
  ctx.fillStyle = "#33cc99";
  ctx.fillRect(0, 0, w, h);
  return c.toBuffer("image/png");
}

/** Describe the font environment, for failures that are really about fonts. */
function fontDiagnostics(): string {
  const canvas = createCanvas(120, 40);
  const ctx: any = canvas.getContext("2d");
  const probes = ["sans-serif", "DejaVu Sans", "Liberation Sans", "Inter", "Arial"];
  const found: string[] = [];
  for (const family of probes) {
    ctx.clearRect(0, 0, 120, 40);
    ctx.fillStyle = "#000";
    ctx.font = `24px ${family}`;
    ctx.fillText("Ag", 4, 30);
    const data = ctx.getImageData(0, 0, 120, 40).data;
    let painted = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) painted++;
    if (painted > 20) found.push(family);
  }
  return found.length
    ? ` [fonts that paint: ${found.join(", ")}]`
    : ` [no font painted anything — the runner has no usable font installed; install fonts-dejavu-core]`;
}

export const renderTests: RenderTest[] = [
  {
    name: "render: solid background fills every corner",
    run() {
      const ir = build("examples/example01_simple.vy");
      const { data, width, height } = render(ir, 60);
      const corners = [
        px(data, width, 2, 2),
        px(data, width, width - 3, 2),
        px(data, width, 2, height - 3),
        px(data, width, width - 3, height - 3),
      ];
      for (const c of corners) {
        assert(near(c[0], 11) && near(c[1], 31) && near(c[2], 51), `corner was ${c.join(",")}, expected #0b1f33`);
      }
    },
  },
  {
    name: "render: text paints glyph pixels and fade-in is visible",
    run() {
      const ir = build("examples/example01_simple.vy");
      const hidden = render(ir, 0);
      const visible = render(ir, 60);
      const bg: [number, number, number] = [11, 31, 51];
      assert(contentPixels(hidden.data, bg) < 200, "frame 0 should be (almost) empty");
      const n = contentPixels(visible.data, bg);
      // Text rendering depends on a system font being resolvable. On a bare CI runner
      // there may be none at all, which is an environment problem, not a renderer bug
      // — say so explicitly instead of reporting "text did not paint".
      assert(n > 2000, `frame 60 should contain text, found ${n} differing pixels${fontDiagnostics()}`);
    },
  },
  {
    name: "render: ease curves reach their endpoints exactly",
    run() {
      const ir = build("examples/example05_animated.vy");
      const clip = ir.compositions["composition://main"].timeline.tracks[0].clips[1];
      const first = clip.animations.find((a: any) => a.property === "transform.position.y");
      assert(!!first, "position.y animation missing");
      const atStart = sampleAnimation(first, 0, 30) as number;
      const atEnd = sampleAnimation(first, 36, 30) as number;
      assert(atStart === 660, `start value was ${atStart}, expected 660`);
      assert(atEnd === 540, `end value was ${atEnd}, expected 540`);
      // OutBack overshoots past the target before settling; if easing were ignored
      // the sampled value could never be below the destination.
      const mid = sampleAnimation(first, 20, 30) as number;
      assert(mid < 540, `outBack should overshoot below 540, got ${mid}`);
    },
  },
  {
    name: "render: component animations move the clip",
    run() {
      const ir = build("examples/example05_animated.vy");
      const clip = ir.compositions["composition://main"].timeline.tracks[0].clips[1];
      const a = resolveTransform(clip.transform, clip.animations, 0, 30);
      const b = resolveTransform(clip.transform, clip.animations, 36, 30);
      assert(near(a.position[1], 660, 1), `y at frame 0 was ${a.position[1]}, expected 660`);
      assert(near(b.position[1], 540, 1), `y at frame 36 was ${b.position[1]}, expected 540`);
      assert(near(a.position[0], 960, 1), "x must stay at its static value");
    },
  },
  {
    name: "render: sequence maps absolute frames onto child compositions",
    run() {
      const ir = build("examples/example03_documentary.vy");
      const total = projectDuration(ir);
      assert(total === 375, `sequence duration was ${total}, expected 375`);
      // Intro (#0b1f33) -> chapter (#102a43) -> outro (#06121f)
      const a = render(ir, 0);
      const b = render(ir, 200);
      const c = render(ir, 370);
      const ca = px(a.data, a.width, 4, 4);
      const cb = px(b.data, b.width, 4, 4);
      const cc = px(c.data, c.width, 4, 4);
      assert(near(ca[0], 11) && near(ca[2], 51), `intro bg was ${ca.join(",")}`);
      assert(near(cb[0], 16) && near(cb[2], 67), `chapter bg was ${cb.join(",")}`);
      assert(near(cc[0], 6) && near(cc[2], 31), `outro bg was ${cc.join(",")}`);
      assert(b.info.compositionId !== a.info.compositionId, "frames must resolve to different compositions");
    },
  },
  {
    name: "render: ellipse mask leaves corners transparent",
    run() {
      // A synthetic IR keeps this test about the mask: real examples carry overlay
      // tracks and placeholder art, which would make a corner probe ambiguous.
      // The canvas is opaque because the project background is painted first, so
      // the mask is observed as "the clip's white did not land here" rather than
      // as transparency. Measuring RGB is the correct probe.
      const ir = synthetic({ mask: { shape: "ellipse" } });
      const { data, width, height } = render(ir, 5);
      const corner = px(data, width, 4, 4);
      assert(corner[0] < 40 && corner[1] < 40, `masked corner should be background, was ${corner.join(",")}`);
      const middle = px(data, width, width / 2, height / 2);
      assert(near(middle[0], 255) && near(middle[1], 255), `centre should be white, was ${middle.join(",")}`);
      // The ellipse is inscribed in the frame, so the top edge *midpoint* is still
      // inside it — the clip is visible along the top-centre. A diagonal probe is
      // the one that must fall outside.
      const diagonal = px(data, width, width * 0.12, height * 0.12);
      assert(diagonal[0] < 40, `diagonal probe should be clipped, was ${diagonal.join(",")}`);
      const topMid = px(data, width, width / 2, 3);
      assert(topMid[0] > 200, `inscribed ellipse should still cover top-centre, was ${topMid.join(",")}`);
    },
  },
  {
    name: "render: rect mask and unmasked clip differ in the corners",
    run() {
      // A rect mask with explicit geometry must clip; without geometry it covers
      // the full frame and therefore changes nothing. (x, y) is the mask CENTRE,
      // matching `Mask.ellipse(960, 540, ...)` in the canonical examples.
      const inset = render(synthetic({ mask: { shape: "rect", rect: { x: 320, y: 180, w: 440, h: 240 } } }), 5);
      const plain = render(synthetic({}), 5);
      const ci = px(inset.data, inset.width, 4, 4);
      const cp = px(plain.data, plain.width, 4, 4);
      assert(ci[0] < 40, `inset rect mask corner should be background, was ${ci.join(",")}`);
      assert(cp[0] > 215, `unmasked corner should be white, was ${cp.join(",")}`);
      const centre = px(inset.data, inset.width, inset.width / 2, inset.height / 2);
      assert(centre[0] > 215, `mask interior should be white, was ${centre.join(",")}`);
    },
  },
  {
    name: "render: slide transition semantics (left)",
    run() {
      const W = 1920, H = 1080;
      const left = (role: "from" | "to", p: number) =>
        transitionState({ id: "t", kind: "slide", durationFrames: 30, direction: "left" } as any, p, role, W, H);

      // Incoming clip starts one full frame to the right and arrives at 0.
      assert(left("to", 0).translate[0] === W, `incoming at p=0 was ${left("to", 0).translate[0]}, expected ${W}`);
      assert(left("to", 0.5).translate[0] === W / 2, "incoming should be halfway at p=0.5");
      assert(left("to", 1).translate[0] === 0, "incoming must land exactly at 0");
      // Outgoing clip leaves towards the left.
      assert(left("from", 0).translate[0] === 0, "outgoing must start in place");
      assert(left("from", 0.5).translate[0] === -W / 2, "outgoing should be halfway out at p=0.5");
      assert(left("from", 1).translate[0] === -W, `outgoing at p=1 was ${left("from", 1).translate[0]}`);
      // No alpha change for a slide: the frame is always filled.
      assert(left("from", 0.5).alpha === 1 && left("to", 0.5).alpha === 1, "slide must not fade");
    },
  },
  {
    name: "render: fade and wipe transition semantics",
    run() {
      const W = 1920, H = 1080;
      const fade = (role: "from" | "to", p: number) =>
        transitionState({ id: "t", kind: "fade", durationFrames: 30 } as any, p, role, W, H);
      assert(fade("from", 0.25).alpha === 0.75, `fading-out alpha was ${fade("from", 0.25).alpha}`);
      assert(fade("to", 0.25).alpha === 0.75, `fading-in alpha was ${fade("to", 0.25).alpha}`);

      const wipe = transitionState(
        { id: "t", kind: "wipe", durationFrames: 30, direction: "left" } as any, 0.5, "to", W, H,
      );
      assert(!!wipe.clipRect, "wipe must clip the incoming clip");
      assert(near(wipe.clipRect!.w, W / 2, 1), `wipe width was ${wipe.clipRect!.w}, expected ${W / 2}`);
    },
  },
  {
    name: "render: 3D sphere is centred on the camera target",
    run() {
      const ir = build("examples/example06_3d.vy");
      const { data, width, height } = render(ir, 0);
      // Find the blue-ish sphere pixels.
      let minX = 1e9, maxX = -1, minY = 1e9, maxY = -1;
      for (let y = 0; y < height; y += 2) {
        for (let x = 0; x < width; x += 2) {
          const [r, g, b] = px(data, width, x, y);
          if (b > r + 40 && b > 80) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      assert(maxX > 0, "no sphere pixels found");
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      assert(near(cx, width / 2, 6), `sphere centre x was ${cx}, expected ${width / 2}`);
      // The camera looks exactly at the origin, so the sphere is centred in the frame.
      // This assertion used to allow only an "upper-middle" position; it passed with a
      // camera basis whose `up` vector had the wrong sign, which cancelled the offset.
      // With a right-handed basis the centre projects to exactly y = height/2.
      assert(near(cy, height / 2, 6), `sphere centre y was ${cy}, expected ${height / 2}`);
      const radius = (maxX - minX) / 2;
      assert(radius > 120 && radius < 260, `sphere radius was ${radius}, expected ~198px`);
    },
  },
  {
    name: "render: 3D geometry keeps its authored size",
    run() {
      // Geometry.sphere(1.5) used to lower to "geometry://sphere" with no dimensions,
      // so every sphere rendered at a hardcoded radius no matter what was authored.
      const ir = build("examples/example06_3d.vy");
      const scene: any = (ir as any).compositions["composition://main"].timeline.tracks[0].clips[0].source.scene;
      const sphere = scene.meshes.find((m: any) => m.geometry === "geometry://sphere");
      const plane = scene.meshes.find((m: any) => m.geometry === "geometry://plane");
      assert(sphere?.geometryParams?.r === 1.5, `sphere radius in IR was ${JSON.stringify(sphere?.geometryParams)}, expected {r: 1.5}`);
      assert(plane?.geometryParams?.w === 60, `plane width in IR was ${JSON.stringify(plane?.geometryParams)}, expected w: 60`);
    },
  },
  {
    name: "render: a directional light keeps its authored direction",
    run() {
      // stdlib declared `dir` but lowering dropped it, so the renderer hardcoded a
      // direction and every light rendered as if it pointed at (-1,-1,-1).
      const ir = build("examples/example06_3d.vy");
      const scene: any = (ir as any).compositions["composition://main"].timeline.tracks[0].clips[0].source.scene;
      const dir = scene.lights.find((l: any) => l.kind === "directional");
      assert(Array.isArray(dir?.dir), `directional light has no dir: ${JSON.stringify(dir)}`);
      assert(dir.dir[0] === -1 && dir.dir[1] === -1 && dir.dir[2] === -1, `dir was ${JSON.stringify(dir.dir)}`);
    },
  },
  {
    name: "render: a rotated ground plane lies flat instead of standing up",
    run() {
      // A plane spans x and y locally, so its floor form is an explicit -90deg rotation
      // about x. Ignoring rotation3 left the floor vertical, and rotating the wrong
      // way stood it on its edge across the frame.
      const ir = build("examples/example06_3d.vy");
      const { data, width, height } = render(ir, 60);
      // The floor covers the bottom of the frame but must not reach the top: a vertical
      // plane would fill a band on one side instead.
      const floorAt = (y: number) => {
        let hits = 0;
        for (let x = 0; x < width; x += 4) {
          const [r, g, b] = px(data, width, x, y);
          if (r > 8 && r < 60 && b > 20 && b < 70 && Math.abs(b - r) < 40) hits++;
        }
        return hits / (width / 4);
      };
      assert(floorAt(height - 10) > 0.9, `bottom of frame should be floor, coverage was ${floorAt(height - 10)}`);
      assert(floorAt(Math.floor(height * 0.08)) < 0.2, `top of frame should be sky, coverage was ${floorAt(Math.floor(height * 0.08))}`);
    },
  },
  {
    name: "render: an animated camera actually moves the view",
    run() {
      // The camera animation was sampled with clip-relative frames and the basis
      // flipped handedness mid-orbit, so frames 0 and 119 came out nearly identical.
      const ir = build("examples/example06_3d.vy");
      // Frames 0 and 120 are the two ends of the first camera leg: (6,2,6) and
      // (-6,2,6), mirrored about the origin. The sphere is centred from both, so they
      // are legitimately near-identical — picking them as "before/after" would test
      // symmetry, not motion. Frame 180 has the camera at (-3,3,7.5): higher and off to
      // one side, which must look different.
      const a = render(ir, 0);
      const b = render(ir, 180);
      let changed = 0;
      for (let i = 0; i < a.data.length; i += 4) {
        if (Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) > 12) changed++;
      }
      const ratio = changed / (a.width * a.height);
      assert(ratio > 0.03, `only ${(ratio * 100).toFixed(1)}% of pixels changed between frames 0 and 180`);
    },
  },
  {
    name: "render: a ground plane that passes the camera still fills the frame",
    run() {
      // A big floor has corners behind the camera. They are clipped against the near
      // plane, and the surviving points lie exactly ON it — re-testing them with the
      // same near guard discarded them and left the ground stopping in mid-frame.
      const ir = build("examples/example06_3d.vy");
      const { data, width, height } = render(ir, 60);
      // Frame 60 puts the camera at (0,2,6), the closest approach in the animation.
      const coverage = (y: number) => {
        let filled = 0;
        for (let x = 0; x < width; x += 4) {
          const [r, g, b] = px(data, width, x, y);
          if (r + g + b > 30) filled++;
        }
        return filled / (width / 4);
      };
      assert(coverage(height - 5) > 0.99, `ground should reach the bottom edge, coverage ${coverage(height - 5)}`);
      assert(coverage(Math.floor(height * 0.85)) > 0.99, `ground should cover the lower third, coverage ${coverage(Math.floor(height * 0.85))}`);
      assert(coverage(10) < 0.5, `the top of the frame should be sky, coverage ${coverage(10)}`);
    },
  },
  {
    name: "render: an object in front of the floor is not covered by it",
    run() {
      // Sorting was by the mesh's centre depth. A large floor's centre can be farther
      // than a small object standing on it, so the floor painted over that object.
      // The floor is now always drawn first.
      const src = `import veyra.core
import veyra.video
import veyra.timeline
import veyra.three
project "Floor" { resolution: 320 x 180; frameRate: 30 fps; main: Main() }
composition Main() {
  let tl = Timeline { frameRate: 30 fps, duration: 1 s }
  let t = tl.addTrack(kind: TrackKind.Video, name: "s")
  t.add(Scene3DLayer { scene: Scene3D {
    camera: Camera { position: Vec3(9, 3.5, 9), lookAt: Vec3(0, 0, 0), fov: 50.0 },
    meshes: [
      Mesh { geometry: Geometry.box(1.2, 1.2, 1.2), material: Material { color: Color.fromHex("#30ff30") },
             transform: Transform { position: Vec3(5.2, -1.0, 4.4) } },
      Mesh { geometry: Geometry.plane(60, 60), material: Material { color: Color.fromHex("#404040") },
             transform: Transform { position: Vec3(0, -1.6, 0), rotation3: Vec3(Angle.deg(-90), 0, 0) } }
    ],
    lights: [Light.ambient(color: Color.solid(0.8, 0.8, 0.8), intensity: 1.0)]
  }, start: 0 s, duration: 1 s })
  return tl
}`;
      const res = compile(src, "floor.vy", makeNullLoader());
      if (!res.ir) throw new Error(`compile failed: ${JSON.stringify(res.diagnostics?.slice(0, 2))}`);
      const { data } = render(res.ir, 0);
      let green = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 1] > data[i] + 40 && data[i + 1] > 100) green++;
      }
      assert(green > 300, `the green box should be visible above the floor, found ${green} pixels`);
    },
  },
  {
    name: "render: rendering is deterministic",
    run() {
      const ir = build("examples/example02_cinematic.vy");
      const a = render(ir, 40);
      const b = render(ir, 40);
      const ba = a.canvas.toBuffer("image/png");
      const bb = b.canvas.toBuffer("image/png");
      assert(ba.length === bb.length, `png sizes differ: ${ba.length} vs ${bb.length}`);
      assert(Buffer.compare(ba, bb) === 0, "two renders of the same frame are not byte-identical");
    },
  },
  {
    name: "render: missing asset draws a visible placeholder, not a crash",
    run() {
      const ir = build("examples/example04_overlap.vy");
      const { data, width, height } = render(ir, 20);
      // The placeholder has a distinctive red-ish tint (255,60,90 at 18% over black).
      let reddish = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > data[i + 2] + 10 && data[i] > 20) reddish++;
      }
      assert(reddish > 1000, `expected a placeholder block, found ${reddish} reddish pixels`);
      void width; void height;
    },
  },
  {
    name: "render: out-of-range frames clamp instead of throwing",
    run() {
      const ir = build("examples/example01_simple.vy");
      const total = projectDuration(ir);
      const last = render(ir, total + 500);
      const first = render(ir, -20);
      assert(last.info.frame === total - 1, `clamped end frame was ${last.info.frame}`);
      assert(first.info.frame === 0, `clamped start frame was ${first.info.frame}`);
    },
  },
  {
    name: "render: local image assets are loaded and honour fit",
    async run() {
      // Write a temporary 400x300 image next to a temporary project and check that
      // it is decoded, inserted with the expected aspect ratio, and that remote
      // URIs are reported instead of being fetched.
      const dir = `${ROOT}/out/test-assets`;
      mkdirSync(dir, { recursive: true });
      const pngPath = `${dir}/src.png`;
      writeFileSync(pngPath, renderSyntheticPng(400, 300));

      const ir = synthetic({});
      ir.assets = { "asset://1": { id: "asset://1", kind: "image", uri: "./src.png", missing: false } };
      ir.compositions["composition://main"].timeline.tracks = [
        {
          id: "track://1", name: "t", kind: "video",
          clips: [{
            id: "clip://1", type: "image", name: "img", startFrame: 0, durationFrames: 10,
            source: { assetId: "asset://1", fit: "contain" },
          }],
        },
      ];

      const loaded = await loadAssets(ir, { baseDir: dir });
      assert(loaded.loaded === 1, `expected 1 loaded asset, got ${loaded.loaded} (${JSON.stringify(loaded.unresolved)})`);
      assert(!!loaded.resources.images?.["asset://1"], "image missing from the resource table");

      const canvas = createCanvas(640, 360);
      const ctx: any = canvas.getContext("2d");
      renderFrame(ctx, { ir, frame: 5 }, { resources: loaded.resources });
      const data = ctx.getImageData(0, 0, 640, 360).data;
      // 400x300 contain-fitted into 640x360 => 480x360, leaving 80px bars each side.
      const centre = px(data, 640, 320, 180);
      const bar = px(data, 640, 20, 180);
      // The fixture is #33cc99; the bar must remain the black background.
      assert(near(centre[0], 51) && near(centre[1], 204) && near(centre[2], 153),
        `image should paint its own colour at the centre, was ${centre.join(",")}`);
      assert(bar[0] < 40 && bar[1] < 40, `letterbox bar should stay background, was ${bar.join(",")}`);

      // A remote URI must be reported, never fetched.
      const remote = synthetic({});
      remote.assets = { "asset://9": { id: "asset://9", kind: "image", uri: "https://example.com/x.png", missing: false } };
      const r = await loadAssets(remote, { baseDir: dir });
      assert(r.unresolved.length === 1, "remote assets must be reported as unresolved");
      assert(resolveAssetPath("https://example.com/x.png", dir) === null, "remote path must not resolve locally");

      rmSync(dir, { recursive: true, force: true });
    },
  },
  {
    name: "render: the demo project renders every section",
    async run() {
      // demo/showcase.vy is the thing a human looks at when evaluating Veyra, so it
      // is a test fixture too: if it stops compiling or loading its assets, the demo
      // is broken even though the examples still pass.
      const path = `${ROOT}/demo/showcase.vy`;
      const res = compile(readFileSync(path, "utf8"), path, makeLoader(ROOT));
      assert(!!res.ir, `demo failed to compile: ${JSON.stringify(res.diagnostics.slice(0, 3))}`);
      const ir: any = res.ir;
      assert(projectDuration(ir) === 240, `demo should be 240 frames, got ${projectDuration(ir)}`);

      const assets = await loadAssets(ir, { baseDir: `${ROOT}/demo` });
      assert(assets.loaded === 2, `demo should load 2 assets, got ${assets.loaded}: ${JSON.stringify(assets.unresolved)}`);

      // One frame per section must contain actual content.
      for (const [frame, label] of [[45, "title"], [110, "photo"], [150, "badge"], [230, "outro"]] as const) {
        const canvas = createCanvas(ir.project.resolution.width, ir.project.resolution.height);
        const ctx: any = canvas.getContext("2d");
        renderFrame(ctx, { ir, frame }, { resources: assets.resources });
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const n = contentPixels(data, [10, 17, 40], 26);
        assert(n > 3000, `${label} frame ${frame} looks empty (${n} content pixels)`);
      }
    },
  },
  {
    name: "render: png export is a valid image of the right size",
    async run() {
      const ir = build("examples/example01_simple.vy");
      const r = render(ir, 60);
      const png = r.canvas.toBuffer("image/png");
      // PNG magic number.
      assert(png[0] === 0x89 && png[1] === 0x50 && png[2] === 0x4e && png[3] === 0x47, "not a PNG");
      const img = await loadImage(png);
      assert(img.width === r.width && img.height === r.height, `decoded ${img.width}x${img.height}, expected ${r.width}x${r.height}`);
      assert(existsSync(`${ROOT}/examples/example01_simple.vy`), "example file vanished");
    },
  },
];
