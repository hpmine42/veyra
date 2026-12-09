// Veyra animation evaluation (M1).
//
// The runtime never parses source: it consumes vyir/1 and answers one question
// per frame — "what is this property's value at frame N?". Everything here is
// pure: same IR + same frame -> same value (VLS §6, §20.4 determinism).

import type { AnimationIR, KeyframeIR, RuntimeExprIR, TransformIR } from "../../core/src/types.ts";

/** A value an animation may produce at a given frame. */
export type AnimValue = number | number[] | string;

// ----------------------------------------------------------------- easing ----
// VLS §6.2: the easing vocabulary is closed and deterministic. Each function maps
// a normalized progress t in [0,1] to an eased progress in [0,1].
const EASINGS: Record<string, (t: number) => number> = {
  linear: (t) => t,
  inQuad: (t) => t * t,
  outQuad: (t) => t * (2 - t),
  inOutQuad: (t) => (t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t),
  inCubic: (t) => t * t * t,
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  inOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  inBack: (t) => 2.70158 * t * t * t - 1.70158 * t * t,
  outBack: (t) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2),
  inOutBack: (t) =>
    t < 0.5
      ? (Math.pow(2 * t, 2) * (3.5949095 * 2 * t - 2.5949095)) / 2
      : (Math.pow(2 * t - 2, 2) * (3.5949095 * (2 * t - 2) + 2.5949095) + 2) / 2,
  inElastic: (t) => (t === 0 || t === 1 ? t : -Math.pow(2, 10 * t - 10) * Math.sin((t * 10 - 10.75) * ((2 * Math.PI) / 3))),
  outElastic: (t) => (t === 0 || t === 1 ? t : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1),
  bounce: (t) => {
    const n = 7.5625, d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
    if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
    return n * (t -= 2.625 / d) * t + 0.984375;
  },
};

/** Resolve an easing name from source (`Easing.InOutQuad` -> `inOutQuad`). */
export function resolveEasing(name: string | undefined, fallback = "linear"): (t: number) => number {
  if (!name) return EASINGS[fallback];
  const normalized = name.charAt(0).toLowerCase() + name.slice(1);
  return EASINGS[normalized] ?? EASINGS[fallback];
}

