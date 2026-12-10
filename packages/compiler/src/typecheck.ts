// Veyra semantic analyzer + type checker (M0).
// Conservative but credible: reports clear violations (UNKNOWN_IDENT, UNKNOWN_TYPE,
// UNKNOWN_FIELD, MISSING_FIELD, ARG_COUNT, UNIT_MISMATCH, UNKNOWN_ENUM_MEMBER,
// ANIM_NOT_ANIMATABLE) and emits warnings for ambiguous cases so correct programs
// stay clean. This is the foundation; deeper inference arrives in later phases.

import { Program, Decl, Stmt, Expr, FieldInit, Keyframe, SrcSpan } from "./ast.ts";
import { STDLIB, FuncDef } from "./stdlib.ts";
import type { Diagnostic } from "../../core/src/types.ts";

const BUILTIN_GLOBALS = new Set(["activeProject", "currentProject"]);

const ANIMATABLE = new Set([
  "opacity", "position", "scale", "rotation", "rotation3", "quaternion",
  "anchor", "color", "volume", "gain", "fov", "lookAt",
]);
const VECTOR_COMPONENTS = new Set(["x", "y", "z", "w"]);

const UNIT_TYPES = new Set(["Duration", "Rate", "Angle", "Resolution", "ByteRate"]);

export interface ModuleInfo {
  names: Set<string>;
  funcs: Map<string, FuncDef>;
  /**
   * The module's own AST. Present so imported files can be type-checked too — without
   * it, a typo inside a library file was invisible: the program compiled and then
   * rendered whatever the broken composition produced.
   */
  program?: Program;
  /** The path the module was loaded under, for diagnostics. */
  file?: string;
}

export type ModuleLoader = (importPath: string, fromFile: string) => ModuleInfo | null;

export class Checker {
  private diags: Diagnostic[] = [];
  private globals = new Set<string>();
  private userFuncs = new Map<string, FuncDef>();
  private varTypes = new Map<string, string>();
  private locals = new Set<string>();

  constructor(private loader: ModuleLoader) {}

  private err(code: string, message: string, span?: SrcSpan) {
    this.diags.push({ code, severity: "error", message, span, notes: [] });
  }
  private warn(code: string, message: string, span?: SrcSpan) {
    this.diags.push({ code, severity: "warning", message, span, notes: [] });
  }

  /** Modules already visited, so two files importing each other terminate. */
  private seenModules = new Set<string>();

  check(prog: Program, file: string): Diagnostic[] {
    // 1) seed globals: stdlib type names, simple-name funcs, builtins
    for (const name of STDLIB.types.keys()) this.globals.add(name);
    for (const name of STDLIB.funcs.keys()) if (!name.includes(".")) this.globals.add(name);
    for (const b of BUILTIN_GLOBALS) this.globals.add(b);

    // 2) resolve imports + collect top-level decls
    const importedNames = new Set<string>();
    for (const d of prog.declarations) {
      if (d.kind === "import") this.resolveImport(d, file, importedNames);
    }
    for (const n of importedNames) this.globals.add(n);

    for (const d of prog.declarations) {
      if (d.kind === "const" || d.kind === "let") this.globals.add(d.name);
      else if (d.kind === "fn") {
        this.globals.add(d.name);
        this.userFuncs.set(d.name, this.signatureFromFn(d));
      } else if (d.kind === "composition") {
        this.globals.add(d.name);
        this.userFuncs.set(d.name, { params: d.params.map((p) => ({ name: p.name })), ret: "Timeline" });
      } else if (d.kind === "type" || d.kind === "struct" || d.kind === "enum" || d.kind === "project") {
        this.globals.add((d as any).name);
      }
    }

    // 3) check type annotations reference known types
    for (const d of prog.declarations) this.checkDeclTypes(d);

    // 4) check bodies (only fn/composition have bodies)
    for (const d of prog.declarations) {
      if ((d.kind === "fn" || d.kind === "composition") && d.body) {
        const scope = new Set<string>(d.params.map((p) => p.name));
        for (const p of d.params) if (p.type) this.checkTypeExpr(p.type);
        // Type annotations on local declarations are checked here; checkDeclTypes
        // only sees top-level declarations.
        this.checkStmtTypes(d.body);
        this.collectNames(d.body, scope);
        const prevLocals = this.locals;
        const prevVar = this.varTypes;
        this.locals = scope;
        this.varTypes = new Map();
        this.checkStmt(d.body, file);
        this.locals = prevLocals;
        this.varTypes = prevVar;
      }
    }
    return this.diags;
  }

