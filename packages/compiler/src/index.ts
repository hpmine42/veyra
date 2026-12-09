// Veyra compiler entrypoint (M0): orchestrates lexing, parsing, semantic/type
// checking, IR lowering, and JSON-Schema validation of the IR.

import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import Ajv from "ajv";

import { lex } from "./lexer.ts";
import { Parser, ParseError } from "./parser.ts";
import { Checker, ModuleLoader, ModuleInfo } from "./typecheck.ts";
import { lower } from "./lower.ts";
import type { Diagnostic, VeyraIR } from "../../core/src/types.ts";
import type { Program } from "./ast.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = resolve(__dirname, "../../../VEYRA_IR_SCHEMA.json");

export interface CompileResult {
  ir: VeyraIR | null;
  diagnostics: Diagnostic[];
  schemaValid?: boolean;
  schemaErrors?: string[];
}

const moduleCache = new Map<string, ModuleInfo>();

export function makeLoader(baseDir: string): ModuleLoader {
  return (importPath: string, fromFile: string): ModuleInfo | null => {
    if (!importPath.endsWith(".vy")) return null;
    const base = fromFile ? dirname(resolve(baseDir, fromFile)) : baseDir;
    const resolved = resolve(base, importPath);
    if (!existsSync(resolved)) return null;
    if (moduleCache.has(resolved)) return moduleCache.get(resolved)!;
    try {
      const src = readFileSync(resolved, "utf8");
      const tokens = lex(src, resolved);
      const parser = new Parser(tokens, resolved);
      const prog = parser.parse();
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
      const info: ModuleInfo = { names, funcs };
      moduleCache.set(resolved, info);
      return info;
    } catch {
      return null;
    }
  };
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
      const info = loader(d.from, file);
      if (info) {
        // re-parse the module to get its exported decls (cached parse)
        const base = file ? dirname(resolve(".", file)) : ".";
        const resolved = resolve(base, d.from);
        try {
          const src = readFileSync(resolved, "utf8");
          const tokens = lex(src, resolved);
          const p = new Parser(tokens, resolved);
          const mp = p.parse();
          for (const md of mp.declarations) {
            if ((md as any).exported && (md.kind === "fn" || md.kind === "composition")) added.push(md);
          }
        } catch { /* ignore */ }
      }
    }
  }
  if (!added.length) return prog;
  return { declarations: [...prog.declarations, ...added] };
}

// The vyir/1 schema is loaded and compiled ONCE. Compiling it per file makes Ajv
// complain about the duplicate $id and costs a parse of the schema per source.
let irValidator: ReturnType<Ajv["compile"]> | null = null;

function getIRValidator() {
  if (!irValidator) {
    const ajv = new Ajv({ allErrors: true, strict: false });
    // `created` uses format "date-time"; without ajv-formats Ajv only warns,
    // but silencing it keeps validator output clean and deterministic.
    ajv.addFormat("date-time", /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
    const schema = JSON.parse(readFileSync(SCHEMA_PATH, "utf8"));
    irValidator = ajv.compile(schema);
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