// ------------------------------------------------------------- interpolation ----
function lerpNumber(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Interpolate two keyframe values of the same shape (scalar or vector). */
export function interpolate(from: AnimValue, to: AnimValue, t: number): AnimValue {
  if (typeof from === "number" && typeof to === "number") return lerpNumber(from, to, t);
  if (Array.isArray(from) && Array.isArray(to)) {
    const n = Math.min(from.length, to.length);
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push(lerpNumber(from[i], to[i], t));
    return out;
  }
  // Strings (e.g. colors as hex) cannot be blended meaningfully in M1: step.
  return t < 1 ? from : to;
}

// ---------------------------------------------------------- runtime expressions ----
/** Evaluate a sandboxed RuntimeExpr at a given time (VLS §14.7). */
export function evalRuntimeExpr(e: RuntimeExprIR, seconds: number): number | number[] {
  switch (e.op) {
    case "num":
      return e.value ?? 0;
    case "time":
      return seconds;
    case "vec":
      return (e.values ?? []).map((v) => evalRuntimeExpr(v, seconds)) as number[];
    case "var": {
      // The only variables a procedural expression may see are the runtime clock
      // constants; anything else resolves to 0 rather than throwing.
      return 0;
    }
    case "unary": {
      const a = firstNumber(evalRuntimeExpr(e.args![0], seconds));
      return e.name === "-" ? -a : a;
    }
    case "binary": {
      const a = firstNumber(evalRuntimeExpr(e.args![0], seconds));
      const b = firstNumber(evalRuntimeExpr(e.args![1], seconds));
      switch (e.name) {
        case "+": return a + b;
        case "-": return a - b;
        case "*": return a * b;
        case "/": return b === 0 ? 0 : a / b;
        case "%": return b === 0 ? 0 : a % b;
        default: return 0;
      }
    }
    case "call":
      return evalCall(e, seconds);
    default:
      return 0;
  }
}

function firstNumber(v: number | number[]): number {
  return Array.isArray(v) ? (v[0] ?? 0) : v;
}

function evalCall(e: RuntimeExprIR, seconds: number): number | number[] {
  const args = (e.args ?? []).map((a) => evalRuntimeExpr(a, seconds));
  const nums = args.map(firstNumber);
  switch (e.name) {
    case "time": return seconds;
    case "sin": return Math.sin(nums[0] ?? 0);
    case "cos": return Math.cos(nums[0] ?? 0);
    case "tan": return Math.tan(nums[0] ?? 0);
    case "abs": return Math.abs(nums[0] ?? 0);
    case "sqrt": return Math.sqrt(Math.abs(nums[0] ?? 0));
    case "floor": return Math.floor(nums[0] ?? 0);
    case "ceil": return Math.ceil(nums[0] ?? 0);
    case "round": return Math.round(nums[0] ?? 0);
    case "min": return Math.min(nums[0] ?? 0, nums[1] ?? 0);
    case "max": return Math.max(nums[0] ?? 0, nums[1] ?? 0);
    case "clamp": return Math.min(Math.max(nums[0] ?? 0, nums[1] ?? 0), nums[2] ?? 0);
    case "lerp": return lerpNumber(nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0);
    case "pow": return Math.pow(nums[0] ?? 0, nums[1] ?? 0);
    case "mod": return (nums[1] ?? 0) === 0 ? 0 : (nums[0] ?? 0) % (nums[1] ?? 0);
    // VecN(...) lowers to a vec node, but stay tolerant of the call form.
    case "Vec2": case "Vec3": case "Vec4": return nums;
    default: return 0;
  }
}

// ------------------------------------------------------------- sampling ----
/**
 * Sample an animation at a frame.
 *
 * IMPORTANT: keyframes are authored in TIMELINE time, not clip-relative time.
 * Example 1 has a clip starting at 1 s whose animation begins "at 1 s: 0.0" — so
 * the timeline frame is passed straight through. Callers hand over the
 * timeline-local frame, never `localFrame - clip.startFrame`.
 */
export function sampleAnimation(anim: AnimationIR, localFrame: number, fps: number): AnimValue {
  // Procedural animation wins: it is evaluated per frame, never interpolated
  // (VLS §6.6 — this is why time() must not be constant-folded).
  if (anim.expression) {
    const out = evalRuntimeExpr(anim.expression, localFrame / fps);
    return out;
  }
  const kfs = [...(anim.keyframes ?? [])].sort((a, b) => a.frame - b.frame);
  if (!kfs.length) return 0;
  if (localFrame <= kfs[0].frame) return toAnimValue(kfs[0].value);
  const last = kfs[kfs.length - 1];
  if (localFrame >= last.frame) return toAnimValue(last.value);

  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i], b = kfs[i + 1];
    if (localFrame >= a.frame && localFrame <= b.frame) {
      const span = b.frame - a.frame;
      const raw = span <= 0 ? 1 : (localFrame - a.frame) / span;
      // Per-keyframe easing (Keyframe.easing) overrides the animation default.
      const ease = resolveEasing(a.easing ?? anim.interpolation, defaultEasing(anim));
      if (b.steps && anim.interpolation === "step") {
        // Step easing holds the previous value until the keyframe is reached.
        return toAnimValue(a.value);
      }
      return interpolate(toAnimValue(a.value), toAnimValue(b.value), ease(raw));
    }
  }
  return toAnimValue(last.value);
}

function defaultEasing(anim: AnimationIR): string {
  // `smooth` is the IR default; map it to a natural ease-in-out rather than linear
  // so authored intent ("smooth") is visible in the output.
  if (anim.interpolation === "smooth") return "inOutSine";
  if (anim.interpolation === "bezier" && anim.bezier && anim.bezier.length === 4) return "bezier";
  return "linear";
}