  private signatureFromFn(d: Extract<Decl, { kind: "fn" }>): FuncDef {
    const params = d.params.map((p) => ({ name: p.name, optional: !!p.default }));
    let ret = "unknown";
    if (d.retType && d.retType.kind === "named") ret = d.retType.name;
    return { params, ret };
  }

  private resolveImport(d: Extract<Decl, { kind: "import" }>, file: string, into: Set<string>) {
    if (d.from && d.from.endsWith(".vy")) {
      const info = this.loader(d.from, file);
      if (info) {
        for (const n of info.names) { into.add(n); this.userFuncs.set(n, info.funcs.get(n) ?? { params: [], ret: "unknown" }); }
        this.checkImported(info);
      } else {
        // An error, not a warning: a missing module means the composition the program
        // calls either does not exist or is not what the author wrote. Letting it
        // through produced programs that compile and then render something else.
        this.err(
          "IMPORT_UNRESOLVED",
          `Could not resolve module '${d.from}' — the path is relative to the importing file and must include .vy`,
          d.span,
        );
      }
    }
    // namespace imports (import veyra.core) rely on STDLIB qualified funcs; no extra symbols needed.
  }

  /**
   * Type-check a module that was imported.
   *
   * The checker used to stop at the entry file, so a field typo inside `lib.vy` produced
   * no diagnostic at all: the program compiled and then rendered something wrong. A
   * fresh Checker per module keeps one file's globals out of another's, and the seen set
   * stops mutually importing files from recursing forever.
   */
  private checkImported(info: ModuleInfo) {
    if (!info.program) return;
    const name = info.file ?? "(imported)";
    if (this.seenModules.has(name)) return;
    this.seenModules.add(name);
    const nested = new Checker(this.loader);
    nested.seenModules = this.seenModules;
    this.diags.push(...nested.check(info.program, name));
  }

  // ---------- type annotations ----------
  /** Validate every `: Type` annotation appearing inside a statement tree. */
  private checkStmtTypes(s: Stmt) {
    if (!s) return;
    switch (s.kind) {
      case "const": case "let":
        if (s.type) this.checkTypeExpr(s.type);
        break;
      case "block": s.statements.forEach((x) => this.checkStmtTypes(x)); break;
      case "if": this.checkStmtTypes(s.then); if (s.else) this.checkStmtTypes(s.else); break;
      case "for":
        if (s.init) this.checkStmtTypes(s.init);
        if (s.update) this.checkStmtTypes(s.update);
        this.checkStmtTypes(s.body);
        break;
      case "while": this.checkStmtTypes(s.body); break;
      case "match": s.arms.forEach((a) => this.checkStmtTypes(a.body)); break;
      case "assign": this.checkLambdaTypes(s.value); break;
      case "expr": this.checkLambdaTypes(s.expr); break;
      case "return": if (s.value) this.checkLambdaTypes(s.value); break;
    }
  }

