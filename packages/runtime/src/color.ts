// Color handling for the Veyra runtime (M1).
//
// The IR stores colors as { space, value } (VLS §3.7). The renderer needs them as
// CSS strings. Determinism matters: the same IR must always produce the same
// pixels, so conversions are pure and never depend on locale or device.

import type { ColorIR } from "../../core/src/types.ts";

export interface RGBA {
  r: number; // 0..1
  g: number;
  b: number;
  a: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Convert an IR color to normalized RGBA. Unknown shapes fall back to black. */
export function toRGBA(color: ColorIR | undefined, fallback: RGBA = { r: 0, g: 0, b: 0, a: 1 }): RGBA {
  if (!color) return fallback;

  if (color.space === "hex" && typeof color.value === "string") {
    return hexToRGBA(color.value, fallback);
  }
  if (color.space === "rgba" && Array.isArray(color.value)) {
    const [r = 0, g = 0, b = 0, a = 1] = color.value;
    return { r: clamp01(r), g: clamp01(g), b: clamp01(b), a: clamp01(a) };
  }
  if (color.space === "hsla" && Array.isArray(color.value)) {
    const [h = 0, s = 0, l = 0, a = 1] = color.value;
    const { r, g, b } = hslToRgb(h, s, l);
    return { r, g, b, a: clamp01(a) };
  }
  return fallback;
}

export function hexToRGBA(hex: string, fallback: RGBA = { r: 0, g: 0, b: 0, a: 1 }): RGBA {
  let h = hex.trim().replace(/^#/, "");
  // #rgb / #rgba shorthand
  if (h.length === 3 || h.length === 4) h = h.split("").map((c) => c + c).join("");
  if (h.length !== 6 && h.length !== 8) return fallback;
  const n = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return fallback;
  const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255, a: clamp01(a) };
}

/** h in degrees, s/l in 0..1. */
export function hslToRgb(hDeg: number, s: number, l: number): { r: number; g: number; b: number } {
  const h = ((hDeg % 360) + 360) % 360 / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue = (t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return { r: hue(h + 1 / 3), g: hue(h), b: hue(h - 1 / 3) };
}

/** CSS color string. Alpha is folded in so callers need not manage it separately. */
export function toCss(color: ColorIR | undefined, alpha = 1, fallback?: RGBA): string {
  const c = toRGBA(color, fallback);
  const a = clamp01(c.a * alpha);
  const r = Math.round(c.r * 255), g = Math.round(c.g * 255), b = Math.round(c.b * 255);
  return a >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${round(a)})`;
}

/** CSS color from already-normalized RGBA. */
export function rgbaToCss(c: RGBA, alpha = 1): string {
  const a = clamp01(c.a * alpha);
  const r = Math.round(c.r * 255), g = Math.round(c.g * 255), b = Math.round(c.b * 255);
  return a >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${round(a)})`;
}

/** Stable rounding so repeated renders produce byte-identical strings. */
function round(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/** Mix two colors (used by fades and color grading). */
export function mixRGBA(a: RGBA, b: RGBA, t: number): RGBA {
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
    a: a.a + (b.a - a.a) * t,
  };
}

/** Multiply a color's brightness (used by color-correct effects). */
export function scaleRGBA(c: RGBA, amount: number): RGBA {
  return { r: clamp01(c.r * amount), g: clamp01(c.g * amount), b: clamp01(c.b * amount), a: c.a };
}
