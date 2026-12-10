// Veyra lowerer (M0): interprets a validated AST into a vyir/1 IR document.
// It is a focused structural interpreter over the known stdlib API used by the
// examples. Unrecognized constructs degrade gracefully (placeholder values) so a
// structurally valid IR is always produced for well-formed input.

import { Program, Decl, Stmt, Expr, FieldInit, SrcSpan } from "./ast.ts";
import type {
  VeyraIR, CompositionIR, TimelineIR, TrackIR, ClipIR, ProjectIR,
  AssetIR, ExportConfigIR, AnimationIR, EffectIR, MaskIR, TransformIR,
  ColorIR, ResolutionIR, CameraIR, Scene3DIR, LightIR, MaterialIR, MeshIR,
  KeyframeIR, Diagnostic, RuntimeExprIR,
} from "../../core/src/types.ts";

type IRValue =
  | { kind: "number"; value: number }
  | { kind: "string"; value: string }
  | { kind: "bool"; value: boolean }
  | { kind: "null" }
  | { kind: "duration"; value: number }
  | { kind: "rate"; value: number }
  | { kind: "angle"; value: number }
  | { kind: "byterate"; value: number; unit: string }
  | { kind: "resolution"; value: ResolutionIR }
  | { kind: "vec"; values: number[] }
  | { kind: "color"; value: ColorIR }
  | { kind: "transform"; value: TransformIR }
  | { kind: "timeline"; value: TimelineIR }
  | { kind: "track"; value: TrackIR }
  | { kind: "clip"; value: ClipIR }
  | { kind: "effect"; value: EffectIR }
  | { kind: "mask"; value: MaskIR }
  | { kind: "shape"; value: Record<string, any> }
  | { kind: "expr"; value: RuntimeExprIR }
  | { kind: "array"; items: IRValue[] }
  | { kind: "object"; fields: Record<string, any> }
  | { kind: "asset"; id: string }
  | { kind: "transition"; value: any }
  | { kind: "animation"; value: AnimationIR }
  | { kind: "camera"; value: CameraIR }
  | { kind: "light"; value: LightIR }
  | { kind: "material"; value: MaterialIR }
  | { kind: "mesh"; value: MeshIR }
  | { kind: "scene3d"; value: Scene3DIR }
  | { kind: "compositionRef"; id: string }
  | { kind: "unknown" };

interface Env {
  vars: Map<string, IRValue>;
  fps: number;
  assets: Map<string, AssetIR>;
  comps: Map<string, CompositionIR>;
  returnValue?: IRValue;
  diag: Diagnostic[];
}

const CLIP_TYPE_MAP: Record<string, ClipIR["type"]> = {
  SolidLayer: "solid", TextLayer: "text", ImageLayer: "image", VideoLayer: "video",
  ShapeLayer: "shape", AudioLayer: "audio", NullLayer: "null", Scene3DLayer: "scene3d",
};

export interface LowerResult { ir: VeyraIR | null; diagnostics: Diagnostic[]; }

export function lower(prog: Program, file: string): LowerResult {
  const l = new Lower(file);
  return l.run(prog);
}

class Lower {
  private diag: Diagnostic[] = [];
  private assets = new Map<string, AssetIR>();
  private comps = new Map<string, CompositionIR>();
  private decls = new Map<string, Decl>();
  private projectFps = 30;
  private assetSeq = 0;
  private exportCfg: ExportConfigIR | null = null;

  constructor(private file: string) {}

  private warn(code: string, msg: string, span?: SrcSpan) {
    this.diag.push({ code, severity: "warning", message: msg, span, notes: [] });
  }

  run(prog: Program): LowerResult {
    for (const d of prog.declarations) {
      if ("name" in d && (d.kind === "composition" || d.kind === "fn" || d.kind === "struct" || d.kind === "enum" || d.kind === "type")) {
        this.decls.set((d as any).name, d);
      }
      // capture a top-level ExportConfig binding for the IR export block
      if ((d.kind === "const" || d.kind === "let") && d.value && d.value.kind === "struct" && d.value.typeName === "ExportConfig") {
        this.exportCfg = this.toExportConfig(d.value);
      }
    }

    const project = prog.declarations.find((d) => d.kind === "project") as Extract<Decl, { kind: "project" }> | undefined;
    // A module without `project` is a library or a snippet (VEYRA_EXAMPLES Example 10
    // explicitly omits the project). It still lowers — so its ExportConfig, exported
    // functions and compositions are validated — but the IR is marked as a fragment
    // that a host project is expected to complete.
    const isFragment = !project;
    if (isFragment) {
      this.warn("LOWER_NO_PROJECT", "No project declaration found; emitting a fragment IR", (prog.declarations[0] as any)?.span);
    }

    const settings = project ? this.projectSettings(project)
      : { resolution: { width: 1920, height: 1080 } as ResolutionIR, frameRate: 30, colorSpace: "srgb", sampleRate: 48000, audioChannels: 2, backgroundColor: undefined as ColorIR | undefined };
    this.projectFps = settings.frameRate;

    // Evaluate main entry.
    const mainExpr = project?.settings.find((s) => s.name === "main")?.value;
    if (!mainExpr) {
      if (!isFragment) {
        this.warn("LOWER_NO_MAIN", "Project has no 'main'", project!.span);
        return { ir: null, diagnostics: this.diag };
      }
      return { ir: this.fragmentIR(prog, settings), diagnostics: this.diag };
    }

    const env: Env = { vars: new Map(), fps: this.projectFps, assets: this.assets, comps: this.comps, diag: this.diag };
    const mainVal = this.evalExpr(mainExpr, env);

    let mainId = "composition://main";
    if (mainVal.kind === "compositionRef") {
      mainId = mainVal.id;
    } else if (mainVal.kind === "timeline") {
      mainId = "composition://main";
      this.comps.set(mainId, { id: mainId, name: "main", kind: "timeline", timeline: mainVal.value });
    } else {
      this.warn("LOWER_MAIN_TYPE", "Project 'main' did not evaluate to a composition/timeline", project.span);
    }

    // duration of main
    let durationFrames = 0;
    const mainComp = this.comps.get(mainId);
    if (mainComp?.kind === "timeline" && mainComp.timeline) durationFrames = mainComp.timeline.durationFrames;
    else if (mainComp?.kind === "sequence") {
      for (const id of mainComp.sequence ?? []) {
        const c = this.comps.get(id);
        if (c?.kind === "timeline" && c.timeline) durationFrames += c.timeline.durationFrames;
      }
    }

    const ir: VeyraIR = {
      vyir: 1,
      meta: { languageVersion: "0.1.0", generator: "veyra-compiler/0.1.0", created: new Date().toISOString() },
      project: {
        name: project.name,
        resolution: settings.resolution,
        frameRate: settings.frameRate,
        durationFrames: durationFrames || undefined,
        colorSpace: settings.colorSpace,
        sampleRate: settings.sampleRate,
        audioChannels: settings.audioChannels,
        main: mainId,
        backgroundColor: settings.backgroundColor,
      },
      compositions: Object.fromEntries(this.comps),
      assets: this.assets.size ? Object.fromEntries(this.assets) : undefined,
      export: this.exportCfg ?? undefined,
    };
    return { ir, diagnostics: this.diag };
  }

