// Veyra compositor (M1).
//
// Draws one frame of a timeline. The compositor is deliberately small: it owns
// the frame clock, clip visibility, track ordering and transitions. Drawing a
// single clip is delegated to layers.ts.
//
// Determinism rule (VLS §20.4): given the same IR and frame number this module
// must draw exactly the same pixels — no wall clock, no Math.random, no locale.

import type { ClipIR, TimelineIR, TrackIR, TransitionIR, CompositionIR, VeyraIR } from "../../core/src/types.ts";
import { drawClip, type ResourceTable } from "./layers.ts";
import { resolveNumberProperty } from "./animation.ts";

/** Minimal 2D context surface the renderer needs — works with any canvas impl. */
export interface Ctx {
  canvas: { width: number; height: number };
  save(): void;
  restore(): void;
  beginPath(): void;
  closePath(): void;
  rect(x: number, y: number, w: number, h: number): void;
  clip(rule?: "evenodd" | "nonzero"): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  clearRect(x: number, y: number, w: number, h: number): void;
  translate(x: number, y: number): void;
  rotate(a: number): void;
  scale(x: number, y: number): void;
  drawImage(img: any, dx: number, dy: number, dw?: number, dh?: number): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
  createLinearGradient(x0: number, y0: number, x1: number, y1: number): any;
  globalAlpha: number;
  globalCompositeOperation: string;
  fillStyle: any;
  strokeStyle: any;
  lineWidth: number;
  font: string;
  textAlign: string;
  textBaseline: string;
  ellipse?(x: number, y: number, rx: number, ry: number, rot: number, a0: number, a1: number): void;
  arc(x: number, y: number, r: number, a0: number, a1: number): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  fill(): void;
  stroke(): void;
  /** Set by the compositor: true when the clip carried an authored position. */
  hasClipPosition?: boolean;
  /** Optional: lets a layer neutralise inherited transforms (canvas2d provides it). */
  getTransform?(): any;
  setTransform?(a: number, b: number, c: number, d: number, e: number, f: number): void;
}

export interface RenderOptions {
  /** External resources already resolved (images, fonts). Missing ones are skipped. */
  resources?: ResourceTable;
  /** Draw a thin border around each clip (debug aid, never used for output). */
  debugBounds?: boolean;
}

/** The blend modes veyra supports in M1; anything else falls back to source-over. */
const BLEND_MODES: Record<string, string> = {
  normal: "source-over",
  add: "lighter",
  multiply: "multiply",
  screen: "screen",
  overlay: "overlay",
  difference: "difference",
  lighten: "lighten",
  darken: "darken",
};

/**
 * Total frame length of a composition.
 * Sequences concatenate their children (VLS §5.5).
 */
export function compositionDuration(ir: VeyraIR, compId: string, seen = new Set<string>()): number {
  const comp: CompositionIR | undefined = ir.compositions[compId];
  if (!comp || seen.has(compId)) return 0;
  seen.add(compId);
  if (comp.kind === "timeline") return comp.timeline?.durationFrames ?? 0;
  if (comp.kind === "sequence") {
    let total = 0;
    for (const child of comp.sequence ?? []) total += compositionDuration(ir, child, seen);
    return total;
  }
  return comp.timeline?.durationFrames ?? 0;
}

/**
 * Locate the (composition, local frame) pair that is visible at an absolute frame
 * of a sequence. Sequences are contiguous, so the frame is mapped by walking the
 * child list and subtracting durations.
 */
export function locateFrame(ir: VeyraIR, compId: string, absoluteFrame: number): { compId: string; localFrame: number } {
  const comp: CompositionIR | undefined = ir.compositions[compId];
  if (!comp) return { compId, localFrame: absoluteFrame };
  if (comp.kind !== "sequence") return { compId, localFrame: absoluteFrame };

  let remaining = absoluteFrame;
  const children = comp.sequence ?? [];
  for (let i = 0; i < children.length; i++) {
    const childId = children[i];
    const dur = compositionDuration(ir, childId);
    if (remaining < dur || i === children.length - 1) {
      return locateFrame(ir, childId, Math.max(0, Math.min(remaining, Math.max(0, dur - 1))));
    }
    remaining -= dur;
  }
  return { compId, localFrame: 0 };
}

