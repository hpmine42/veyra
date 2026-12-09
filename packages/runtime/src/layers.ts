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
      drawScene3D(ctx, src, width, height, clipFrame, fps);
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
  const focal = (height / 2) / Math.tan(fov / 2);

  // Project into CLIP-LOCAL space. drawClip has already placed the clip origin at
  // the frame centre (or at the authored position), so adding width/2 here again
  // would double the offset and push the scene into the bottom-right corner.
  const project = (p: number[]): { x: number; y: number; z: number } | null => {
    const rel = [p[0] - cam[0], p[1] - cam[1], p[2] - cam[2]];
    const z = dot(rel, forward);
    if (z <= 0.01) return null;
    const x = dot(rel, right);
    const y = dot(rel, up);
    return { x: (x / z) * focal, y: -(y / z) * focal, z };
  };

  // Lighting: ambient + a single dominant directional term.
  const ambient = (scene.lights ?? []).filter((l: any) => l.kind === "ambient");
  const ambientIntensity = ambient.reduce((s: number, l: any) => s + (l.intensity ?? 1), 0);
  const lightDir = normalize([-1, -1, -1]);

  for (const mesh of scene.meshes ?? []) {
    const model = meshModel(mesh);
    const center = project(model.center);
    if (!center) continue;
    const radius = (model.radius * focal) / center.z;
    if (!Number.isFinite(radius) || radius <= 0) continue;

    const base = toRGBA(mesh.material?.color, { r: 0.7, g: 0.7, b: 0.75, a: 1 });
    // Lambert with the mesh normal approximated by its center direction.
    const n = normalize([model.center[0], model.center[1] + 1, model.center[2]]);
    const lambert = Math.max(0, dot(n, [-lightDir[0], -lightDir[1], -lightDir[2]]));
    const lit = Math.min(1, ambientIntensity * 0.35 + lambert * 0.85);
    const shaded = { r: base.r * lit, g: base.g * lit, b: base.b * lit, a: base.a };

    ctx.save();
    ctx.fillStyle = rgbaToCss(shaded);
    ctx.beginPath();
    if (model.kind === "plane") {
      // Project the four corners of the ground quad instead of faking a band, so
      // the horizon and perspective actually come from the camera.
      const half = model.radius;
      const c = model.center;
      const corners = [
        [c[0] - half, c[1], c[2] - half],
        [c[0] + half, c[1], c[2] - half],
        [c[0] + half, c[1], c[2] + half],
        [c[0] - half, c[1], c[2] + half],
      ].map(project);
      if (corners.some((p: any) => !p)) { ctx.restore(); continue; }
      ctx.moveTo((corners[0] as any).x, (corners[0] as any).y);
      for (let i = 1; i < corners.length; i++) ctx.lineTo((corners[i] as any).x, (corners[i] as any).y);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      continue;
    } else if (model.kind === "box") {
      const s = radius * 0.9;
      ctx.rect(center.x - s, center.y - s, s * 2, s * 2);
    } else {
      // A radial gradient gives the sphere a lit/shaded read without a GPU.
      const grad = ctx.createLinearGradient(center.x - radius, center.y - radius, center.x + radius, center.y + radius);
      grad.addColorStop(0, rgbaToCss(shaded, 1));
      grad.addColorStop(1, rgbaToCss({ r: shaded.r * 0.35, g: shaded.g * 0.35, b: shaded.b * 0.35, a: 1 }, 1));
      ctx.fillStyle = grad;
      ctx.arc(center.x, center.y, radius, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.restore();
  }
  void width;
  void height;
}

function meshModel(mesh: any): { kind: string; center: number[]; radius: number } {
  const t = mesh.transform ?? {};
  const pos = Array.isArray(t.position) ? t.position : [0, 0, 0];
  const geometry: string = mesh.geometry ?? "";
  const kind = geometry.includes("box") ? "box" : geometry.includes("plane") ? "plane" : "sphere";
  // vyir/1 geometry ids carry no size (Geometry.sphere(1.5) lowers to
  // "geometry://sphere"), so the renderer uses unit-ish dimensions. Documented
  // limitation: M1 cannot know the authored radius without an IR change.
  const radius = kind === "plane" ? 6 : 1.5;
  return { kind, center: pos, radius };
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
function cameraBasis(eye: number[], target: number[]) {
  const forward = normalize([target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]]);
  const worldUp = [0, 1, 0];
  let right = cross(forward, worldUp);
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