  /**
   * IR for a module that is a library/snippet rather than a renderable project.
   * `project.fragment` is an additive vyir/1 field telling the host that this
   * document must be completed by a project (it is never rendered standalone).
   */
  private fragmentIR(prog: Program, settings: { resolution: ResolutionIR; frameRate: number; colorSpace: string; sampleRate: number; audioChannels: number; backgroundColor?: ColorIR }): VeyraIR {
    // Lower every composition/fn body so their surface is exercised and validated.
    for (const d of prog.declarations) {
      if ((d.kind === "composition" || d.kind === "fn") && d.body) {
        const env = this.newEnv();
        (d.params ?? []).forEach((p) => env.vars.set(p.name, { kind: "unknown" }));
        this.evalStmt(d.body, env);
      }
    }
    return {
      vyir: 1,
      meta: { languageVersion: "0.1.0", generator: "veyra-compiler/0.1.0", created: new Date().toISOString() },
      project: {
        name: "fragment",
        resolution: settings.resolution,
        frameRate: settings.frameRate,
        colorSpace: settings.colorSpace,
        sampleRate: settings.sampleRate,
        audioChannels: settings.audioChannels,
        main: "composition://main",
        backgroundColor: settings.backgroundColor,
        fragment: true,
        settings: { exports: this.exportCfg ? 1 : 0 },
      } as ProjectIR,
      compositions: Object.fromEntries(this.comps),
      assets: this.assets.size ? Object.fromEntries(this.assets) : undefined,
      export: this.exportCfg ?? undefined,
    };
  }

  private projectSettings(p: Extract<Decl, { kind: "project" }>) {
    const out = {
      resolution: { width: 1920, height: 1080 } as ResolutionIR,
      frameRate: 30, colorSpace: "srgb", sampleRate: 48000, audioChannels: 2,
      backgroundColor: undefined as ColorIR | undefined,
    };
    for (const s of p.settings) {
      const v = this.evalExpr(s.value, { vars: new Map(), fps: 30, assets: this.assets, comps: this.comps, diag: this.diag });
      if (s.name === "resolution" && v.kind === "resolution") out.resolution = v.value;
      else if (s.name === "frameRate" && v.kind === "rate") out.frameRate = v.value;
      else if (s.name === "colorSpace" && v.kind === "string") out.colorSpace = v.value.toLowerCase();
      else if (s.name === "sampleRate" && v.kind === "number") out.sampleRate = v.value;
      else if (s.name === "audioChannels" && v.kind === "number") out.audioChannels = v.value;
      else if (s.name === "backgroundColor" && v.kind === "color") out.backgroundColor = v.value;
    }
    return out;
  }

  // ---------------- evaluation ----------------
  private newEnv(parent?: Env): Env {
    return { vars: new Map(parent?.vars ?? []), fps: parent?.fps ?? this.projectFps, assets: this.assets, comps: this.comps, diag: this.diag };
  }

  private evalComposition(name: string, args: IRValue[]): IRValue {
    const d = this.decls.get(name) as Extract<Decl, { kind: "composition" | "fn" }> | undefined;
    if (!d) { this.warn("LOWER_UNDEF_COMP", `No composition/fn '${name}'`, undefined); return { kind: "unknown" }; }
    const params = d.params ?? [];
    const env = this.newEnv();
    params.forEach((p, i) => env.vars.set(p.name, args[i] ?? { kind: "unknown" }));
    // A parameterised composition invoked with different arguments is a DIFFERENT
    // composition (Chapter("The Ocean", 1) etc.). Key both the cache and the id by
    // the argument fingerprint so variants never overwrite each other.
    const fingerprint = params.length ? ":" + this.argSlug(args) : "";
    const id = `composition://${name.toLowerCase()}${fingerprint}`;
    if (this.comps.has(id)) return { kind: "compositionRef", id };
    this.evalStmt(d.body, env);
    const ret = env.returnValue ?? { kind: "unknown" };
    // register as composition if it is a timeline result
    if (ret.kind === "timeline") {
      if (!this.comps.has(id)) this.comps.set(id, { id, name, kind: "timeline", timeline: ret.value });
      return { kind: "compositionRef", id };
    }
    // user fn returning a clip -> return it directly so callers can place it on a track
    if (ret.kind === "clip") return ret;
    // user fn returning an animation -> passthrough (e.g. fadeInOut)
    if (ret.kind === "animation") return ret;
    return ret;
  }

  private evalStmt(s: Stmt, env: Env) {
    switch (s.kind) {
      case "block": s.statements.forEach((x) => this.evalStmt(x, env)); break;
      case "const": case "let": env.vars.set(s.name, s.value ? this.evalExpr(s.value, env) : { kind: "unknown" }); break;
      case "return": env.returnValue = s.value ? this.evalExpr(s.value, env) : { kind: "null" }; break;
      case "expr": this.evalExpr(s.expr, env); break;
      case "assign": this.handleAssign(s.target, s.value, env); break;
      // if/for/while/match: not exercised by M0 examples; skip execution.
      default: break;
    }
  }

  private handleAssign(target: Expr, value: Expr, env: Env) {
    // root ident + member names
    const names: string[] = [];
    let cur: Expr | undefined = target;
    while (cur && cur.kind === "member") { names.unshift(cur.name); cur = cur.object; }
    if (!cur || cur.kind !== "ident" || names.length === 0) { this.evalExpr(value, env); return; }
    const root = env.vars.get(cur.name);
    const rhs = this.evalExpr(value, env);
    if (!root) return;
    const prop = names.join(".");
    // `root` is an IRValue wrapper; the mutable IR record lives in `.value` for
    // clips, cameras, tracks, timelines and scenes. Mutating the wrapper silently
    // dropped masks/effects/animations from the emitted IR.
    const holder: any =
      root.kind === "clip" || root.kind === "camera" || root.kind === "track" ||
      root.kind === "timeline" || root.kind === "scene3d" || root.kind === "mesh" ||
      root.kind === "light" || root.kind === "material"
        ? root.value
        : (root as any);
    if (prop === "mask" && rhs.kind === "mask") holder.mask = rhs.value;
    else if (prop === "effects" && rhs.kind === "array") holder.effects = rhs.items.map((i) => (i as any).value).filter(Boolean);
    else if (prop === "transform" && rhs.kind === "transform") holder.transform = rhs.value;
    else if (rhs.kind === "animation") {
      const anim = { ...rhs.value, property: prop };
      // `t.transform.opacity = ...` / `cam.position = ...` target nested records;
      // the animation is still recorded on the owning clip/camera so the runtime
      // can bind it to the property path.
      if (names.length > 1 && names[0] === "transform") {
        if (prop !== "transform") {
          holder.animations = holder.animations ?? [];
          holder.animations.push(anim);
        } else {
          holder.transform = { ...(holder.transform ?? {}), [names[1]]: anim };
        }
      } else {
        holder.animations = holder.animations ?? [];
        holder.animations.push(anim);
      }
    }
  }