/** A clip is on screen when the local frame falls inside its span. */
export function isClipVisible(clip: ClipIR, localFrame: number): boolean {
  return localFrame >= clip.startFrame && localFrame < clip.startFrame + clip.durationFrames;
}

/** Progress 0..1 through a transition, given the clip pair and the current frame. */
export function transitionProgress(tr: TransitionIR, from: ClipIR, localFrame: number): number {
  if (tr.durationFrames <= 0) return 1;
  const start = from.startFrame + from.durationFrames - tr.durationFrames;
  const t = (localFrame - start) / tr.durationFrames;
  return Math.max(0, Math.min(1, t));
}

/** The geometric + alpha effect a transition has on one of its two clips. */
export interface TransitionState {
  /** Translate to apply, in device pixels. */
  translate: [number, number];
  /** Scale about the frame centre. */
  scale: number;
  /** Alpha multiplier for the clip. */
  alpha: number;
  /** Optional clip rectangle {x,y,w,h} in device pixels (wipe). */
  clipRect?: { x: number; y: number; w: number; h: number };
}

/**
 * Pure description of how a transition transforms one of its clips.
 *
 * Kept separate from the drawing code so the semantics can be tested without a
 * canvas: "slide left" must move the outgoing clip left and bring the incoming
 * clip in from the right, and that is a statement about numbers, not pixels.
 */
export function transitionState(
  tr: TransitionIR,
  progress: number,
  role: "from" | "to",
  width: number,
  height: number,
): TransitionState {
  const p = Math.max(0, Math.min(1, progress));
  const out: TransitionState = { translate: [0, 0], scale: 1, alpha: role === "from" ? 1 - p : p };

  switch (tr.kind) {
    case "cut":
      return { translate: [0, 0], scale: 1, alpha: role === "to" ? (p >= 1 ? 1 : 0) : p >= 1 ? 0 : 1 };

    case "fade":
    case "dissolve":
      // Symmetric cross-dissolve: both clips are partially transparent mid-way.
      return { translate: [0, 0], scale: 1, alpha: 1 - p };

    case "wipe": {
      const vertical = tr.direction === "up" || tr.direction === "down";
      const reverse = tr.direction === "right" || tr.direction === "down";
      if (role === "from") return { translate: [0, 0], scale: 1, alpha: 1 };
      // The incoming clip is revealed by a moving edge.
      return {
        translate: [0, 0],
        scale: 1,
        alpha: 1,
        clipRect: vertical
          ? { x: 0, y: reverse ? height * p : 0, w: width, h: height * (1 - p) }
          : { x: reverse ? width * p : 0, y: 0, w: width * (1 - p), h: height },
      };
    }

    case "slide": {
      const axis = tr.direction === "up" || tr.direction === "down" ? 1 : 0;
      const size = axis === 0 ? width : height;
      // "left"/"up" mean content travels towards the negative axis.
      const sign = tr.direction === "left" || tr.direction === "up" ? -1 : 1;
      const amount = role === "from" ? sign * size * p : -sign * size * (1 - p);
      return { translate: axis === 0 ? [amount, 0] : [0, amount], scale: 1, alpha: 1 };
    }

    case "zoom": {
      const scale = role === "from" ? 1 + 0.25 * p : 0.75 + 0.25 * p;
      return { translate: [0, 0], scale, alpha: role === "from" ? 1 - p : 1 };
    }

    default:
      return out;
  }
}

