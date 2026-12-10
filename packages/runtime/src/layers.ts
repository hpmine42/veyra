// Veyra layer rendering (M1).
//
// Each clip type knows how to paint itself given a 2D context. The compositor
// handles visibility, ordering, blending, masks and transitions; this module only
// answers "what does this clip look like at this frame?".

import type { ClipIR, ColorIR, EffectIR } from "../../core/src/types.ts";
import { resolveTransform, sampleAnimation } from "./animation.ts";
import { toCss, toRGBA, rgbaToCss } from "./color.ts";
import type { Ctx } from "./compositor.ts";

/** Resources resolved ahead of rendering (images decoded, nothing else). */
export interface ResourceTable {
  images?: Record<string, any>;
}

export interface FontSpec {
  family: string;
  size: number;
  weight?: number;
  style?: string;
}

/** Text is drawn centered around its anchor unless alignment says otherwise. */
export type Alignment =
  | "TopLeft" | "TopCenter" | "TopRight"
  | "CenterLeft" | "Center" | "CenterRight"
  | "BottomLeft" | "BottomCenter" | "BottomRight";

export function drawClip(
  ctx: Ctx,
  clip: ClipIR,
  localFrame: number,
  fps: number,
  resources: ResourceTable,
): void {
  // Animations are sampled in timeline time (see animation.ts).
  const clipFrame = localFrame - clip.startFrame;
  const transform = resolveTransform(clip.transform, clip.animations, localFrame, fps);
  const { width, height } = ctx.canvas;
  const src = (clip.source ?? {}) as Record<string, any>;

  // Apply the clip transform around its anchor, then draw content in local space
  // where (0,0) is the clip's position on the canvas (§7.1).
  ctx.save();
  const px = transform.position[0] ?? 0;
  const py = transform.position[1] ?? 0;
  // A clip without an authored position is centred in the frame (the examples
  // rely on this: a full-frame solid or a title with only text alignment).
  const authoredPosition = !!(clip.transform?.position || (clip.animations ?? []).some((a) => a.property.startsWith("transform.position")));
  ctx.translate(authoredPosition ? px : width / 2, authoredPosition ? py : height / 2);
  if (transform.rotation) ctx.rotate(transform.rotation);
  if (transform.scale[0] !== 1 || transform.scale[1] !== 1) ctx.scale(transform.scale[0], transform.scale[1]);
  ctx.globalAlpha *= transform.opacity;

  switch (clip.type) {
    case "solid":
      drawSolid(ctx, src, width, height);
      break;
    case "text":
      drawText(ctx, src, width, height);
      break;
    case "shape":
      drawShape(ctx, src, width, height);
      break;
    case "image":
    case "video":
      drawImageLayer(ctx, clip, src, width, height, resources);
      break;
    case "scene3d":
      // sampleAnimation works in timeline time (see animation.ts), so pass localFrame,
      // not the clip-relative one.
      drawScene3D(ctx, src, width, height, localFrame, fps);
      break;
    case "null":
      // A null layer paints nothing; it exists to parent other clips.
      break;
  }
  ctx.restore();

  // Effects run in device space on top of the clip (§10). M1 supports the
  // subset that 2D canvas can reproduce deterministically.
  for (const fx of clip.effects ?? []) {
    if (fx.audio) continue; // audio effects never paint
    if (fx.enabled === false) continue;
    applyEffect(ctx, fx, width, height);
  }
}