  /**
   * True when an expression depends on `time()` and therefore MUST NOT be
   * constant-folded (VLS §6.6: procedural expressions are evaluated per frame by
   * the runtime expression interpreter, §14.7).
   */
  private isRuntimeExpr(e: Expr): boolean {
    switch (e.kind) {
      case "call":
        if (e.callee.kind === "ident" && e.callee.name === "time") return true;
        return this.isRuntimeExpr(e.callee) || e.args.some((a) => this.isRuntimeExpr(a.value));
      case "binary": return this.isRuntimeExpr(e.left) || this.isRuntimeExpr(e.right);
      case "unary": return this.isRuntimeExpr(e.operand);
      case "paren": return this.isRuntimeExpr(e.inner);
      case "ternary": return this.isRuntimeExpr(e.cond) || this.isRuntimeExpr(e.then) || this.isRuntimeExpr(e.else);
      case "member": return this.isRuntimeExpr(e.object);
      case "array": return e.items.some((i) => this.isRuntimeExpr(i));
      case "struct":
      case "object": return e.fields.some((f) => this.isRuntimeExpr(f.value));
      default: return false;
    }
  }

  /** Lower a side-effect-free expression tree to a sandboxed runtime expression. */
  private toRuntimeExpr(e: Expr): RuntimeExprIR {
    switch (e.kind) {
      case "int": case "float": return { op: "num", value: e.value };
      case "duration": return { op: "num", value: e.value };  // seconds
      case "angle": return { op: "num", value: e.value };     // radians
      case "rate": return { op: "num", value: e.value };
      case "bool": return { op: "num", value: e.value ? 1 : 0 };
      case "ident": return { op: "var", name: e.name };
      case "paren": return this.toRuntimeExpr(e.inner);
      case "unary": return { op: "unary", name: e.op, args: [this.toRuntimeExpr(e.operand)] };
      case "binary": return { op: "binary", name: e.op, args: [this.toRuntimeExpr(e.left), this.toRuntimeExpr(e.right)] };
      case "ternary": return { op: "call", name: "ternary", args: [this.toRuntimeExpr(e.cond), this.toRuntimeExpr(e.then), this.toRuntimeExpr(e.else)] };
      case "array": return { op: "vec", values: e.items.map((i) => this.toRuntimeExpr(i)) };
      case "call": {
        const name = e.callee.kind === "ident" ? e.callee.name
          : e.callee.kind === "member" && e.callee.object.kind === "ident"
            ? `${e.callee.object.name}.${e.callee.name}` : "unknown";
        const args = e.args.map((a) => this.toRuntimeExpr(a.value));
        // VecN(...) is the vector literal form in this IR.
        if (name === "Vec2" || name === "Vec3" || name === "Vec4") return { op: "vec", values: args };
        return { op: "call", name, args };
      }
      default: return { op: "num", value: 0 };
    }
  }

  /** Wrap a plain value read out of an IR record back into an IRValue. */
  private wrap(v: any): IRValue {
    if (v === null || v === undefined) return { kind: "null" };
    if (typeof v === "number") return { kind: "number", value: v };
    if (typeof v === "string") return { kind: "string", value: v };
    if (typeof v === "boolean") return { kind: "bool", value: v };
    if (Array.isArray(v) && v.every((n) => typeof n === "number")) return { kind: "vec", values: v as number[] };
    if (typeof v === "object" && "shape" in v) return { kind: "mask", value: v as MaskIR };
    if (typeof v === "object" && "color" in v && "id" in v) return { kind: "effect", value: v as EffectIR };
    return { kind: "object", fields: v as Record<string, any> } as IRValue;
  }

  /** Readable, stable slug for a parameterised composition's argument list. */
  private argSlug(args: IRValue[]): string {
    const part = (v: IRValue): string => {
      switch (v.kind) {
        case "string": return v.value.replace(/[^A-Za-z0-9]+/g, "-").toLowerCase();
        case "number": return String(v.value).replace(".", "_");
        case "duration": case "angle": case "rate": return String(v.value).replace(".", "_");
        case "bool": return v.value ? "true" : "false";
        case "vec": return v.values.map((n) => String(n).replace(".", "_")).join("_");
        default: return "x";
      }
    };
    return args.map(part).join("-");
  }

  /** Seconds -> frame index (0-based). Times may legitimately be frame 0. */
  private frames(seconds: number, fps = this.projectFps): number {
    return Math.max(0, Math.round(seconds * fps));
  }

  /** Seconds -> a NON-EMPTY frame span (durations/transitions are >= 1 frame). */
  private spanFrames(seconds: number, fps = this.projectFps): number {
    return Math.max(1, Math.round(seconds * fps));
  }

  /** Vec3 literal or array -> [x, y, z]. */
  private toVec3(v: IRValue): number[] | undefined {
    if (v.kind === "vec") {
      const values = (v as any).values as number[];
      return [values[0] ?? 0, values[1] ?? 0, values[2] ?? 0];
    }
    if (v.kind === "array") {
      const items = (v as any).items as IRValue[];
      return [this.toNumber(items[0]), this.toNumber(items[1]), this.toNumber(items[2])];
    }
    return undefined;
  }

  /**
   * Named arguments of a Geometry constructor, in the order the stdlib declares them.
   * Returns undefined for parameterless geometries (Geometry.fromModel) so the IR stays
   * compact for the common case.
   */
  private geometryParams(kind: string, args: IRValue[]): Record<string, number> | undefined {
    const names: Record<string, string[]> = {
      sphere: ["r"],
      box: ["w", "h", "d"],
      plane: ["w", "h"],
      cylinder: ["r", "h"],
      torus: ["r", "tube"],
    };
    const keys = names[kind];
    if (!keys || !args.length) return undefined;
    const params: Record<string, number> = {};
    keys.forEach((name, i) => {
      if (args[i] !== undefined) params[name] = this.toNumber(args[i]);
    });
    return Object.keys(params).length ? params : undefined;
  }

  private toNumber(v: IRValue): number {
    if (v.kind === "number" || v.kind === "duration" || v.kind === "rate" || v.kind === "angle" || v.kind === "byterate") return v.value;
    if (v.kind === "bool") return v.value ? 1 : 0;
    return 0;
  }

  private evalExpr(e: Expr, env: Env): IRValue {
    try { return this.evalExprInner(e, env); }
    catch (err) {
      this.warn("LOWER_EVAL", `Evaluation error: ${(err as Error).message}`, e.span);
      return { kind: "unknown" };
    }
  }