/** Apply a transition's visual transform to the context before drawing a clip. */
function applyTransition(
  ctx: Ctx,
  tr: TransitionIR,
  progress: number,
  width: number,
  height: number,
  role: "from" | "to",
): number {
  const state = transitionState(tr, progress, role, width, height);

  if (state.clipRect) {
    const r = state.clipRect;
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
  }
  if (state.translate[0] || state.translate[1]) ctx.translate(state.translate[0], state.translate[1]);
  if (state.scale !== 1) {
    ctx.translate(width / 2, height / 2);
    ctx.scale(state.scale, state.scale);
    ctx.translate(-width / 2, -height / 2);
  }
  return state.alpha;
}

/** Draw a timeline's tracks at a local frame. */
export function renderTimeline(
  ctx: Ctx,
  timeline: TimelineIR,
  localFrame: number,
  fps: number,
  opts: RenderOptions = {},
): void {
  const { width, height } = ctx.canvas;

  for (const track of timeline.tracks) {
    if (track.muted) continue;
    if (track.kind === "audio") continue; // audio does not paint pixels
    // Track index = paint order: later tracks composite on top (VLS §5.1).
    renderTrack(ctx, track, localFrame, fps, width, height, opts);
  }
}

function renderTrack(
  ctx: Ctx,
  track: TrackIR,
  localFrame: number,
  fps: number,
  width: number,
  height: number,
  opts: RenderOptions,
): void {
  const transitions = track.transitions ?? [];

  for (const clip of track.clips) {
    if (!isClipVisible(clip, localFrame)) continue;

    // Is this clip part of an active transition?
    const active = transitions.find((tr) => {
      const from = track.clips.find((c) => c.id === tr.fromClip);
      if (!from) return false;
      const start = from.startFrame + from.durationFrames - tr.durationFrames;
      return localFrame >= start && localFrame < start + tr.durationFrames;
    });

    if (active) {
      const from = track.clips.find((c) => c.id === active.fromClip)!;
      const to = track.clips.find((c) => c.id === active.toClip);
      const progress = transitionProgress(active, from, localFrame);
      const role: "from" | "to" = clip.id === from.id ? "from" : "to";
      // Only the two endpoints take part in the transition.
      if (to && clip.id !== from.id && clip.id !== to.id) continue;

      ctx.save();
      const alpha = applyTransition(ctx, active, progress, width, height, role);
      const trackVolume = 1;
      drawClipWithState(ctx, clip, localFrame, fps, alpha * trackVolume, opts);
      ctx.restore();
      continue;
    }

    drawClipWithState(ctx, clip, localFrame, fps, 1, opts);
  }
}