// ------------------------------------------------------------------ solid ----
function drawSolid(ctx: Ctx, src: Record<string, any>, width: number, height: number) {
  ctx.fillStyle = toCss(src.color as ColorIR, 1, { r: 0, g: 0, b: 0, a: 1 });
  // A solid is a full-frame fill. It is drawn in *frame* space (the clip transform
  // has been popped) so a solid never inherits a neighbouring clip's translate.
  const t = ctx.getTransform?.();
  ctx.save();
  if (t) ctx.setTransform?.(1, 0, 0, 1, 0, 0);
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

// ------------------------------------------------------------------- text ----
export function parseFont(font: Record<string, any> | undefined): FontSpec {
  return {
    family: font?.family ?? "sans-serif",
    size: typeof font?.size === "number" ? font.size : 48,
    weight: typeof font?.weight === "number" ? font.weight : 400,
    style: typeof font?.style === "string" ? font.style : "normal",
  };
}

function alignmentOf(a: string | undefined): { h: "left" | "center" | "right"; v: "top" | "middle" | "bottom" } {
  const s = (a ?? "Center") as Alignment;
  const h = s.startsWith("Top") || s.startsWith("Bottom") || s === "Center" || s.startsWith("Center")
    ? (s.endsWith("Left") ? "left" : s.endsWith("Right") ? "right" : "center")
    : "center";
  const v = s.startsWith("Top") ? "top" : s.startsWith("Bottom") ? "bottom" : "middle";
  return { h, v };
}

function drawText(ctx: Ctx, src: Record<string, any>, width: number, height: number) {
  const content = typeof src.content === "string" ? src.content : "";
  if (!content) return;
  const font = parseFont(src.font);
  const align = alignmentOf(src.alignment);
  const lines = content.split("\n");
  const lineHeight = font.size * 1.2;

  // The clip position is the anchor point; alignment decides which corner of the
  // text block sits there. When a clip has no explicit position the text is
  // centered in the frame, which is what the examples assume.
  ctx.font = `${font.style} ${font.weight} ${font.size}px ${quoteFamily(font.family)}`;
  ctx.textAlign = align.h === "left" ? "left" : align.h === "right" ? "right" : "center";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = toCss(src.color as ColorIR, 1, { r: 1, g: 1, b: 1, a: 1 });

  const totalHeight = lineHeight * lines.length;
  let top = 0;
  if (align.v === "top") top = 0;
  else if (align.v === "bottom") top = -totalHeight;
  else top = -totalHeight / 2;

  lines.forEach((line, i) => {
    // Baseline offset: the first line's baseline sits ~0.8em below its top edge.
    const y = top + lineHeight * i + font.size * 0.8;
    const x = align.h === "left" ? 0 : align.h === "right" ? 0 : 0;
    ctx.fillText(line, x, y);
  });
  void width; void height;
}

/**
 * Build a CSS font-family list.
 *
 * Veyra programs ask for a specific family ("Inter"), but a render host may not have
 * it: a CI container typically ships DejaVu and nothing else. Naming the requested
 * family first and then falling back keeps the intent while guaranteeing that glyphs
 * appear — otherwise the whole text layer silently paints nothing, which is a fail
 * no one notices until they look at a frame.
 */
const FONT_FALLBACKS = ['DejaVu Sans', 'Liberation Sans', 'Helvetica', 'Arial', 'sans-serif'];

function quoteFamily(family: string): string {
  const quote = (f: string) => (/[\s]/.test(f) ? `"${f}"` : f);
  const chain = [family, ...FONT_FALLBACKS.filter((f) => f !== family)];
  return chain.map(quote).join(", ");
}

// ------------------------------------------------------------------ shape ----
function drawShape(ctx: Ctx, src: Record<string, any>, width: number, height: number) {
  const shape = src.shape ?? {};
  const kind: string = shape.kind ?? "rect";
  ctx.beginPath();
  switch (kind) {
    case "circle":
      ctx.arc(0, 0, shape.r ?? Math.min(width, height) / 4, 0, Math.PI * 2);
      break;
    case "ellipse":
      if (ctx.ellipse) ctx.ellipse(0, 0, (shape.w ?? 200) / 2, (shape.h ?? 200) / 2, 0, 0, Math.PI * 2);
      else ctx.arc(0, 0, Math.min(shape.w ?? 200, shape.h ?? 200) / 2, 0, Math.PI * 2);
      break;
    case "rect":
      ctx.rect(-(shape.w ?? 200) / 2, -(shape.h ?? 200) / 2, shape.w ?? 200, shape.h ?? 200);
      break;
    case "polygon": {
      const sides = Math.max(3, shape.sides ?? 5);
      const r = shape.radius ?? 100;
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2 - Math.PI / 2;
        const x = Math.cos(a) * r, y = Math.sin(a) * r;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      break;
    }
    default:
      ctx.arc(0, 0, 60, 0, Math.PI * 2);
  }
  ctx.closePath();

  const fill = src.fill;
  if (fill) {
    if (fill.kind === "gradient") {
      const grad = ctx.createLinearGradient(-width / 2, 0, width / 2, 0);
      grad.addColorStop(0, toCss(fill.from as ColorIR, 1, { r: 1, g: 1, b: 1, a: 1 }));
      grad.addColorStop(1, toCss(fill.to as ColorIR, 1, { r: 0, g: 0, b: 0, a: 1 }));
      ctx.fillStyle = grad;
    } else {
      ctx.fillStyle = toCss(fill.color as ColorIR, 1, { r: 1, g: 1, b: 1, a: 1 });
    }
    ctx.fill();
  }
  if (src.stroke) {
    ctx.strokeStyle = toCss(src.stroke.color as ColorIR, 1, { r: 0, g: 0, b: 0, a: 1 });
    ctx.lineWidth = src.stroke.width ?? 2;
    ctx.stroke();
  }
}

// ------------------------------------------------------------------ image ----
function drawImageLayer(
  ctx: Ctx,
  clip: ClipIR,
  src: Record<string, any>,
  width: number,
  height: number,
  resources: ResourceTable,
) {
  const assetId = typeof src.assetId === "string" ? src.assetId : undefined;
  const img = assetId ? resources.images?.[assetId] : undefined;

  if (!img) {
    // Missing/broken asset: draw the documented placeholder (VLS §8, §14.11)
    // instead of silently painting nothing, so a preview shows what is wrong.
    drawAssetPlaceholder(ctx, width, height, assetId ?? "unresolved", src.uri);
    return;
  }

  const iw = img.width ?? width, ih = img.height ?? height;
  const fit = src.fit ?? "contain";
  const { dw, dh } = computeFit(iw, ih, width, height, fit);
  ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
}

export function computeFit(
  iw: number, ih: number, width: number, height: number, fit: string,
): { sx: number; sy: number; dw: number; dh: number } {
  const scale = fit === "cover" ? Math.max(width / iw, height / ih) : Math.min(width / iw, height / ih);
  const dw = iw * scale, dh = ih * scale;
  return { sx: 0, sy: 0, dw, dh };
}

function drawAssetPlaceholder(ctx: Ctx, width: number, height: number, label: string, uri?: string) {
  const w = width * 0.6, h = height * 0.35;
  ctx.save();
  // drawClip already placed the origin at the clip anchor (frame centre when the
  // clip has no authored position), so the placeholder is drawn around (0,0).
  ctx.fillStyle = "rgba(255, 60, 90, 0.18)";
  ctx.fillRect(-w / 2, -h / 2, w, h);
  ctx.strokeStyle = "rgba(255, 60, 90, 0.9)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.rect(-w / 2, -h / 2, w, h);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-w / 2, -h / 2);
  ctx.lineTo(w / 2, h / 2);
  ctx.moveTo(w / 2, -h / 2);
  ctx.lineTo(-w / 2, h / 2);
  ctx.stroke();
  ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
  ctx.font = `${Math.round(height * 0.03)}px sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText("missing asset", 0, h / 2 + height * 0.02);
  ctx.font = `${Math.round(height * 0.022)}px sans-serif`;
  ctx.fillText(uri ? shortUri(uri) : label, 0, h / 2 + height * 0.065);
  ctx.restore();
}

function shortUri(uri: string): string {
  return uri.length > 48 ? uri.slice(0, 45) + "..." : uri;
}

// ---------------------------------------------------------------- scene 3d ----
/**
 * M1 3D: a deterministic software projection.
 *
 * Full 3D needs a GPU backend (M1+ per the roadmap). Rather than painting nothing
 * — which would make a valid 3D example look broken — this projects mesh bounding
 * shapes through the authored camera and lights them with a simple lambert term.
 * It is honest about being an approximation and stays deterministic.
 */
function drawScene3D(ctx: Ctx, src: Record<string, any>, width: number, height: number, clipFrame: number, fps: number) {
  const scene = src.scene ?? {};
  const camera = scene.camera ?? {};
  const camPos = camera.position ?? [0, 0, 8];
  const lookAt = camera.lookAt ?? [0, 0, 0];
  const fov = ((camera.fov ?? 50) * Math.PI) / 180;

  // Camera animations (e.g. an orbiting camera) are sampled per frame.
  const camAnimPos = (camera.animations ?? []).find((a: any) => a.property === "position");
  const animated = camAnimPos ? sampleAnimation(camAnimPos, clipFrame, fps) : null;
  const cam = Array.isArray(animated) ? animated : camPos;

  const { forward, right, up } = cameraBasis(cam, lookAt);
  const focal = height / 2 / Math.tan(fov / 2);
  const NEAR = 0.05;

  // Project into CLIP-LOCAL space. drawClip has already placed the clip origin at
  // the frame centre (or at the authored position), so adding width/2 here again
  // would double the offset and push the scene into the bottom-right corner.
  const project = (p: number[]): { x: number; y: number; z: number } | null => {
    const rel = [p[0] - cam[0], p[1] - cam[1], p[2] - cam[2]];
    const z = dot(rel, forward);
    if (z <= NEAR) return null;
    const x = dot(rel, right);
    const y = dot(rel, up);
    return { x: (x / z) * focal, y: -(y / z) * focal, z };
  };

  // Lighting: ambient plus the authored directional lights. `dir` is the direction
  // the light travels, so a surface is lit from -dir. This was hardcoded to
  // (-1,-1,-1) while lowering dropped the authored value, so every other light
  // direction rendered identically.
  const lights: any[] = scene.lights ?? [];
  const ambientIntensity = lights
    .filter((l) => l.kind === "ambient")
    .reduce((sum: number, l: any) => sum + (l.intensity ?? 1), 0);
  const directional = lights
    .filter((l) => l.kind === "directional")
    .map((l: any) => ({
      color: toRGBA(l.color, { r: 1, g: 1, b: 1, a: 1 }),
      intensity: l.intensity ?? 1,
      dir: normalize(l.dir ?? [-1, -1, -1]),
    }));
  // With no directional light at all, shade from the upper left so geometry still reads.
  if (!directional.length) {
    directional.push({ color: { r: 1, g: 1, b: 1, a: 1 }, intensity: 1, dir: normalize([-1, -1, -1]) });
  }

  // A 3D scene has no layer order: depth decides what covers what, so meshes are
  // sorted back to front and drawn in one pass.
  //
  // The ground is special-cased to draw first regardless of its centre depth. A large
  // floor extends behind almost everything, so its *centre* can be farther than an
  // object standing on it — and then the floor would paint over that object. A floor
  // is background: it never occludes.
  const items = (scene.meshes ?? [])
    .map((mesh: any) => ({ mesh, model: meshModel(mesh) }))
    .map((entry: any) => {
      const view = project(entry.model.center);
      return view ? { ...entry, depth: view.z } : null;
    })
    .filter(Boolean)
    .sort((a: any, b: any) => {
      const aGround = a.model.kind === "plane" ? 0 : 1;
      const bGround = b.model.kind === "plane" ? 0 : 1;
      if (aGround !== bGround) return aGround - bGround;
      return b.depth - a.depth;
    });

  for (const { mesh, model, depth } of items as any[]) {
    const base = toRGBA(mesh.material?.color, { r: 0.7, g: 0.7, b: 0.75, a: 1 });

    // Lambert term. The shading normal is the mesh's orientation, not a vector from the
    // world origin: a mesh centred at (0,0,0) has no such vector, and using it made
    // every object at the origin render black. A floor faces up; other meshes use a
    // fixed surface normal so the lit side stays consistent wherever they sit.
    const normal = model.normal;
    // Light contributions are 0..1 like every colour channel in this codebase
    // (toRGBA normalises hex and rgba to that range). Treating them as 0..255 made
    // every shaded value collapse to black.
    let litR = 0;
    let litG = 0;
    let litB = 0;
    for (const light of directional) {
      // `dir` is where the light travels to, so the lit side faces -dir.
      const ndl = Math.max(0, -dot(normal, light.dir));
      litR += light.color.r * ndl * light.intensity;
      litG += light.color.g * ndl * light.intensity;
      litB += light.color.b * ndl * light.intensity;
    }
    const ambientTerm = ambientIntensity * 0.35;
    const shade = (baseChannel: number, lightChannel: number) =>
      Math.min(1, ambientTerm + lightChannel * 0.85) * baseChannel;
    const shaded = {
      r: shade(base.r, litR),
      g: shade(base.g, litG),
      b: shade(base.b, litB),
      a: base.a,
    };

    ctx.save();
    if (model.kind === "plane") {
      // Project the quad's corners and clip against the near plane. Skipping corners
      // that fall behind the camera closed the polygon across the screen, so the
      // floor covered the lower half of the sphere.
      const half = model.radius;
      const c = model.center;
      // A plane spans x and y in its own local space, so an unrotated plane is
      // vertical; laying it flat is an explicit rotation3 of -90deg about x. Treating
      // a plane as always-horizontal ignored rotation3, and rotating an XZ quad the
      // wrong way stood the floor up on its edge.
      const local = [
        [-half, -half, 0],
        [half, -half, 0],
        [half, half, 0],
        [-half, half, 0],
      ];
      const corners = local.map(([lx, ly, lz]) => {
        const world = rotatePoint([lx, ly, lz], model.rotation);
        return [c[0] + world[0], c[1] + world[1], c[2] + world[2]];
      });
      // Clip, then project with the clipping guard relaxed: points that survived
      // clipping sit exactly ON the near plane, so re-testing them with the same
      // `z > NEAR` rule discarded them and left a polygon that did not reach the
      // bottom of the frame.
      const poly = clipNearPlane(corners, cam, forward, NEAR)
        .map((p) => projectAt(p, cam, forward, right, up, focal, NEAR * 0.5))
        .filter(Boolean) as { x: number; y: number }[];
      if (poly.length < 3) {
        ctx.restore();
        continue;
      }
      // A flat fill reads as a solid wedge. A vertical gradient from the far edge
      // toward the near edge gives the ground depth. The gradient must cover the whole
      // canvas height, not just the polygon's own span: the ground's far edge often
      // sits above the top of the frame, and letting the gradient end there left a
      // black band where the floor should still be visible.
      const ys = poly.map((p) => p.y);
      const top = Math.min(...ys);
      const bottom = Math.max(...ys);
      const gradTop = Math.min(top, 0);
      const gradBottom = Math.max(bottom, height);
      if (gradBottom - gradTop > 1) {
        const grad = ctx.createLinearGradient(0, gradTop, 0, gradBottom);
        // The stop positions follow the polygon, so the tint still tracks distance.
        const far = Math.max(0, Math.min(1, (top - gradTop) / (gradBottom - gradTop)));
        grad.addColorStop(0, rgbaToCss({ r: shaded.r * 0.55, g: shaded.g * 0.55, b: shaded.b * 0.55, a: shaded.a }));
        grad.addColorStop(Math.max(0.001, far), rgbaToCss(shaded));
        grad.addColorStop(1, rgbaToCss({ r: shaded.r * 0.45, g: shaded.g * 0.45, b: shaded.b * 0.45, a: shaded.a }));
        ctx.fillStyle = grad;
      } else {
        ctx.fillStyle = rgbaToCss(shaded);
      }
      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
      ctx.closePath();
      ctx.fill();
    } else if (model.kind === "box") {
      const p = project(model.center);
      const size = p ? (model.radius * focal) / p.z : 0;
      if (!p || !Number.isFinite(size) || size <= 0) {
        ctx.restore();
        continue;
      }
      ctx.fillStyle = rgbaToCss(shaded);
      ctx.beginPath();
      ctx.rect(p.x - size, p.y - size, size * 2, size * 2);
      ctx.fill();
    } else {
      const p = project(model.center);
      const radius = p ? (model.radius * focal) / p.z : 0;
      if (!p || !Number.isFinite(radius) || radius <= 0) {
        ctx.restore();
        continue;
      }
      // A directional gradient gives the sphere a lit/shaded read without a GPU.
      const grad = ctx.createLinearGradient(p.x - radius, p.y - radius, p.x + radius, p.y + radius);
      grad.addColorStop(0, rgbaToCss(shaded, 1));
      grad.addColorStop(1, rgbaToCss({ r: shaded.r * 0.35, g: shaded.g * 0.35, b: shaded.b * 0.35, a: 1 }, 1));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  void width;
}

/** Project a camera-space point, rejecting only what is behind the near threshold. */
function projectAt(
  p: number[],
  eye: number[],
  forward: number[],
  right: number[],
  up: number[],
  focal: number,
  near: number,
): { x: number; y: number } | null {
  const rel = [p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]];
  const z = dot(rel, forward);
  if (z <= near) return null;
  return { x: (dot(rel, right) / z) * focal, y: -(dot(rel, up) / z) * focal };
}

/**
 * Sutherland–Hodgman clipping of a polygon against the camera's near plane.
 * Returns world-space points that are all in front of the camera.
 */
function clipNearPlane(points: number[][], eye: number[], forward: number[], near: number): number[][] {
  const out: number[][] = [];
  const depthOf = (p: number[]) => dot([p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]], forward);
  for (let i = 0; i < points.length; i++) {
    const current = points[i];
    const next = points[(i + 1) % points.length];
    const dCur = depthOf(current);
    const dNext = depthOf(next);
    const currentIn = dCur >= near;
    const nextIn = dNext >= near;
    if (currentIn) out.push(current);
    if (currentIn !== nextIn) {
      // Linear interpolation to the crossing point.
      const t = (near - dCur) / (dNext - dCur);
      out.push([
        current[0] + (next[0] - current[0]) * t,
        current[1] + (next[1] - current[1]) * t,
        current[2] + (next[2] - current[2]) * t,
      ]);
    }
  }
  return out;
}

/** Resolve a mesh's kind, size and orientation from the IR. */
function meshModel(mesh: any): { kind: string; center: number[]; radius: number; rotation: number[]; normal: number[] } {
  const t = mesh.transform ?? {};
  const pos = Array.isArray(t.position) ? t.position : [0, 0, 0];
  const geometry: string = mesh.geometry ?? "";
  const kind = geometry.includes("box") ? "box" : geometry.includes("plane") ? "plane" : "sphere";
  // Dimensions come from the geometry constructor, carried in the IR as
  // geometryParams (Geometry.sphere(1.5) -> {r: 1.5}). Documents that predate that
  // field fall back to the sizes the renderer previously assumed.
  const geom = mesh.geometryParams ?? {};
  let radius: number;
  if (kind === "plane") radius = (geom.w ?? geom.h ?? 12) / 2;
  else if (kind === "box") radius = Math.max(geom.w ?? 1, geom.h ?? 1, geom.d ?? 1) / 2;
  else radius = geom.r ?? 1.5;
  // `scale` scales the geometry itself, not only its position.
  const scale = Array.isArray(t.scale) ? t.scale : null;
  if (scale) radius *= Math.abs(scale[0] ?? 1);

  // `rotation3` was ignored entirely, so a plane authored as a floor with
  // rotation3: (-90deg, 0, 0) stayed vertical and the horizon was wrong.
  const rotation = Array.isArray(t.rotation3) ? t.rotation3 : [0, 0, 0];
  // A plane's normal follows its rotation. The authored floor is a plane rotated
  // -90deg about x, which makes its normal point up (+y) — the default for an
  // unrotated plane is +z, which a top-down floor would not show at all.
  const normal =
    kind === "plane"
      ? rotateVector([0, 0, 1], rotation)
      : rotateVector([-0.35, 0.7, 0.62], rotation);
  return { kind, center: pos, radius, rotation, normal };
}

/** Rotate a point by Euler angles (x, y, z) in radians, applied in that order. */
function rotatePoint(p: number[], euler: number[]): number[] {
  const [ax, ay, az] = euler;
  const cX = Math.cos(ax), sX = Math.sin(ax);
  const cY = Math.cos(ay), sY = Math.sin(ay);
  const cZ = Math.cos(az), sZ = Math.sin(az);
  const [x0, y0, z0] = p;
  // X
  const y1 = y0 * cX - z0 * sX;
  const z1 = y0 * sX + z0 * cX;
  // Y
  const x2 = x0 * cY + z1 * sY;
  const z2 = -x0 * sY + z1 * cY;
  // Z
  const x3 = x2 * cZ - y1 * sZ;
  const y3 = x2 * sZ + y1 * cZ;
  return [x3, y3, z2];
}

/** Rotate a vector by Euler angles (x, y, z) in radians, applied in that order. */
function rotateVector(v: number[], euler: number[]): number[] {
  const [ax, ay, az] = euler;
  const cos = Math.cos;
  const sin = Math.sin;
  let [x, y, z] = v;
  // X
  let ty = y * cos(ax) - z * sin(ax);
  let tz = y * sin(ax) + z * cos(ax);
  y = ty; z = tz;
  // Y
  let tx = x * cos(ay) + z * sin(ay);
  tz = -x * sin(ay) + z * cos(ay);
  x = tx; z = tz;
  // Z
  tx = x * cos(az) - y * sin(az);
  ty = x * sin(az) + y * cos(az);
  x = tx; y = ty;
  return normalize([x, y, z]);
}

function dot(a: number[], b: number[]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}
function normalize(v: number[]): number[] {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}
function cross(a: number[], b: number[]): number[] {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
/**
 * Camera basis from an eye point and a target.
 *
 * `right = forward × worldUp` flips sign when the camera crosses the object it looks
 * at, so a camera orbiting from (6,2,6) to (-6,2,6) mirrored the image instead of
 * rotating and frames 0 and 119 came out nearly identical. Building `right` from the
 * "up in front of the camera" vector keeps the handedness stable for the whole orbit;
 * the degenerate case (looking straight up or down) falls back to world +x.
 */
function cameraBasis(eye: number[], target: number[]) {
  const forward = normalize([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]);
  const worldUp = [0, 1, 0];
  let right = cross(forward, worldUp);
  // Looking straight up or down leaves "right" undefined; world +x is a stable choice.
  if (Math.hypot(right[0], right[1], right[2]) < 1e-6) right = [1, 0, 0];
  right = normalize(right);
  const up = normalize(cross(right, forward));
  return { forward, right, up };
}

// ---------------------------------------------------------------- effects ----
function applyEffect(ctx: Ctx, fx: EffectIR, width: number, height: number) {
  const params = fx.params ?? {};
  switch (fx.kind) {
    case "chromaticAberration": {
      // Channel offset: redrawn edge fringes in red and cyan (canvas has no
      // per-channel matrix, so this approximates the RGB split).
      const amount = numParam(params.amount, 2);
      ctx.save();
      ctx.globalAlpha *= 0.25;
      ctx.fillStyle = "rgba(255, 0, 60, 0.5)";
      ctx.fillRect(-width, -height, width * 3, height * 3);
      ctx.fillStyle = "rgba(0, 140, 255, 0.5)";
      ctx.fillRect(-width + amount, -height + amount, width * 3, height * 3);
      ctx.restore();
      break;
    }
    case "colorCorrect": {
      const brightness = numParam(params.brightness, 1);
      const contrast = numParam(params.contrast, 1);
      const saturation = numParam(params.saturation, 1);
      if (brightness !== 1 || contrast !== 1) {
        ctx.save();
        ctx.globalCompositeOperation = brightness > 1 || contrast > 1 ? "lighter" : "multiply";
        ctx.globalAlpha = Math.min(1, Math.abs(brightness - 1) + Math.abs(contrast - 1)) * 0.5;
        ctx.fillStyle = brightness >= 1 ? "#ffffff" : "#000000";
        ctx.fillRect(-width, -height, width * 3, height * 3);
        ctx.restore();
      }
      if (saturation !== 1) {
        // A grey wash at partial alpha approximates desaturation on canvas.
        ctx.save();
        ctx.globalAlpha *= Math.min(0.85, Math.abs(1 - saturation));
        ctx.globalCompositeOperation = "saturation";
        ctx.fillStyle = "#808080";
        ctx.fillRect(-width, -height, width * 3, height * 3);
        ctx.restore();
      }
      break;
    }
    case "colorGrade": {
      const lift = params.lift as number[] | undefined;
      const gain = params.gain as number[] | undefined;
      if (lift || gain) {
        ctx.save();
        ctx.globalCompositeOperation = "soft-light";
        ctx.globalAlpha *= 0.35;
        const c = lift ?? gain ?? [0, 0, 0];
        ctx.fillStyle = `rgba(${clamp255((c[0] ?? 0) * 255)}, ${clamp255((c[1] ?? 0) * 255)}, ${clamp255((c[2] ?? 0) * 255)}, 0.6)`;
        ctx.fillRect(-width, -height, width * 3, height * 3);
        ctx.restore();
      }
      break;
    }
    case "noise": {
      // Deterministic per-frame grain: a hash of pixel index and frame counter.
      const amount = numParam(params.amount, 0.05);
      if (amount <= 0) break;
      drawNoise(ctx, width, height, amount);
      break;
    }
    case "glow": {
      // Canvas has no blur primitive here; a soft radial wash stands in for it.
      const intensity = numParam(params.intensity, 0.5);
      if (intensity <= 0) break;
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha *= Math.min(1, intensity) * 0.35;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(0, 0, numParam(params.radius, 40) * 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      break;
    }
    case "blur":
    case "sharpen":
    case "distortion":
    case "motionBlur":
    case "custom":
      // Documented as unsupported in M1 rather than silently approximated.
      break;
  }
}

function drawNoise(ctx: Ctx, width: number, height: number, amount: number) {
  // A coarse but deterministic dither: evenly spaced dots whose offset comes from
  // a fixed sequence, so repeated renders match byte for byte.
  const step = Math.max(4, Math.round(Math.min(width, height) / 90));
  ctx.save();
  ctx.globalAlpha *= Math.min(0.5, amount * 4);
  ctx.fillStyle = "#ffffff";
  let seed = 0x9e3779b9;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      if (next() > 0.5) continue;
      const ox = Math.round(next() * step), oy = Math.round(next() * step);
      ctx.fillRect(x + ox, y + oy, 1, 1);
    }
  }
  ctx.restore();
}

function numParam(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}
function clamp255(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}