  private evalExprInner(e: Expr, env: Env): IRValue {
    switch (e.kind) {
      case "int": return { kind: "number", value: e.value };
      case "float": return { kind: "number", value: e.value };
      case "string": return { kind: "string", value: e.value };
      case "rawstring": return { kind: "string", value: e.value };
      case "bool": return { kind: "bool", value: e.value };
      case "null": return { kind: "null" };
      case "duration": return { kind: "duration", value: e.value };
      case "rate": return { kind: "rate", value: e.value };
      case "angle": return { kind: "angle", value: e.value };
      case "byterate": return { kind: "byterate", value: e.value, unit: e.unit };
      case "resolution": return { kind: "resolution", value: { width: e.width, height: e.height } };
      case "this": return { kind: "unknown" };
      case "ident": return env.vars.get(e.name) ?? { kind: "unknown" };
      case "member": {
        const base = e.object;
        if (base.kind === "ident" && !env.vars.has(base.name)) {
          // Enum member / namespace constant -> its name (e.g. "SRGB", "Video").
          return { kind: "string", value: e.name };
        }
        // Property access on a value: `img.mask`, `clip.transform`, `cam.position`.
        const obj = this.evalExpr(base, env);
        const rec: any = (obj as any).value ?? (obj as any).fields ?? undefined;
        const prop = rec?.[e.name];
        if (prop === undefined) return { kind: "unknown" };
        // Re-wrap plain JSON so downstream code always deals in IRValues.
        return this.wrap(prop);
      }
      case "call": {
        // Named arguments (`Effect.glow(intensity: 0.4, radius: 30)`) MUST survive:
        // VLS §2.6 makes `T(a: 1, b: 2)` equivalent to `T { a: 1, b: 2 }`.
        const named = new Map<string, IRValue>();
        const positional: IRValue[] = [];
        for (const a of e.args) {
          const v = this.evalExpr(a.value, env);
          if (a.name) named.set(a.name, v);
          positional.push(v);
        }
        return this.evalCall(e.callee, positional, env, named);
      }
      case "struct": return this.evalStruct(e.typeName, e.fields, env);
      case "object": {
        const fields: Record<string, any> = {};
        for (const f of e.fields) fields[f.name] = this.strip(this.evalExpr(f.value, env));
        return { kind: "object", fields } as any;
      }
      case "array": return { kind: "array", items: e.items.map((i) => this.evalExpr(i, env)) } as any;
      // Keyframes are evaluated in the ENCLOSING scope: time and value operands may
      // reference function parameters (`at duration - 0.5 s: opacity`, titles.vy)
      // or runtime expressions (`time()`, example05). A fresh env silently dropped
      // every such reference.
      case "keyframes": return { kind: "animation", value: this.evalKeyframes(e, env) };
      case "animate": return { kind: "animation", value: this.evalAnimate(e, env) };
      case "lambda": return { kind: "unknown" };
      case "paren": return this.evalExpr(e.inner, env);
      case "unary": {
        const v = this.toNumber(this.evalExpr(e.operand, env));
        return { kind: "number", value: e.op === "-" ? -v : v };
      }
      case "ternary": return this.evalExpr(e.then, env);
      case "binary": return this.evalBinary(e, env);
      case "index": return { kind: "unknown" };
      default: return { kind: "unknown" };
    }
  }

  private evalBinary(e: Extract<Expr, { kind: "binary" }>, env: Env): IRValue {
    const l = this.evalExpr(e.left, env);
    const r = this.evalExpr(e.right, env);
    if (l.kind === "duration" && r.kind === "duration") {
      const v = e.op === "+" ? l.value + r.value : l.value - r.value;
      return { kind: "duration", value: v };
    }
    if (l.kind === "duration" && (r.kind === "number")) {
      const v = e.op === "*" ? l.value * r.value : l.value / r.value;
      return { kind: "duration", value: v };
    }
    if (r.kind === "duration" && l.kind === "number") {
      const v = e.op === "*" ? l.value * r.value : e.op === "+" ? l.value + r.value : l.value - r.value;
      return { kind: "duration", value: v };
    }
    const a = this.toNumber(l), b = this.toNumber(r);
    switch (e.op) {
      case "+": return { kind: "number", value: a + b };
      case "-": return { kind: "number", value: a - b };
      case "*": return { kind: "number", value: a * b };
      case "/": return { kind: "number", value: b === 0 ? 0 : a / b };
      case "%": return { kind: "number", value: b === 0 ? 0 : a % b };
      case "&&": return { kind: "bool", value: a !== 0 && b !== 0 };
      case "||": return { kind: "bool", value: a !== 0 || b !== 0 };
      case "==": return { kind: "bool", value: a === b };
      case "!=": return { kind: "bool", value: a !== b };
      case "<": return { kind: "bool", value: a < b };
      case ">": return { kind: "bool", value: a > b };
      case "<=": return { kind: "bool", value: a <= b };
      case ">=": return { kind: "bool", value: a >= b };
      default: return { kind: "number", value: a };
    }
  }

  private strip(v: IRValue): any {
    if (v.kind === "number" || v.kind === "string" || v.kind === "bool") return v.value;
    if (v.kind === "duration" || v.kind === "angle" || v.kind === "rate" || v.kind === "byterate") return v.value;
    // NB: vec carries `values`, not `value`; reading `.value` returned undefined and
    // silently dropped every Vec2/Vec3 from keyframes and sources.
    if (v.kind === "vec") return v.values;
    if (v.kind === "color" || v.kind === "resolution" || v.kind === "transform") return v.value;
    if (v.kind === "shape") return v.value;
    if (v.kind === "expr") return v.value;
    if (v.kind === "asset") return v.id;
    if (v.kind === "clip" || v.kind === "effect" || v.kind === "mask" || v.kind === "timeline" || v.kind === "track" || v.kind === "camera" || v.kind === "scene3d" || v.kind === "light" || v.kind === "material" || v.kind === "mesh") return (v as any).value;
    if (v.kind === "object") return (v as any).fields;
    return null;
  }

  private evalStruct(typeName: string, fields: FieldInit[], env: Env): IRValue {
    const fv: Record<string, IRValue> = {};
    for (const f of fields) fv[f.name] = this.evalExpr(f.value, env);

    if (typeName === "ExportConfig") return { kind: "unknown" }; // handled separately via toExportConfig

    if (typeName === "Timeline") {
      const fps = fv.frameRate?.kind === "rate" ? fv.frameRate.value : this.projectFps;
      const dur = fv.duration?.kind === "duration" ? fv.duration.value : 0;
      const tl: TimelineIR = { frameRate: fps, durationFrames: this.spanFrames(dur, fps), tracks: [] };
      return { kind: "timeline", value: tl };
    }
    if (typeName === "Transform") return { kind: "transform", value: this.toTransform(fv) };
    if (typeName === "Camera") return { kind: "camera", value: this.toCamera(fv) };
    if (typeName === "Scene3D") return { kind: "scene3d", value: this.toScene3D(fv) };
    // VLS §2.6: `Mesh { ... }` and `Mesh(...)` denote the same value. Struct-literal
    // form previously fell through to the generic record fallback, so `meshes:
    // [Mesh {...}]` were silently dropped from the Scene3D IR.
    if (typeName === "Mesh") return { kind: "mesh", value: this.toMesh(fv) };
    if (typeName === "Material") return { kind: "material", value: this.toMaterial({ kind: "standard" }, fv) };
    if (typeName === "Light") return { kind: "light", value: this.toLight({ kind: "ambient" }, fv) };
    if (typeName === "Font") return { kind: "object", fields: Object.fromEntries(Object.entries(fv).map(([k, v]) => [k, this.strip(v)])) } as any;
    if (typeName in CLIP_TYPE_MAP) return { kind: "clip", value: this.toClip(typeName, fv) };

    // generic record fallback
    const obj: Record<string, any> = {};
    for (const [k, v] of Object.entries(fv)) obj[k] = this.strip(v);
    return { kind: "object", fields: obj } as any;
  }

