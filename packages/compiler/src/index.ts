// Veyra compiler entrypoint: orchestrates lexing, parsing, semantic/type checking,
// IR lowering, and JSON-Schema validation of the IR.
//
// PLATFORM NOTE. This module must run in both Node and the browser (the web
// playground compiles in a Web Worker), so it does NOT import `node:fs` at the top
// level. Filesystem access lives in `node-io.ts`, which is only imported by the
// CLI. Anything the browser needs to supply — module sources, the schema — enters
// through a loader or through `setIRSchema()`.

import Ajv from "ajv";

import { lex } from "./lexer.ts";
import { Parser, ParseError } from "./parser.ts";
import { Checker, ModuleLoader, ModuleInfo } from "./typecheck.ts";
import { lower } from "./lower.ts";
import type { Diagnostic, VeyraIR } from "../../core/src/types.ts";
import type { Program } from "./ast.ts";
import schemaDocument from "../../../VEYRA_IR_SCHEMA.json" with { type: "json" };

export interface CompileResult {
  ir: VeyraIR | null;
  diagnostics: Diagnostic[];
  schemaValid?: boolean;
  schemaErrors?: string[];
}

/**
 * Parsed programs of `.vy` modules, keyed by `fromFile::importPath`.
 * `compile()` uses this to pull in imported declarations; without it the compiler
 * would have to re-read module files, which is both slow and impossible in a browser.
 */
const modulePrograms = new Map<string, Program>();

/** Describe the exported declarations of a program (what a module provides). */
export function describeExports(prog: Program): ModuleInfo {
  const names = new Set<string>();
  const funcs = new Map<string, any>();
  for (const d of prog.declarations) {
    if ((d as any).exported && (d.kind === "fn" || d.kind === "composition")) {
      names.add(d.name);
      const params = (d as any).params?.map((p: any) => ({ name: p.name })) ?? [];
      const ret = (d as any).retType?.kind === "named" ? (d as any).retType.name : "unknown";
      funcs.set(d.name, { params, ret });
    }
  }
  return { names, funcs };
}

/**
 * Build a ModuleLoader from a source resolver.
 *
 * The resolver returns the text of an imported module, or null when it cannot be
 * found. Node supplies a filesystem resolver (`makeNodeLoader` in node-io.ts); the
 * browser supplies one backed by the file the user pasted or fetched.
 */
export function makeLoaderFromResolver(
  resolveSource: (importPath: string, fromFile: string) => string | null,
): ModuleLoader {
  // Parsed modules are cached per loader, keyed by path AND by the source text that
  // produced them. The cache used to be module-global and keyed by path alone, so
  // editing an imported file and recompiling kept serving the first version — in an
  // editor that is the difference between working and lying.
  const parsed = new Map<string, { source: string; program: Program }>();

  return (importPath: string, fromFile: string): ModuleInfo | null => {
    if (!importPath.endsWith(".vy")) return null;
    const key = `${fromFile}::${importPath}`;
    const src = resolveSource(importPath, fromFile);
    if (src === null) return null;

    const cached = parsed.get(key);
    if (cached && cached.source === src) {
      modulePrograms.set(key, cached.program);
      return { ...describeExports(cached.program), program: cached.program, file: importPath };
    }

    try {
      const tokens = lex(src, importPath);
      const parser = new Parser(tokens, importPath);
      const prog = parser.parse();
      parsed.set(key, { source: src, program: prog });
      modulePrograms.set(key, prog);
      return { ...describeExports(prog), program: prog, file: importPath };
    } catch {
      return null;
    }
  };
}

/** A loader for a single-file program: imports never resolve. */
export function makeNullLoader(): ModuleLoader {
  return () => null;
}

export function compile(source: string, file: string, loader: ModuleLoader, schemaValidate = true): CompileResult {
  const diagnostics: Diagnostic[] = [];

  let tokens;
  try {
    tokens = lex(source, file);
  } catch (e: any) {
    diagnostics.push({ code: "LEX_ERROR", severity: "error", message: e.message, span: undefined, notes: [] });
    return { ir: null, diagnostics };
  }

  const parser = new Parser(tokens, file);
  let program: Program;
  try {
    program = parser.parse();
  } catch (e: any) {
    const code = e instanceof ParseError ? e.code : "PARSE_ERROR";
    const span = e instanceof ParseError ? e.span : undefined;
    diagnostics.push({ code, severity: "error", message: e.message, span, notes: [] });
    for (const d of parser.diagnostics) diagnostics.push({ code: d.code, severity: "error", message: d.message, span: d.span });
    return { ir: null, diagnostics };
  }

  // Semantic + type check
  const checker = new Checker(loader);
  diagnostics.push(...checker.check(program, file));

  // Lower to IR. For lowering, append imported exported decls so user fns /
  // compositions defined in other modules are callable.
  const lowerProg = appendImportedDecls(program, loader, file);
  const { ir, diagnostics: ldiags } = lower(lowerProg, file);
  diagnostics.push(...ldiags);

  let schemaValid: boolean | undefined;
  let schemaErrors: string[] | undefined;
  if (ir && schemaValidate) {
    const res = validateIR(ir);
    schemaValid = res.valid;
    schemaErrors = res.errors;
    if (!res.valid) for (const m of res.errors) diagnostics.push({ code: "IR_SCHEMA", severity: "error", message: m, notes: [] });
  }

  return { ir, diagnostics, schemaValid, schemaErrors };
}

function appendImportedDecls(prog: Program, loader: ModuleLoader, file: string): Program {
  const added: any[] = [];
  for (const d of prog.declarations) {
    if (d.kind === "import" && d.from && d.from.endsWith(".vy")) {
      // Ask the loader to resolve it (parses and caches), then read the cached
      // program. No filesystem access, so this works in a web worker too.
      loader(d.from, file);
      const mp = modulePrograms.get(`${file}::${d.from}`);
      if (!mp) continue;
      for (const md of mp.declarations) {
        if ((md as any).exported && (md.kind === "fn" || md.kind === "composition")) added.push(md);
      }
    }
  }
  if (!added.length) return prog;
  return { declarations: [...prog.declarations, ...added] };
}

// The vyir/1 schema is compiled ONCE (per schema document). Compiling it per file
// makes Ajv complain about the duplicate $id and costs a parse per source.
let irValidator: ReturnType<Ajv["compile"]> | null = null;
let irSchema: unknown = schemaDocument;

/**
 * Override the IR schema. The bundled VEYRA_IR_SCHEMA.json is the default; this
 * exists for tests and for consumers that ship the schema separately.
 */
export function setIRSchema(schema: unknown): void {
  irSchema = schema;
  irValidator = null;
}

function getIRValidator() {
  if (!irValidator) {
    const ajv = new Ajv({ allErrors: true, strict: false });
    // `created` uses format "date-time"; without ajv-formats Ajv only warns,
    // but silencing it keeps validator output clean and deterministic.
    ajv.addFormat("date-time", /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
    irValidator = ajv.compile(irSchema as object);
  }
  return irValidator;
}

export function validateIR(ir: VeyraIR): { valid: boolean; errors: string[] } {
  try {
    const validate = getIRValidator();
    const ok = validate(ir);
    if (ok) return { valid: true, errors: [] };
    return { valid: false, errors: (validate.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message}`) };
  } catch (e: any) {
    return { valid: false, errors: ["schema load error: " + e.message] };
  }
}
