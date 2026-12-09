// Veyra standard library model used by the semantic analyzer and type checker.
// Mirrors the signatures documented in VEYRA_LANGUAGE_SPECIFICATION.md §19.
// For M0 the type checker validates names, types, struct fields, call arity, and
// unit usage against this environment.

export interface FieldSpec { type: string; optional?: boolean }
export interface TypeDef {
  kind: "primitive" | "unit" | "value" | "enum" | "record" | "alias";
  fields?: Record<string, FieldSpec>;
  required?: string[];
  members?: string[];
  base?: string[];
}
export interface FuncDef {
  params: { name: string; optional?: boolean }[];
  ret: string;
  method?: boolean; // receiver.method form
}

export interface Stdlib {
  types: Map<string, TypeDef>;
  funcs: Map<string, FuncDef>;
  enums: Map<string, string[]>;
}

function build(): Stdlib {
  const types = new Map<string, TypeDef>();
  const funcs = new Map<string, FuncDef>();
  const enums = new Map<string, string[]>();

  const prim = (n: string) => types.set(n, { kind: "primitive" });
  const unit = (n: string) => types.set(n, { kind: "unit" });
  const value = (n: string) => types.set(n, { kind: "value" });
  const enm = (n: string, members: string[]) => { types.set(n, { kind: "enum", members }); enums.set(n, members); };
  const record = (n: string, fields: Record<string, FieldSpec>, required: string[] = []) =>
    types.set(n, { kind: "record", fields, required });
  const fn = (name: string, params: { name: string; optional?: boolean }[], ret: string, method = false) =>
    funcs.set(name, { params, ret, method });

  // ---- primitives & units ----
  ["bool", "int", "uint", "float", "string", "null"].forEach(prim);
  ["Duration", "Frame", "Rate", "Angle", "Resolution", "ByteRate"].forEach(unit);
  ["Color", "Vec2", "Vec3", "Vec4", "Mat3", "Mat4", "Quaternion"].forEach(value);
  // Asset handle types
  ["VideoAsset", "ImageAsset", "AudioAsset", "FontAsset", "ModelAsset", "TextureAsset",
   "Shape", "Fill", "Stroke", "Mask", "Light", "Material", "Geometry", "Mesh",
   "Scene3D", "Camera", "Effect", "AudioEffect", "Transition", "Clip", "Track",
   "Timeline", "Composition", "Animation", "ExportConfig", "ExportHandle",
   "Transform", "Font", "Constraint"].forEach((n) => types.set(n, { kind: "alias" }));

  // ---- enums ----
  enm("TrackKind", ["Video", "Audio", "Text", "Overlay", "Subtitle", "Shape", "Graphics", "Camera", "Effect"]);
  enm("ColorSpace", ["SRGB", "LinearSRGB", "Rec709", "Rec2020", "P3", "ACEScg"]);
  enm("Alignment", ["TopLeft", "TopCenter", "TopRight", "CenterLeft", "Center", "CenterRight", "BottomLeft", "BottomCenter", "BottomRight"]);
  enm("BlendMode", ["normal", "add", "multiply", "screen", "overlay", "difference", "lighten", "darken"]);
  enm("Easing", ["Linear", "InQuad", "OutQuad", "InOutQuad", "InCubic", "OutCubic", "InOutCubic",
    "InOutSine", "InBack", "OutBack", "InOutBack", "InElastic", "OutElastic", "Elastic",
    "Bounce", "Steps", "CubicBezier"]);

  // ---- core value/color/math functions ----
  fn("Vec2", [{ name: "x" }, { name: "y" }], "Vec2");
  fn("Vec3", [{ name: "x" }, { name: "y" }, { name: "z" }], "Vec3");
  fn("Vec4", [{ name: "x" }, { name: "y" }, { name: "z" }, { name: "w" }], "Vec4");
  fn("Color.solid", [{ name: "r" }, { name: "g" }, { name: "b" }, { name: "a", optional: true }], "Color");
  fn("Color.fromHex", [{ name: "hex" }], "Color");
  fn("Color.hsla", [{ name: "h" }, { name: "s" }, { name: "l" }, { name: "a", optional: true }], "Color");
  fn("Angle.deg", [{ name: "d" }], "Angle");
  fn("Angle.rad", [{ name: "r" }], "Angle");
  fn("Resolution", [{ name: "w" }, { name: "h" }], "Resolution");
  ["sin", "cos", "tan", "asin", "acos", "sqrt", "abs", "sign", "floor", "ceil", "round",
   "fract", "length", "distance"].forEach((n) => fn(n, [{ name: "x" }], "float"));
  fn("atan2", [{ name: "y" }, { name: "x" }], "float");
  ["pow", "mod", "min", "max", "lerp", "map", "dot", "noise1", "noise2", "noise3",
   "randomRange"].forEach((n) => fn(n, [{ name: "a" }, { name: "b" }], "float"));
  fn("clamp", [{ name: "v" }, { name: "lo" }, { name: "hi" }], "float");
  fn("toFrames", [{ name: "d" }, { name: "fps" }], "int");
  fn("fromFrames", [{ name: "f" }, { name: "fps" }], "Duration");
  fn("noise1", [{ name: "x" }], "float");
  fn("noise2", [{ name: "x" }, { name: "y" }], "float");
  fn("noise3", [{ name: "x" }, { name: "y" }, { name: "z" }], "float");
  fn("random", [{ name: "seed", optional: true }], "float");
  fn("format", [{ name: "template" }, { name: "args", optional: true }], "string");
  fn("time", [], "Duration");

  // ---- timeline ----
  fn("Timeline", [{ name: "frameRate" }, { name: "duration", optional: true }], "Timeline");
  fn("Timeline.addTrack", [{ name: "kind" }, { name: "name" }], "Track", true);
  fn("Track.add", [{ name: "clip" }], "Track", true);
  fn("Track.transition", [{ name: "a" }, { name: "b" }, { name: "t" }], "Track", true);
  fn("Track.setVolume", [{ name: "v" }], "Track", true);
  fn("Track.mute", [], "Track", true);
  fn("Track.lock", [], "Track", true);
  fn("Sequence", [{ name: "items" }], "Timeline");
  fn("Transition.fade", [{ name: "d" }], "Transition");
  fn("Transition.dissolve", [{ name: "d" }], "Transition");
  fn("Transition.wipe", [{ name: "d" }, { name: "direction", optional: true }], "Transition");
  fn("Transition.slide", [{ name: "d" }, { name: "direction", optional: true }], "Transition");
  fn("Transition.zoom", [{ name: "d" }], "Transition");

  // ---- video / assets / shapes / masks ----
  fn("Asset.loadVideo", [{ name: "uri" }], "VideoAsset");
  fn("Asset.loadImage", [{ name: "uri" }], "ImageAsset");
  fn("Asset.loadAudio", [{ name: "uri" }], "AudioAsset");
  fn("Asset.loadFont", [{ name: "uri" }, { name: "family" }], "FontAsset");
  fn("Asset.loadModel", [{ name: "uri" }], "ModelAsset");
  fn("Asset.loadTexture", [{ name: "uri" }], "TextureAsset");
  fn("Shape.rect", [{ name: "w" }, { name: "h" }, { name: "radius", optional: true }], "Shape");
  fn("Shape.ellipse", [{ name: "w" }, { name: "h" }], "Shape");
  fn("Shape.circle", [{ name: "r" }], "Shape");
  fn("Shape.polygon", [{ name: "sides" }, { name: "radius" }], "Shape");
  fn("Shape.path", [{ name: "svg" }], "Shape");
  fn("Fill.solid", [{ name: "color" }], "Fill");
  fn("Fill.gradient", [{ name: "from" }, { name: "to" }, { name: "angle", optional: true }], "Fill");
  fn("Stroke.solid", [{ name: "color" }, { name: "width" }], "Stroke");
  fn("Mask.rect", [{ name: "x" }, { name: "y" }, { name: "w" }, { name: "h" }], "Mask");
  fn("Mask.ellipse", [{ name: "x" }, { name: "y" }, { name: "w" }, { name: "h" }], "Mask");
  fn("Mask.path", [{ name: "svg" }], "Mask");
  fn("Mask.image", [{ name: "asset" }], "Mask");
  fn("Mask.invert", [{ name: "m" }], "Mask");
  fn("Mask.feather", [{ name: "m" }, { name: "radius" }], "Mask");

  // ---- audio ----
  fn("AudioMix", [{ name: "tracks" }], "Clip");
  fn("AudioEffect.reverb", [{ name: "amount" }], "AudioEffect");
  fn("AudioEffect.eq", [{ name: "low" }, { name: "mid" }, { name: "high" }], "AudioEffect");
  fn("AudioEffect.compressor", [{ name: "threshold" }, { name: "ratio" }], "AudioEffect");
  fn("AudioEffect.fade", [{ name: "inDur" }, { name: "outDur" }], "AudioEffect");

  // ---- animation ----
  fn("Constraint.follow", [{ name: "target" }, { name: "offset" }], "Constraint");
  fn("Easing.cubicBezier", [{ name: "x1" }, { name: "y1" }, { name: "x2" }, { name: "y2" }], "Easing");
  fn("Easing.steps", [{ name: "n" }], "Easing");
  fn("Camera.orbit", [{ name: "center" }, { name: "radius" }, { name: "fromAngle" }, { name: "toAngle" }, { name: "duration" }], "Animation");

  // ---- geometry / 3D ----
  fn("Geometry.sphere", [{ name: "r" }], "Geometry");
  fn("Geometry.box", [{ name: "w" }, { name: "h" }, { name: "d" }], "Geometry");
  fn("Geometry.plane", [{ name: "w" }, { name: "h" }], "Geometry");
  fn("Geometry.cylinder", [{ name: "r" }, { name: "h" }], "Geometry");
  fn("Geometry.torus", [{ name: "r" }, { name: "tube" }], "Geometry");
  fn("Geometry.fromModel", [{ name: "asset" }], "Geometry");
  fn("Scene3D", [{ name: "camera" }, { name: "lights", optional: true }, { name: "meshes", optional: true }], "Scene3D");
  fn("Camera", [{ name: "position" }, { name: "lookAt" }, { name: "fov", optional: true }, { name: "near", optional: true }, { name: "far", optional: true }], "Camera");
  fn("Light.ambient", [{ name: "color" }, { name: "intensity" }], "Light");
  fn("Light.directional", [{ name: "color" }, { name: "intensity" }, { name: "dir" }], "Light");
  fn("Light.point", [{ name: "color" }, { name: "intensity" }, { name: "position" }], "Light");
  fn("Material.standard", [{ name: "color" }, { name: "roughness", optional: true }, { name: "metalness", optional: true }, { name: "texture", optional: true }], "Material");
  fn("Material.emissive", [{ name: "color" }, { name: "intensity", optional: true }], "Material");
  fn("Material.unlit", [{ name: "color" }], "Material");
  fn("Mesh", [{ name: "geometry" }, { name: "material" }, { name: "transform", optional: true }], "Mesh");
  fn("Texture.fromImage", [{ name: "asset" }], "Texture");

  // ---- effects ----
  fn("Effect.blur", [{ name: "amount" }], "Effect");
  fn("Effect.glow", [{ name: "intensity" }, { name: "radius", optional: true }, { name: "color", optional: true }], "Effect");
  fn("Effect.sharpen", [{ name: "amount" }], "Effect");
  fn("Effect.noise", [{ name: "amount" }, { name: "type", optional: true }], "Effect");
  fn("Effect.chromaticAberration", [{ name: "amount" }], "Effect");
  fn("Effect.colorCorrect", [{ name: "brightness", optional: true }, { name: "contrast", optional: true }, { name: "saturation", optional: true }], "Effect");
  fn("Effect.colorGrade", [{ name: "lift" }, { name: "gamma" }, { name: "gain" }], "Effect");
  fn("Effect.distortion", [{ name: "amount" }, { name: "type", optional: true }], "Effect");
  fn("Effect.motionBlur", [{ name: "amount" }], "Effect");
  fn("Effect.custom", [{ name: "wgsl" }, { name: "params", optional: true }], "Effect");

  // ---- export ----
  fn("Export.run", [{ name: "project" }, { name: "config" }], "ExportHandle");

  // ---- record types (struct literals) ----
  // base clip fields
  const baseClip: Record<string, FieldSpec> = {
    start: { type: "Duration" }, duration: { type: "Duration" },
    name: { type: "string", optional: true }, transform: { type: "Transform", optional: true },
    effects: { type: "[Effect]", optional: true }, mask: { type: "Mask", optional: true },
    blendMode: { type: "BlendMode", optional: true }, opacity: { type: "float", optional: true },
    inPoint: { type: "Duration", optional: true }, speed: { type: "float", optional: true },
  };
  const clipExtra: Record<string, Record<string, FieldSpec>> = {
    SolidLayer: { color: { type: "Color" } },
    TextLayer: { content: { type: "string" }, font: { type: "Font" }, color: { type: "Color" },
      alignment: { type: "Alignment", optional: true }, position: { type: "Vec2", optional: true } },
    ImageLayer: { source: { type: "ImageAsset" }, fit: { type: "string", optional: true }, position: { type: "Vec2", optional: true } },
    VideoLayer: { source: { type: "VideoAsset" }, fit: { type: "string", optional: true } },
    ShapeLayer: { shape: { type: "Shape" }, fill: { type: "Fill" }, stroke: { type: "Stroke", optional: true }, position: { type: "Vec2", optional: true } },
    AudioLayer: { source: { type: "AudioAsset" }, volume: { type: "float", optional: true }, inPoint: { type: "Duration", optional: true }, effects: { type: "[AudioEffect]", optional: true } },
    NullLayer: {},
    Scene3DLayer: { scene: { type: "Scene3D" } },
  };
  for (const [name, extra] of Object.entries(clipExtra)) {
    record(name, { ...baseClip, ...extra }, ["start", "duration"]);
    // call-form equivalence: every field optional when called by name
    fn(name, Object.entries({ ...baseClip, ...extra }).map(([n, f]) => ({ name: n, optional: f.optional })), name);
  }

  record("Transform", {
    position: { type: "Vec2|Vec3", optional: true }, anchor: { type: "Vec2|Vec3", optional: true },
    scale: { type: "Vec2|Vec3", optional: true }, rotation: { type: "Angle", optional: true },
    rotation3: { type: "Vec3", optional: true }, quaternion: { type: "Vec4", optional: true },
    opacity: { type: "float", optional: true },
  });
  record("Font", {
    family: { type: "string" }, size: { type: "float" },
    weight: { type: "int", optional: true }, style: { type: "string", optional: true },
    spacing: { type: "float", optional: true },
  }, ["family", "size"]);
  record("Camera", {
    position: { type: "Vec3", optional: true }, lookAt: { type: "Vec3", optional: true },
    fov: { type: "Angle", optional: true }, near: { type: "float", optional: true }, far: { type: "float", optional: true },
  });
  record("Scene3D", {
    camera: { type: "Camera" }, lights: { type: "[Light]", optional: true }, meshes: { type: "[Mesh]", optional: true },
  }, ["camera"]);
  record("Mesh", {
    geometry: { type: "Geometry" }, material: { type: "Material" }, transform: { type: "Transform", optional: true },
  }, ["geometry", "material"]);
  record("ExportConfig", {
    format: { type: "string" }, videoCodec: { type: "string", optional: true },
    audioCodec: { type: "string", optional: true }, resolution: { type: "Resolution", optional: true },
    frameRate: { type: "Rate", optional: true }, bitrate: { type: "ByteRate", optional: true },
    quality: { type: "int", optional: true }, destination: { type: "string", optional: true },
    rangeFrames: { type: "[int]", optional: true }, progress: { type: "bool", optional: true },
    cancelable: { type: "bool", optional: true },
  }, ["format"]);

  // Timeline is both callable (factory) and a struct literal (record).
  record("Timeline", {
    frameRate: { type: "Rate" }, duration: { type: "Duration", optional: true },
  }, ["frameRate"]);

  return { types, funcs, enums };
}

export const STDLIB = build();