  /** Lambdas carry their own parameter/return annotations (e.g. `fn (p: float)`). */
  private checkLambdaTypes(e: Expr) {
    if (!e) return;
    if (e.kind === "lambda") {
      for (const p of e.params) if (p.type) this.checkTypeExpr(p.type);
      if (e.retType) this.checkTypeExpr(e.retType);
      this.checkStmtTypes(e.body);
      return;
    }
    if (e.kind === "call") { this.checkLambdaTypes(e.callee); e.args.forEach((a) => this.checkLambdaTypes(a.value)); return; }
    if (e.kind === "member") { this.checkLambdaTypes(e.object); return; }
    if (e.kind === "array") { e.items.forEach((i) => this.checkLambdaTypes(i)); return; }
    if (e.kind === "struct" || e.kind === "object") { e.fields.forEach((f) => this.checkLambdaTypes(f.value)); return; }
    if (e.kind === "binary") { this.checkLambdaTypes(e.left); this.checkLambdaTypes(e.right); return; }
    if (e.kind === "unary") { this.checkLambdaTypes(e.operand); return; }
    if (e.kind === "paren") { this.checkLambdaTypes(e.inner); return; }
    if (e.kind === "ternary") { this.checkLambdaTypes(e.cond); this.checkLambdaTypes(e.then); this.checkLambdaTypes(e.else); return; }
  }

  private checkDeclTypes(d: Decl) {
    if (d.kind === "const" || d.kind === "let") { if (d.type) this.checkTypeExpr(d.type); }
    if (d.kind === "fn") { for (const p of d.params) if (p.type) this.checkTypeExpr(p.type); if (d.retType) this.checkTypeExpr(d.retType); }
    if (d.kind === "type" || d.kind === "struct" || d.kind === "enum") { /* name registered */ }
  }
  private checkTypeExpr(t: any) {
    if (!t) return;
    if (t.kind === "named") this.checkTypeName(t.name, t.span);
    else if (t.kind === "optional" || t.kind === "array" || t.kind === "ref" || t.kind === "paren") this.checkTypeExpr(t.inner);
    else if (t.kind === "union") t.types.forEach((x: any) => this.checkTypeExpr(x));
    else if (t.kind === "generic") { this.checkTypeName(t.name, t.span); t.args.forEach((x: any) => this.checkTypeExpr(x)); }
  }
  private checkTypeName(name: string, span?: SrcSpan) {
    if (!STDLIB.types.has(name) && !this.userFuncs.has(name) && !this.globals.has(name)) {
      this.err("UNKNOWN_TYPE", `Unknown type '${name}'`, span);
    }
  }

  // ---------- name collection for function scopes ----------
  private collectNames(s: Stmt, scope: Set<string>) {
    if (!s) return;
    if (s.kind === "const" || s.kind === "let") scope.add(s.name);
    else if (s.kind === "block") s.statements.forEach((x) => this.collectNames(x, scope));
    else if (s.kind === "if") { this.collectNames(s.then, scope); if (s.else) this.collectNames(s.else, scope); }
    else if (s.kind === "for") { if (s.ident) scope.add(s.ident); this.collectNames(s.body, scope); if (s.init) this.collectNames(s.init, scope); }
    else if (s.kind === "while") this.collectNames(s.body, scope);
    else if (s.kind === "match") s.arms.forEach((a) => this.collectNames(a.body, scope));
    else if (s.kind === "assign") { /* target may declare nothing */ }
  }

  // ---------- statement checking ----------
  private checkStmt(s: Stmt, file: string) {
    switch (s.kind) {
      case "block": s.statements.forEach((x) => this.checkStmt(x, file)); break;
      case "const": case "let":
        if (s.value) { const t = this.checkExpr(s.value, file); if (s.value.kind === "ident" || s.value.kind === "struct" || s.value.kind === "call") this.varTypes.set(s.name, t); }
        break;
      case "if": this.checkExpr(s.cond, file); this.checkStmt(s.then, file); if (s.else) this.checkStmt(s.else, file); break;
      case "for":
        if (s.variant === "iter" && s.iterable) this.checkExpr(s.iterable, file);
        if (s.init) this.checkStmt(s.init, file);
        if (s.cond) this.checkExpr(s.cond, file);
        if (s.update) this.checkStmt(s.update, file);
        this.checkStmt(s.body, file);
        break;
      case "while": this.checkExpr(s.cond, file); this.checkStmt(s.body, file); break;
      case "return": if (s.value) this.checkExpr(s.value, file); break;
      case "break": case "continue": break;
      case "match": this.checkExpr(s.expr, file); s.arms.forEach((a) => { this.checkExpr(a.pattern, file); this.checkStmt(a.body, file); }); break;
      case "expr": this.checkExpr(s.expr, file); break;
      case "assign": {
        this.checkExpr(s.target, file);
        const vt = this.checkExpr(s.value, file);
        // `@animatable` only constrains animation bindings; plain assignments
        // (`img.mask = Mask.ellipse(...)`) are not animations at all.
        if (vt === "Animation") this.checkAnimatable(s.target, vt, file);
        break;
      }
    }
  }

