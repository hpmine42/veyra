// Veyra IR type definitions (mirror of VEYRA_IR_SCHEMA.json, vyir/1).
// These are the runtime/build-time shapes the compiler emits and validates.

export type Severity = "error" | "warning" | "info" | "hint";

export interface Span {
  file: string;
  startLine: number;
  startCol: number;
  endLine: number;
  endCol: number;
}

export interface Diagnostic {
  code: string;
  severity: Severity;
  message: string;
  span?: Span;
  notes?: string[];
  suggestedFix?: string;
}

export interface Meta {
  languageVersion: string;
  generator: string;
  created: string;
  seed?: number;
  warnings?: Diagnostic[];
}

export interface ResolutionIR {
  width: number;
  height: number;
  pixelAspectRatio?: number;
}

export interface ColorIR {
  space: "rgba" | "hsla" | "hex";
  value: number[] | string;
}

export interface TransformIR {
  position?: number[];
  anchor?: number[];
  scale?: number[];
  rotation?: number;
  rotation3?: number[];
  quaternion?: number[];
  opacity?: number;
}

export interface KeyframeIR {
  frame: number;
  value: unknown;
  easing?: string;
  steps?: number;
}

/**
 * Bounded, sandboxed per-frame expression (VLS §6.6, §14.7).
 * `time()` must never be constant-folded: it denotes the CURRENT frame time,
 * so procedural animation is carried into the IR and evaluated by the runtime.
 */
export interface RuntimeExprIR {
  op: "num" | "time" | "vec" | "var" | "unary" | "binary" | "call";
  value?: number;
  values?: RuntimeExprIR[];
  name?: string;
  args?: RuntimeExprIR[];
}

export interface AnimationIR {
  property: string;
  keyframes: KeyframeIR[];
  interpolation?: "linear" | "step" | "smooth" | "bezier";
  bezier?: number[];
  loop?: "none" | "repeat" | "pingpong";
  /** Procedural animation source; the runtime evaluates this instead of interpolating. */
  expression?: RuntimeExprIR;
}

export interface EffectIR {
  id: string;
  kind: string;
  enabled?: boolean;
  params?: Record<string, unknown>;
  order?: number;
  /** True for veyra.audio effects (reverb/eq/compressor/fade, VLS §19.5). */
  audio?: boolean;
}

export interface MaskIR {
  shape: "rect" | "ellipse" | "path" | "image";
  /**
   * Mask geometry in frame pixels: `Mask.rect(x, y, w, h)` / `Mask.ellipse(...)`.
   *
   * `x,y` is the mask CENTRE, not its top-left corner. Canonical example 8 passes
   * `Mask.ellipse(960, 540, 200, 200)` on a 1920x1080 frame, i.e. the frame centre,
   * which only makes sense as a centre. The field keeps its name for wire
   * compatibility; the semantics are documented here and in VLS §7.1.
   *
   * When absent the mask is the full frame.
   */
  rect?: { x: number; y: number; w: number; h: number };
  path?: string;
  invert?: boolean;
  feather?: number;
  sourceAsset?: string;
}

export interface ClipIR {
  id: string;
  type: "solid" | "image" | "video" | "text" | "shape" | "audio" | "graphics" | "scene3d" | "null";
  name?: string;
  startFrame: number;
  durationFrames: number;
  inPointFrame?: number;
  speed?: number;
  transform?: TransformIR;
  source?: Record<string, unknown>;
  animations?: AnimationIR[];
  effects?: EffectIR[];
  mask?: MaskIR;
  blendMode?: string;
  opacity?: number;
}

export interface TransitionIR {
  id: string;
  kind: "cut" | "fade" | "dissolve" | "wipe" | "slide" | "zoom" | "custom";
  durationFrames: number;
  direction?: "left" | "right" | "up" | "down" | "center";
  params?: Record<string, unknown>;
  /** Outgoing clip id (Track.transition(a, b, t)). */
  fromClip?: string;
  /** Incoming clip id (Track.transition(a, b, t)). */
  toClip?: string;
}

export interface TrackIR {
  id: string;
  kind: string;
  name: string;
  muted?: boolean;
  locked?: boolean;
  volume?: number;
  clips: ClipIR[];
  transitions?: TransitionIR[];
}

export interface TimelineIR {
  frameRate: number;
  durationFrames: number;
  tracks: TrackIR[];
  markers?: { frame: number; label: string; color?: ColorIR }[];
}

export interface LightIR {
  kind: "ambient" | "directional" | "point" | "spot";
  color?: ColorIR;
  intensity?: number;
  position?: number[];
}

export interface MaterialIR {
  kind?: "standard" | "emissive" | "unlit" | "physical";
  color?: ColorIR;
  roughness?: number;
  metalness?: number;
  texture?: string;
}

export interface MeshIR {
  geometry: string;
  material: MaterialIR;
  transform?: TransformIR;
}

export interface CameraIR {
  position?: number[];
  lookAt?: number[];
  fov?: number;
  near?: number;
  far?: number;
  animations?: AnimationIR[];
}

export interface Scene3DIR {
  camera: CameraIR;
  lights?: LightIR[];
  meshes?: MeshIR[];
  background?: ColorIR;
}

export interface CompositionIR {
  id: string;
  name: string;
  kind: "timeline" | "sequence" | "scene3d" | "nested";
  timeline?: TimelineIR;
  sequence?: string[];
  parameters?: { name: string; type: string; default?: unknown }[];
}

export interface AssetIR {
  id: string;
  kind: "video" | "image" | "audio" | "font" | "model" | "texture";
  uri: string;
  mimeType?: string;
  durationFrames?: number;
  resolution?: ResolutionIR;
  frameRate?: number;
  sampleRate?: number;
  channels?: number;
  checksum?: string;
  missing?: boolean;
}

export interface ExportConfigIR {
  format: string;
  videoCodec?: string;
  audioCodec?: string;
  resolution?: ResolutionIR;
  frameRate?: number;
  bitrate?: string;
  quality?: number;
  destination?: string;
  rangeFrames?: number[];
  progress?: boolean;
  cancelable?: boolean;
}

export interface ProjectIR {
  name: string;
  resolution: ResolutionIR;
  frameRate: number;
  durationFrames?: number;
  colorSpace?: string;
  sampleRate?: number;
  audioChannels?: number;
  main: string;
  backgroundColor?: ColorIR;
  settings?: Record<string, unknown>;
  /** True for library/snippet documents that a host project must complete. */
  fragment?: boolean;
}

export interface VeyraIR {
  vyir: 1;
  meta: Meta;
  project: ProjectIR;
  compositions: Record<string, CompositionIR>;
  assets?: Record<string, AssetIR>;
  export?: ExportConfigIR;
}