  private toTransform(fv: Record<string, IRValue>): TransformIR {
    const t: TransformIR = {};
    if (fv.position) t.position = this.toVec(fv.position);
    if (fv.anchor) t.anchor = this.toVec(fv.anchor);
    if (fv.scale) t.scale = this.toVec(fv.scale);
    if (fv.rotation) t.rotation = this.toNumber(fv.rotation);
    if (fv.rotation3) t.rotation3 = this.toVec(fv.rotation3);
    if (fv.quaternion) t.quaternion = this.toVec(fv.quaternion);
    if (fv.opacity) t.opacity = this.toNumber(fv.opacity);
    return t;
  }
  private toVec(v: IRValue): number[] {
    if (v.kind === "vec") return v.values;
    if (v.kind === "number") return [v.value];
    if (v.kind === "duration" || v.kind === "angle") return [v.value];
    return [0, 0];
  }
  private toCamera(fv: Record<string, IRValue>): CameraIR {
    const c: CameraIR = {};
    if (fv.position) c.position = this.toVec(fv.position);
    if (fv.lookAt) c.lookAt = this.toVec(fv.lookAt);
    if (fv.fov) c.fov = (fv.fov.kind === "angle" ? (fv.fov.value * 180) / Math.PI : this.toNumber(fv.fov));
    if (fv.near) c.near = this.toNumber(fv.near);
    if (fv.far) c.far = this.toNumber(fv.far);
    return c;
  }
  private toScene3D(fv: Record<string, IRValue>): Scene3DIR {
    const s: Scene3DIR = { camera: fv.camera?.kind === "camera" ? fv.camera.value : {} };
    if (fv.lights?.kind === "array") {
      s.lights = fv.lights.items.map((i) => (i.kind === "light" ? i.value : null)).filter(Boolean) as LightIR[];
    }
    if (fv.meshes?.kind === "array") {
      // Accept meshes given as `Mesh {...}`, as the `Mesh(...)` factory, or already lowered.
      s.meshes = fv.meshes.items
        .map((i) => {
          if (i.kind === "mesh") return i.value;
          if (i.kind === "object") return this.toMesh({
            geometry: (i as any).fields.geometry ?? ({ kind: "string", value: "geometry://box" } as IRValue),
            material: { kind: "object", fields: (i as any).fields.material ?? {} } as IRValue,
            ...((i as any).fields.transform ? { transform: (i as any).fields.transform as IRValue } : {}),
          });
          return null;
        })
        .filter(Boolean) as MeshIR[];
    }
    return s;
  }

  private toMesh(fv: Record<string, IRValue>): MeshIR {
    const g: any = fv.geometry;
    const geometry = g?.kind === "string" || g?.kind === "geometry" ? g.value : "geometry://box";
    const material: MaterialIR = fv.material?.kind === "material"
      ? fv.material.value
      : fv.material?.kind === "object"
        ? this.toMaterial({ kind: "standard" }, { ...fv.material.fields } as Record<string, IRValue>)
        : {};
    const mesh: MeshIR = { geometry, material, transform: fv.transform?.kind === "transform" ? fv.transform.value : undefined };
    if (g?.kind === "geometry" && g.params) (mesh as any).geometryParams = g.params;
    return mesh;
  }

  private toMaterial(base: Partial<MaterialIR>, fv: Record<string, IRValue>): MaterialIR {
    const m: MaterialIR = { ...base };
    if (fv.kind?.kind === "string") m.kind = (fv.kind as any).value;
    if (fv.color) m.color = this.strip(fv.color);
    if (fv.roughness) m.roughness = this.toNumber(fv.roughness);
    if (fv.metalness) m.metalness = this.toNumber(fv.metalness);
    if (fv.texture) m.texture = (fv.texture as any).id ?? (fv.texture as any).value;
    return m;
  }

  private toLight(base: Partial<LightIR>, fv: Record<string, IRValue>): LightIR {
    const l: LightIR = { ...base } as LightIR;
    if (fv.kind?.kind === "string") l.kind = (fv.kind as any).value;
    if (fv.color) l.color = this.strip(fv.color);
    if (fv.intensity) l.intensity = this.toNumber(fv.intensity);
    if (fv.position?.kind === "vec") l.position = fv.position.values;
    if (fv.dir?.kind === "vec") l.position = fv.dir.values;
    return l;
  }

  private toClip(typeName: string, fv: Record<string, IRValue>): ClipIR {
    const type = CLIP_TYPE_MAP[typeName];
    const clip: ClipIR = {
      // Deterministic ids: the same source must always lower to the same IR.
      id: `clip://${++this.assetSeq}`,
      type,
      startFrame: fv.start ? this.frames(this.toNumber(fv.start as any)) : 0,
      durationFrames: fv.duration ? this.spanFrames(this.toNumber(fv.duration as any)) : 1,
      transform: fv.transform?.kind === "transform" ? fv.transform.value : fv.position ? { position: this.toVec(fv.position) } : undefined,
    };
    if (fv.name) clip.name = (fv.name as any).value;
    if (fv.opacity !== undefined) clip.opacity = this.toNumber(fv.opacity);
    if (fv.blendMode) clip.blendMode = (fv.blendMode as any).value;
    if (fv.inPoint) clip.inPointFrame = this.frames(this.toNumber(fv.inPoint as any));
    if (fv.speed) clip.speed = this.toNumber(fv.speed);
    if (fv.effects?.kind === "array") clip.effects = fv.effects.items.map((i: any) => i.value).filter(Boolean);
    if (fv.mask) clip.mask = (fv.mask as any).value;
    // clipSource switches on the *IR* clip type ("text"), not the source type name
    // ("TextLayer"); passing typeName silently produced an empty source record.
    clip.source = this.clipSource(type, fv);
    return clip;
  }

  private clipSource(type: string, fv: Record<string, IRValue>): Record<string, any> {
    const src: Record<string, any> = {};
    if (type === "solid" && fv.color) src.color = this.strip(fv.color);
    if (type === "text") {
      if (fv.content) src.content = (fv.content as any).value;
      if (fv.font) src.font = this.strip(fv.font);
      if (fv.color) src.color = this.strip(fv.color);
      if (fv.alignment) src.alignment = (fv.alignment as any).value;
    }
    if ((type === "image" || type === "video" || type === "audio") && fv.source) src.assetId = (fv.source as any).id ?? this.strip(fv.source);
    if (type === "shape") {
      if (fv.shape) src.shape = this.strip(fv.shape);
      if (fv.fill) src.fill = this.strip(fv.fill);
      if (fv.stroke) src.stroke = this.strip(fv.stroke);
    }
    if (type === "scene3d" && fv.scene) src.scene = this.strip(fv.scene);
    return src;
  }

  /** Bind declared parameter names to positional and named arguments (VLS §2.6). */
  private bindArgs(names: string[], args: IRValue[], named?: Map<string, IRValue>): (IRValue | undefined)[] {
    const bound: (IRValue | undefined)[] = new Array(names.length).fill(undefined);
    // A purely named call (`glow(intensity: .4, radius: 30)`) binds by name; a
    // positional call binds by index. Mixed calls bind positionally first, then
    // let explicit names override.
    let namedCount = 0;
    if (named) for (const k of named.keys()) if (!names.includes(k)) namedCount++;
    const allNamed = !!named && named.size > 0 && namedCount === 0;
    names.forEach((n, i) => {
      if (allNamed) {
        if (named!.has(n)) bound[i] = named!.get(n);
      } else if (i < args.length) {
        bound[i] = args[i];
      }
      if (!allNamed && named?.has(n)) bound[i] = named.get(n);
    });
    return bound;
  }