  // ---------- expression checking ----------
  private checkAnimatable(target: Expr, _vt: string, file: string) {
    // Determine the animated property name from a member chain.
    const names: string[] = [];
    let cur: Expr | undefined = target;
    while (cur && cur.kind === "member") { names.unshift(cur.name); cur = cur.object; }
    if (names.length === 0) return;
    let prop = names[names.length - 1];
    if (VECTOR_COMPONENTS.has(prop) && names.length >= 2) prop = names[names.length - 2];
    if (prop && !ANIMATABLE.has(prop)) {
      this.warn("ANIM_NOT_ANIMATABLE", `Property '${prop}' is not marked @animatable; animation may be ignored at runtime`, target.span);
    }
  }

  private checkExpr(e: Expr, file: string): string {
    switch (e.kind) {
      case "int": case "float": return "number";
      case "string": case "rawstring": return "string";
      case "bool": return "bool";
      case "null": return "null";
      case "duration": return "Duration";
      case "rate": return "Rate";
      case "angle": return "Angle";
      case "byterate": return "ByteRate";
      case "resolution": return "Resolution";
      case "this": return "unknown";
      case "ident": {
        const n = e.name;
        if (STDLIB.types.has(n) || this.locals.has(n) || this.globals.has(n) || this.userFuncs.has(n)) {
          if (STDLIB.types.has(n)) return n;
          if (this.locals.has(n) && this.varTypes.has(n)) return this.varTypes.get(n)!;
          if (this.userFuncs.has(n)) return "fn";
          return "unknown";
        }
        this.err("UNKNOWN_IDENT", `Unknown identifier '${n}'`, e.span);
        return "unknown";
      }
      case "member": {
        const obj = e.object;
        if (obj.kind === "ident" && STDLIB.types.has(obj.name)) {
          // enum member access: Enum.Member
          const td = STDLIB.types.get(obj.name);
          if (td?.kind === "enum" && !td.members!.includes(e.name)) {
            this.warn("UNKNOWN_ENUM_MEMBER", `Enum '${obj.name}' has no member '${e.name}'`, e.span);
          }
          return obj.name;
        }
        return this.checkExpr(obj, file);
      }
      case "call": {
        const f = this.resolveCallee(e.callee, file);
        // arity
        if (f) {
          const min = f.params.filter((p) => !p.optional).length;
          const max = f.params.length;
          const n = e.args.length;
          if (n < min || n > max) {
            this.err("ARG_COUNT", `Call expects ${min === max ? max : min + ".." + max} argument(s), got ${n}`, e.span);
          }
        } else if (e.callee.kind === "ident") {
          // A bare `SomeName(...)` that resolves to nothing is a typo, not a method on
          // an unknown receiver. That used to be a warning, which let a program with an
          // undefined constructor or function compile "successfully" and render garbage.
          this.err(
            "UNKNOWN_IDENT",
            `Unknown function or type '${e.callee.name}'`,
            e.callee.span,
          );
        } else {
          // Methods on values we could not type (e.g. a clip whose producer failed to
          // resolve) are genuinely ambiguous; stay a warning so one bad type does not
          // cascade into dozens of errors.
          this.warn("CALL_UNRESOLVED", `Could not resolve call target`, e.span);
        }
        e.args.forEach((a) => this.checkExpr(a.value, file));
        return f?.ret ?? "unknown";
      }
      case "index": this.checkExpr(e.object, file); this.checkExpr(e.index, file); if (e.end) this.checkExpr(e.end, file); return "unknown";
      case "unary": return this.checkExpr(e.operand, file);
      case "paren": return this.checkExpr(e.inner, file);
      case "ternary": this.checkExpr(e.cond, file); const t = this.checkExpr(e.then, file); this.checkExpr(e.else, file); return t;
      case "object": e.fields.forEach((f) => this.checkExpr(f.value, file)); return "object";
      case "struct": return this.checkStruct(e, file);
      case "array": e.items.forEach((i) => this.checkExpr(i, file)); return "array";
      case "keyframes": e.keyframes.forEach((k) => { this.checkExpr(k.time, file); this.checkExpr(k.value, file); }); if (e.easing) this.checkExpr(e.easing, file); return "Animation";
      case "animate": Object.values(e.fields).forEach((v) => this.checkExpr(v, file)); return "Animation";
      case "lambda": this.checkStmt(e.body, file); return "fn";
      case "binary": {
        const lt = this.checkExpr(e.left, file);
        const rt = this.checkExpr(e.right, file);
        if ((e.op === "+" || e.op === "-") && UNIT_TYPES.has(lt) !== UNIT_TYPES.has(rt) &&
            (UNIT_TYPES.has(lt) || UNIT_TYPES.has(rt)) && (lt === "number" || rt === "number")) {
          this.err("UNIT_MISMATCH", `Operator '${e.op}' mixes a unit type (${UNIT_TYPES.has(lt) ? lt : rt}) with a unitless number`, e.span);
        }
        return "number";
      }
    }
    return "unknown";
  }