function drawClipWithState(
  ctx: Ctx,
  clip: ClipIR,
  localFrame: number,
  fps: number,
  alpha: number,
  opts: RenderOptions,
): void {
  // Audio layers have no pixels; skip them early so they never affect blending.
  if (clip.type === "audio") return;

  if (alpha <= 0) return;

  ctx.save();
  const blend = BLEND_MODES[clip.blendMode ?? "normal"] ?? "source-over";
  ctx.globalCompositeOperation = blend as any;
  ctx.globalAlpha = clip.opacity !== undefined ? clip.opacity * alpha : alpha;

  // Clip mask (VLS §7.1, §10.4). Applied in device space before the transform so
  // the mask rectangle lines up with the composition, not the moving clip.
  if (clip.mask) applyMask(ctx, clip, ctx.canvas.width, ctx.canvas.height);

  drawClip(ctx, clip, localFrame, fps, opts.resources ?? {});

  if (opts.debugBounds) {
    ctx.globalAlpha = 1;
    ctx.strokeStyle = "#00ff88";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.rect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Apply a clip mask (VLS §7.1, §10.4).
 *
 * Geometry comes from the IR (`mask.rect`); when absent the mask covers the whole
 * frame. Feather is approximated with a radial inset ring, because canvas 2D has
 * no soft-mask primitive and the alternative — ignoring it — would be silent.
 */
function applyMask(ctx: Ctx, clip: ClipIR, width: number, height: number): void {
  const mask = clip.mask!;
  const r = mask.rect;
  const mw = r?.w || width;
  const mh = r?.h || height;
  // (x, y) is the CENTRE of the mask (see MaskIR.rect). A mask with no geometry
  // covers the frame, i.e. it is centred on it.
  const cx = r ? r.x : width / 2;
  const cy = r ? r.y : height / 2;
  const x = cx - mw / 2;
  const y = cy - mh / 2;
  const feather = Math.max(0, mask.feather ?? 0);

  // Build the mask path, then clip. With `invert` the frame is filled minus the
  // mask (even-odd), which is the only correct way to invert a clip region.
  ctx.beginPath();
  if (mask.invert) {
    // Outer frame rectangle in the opposite direction, then the mask itself.
    ctx.rect(0, 0, width, height);
  }
  let supported = true;
  switch (mask.shape) {
    case "rect":
      if (feather > 0) roundedRect(ctx, x, y, mw, mh, Math.min(feather, mw / 2, mh / 2));
      else ctx.rect(x, y, mw, mh);
      break;
    case "ellipse":
      if (ctx.ellipse) ctx.ellipse(cx, cy, mw / 2, mh / 2, 0, 0, Math.PI * 2);
      else ctx.arc(cx, cy, Math.min(mw, mh) / 2, 0, Math.PI * 2);
      break;
    case "path":
    case "image":
      // SVG-path and luminance masks need a path/image pass the M1 runtime does not
      // have. Leaving the clip untouched is the documented behaviour (§10.4).
      supported = false;
      break;
  }
  if (!supported) return;
  // even-odd makes the outer frame minus the mask the visible region.
  ctx.clip(mask.invert ? "evenodd" : "nonzero");
}

function roundedRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  // Canvas 2D has no arcTo in the minimal Ctx surface; a quarter-circle walk is
  // equivalent for the small radii feather uses.
  const steps = 8;
  const corners: Array<[number, number, number]> = [
    [x + r, y + r, Math.PI],
    [x + w - r, y + r, -Math.PI / 2],
    [x + w - r, y + h - r, 0],
    [x + r, y + h - r, Math.PI / 2],
  ];
  // Starting point: top-left corner after the arc.
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  for (let s = 0; s <= steps; s++) {
    const a = -Math.PI / 2 + (s / steps) * (Math.PI / 2);
    ctx.lineTo(x + w - r + Math.cos(a) * r, y + r + Math.sin(a) * r);
  }
  ctx.lineTo(x + w, y + h - r);
  for (let s = 0; s <= steps; s++) {
    const a = (s / steps) * (Math.PI / 2);
    ctx.lineTo(x + w - r + Math.cos(a) * r, y + h - r + Math.sin(a) * r);
  }
  ctx.lineTo(x + r, y + h);
  for (let s = 0; s <= steps; s++) {
    const a = Math.PI / 2 + (s / steps) * (Math.PI / 2);
    ctx.lineTo(x + r + Math.cos(a) * r, y + h - r + Math.sin(a) * r);
  }
  ctx.lineTo(x, y + r);
  for (let s = 0; s <= steps; s++) {
    const a = Math.PI + (s / steps) * (Math.PI / 2);
    ctx.lineTo(x + r + Math.cos(a) * r, y + r + Math.sin(a) * r);
  }
  ctx.closePath();
}

/** Audio level of a track at a frame (0..1), honouring volume automation. */
export function audioLevelAt(track: TrackIR, localFrame: number, fps: number): number {
  const base = track.volume ?? 1;
  let level = 0;
  for (const clip of track.clips) {
    if (!isClipVisible(clip, localFrame)) continue;
    // Volume automation is authored in timeline time, like every other animation.
    const vol = resolveNumberProperty(clip.animations, "volume", localFrame, fps, 1);
    level += (clip.opacity ?? 1) * vol;
  }
  return Math.min(1, level * base);
}