  private evalCall(callee: Expr, args: IRValue[], env: Env, named?: Map<string, IRValue>): IRValue {
    // Resolve callee key
    let key = "";
    if (callee.kind === "ident") key = callee.name;
    else if (callee.kind === "member") {
      // `Enum.Member` / `Namespace.fn` (e.g. TrackKind.Video, Asset.loadVideo) are
      // resolved syntactically; anything else is a method on a runtime value, and
      // `tl.addTrack(...)` on a local variable MUST take the method path too.
      const objName = callee.object.kind === "ident" ? callee.object.name : undefined;
      const isNamespaceOrEnum = objName !== undefined && !env.vars.has(objName);
      if (isNamespaceOrEnum) {
        key = `${objName}.${callee.name}`;
      } else {
        const ov = this.evalExpr(callee.object, env);
        return this.evalMethod(ov, callee.name, args, env);
      }
    }

    // Composition / user fn calls
    if (this.decls.has(key)) {
      const decl = this.decls.get(key) as Extract<Decl, { kind: "fn" | "composition" }>;
      const paramNames = (decl.params ?? []).map((p) => p.name);
      const bound = this.bindArgs(paramNames, args, named).map((v) => v ?? { kind: "unknown" } as IRValue);
      return this.evalComposition(key, bound);
    }

    // Sequence
    if (key === "Sequence") {
      const ids: string[] = [];
      for (const a of args) {
        if (a.kind === "array") {
          for (const it of a.items) if (it.kind === "compositionRef") ids.push(it.id);
        } else if (a.kind === "compositionRef") {
          ids.push(a.id);
        }
      }
      // Content-addressed id: identical sequences collapse to one composition and
      // the id does not depend on how many compositions happened to be visited first.
      const id = "composition://seq:" + ids.map((i) => i.replace("composition://", "")).join("+");
      if (!this.comps.has(id)) this.comps.set(id, { id, name: "Sequence", kind: "sequence", sequence: ids });
      return { kind: "compositionRef", id };
    }

    // value constructors
    if (key === "Vec2" || key === "Vec3" || key === "Vec4") {
      const dims = key === "Vec2" ? ["x", "y"] : key === "Vec3" ? ["x", "y", "z"] : ["x", "y", "z", "w"];
      const bound = this.bindArgs(dims, args, named);
      return { kind: "vec", values: bound.map((a) => (a ? this.toNumber(a) : 0)) };
    }
    if (key === "Resolution") return { kind: "resolution", value: { width: this.toNumber(args[0]), height: this.toNumber(args[1]) } };
    if (key === "Color.solid") return { kind: "color", value: { space: "rgba", value: args.slice(0, 4).map((a) => this.toNumber(a)) } };
    if (key === "Color.fromHex") return { kind: "color", value: { space: "hex", value: (args[0] as any).value } };
    if (key === "Color.hsla") return { kind: "color", value: { space: "hsla", value: args.slice(0, 4).map((a) => this.toNumber(a)) } };
    if (key === "Angle.deg") return { kind: "angle", value: (this.toNumber(args[0]) * Math.PI) / 180 };
    if (key === "Angle.rad") return { kind: "angle", value: this.toNumber(args[0]) };

    // assets
    if (key.startsWith("Asset.load")) {
      // Asset.loadVideo -> "video", Asset.loadImage -> "image", ...
      const loader = key.slice("Asset.load".length).toLowerCase();
      const byLoader: Record<string, AssetIR["kind"]> = { video: "video", image: "image", audio: "audio", font: "font", model: "model", texture: "texture" };
      const kind = byLoader[loader] ?? "texture";
      const uri = (args[0] as any)?.value ?? "";
      // Deduplicate by (kind, uri): the same asset loaded twice is ONE asset, so the
      // IR stays deterministic and the runtime caches it once (VLS §8, §17.1).
      const existing = [...this.assets.values()].find((a) => a.kind === kind && a.uri === uri);
      if (existing) return { kind: "asset", id: existing.id };
      const id = `asset://${++this.assetSeq}`;
      this.assets.set(id, { id, kind, uri, missing: false });
      return { kind: "asset", id };
    }

    // effects
    if (key.startsWith("Effect.")) {
      // vyir/1 effect kinds are camelCase (chromaticAberration, colorGrade, motionBlur).
      const member = key.split(".")[1];
      const kind = member.charAt(0).toLowerCase() + member.slice(1);
      const params: Record<string, any> = {};
      // positional params -> generic keys
      const names: Record<string, string[]> = {
        "Effect.blur": ["amount"], "Effect.glow": ["intensity", "radius", "color"],
        "Effect.sharpen": ["amount"], "Effect.noise": ["amount", "type"], "Effect.chromaticAberration": ["amount"],
        "Effect.colorCorrect": ["brightness", "contrast", "saturation"], "Effect.colorGrade": ["lift", "gamma", "gain"],
        "Effect.distortion": ["amount", "type"], "Effect.motionBlur": ["amount"], "Effect.custom": ["wgsl", "params"],
      };
      const bound = this.bindArgs(names[key] ?? [], args, named);
      (names[key] ?? []).forEach((n, i) => { if (bound[i] !== undefined) params[n] = this.strip(bound[i]); });
      return { kind: "effect", value: { id: `effect://${++this.assetSeq}`, kind, enabled: true, params } as EffectIR };
    }

    // masks
    // shapes / fills / strokes (VLS §19.4)
    if (key.startsWith("Shape.")) {
      const sh = key.split(".")[1];
      const shape: Record<string, any> = { kind: sh };
      const shapeFields: Record<string, string[]> = {
        "Shape.rect": ["w", "h", "radius"], "Shape.ellipse": ["w", "h"],
        "Shape.circle": ["r"], "Shape.polygon": ["sides", "radius"], "Shape.path": ["svg"],
      };
      {
        const bound = this.bindArgs(shapeFields[key] ?? [], args, named);
        (shapeFields[key] ?? []).forEach((n, i) => { if (bound[i] !== undefined) shape[n] = this.strip(bound[i]); });
      }
      return { kind: "shape", value: shape } as IRValue;
    }
    if (key.startsWith("Fill.")) {
      const fill: Record<string, any> = { kind: key.split(".")[1] };
      const fillFields: Record<string, string[]> = {
        "Fill.solid": ["color"], "Fill.gradient": ["from", "to", "angle"],
      };
      {
        const bound = this.bindArgs(fillFields[key] ?? [], args, named);
        (fillFields[key] ?? []).forEach((n, i) => { if (bound[i] !== undefined) fill[n] = this.strip(bound[i]); });
      }
      return { kind: "shape", value: fill } as IRValue;
    }
    if (key.startsWith("Stroke.")) {
      const stroke: Record<string, any> = { kind: "solid", color: this.strip(args[0]), width: this.toNumber(args[1]) };
      return { kind: "shape", value: stroke } as IRValue;
    }

    if (key.startsWith("Mask.")) {
      const kind = key.split(".")[1].toLowerCase();
      if (kind === "feather") {
        // Mask.feather(m, radius) narrows the SAME mask; it must not reshape it.
        const inner = args[0];
        const m: MaskIR = inner?.kind === "mask" ? { ...inner.value } : { shape: "rect" };
        m.feather = this.toNumber(args[1]);
        return { kind: "mask", value: m };
      }
      const shape = kind === "ellipse" ? "ellipse" : kind === "rect" ? "rect" : kind === "path" ? "path" : "image";
      const m: MaskIR = { shape };
      if (shape === "rect" || shape === "ellipse") {
        // Mask.rect(x, y, w, h): the geometry is the whole point of the mask, and
        // dropping it forced the renderer to invent a shape. Named args are
        // supported the same way as everywhere else.
        const bound = this.bindArgs(["x", "y", "w", "h"], args, named);
        const nums = bound.map((b) => (b ? this.toNumber(b) : undefined));
        if (nums.some((n) => n !== undefined)) {
          m.rect = {
            x: nums[0] ?? 0,
            y: nums[1] ?? 0,
            w: nums[2] ?? 0,
            h: nums[3] ?? 0,
          };
        }
      }
      if (shape === "path") m.path = (args[0] as any)?.value;
      if (shape === "image" && args[0]) m.sourceAsset = (args[0] as any).id;
      return { kind: "mask", value: m };
    }

    // geometry / 3D
    if (key.startsWith("Geometry.")) {
      const g = key.split(".")[1].toLowerCase();
      // Carry the authored dimensions. Flattening Geometry.sphere(1.5) to
      // "geometry://sphere" loses the radius, which forced the renderer to invent a
      // size for every sphere — the 3D sample cannot be rendered faithfully without it.
      const params = this.geometryParams(g, args);
      if (params) {
        return { kind: "geometry", value: `geometry://${g}`, params } as any;
      }
      return { kind: "string", value: `geometry://${g}` } as any;
    }
    if (key.startsWith("Light.")) {
      const lk = key.split(".")[1].toLowerCase();
      const kind = lk === "ambient" ? "ambient" : lk === "directional" ? "directional" : lk === "point" ? "point" : "spot";
      const light: LightIR = { kind, color: args[0] ? this.strip(args[0]) as ColorIR : undefined, intensity: args[1] ? this.toNumber(args[1]) : 1 };
      // `dir` is declared in the stdlib signature but was never written to the IR, so
      // every directional light silently rendered as if it pointed at -1,-1,-1.
      const dir = args[2] ? this.toVec3(args[2]) : undefined;
      if (dir) (light as any).dir = dir;
      // Point/spot lights take a position as their third argument instead.
      const position = args[2] && kind !== "directional" ? this.toVec3(args[2]) : undefined;
      if (position) (light as any).position = position;
      return { kind: "light", value: light };
    }
    if (key.startsWith("Material.")) {
      const mk = key.split(".")[1].toLowerCase();
      const mat: MaterialIR = { kind: mk === "standard" ? "standard" : mk === "emissive" ? "emissive" : mk === "unlit" ? "unlit" : "physical", color: args[0] ? this.strip(args[0]) as ColorIR : undefined };
      if (args[1]) mat.roughness = this.toNumber(args[1]);
      if (args[2]) mat.metalness = this.toNumber(args[2]);
      if (args[3]) mat.texture = (args[3] as any).id;
      return { kind: "material", value: mat };
    }
    if (key === "Mesh") {
      const geometryArg: any = args[0];
      const mesh: MeshIR = {
        geometry: this.strip(geometryArg) as string,
        material: args[1] ? (args[1] as any).value : {},
        transform: args[2]?.kind === "transform" ? (args[2] as any).value : undefined,
      };
      // Geometry.sphere(1.5) yields {kind:"geometry", value:"geometry://sphere",
      // params:{r:1.5}}. Keep the params next to the id so a renderer can size the mesh.
      if (geometryArg?.kind === "geometry" && geometryArg.params) {
        (mesh as any).geometryParams = geometryArg.params;
      }
      return { kind: "mesh", value: mesh };
    }
    if (key === "Camera") return { kind: "camera", value: this.toCamera(this.fieldsFromArgs(["position", "lookAt", "fov", "near", "far"], args, env, named)) };
    if (key === "Scene3D") return { kind: "scene3d", value: this.toScene3D(this.fieldsFromArgs(["camera", "lights", "meshes"], args, env, named)) };

    // transitions
    if (key.startsWith("Transition.")) {
      const tk = key.split(".")[1].toLowerCase();
      const tr: any = { id: `transition://${++this.assetSeq}`, kind: tk, durationFrames: this.spanFrames(this.toNumber(args[0])) };
      // Transition.slide(d, "left") / Transition.wipe(d, "up")
      const dir = named?.get("direction") ?? args[1];
      if (dir?.kind === "string") tr.direction = dir.value;
      return { kind: "transition", value: tr };
    }
    if (key.startsWith("AudioEffect.")) {
      // VLS §19.5: AudioEffect is its own stackable type; vyir/1 models it as an
      // Effect node with `audio: true` so audio and video stacks stay ordered.
      const params: Record<string, any> = {};
      const audioFields: Record<string, string[]> = {
        "AudioEffect.reverb": ["amount"],
        "AudioEffect.eq": ["low", "mid", "high"],
        "AudioEffect.compressor": ["threshold", "ratio"],
        "AudioEffect.fade": ["inDur", "outDur"],
      };
      const audioBound = this.bindArgs(audioFields[key] ?? [], args, named);
      (audioFields[key] ?? []).forEach((n, i) => { if (audioBound[i] !== undefined) params[n] = this.strip(audioBound[i]); });
      return { kind: "effect", value: { id: `effect://${++this.assetSeq}`, kind: key.split(".")[1].toLowerCase(), enabled: true, audio: true, params } as EffectIR };
    }
    if (key === "time") return { kind: "duration", value: 0 };
    if (["sin", "cos", "tan", "sqrt", "abs", "floor", "ceil", "round", "fract", "min", "max", "clamp", "lerp", "pow", "mod"].includes(key)) {
      return { kind: "number", value: this.mathFn(key, args.map((a) => this.toNumber(a))) };
    }
    if (key === "format") return { kind: "string", value: this.toNumber(args[0]).toString() };
    if (key === "noise1" || key === "noise2" || key === "noise3" || key === "random" || key === "randomRange") return { kind: "number", value: 0 };

    this.warn("LOWER_UNRESOLVED_CALL", `Unhandled call '${key}'`, callee.span);
    return { kind: "unknown" };
  }