function toAnimValue(v: unknown): AnimValue {
  if (typeof v === "number") return v;
  if (Array.isArray(v)) return v as number[];
  if (typeof v === "string") return v;
  if (v && typeof v === "object") {
    // Colors and other records: keep as-is via a stable string key.
    return JSON.stringify(v);
  }
  return 0;
}

/** True when this animation targets the given property path. */
export function targets(anim: AnimationIR, property: string): boolean {
  return anim.property === property;
}

// ------------------------------------------------------ transform resolution ----
export interface ResolvedTransform {
  position: number[];
  anchor: number[];
  scale: number[];
  rotation: number;
  opacity: number;
}

const DEFAULT_TRANSFORM: ResolvedTransform = {
  position: [0, 0],
  anchor: [0, 0],
  scale: [1, 1],
  rotation: 0,
  opacity: 1,
};

/**
 * Resolve a clip's effective transform at a frame by folding its static
 * transform together with any animations that target `transform.*`.
 */
export function resolveTransform(
  base: TransformIR | undefined,
  animations: AnimationIR[] | undefined,
  localFrame: number,
  fps: number,
): ResolvedTransform {
  const out: ResolvedTransform = {
    position: base?.position ? [...base.position].slice(0, 2) : [...DEFAULT_TRANSFORM.position],
    anchor: base?.anchor ? [...base.anchor].slice(0, 2) : [...DEFAULT_TRANSFORM.anchor],
    scale: base?.scale ? [...base.scale].slice(0, 2) : [...DEFAULT_TRANSFORM.scale],
    rotation: base?.rotation ?? DEFAULT_TRANSFORM.rotation,
    opacity: base?.opacity ?? DEFAULT_TRANSFORM.opacity,
  };

  // Vector targets also accept component paths (`transform.position.y`), which is
  // how examples author a single axis. A suffix match is required, otherwise those
  // animations were silently ignored and only the static value was used.
  const vecProp = (path: string, into: number[]) => {
    for (const a of animations ?? []) {
      if (a.property !== path && !a.property.startsWith(path + ".")) continue;
      const v = sampleAnimation(a, localFrame, fps);
      applyVector(into, v, a.property);
    }
  };
  vecProp("transform.position", out.position);
  vecProp("transform.anchor", out.anchor);
  vecProp("transform.scale", out.scale);

  for (const a of animations ?? []) {
    if (targets(a, "transform.rotation")) {
      const v = sampleAnimation(a, localFrame, fps);
      if (typeof v === "number") out.rotation = v;
    }
    if (targets(a, "transform.opacity")) {
      const v = sampleAnimation(a, localFrame, fps);
      if (typeof v === "number") out.opacity = Math.max(0, Math.min(1, v));
    }
  }
  return out;
}

/** Apply a sampled value to a vector, honouring sub-property paths (.x/.y/.z/.w). */
function applyVector(into: number[], v: AnimValue, path: string) {
  const component = /\.([xyzw])$/.exec(path)?.[1];
  if (component && typeof v === "number") {
    const idx = "xyzw".indexOf(component);
    if (idx >= 0) into[idx] = v;
    return;
  }
  if (typeof v === "number") { into[0] = v; into[1] = v; return; }
  if (Array.isArray(v)) for (let i = 0; i < Math.min(v.length, into.length); i++) into[i] = v[i];
}

/** Sample any non-transform animatable property (e.g. audio volume). */
export function resolveNumberProperty(
  animations: AnimationIR[] | undefined,
  property: string,
  localFrame: number,
  fps: number,
  fallback: number,
): number {
  for (const a of animations ?? []) {
    if (!targets(a, property)) continue;
    const v = sampleAnimation(a, localFrame, fps);
    if (typeof v === "number") return v;
  }
  return fallback;
}

/**
 * A property may be animated either as `transform.position` or as
 * `transform.position.y` (a single component). Keyframes authored for a component
 * still need the other component's static value, which `resolveTransform` handles
 * by patching in place.
 */
export function hasAnimation(animations: AnimationIR[] | undefined, property: string): boolean {
  return (animations ?? []).some((a) => targets(a, property));
}

export { DEFAULT_TRANSFORM, EASINGS, KeyframeIR };