  private checkStruct(e: Extract<Expr, { kind: "struct" }>, file: string): string {
    for (const f of e.fields) this.checkExpr(f.value, file);
    const td = STDLIB.types.get(e.typeName);
    if (td && td.kind === "record") {
      const known = td.fields ?? {};
      const required = td.required ?? [];
      const present = new Set(e.fields.map((f) => f.name));
      for (const f of e.fields) {
        // A misspelled field is silently dropped by the lowerer, so the property the
        // author asked for simply would not exist. That has to be an error: the
        // program does not mean what it says.
        if (!(f.name in known)) this.err("UNKNOWN_FIELD", `Type '${e.typeName}' has no field '${f.name}'`, f.span);
      }
      for (const r of required) {
        if (!present.has(r)) this.err("MISSING_FIELD", `Type '${e.typeName}' requires field '${r}'`, e.span);
      }
    } else if (td && td.kind !== "alias") {
      // not a record type; allow call-equivalence only for known record/alias
    }
    return e.typeName;
  }

  private resolveCallee(callee: Expr, file: string): FuncDef | undefined {
    if (callee.kind === "ident") {
      return STDLIB.funcs.get(callee.name) ?? this.userFuncs.get(callee.name);
    }
    if (callee.kind === "member") {
      const obj = callee.object;
      // Namespace/enum call: `Asset.loadVideo`, `Shape.circle`, `Effect.blur`.
      // These are keyed by the literal qualifier in the stdlib, independent of
      // whether `Asset`/`Shape` are themselves declared types.
      if (obj.kind === "ident") {
        const qualified = STDLIB.funcs.get(obj.name + "." + callee.name);
        if (qualified) return qualified;
        const objType = STDLIB.types.has(obj.name) ? obj.name : this.varTypes.get(obj.name) ?? "unknown";
        return STDLIB.funcs.get(objType + "." + callee.name);
      }
      const objType = this.checkExpr(obj, file);
      return STDLIB.funcs.get(objType + "." + callee.name);
    }
    return undefined;
  }
}