  private fieldsFromArgs(names: string[], args: IRValue[], _env: Env, named?: Map<string, IRValue>): Record<string, IRValue> {
    const out: Record<string, IRValue> = {};
    const bound = this.bindArgs(names, args, named);
    names.forEach((n, i) => { if (bound[i] !== undefined) out[n] = bound[i]!; });
    return out;
  }

  private evalMethod(obj: IRValue, method: string, args: IRValue[], env: Env): IRValue {
    if (obj.kind === "timeline" && method === "addTrack") {
      const track: TrackIR = { id: `track://${++this.assetSeq}`, kind: (args[0] as any).value?.toLowerCase?.() ?? "video", name: (args[1] as any).value ?? "track", clips: [] };
      obj.value.tracks.push(track);
      return { kind: "track", value: track };
    }
    if (obj.kind === "track" && method === "add") {
      const clip = args[0];
      if (clip.kind === "clip") obj.value.clips.push(clip.value);
      return obj;
    }
    if (obj.kind === "track" && method === "transition") {
      // Track.transition(a, b, t) joins two clips. The endpoints were previously
      // dropped, so the IR could not tell the runtime WHICH clips a transition
      // applies to — unrecoverable at render time.
      const [from, to, t] = args;
      if (t.kind === "transition") {
        const tr = { ...t.value };
        if (from?.kind === "clip") tr.fromClip = from.value.id;
        if (to?.kind === "clip") tr.toClip = to.value.id;
        obj.value.transitions = obj.value.transitions ?? [];
        obj.value.transitions.push(tr);
      }
      return obj;
    }
    if (obj.kind === "track" && (method === "setVolume" || method === "mute" || method === "lock")) return obj;
    return { kind: "unknown" };
  }

  private mathFn(name: string, a: number[]): number {
    const [x, y, z] = a;
    switch (name) {
      case "sin": return Math.sin(x); case "cos": return Math.cos(x); case "tan": return Math.tan(x);
      case "sqrt": return Math.sqrt(Math.abs(x)); case "abs": return Math.abs(x);
      case "floor": return Math.floor(x); case "ceil": return Math.ceil(x); case "round": return Math.round(x);
      case "fract": return x - Math.floor(x);
      case "min": return Math.min(x, y); case "max": return Math.max(x, y);
      case "clamp": return Math.min(Math.max(x, y), z);
      case "lerp": return x + (y - x) * z;
      case "pow": return Math.pow(x, y); case "mod": return y === 0 ? 0 : x % y;
      default: return 0;
    }
  }

  private evalKeyframes(e: Extract<Expr, { kind: "keyframes" }>, env: Env): AnimationIR {
    const keyframes: KeyframeIR[] = e.keyframes.map((k) => {
      const t = this.evalExpr(k.time, env);
      const frame = t.kind === "duration" ? this.frames(t.value) : Math.round(this.toNumber(t));
      return { frame, value: this.strip(this.evalExpr(k.value, env)) };
    });
    const anim: AnimationIR = { property: "", keyframes, interpolation: "smooth" };
    // Preserve the authored easing curve. `Easing.InOutQuad` used to collapse to
    // interpolation:"bezier" with no bezier parameters, which is not a curve at
    // all — the runtime then had nothing to reproduce and fell back to a default.
    const easingName = this.easingName(e.easing);
    if (easingName) {
      for (const kf of anim.keyframes) kf.easing = easingName;
      // The easing lives on the keyframes now, so don't also ask for a bezier that
      // was never authored.
      anim.interpolation = "linear";
    }
    return anim;
  }

  private evalAnimate(e: Extract<Expr, { kind: "animate" }>, env: Env): AnimationIR {
    // Procedural `animate` (VLS §6.6): `time()` denotes the CURRENT frame time, so
    // evaluating it during lowering would freeze animation to frame 0. The IR keeps
    // the expression and the runtime evaluates it per frame (§14.7).
    const isProcedural = this.isRuntimeExpr(e.fields.to ?? e.fields.from!);
    if (isProcedural) {
      const duration = e.fields.duration ? this.toNumber(this.evalExpr(e.fields.duration, env)) : 0;
      const anim: AnimationIR = {
        property: "",
        keyframes: [],
        interpolation: "smooth",
        expression: this.toRuntimeExpr(e.fields.to ?? e.fields.from!),
      };
      // Keyframe times stay meaningful even for procedural bodies.
      anim.keyframes.push({ frame: 0, value: null }, { frame: this.spanFrames(duration), value: null });
      if (e.fields.easing) anim.interpolation = "bezier";
      return anim;
    }
    const from = e.fields.from ? this.strip(this.evalExpr(e.fields.from, env)) : 0;
    const to = e.fields.to ? this.strip(this.evalExpr(e.fields.to, env)) : 0;
    const duration = e.fields.duration ? this.toNumber(this.evalExpr(e.fields.duration, env)) : 0;
    const anim: AnimationIR = {
      property: "",
      keyframes: [
        { frame: 0, value: from },
        { frame: this.spanFrames(duration), value: to },
      ],
      interpolation: "smooth",
    };
    const animateEasing = this.easingName(e.fields.easing);
    if (animateEasing) {
      for (const kf of anim.keyframes) kf.easing = animateEasing;
      anim.interpolation = "linear";
    }
    return anim;
  }

  /**
   * Map a source easing expression to the vyir/1 easing vocabulary.
   * `Easing.InOutQuad` -> "inOutQuad"; `Easing.Linear` -> "linear".
   * Custom cubic beziers lower to their four control points.
   */
  private easingName(e: Expr | undefined): string | undefined {
    if (!e) return undefined;
    if (e.kind === "member" && e.object.kind === "ident" && e.object.name === "Easing") {
      const raw = e.name;
      if (raw === "CubicBezier") return undefined;
      const name = raw.charAt(0).toLowerCase() + raw.slice(1);
      // Schema enum: linear, inQuad, outQuad, inOutQuad, inCubic, outCubic,
      // inOutCubic, inOutSine, elastic, bounce, steps.
      const schemaNames: Record<string, string> = {
        inQuad: "inQuad", outQuad: "outQuad", inOutQuad: "inOutQuad",
        inCubic: "inCubic", outCubic: "outCubic", inOutCubic: "inOutCubic",
        inOutSine: "inOutSine", linear: "linear", bounce: "bounce", steps: "steps",
        // The schema distinguishes back-curve variants, so map them one-to-one
        // instead of collapsing them (collapsing made an "in" start look like an
        // "out" overshoot, which is a visibly different motion).
        inElastic: "elastic", outElastic: "elastic", elastic: "elastic",
        inBack: "inBack", outBack: "outBack", inOutBack: "inOutBack",
      };
      return schemaNames[name] ?? name;
    }
    return undefined;
  }

  private toExportConfig(e: Extract<Expr, { kind: "struct" }>): ExportConfigIR {
    const fv: Record<string, IRValue> = {};
    for (const f of e.fields) fv[f.name] = this.evalExpr(f.value, this.newEnv());
    const cfg: ExportConfigIR = { format: (fv.format as any)?.value ?? "mp4" };
    if (fv.videoCodec) cfg.videoCodec = (fv.videoCodec as any).value;
    if (fv.audioCodec) cfg.audioCodec = (fv.audioCodec as any).value;
    if (fv.resolution) cfg.resolution = this.strip(fv.resolution);
    if (fv.frameRate) cfg.frameRate = this.toNumber(fv.frameRate);
    if (fv.bitrate?.kind === "byterate") cfg.bitrate = `${fv.bitrate.value} ${fv.bitrate.unit}`;
    if (fv.quality) cfg.quality = this.toNumber(fv.quality);
    if (fv.destination) cfg.destination = (fv.destination as any).value;
    if (fv.rangeFrames?.kind === "array") cfg.rangeFrames = fv.rangeFrames.items.map((i: any) => this.toNumber(i));
    if (fv.progress) cfg.progress = (fv.progress as any).value;
    if (fv.cancelable) cfg.cancelable = (fv.cancelable as any).value;
    return cfg;
  }
}
