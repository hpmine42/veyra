// Veyra recursive-descent parser. Faithful to VEYRA_GRAMMAR.ebnf.
// This is the M0 reference parser; the production parser will be Chevrotain-
// generated from the same grammar (see VEYRA_ARCHITECTURE.md §3.1).

import { Token, TokType, isUnitWord } from "./lexer.ts";
import {
  Program, Decl, Stmt, Expr, TypeExpr, Param, Field, EnumMember,
  Arg, FieldInit, Keyframe, SrcSpan, ForStmt,
} from "./ast.ts";

export class ParseError extends Error {
  constructor(public code: string, message: string, public span: SrcSpan) {
    super(message);
  }
}

const DURATION_UNITS: Record<string, number> = { s: 1, ms: 0.001, min: 60, h: 3600 };
const RATE_UNITS: Record<string, number> = { fps: 1, Hz: 1, kHz: 1000 };
const ANGLE_UNITS: Record<string, number> = { deg: Math.PI / 180, rad: 1 };

export class Parser {
  private pos = 0;
  diagnostics: { code: string; message: string; span: SrcSpan }[] = [];

  constructor(private tokens: Token[], private file = "<input>") {}

  private get cur(): Token { return this.tokens[this.pos]; }
  private peek(n = 0): Token { return this.tokens[this.pos + n]; }
  private at(type: TokType): boolean { return this.cur.type === type; }
  private atKw(kw: string): boolean { return this.cur.type === "keyword" && this.cur.value === kw; }
  private atIdent(name: string): boolean { return this.cur.type === "ident" && this.cur.value === name; }

  private next(): Token { return this.tokens[this.pos++]; }
  private spanFrom(t: Token): SrcSpan {
    const last = this.tokens[this.pos - 1];
    const endCol = last.col + Math.max(1, last.value.length) - 1;
    return { file: this.file, startLine: t.line, startCol: t.col, endLine: last.line, endCol };
  }
  private fail(code: string, msg: string, t: Token): never {
    const span: SrcSpan = { file: this.file, startLine: t.line, startCol: t.col, endLine: t.line, endCol: t.col };
    const d = { code, message: msg, span };
    this.diagnostics.push(d);
    throw new ParseError(code, msg, span);
  }
  private expect(type: TokType, what = type): Token {
    if (this.cur.type !== type) this.fail("PARSE_EXPECT", `Expected '${what}' but found '${this.cur.value || this.cur.type}'`, this.cur);
    return this.next();
  }
  private startsExpression(): boolean {
    switch (this.cur.type) {
      case "ident": case "int": case "float": case "string": case "rawstring":
      case "lparen": case "lbracket": case "lbrace": case "minus": case "plus":
        return true;
      case "keyword": {
        const kw = this.cur.value;
        return kw === "this" || kw === "true" || kw === "false" || kw === "null" || kw === "fn";
      }
      default:
        return false;
    }
  }

  // Object/struct field names are identifiers; reserved words are accepted here
  // because library records use names such as `type`, `from`, `to`, `duration`.
  private fieldName(): string {
    if (this.at("ident") || this.at("keyword")) return this.next().value;
    this.fail("PARSE_FIELD", `Expected field name but found '${this.cur.value || this.cur.type}'`, this.cur);
  }
  private moduleSegment(): string {
    if (this.at("ident") || this.at("keyword")) return this.next().value;
    this.fail("PARSE_IMPORT", `Expected module path segment but found '${this.cur.value || this.cur.type}'`, this.cur);
  }
  private expectKw(kw: string): Token {
    if (!this.atKw(kw)) this.fail("PARSE_EXPECT", `Expected keyword '${kw}'`, this.cur);
    return this.next();
  }
  // M0 reference parser: semicolons are OPTIONAL (automatic semicolon insertion,
  // as promised by VEYRA_GRAMMAR.ebnf §10). A statement that is syntactically
  // complete may be terminated either by ';' or by the end of the line/block.
  // Strict mode (reserved for validating AI-generated code) will require ';'.
  private semi() { if (this.at("semi")) this.next(); }

  parse(): Program {
    const declarations: Decl[] = [];
    while (!this.at("eof")) {
      declarations.push(this.parseTopDecl());
    }
    return { declarations };
  }

  // ---------- top-level ----------
  private parseTopDecl(): Decl {
    if (this.atKw("import")) return this.parseImport();
    if (this.atKw("export")) {
      this.next();
      const d = this.parseTopDecl();
      (d as any).exported = true;
      return d;
    }
    if (this.atKw("const") || this.atKw("let")) return this.parseVarDecl();
    if (this.atKw("fn")) return this.parseFn();
    if (this.atKw("type")) return this.parseTypeDecl();
    if (this.atKw("struct")) return this.parseStruct();
    if (this.atKw("enum")) return this.parseEnum();
    if (this.atKw("project")) return this.parseProject();
    if (this.atKw("composition")) return this.parseComposition();
    // Module-level expression/assignment statements (VEYRA_EXAMPLES Example 10).
    // They are not declarations, so they are kept as a `stmt` declaration node.
    if (this.startsExpression()) return { kind: "stmt", stmt: this.parseStmt(), span: undefined };
    this.fail("PARSE_TOP", `Unexpected top-level token '${this.cur.value}'`, this.cur);
  }

  private parseImport(): Decl {
    const t = this.cur;
    this.next(); // import
    if (this.at("lbrace")) {
      this.next();
      const names: string[] = [];
      do {
        if (!this.at("ident")) this.fail("PARSE_IMPORT", "Expected identifier in import list", this.cur);
        names.push(this.next().value);
      } while (this.at("comma") && this.next());
      this.expect("rbrace");
      this.expectKw("from");
      const from = this.expect("string").value;
      this.semi();
      return { kind: "import", names, from, span: this.spanFrom(t) };
    }
    // qualified name. Module path segments are identifiers, but a segment may be
    // spelled like a reserved word (e.g. `import veyra.export;` — VEYRA_EXAMPLES
    // Example 10). Dotted paths are therefore read segment-wise permissively.
    let qual = this.moduleSegment();
    while (this.at("dot")) { this.next(); qual += "." + this.moduleSegment(); }
    let alias: string | undefined;
    if (this.atKw("as")) { this.next(); alias = this.expect("ident").value; }
    this.semi();
    return { kind: "import", qualified: qual, alias, span: this.spanFrom(t) };
  }

  private parseVarDecl(): Extract<Decl, { kind: "const" | "let" }> {
    const t = this.cur;
    const kw = this.next().value; // const | let
    const name = this.expect("ident").value;
    let type: TypeExpr | undefined;
    if (this.at("colon")) { this.next(); type = this.parseTypeExpr(); }
    let value: Expr | undefined;
    if (this.at("assign")) { this.next(); value = this.parseExpr(); }
    this.semi();
    return { kind: kw as "const" | "let", name, type, value, span: this.spanFrom(t) };
  }

  private parseFn(): Decl {
    const t = this.cur;
    this.next(); // fn
    const name = this.expect("ident").value;
    this.expect("lparen");
    const params: Param[] = [];
    if (!this.at("rparen")) {
      do {
        const pname = this.expect("ident").value;
        let ptype: TypeExpr | undefined;
        let def: Expr | undefined;
        if (this.at("colon")) { this.next(); ptype = this.parseTypeExpr(); }
        if (this.at("assign")) { this.next(); def = this.parseExpr(); }
        params.push({ name: pname, type: ptype, default: def });
      } while (this.at("comma") && this.next());
    }
    this.expect("rparen");
    let retType: TypeExpr | undefined;
    if (this.at("colon")) { this.next(); retType = this.parseTypeExpr(); }
    const body = this.parseBlock();
    return { kind: "fn", name, params, retType, body, span: this.spanFrom(t) };
  }

  private parseTypeDecl(): Decl {
    const t = this.cur;
    this.next(); // type
    const name = this.expect("ident").value;
    this.expect("assign");
    const type = this.parseTypeExpr();
    this.semi();
    return { kind: "type", name, type, span: this.spanFrom(t) };
  }

  private parseStruct(): Decl {
    const t = this.cur;
    this.next(); // struct
    const name = this.expect("ident").value;
    this.expect("lbrace");
    const fields: Field[] = [];
    while (!this.at("rbrace")) {
      const ft = this.cur;
      const fname = this.expect("ident").value;
      this.expect("colon");
      const ftype = this.parseTypeExpr();
      this.semi();
      fields.push({ name: fname, type: ftype, span: this.spanFrom(ft) });
    }
    this.expect("rbrace");
    return { kind: "struct", name, fields, span: this.spanFrom(t) };
  }

  private parseEnum(): Decl {
    const t = this.cur;
    this.next(); // enum
    const name = this.expect("ident").value;
    this.expect("lbrace");
    const members: EnumMember[] = [];
    while (!this.at("rbrace")) {
      const mt = this.cur;
      const mname = this.expect("ident").value;
      let val: Expr | undefined;
      if (this.at("assign")) { this.next(); val = this.parseExpr(); }
      members.push({ name: mname, value: val, span: this.spanFrom(mt) });
      if (this.at("comma")) this.next();
    }
    this.expect("rbrace");
    return { kind: "enum", name, members, span: this.spanFrom(t) };
  }

  private parseProject(): Decl {
    const t = this.cur;
    this.next(); // project
    const name = this.expect("string").value;
    this.expect("lbrace");
    const settings: FieldInit[] = [];
    while (!this.at("rbrace")) {
      const st = this.cur;
      const sname = this.expect("ident").value;
      this.expect("colon");
      const sval = this.parseExpr();
      this.semi();
      settings.push({ name: sname, value: sval, span: this.spanFrom(st) });
    }
    this.expect("rbrace");
    return { kind: "project", name, settings, span: this.spanFrom(t) };
  }

  private parseComposition(): Decl {
    const t = this.cur;
    this.next(); // composition
    const name = this.expect("ident").value;
    const params: Param[] = [];
    if (this.at("lparen")) {
      this.next();
      if (!this.at("rparen")) {
        do {
          const pname = this.expect("ident").value;
          let ptype: TypeExpr | undefined;
          if (this.at("colon")) { this.next(); ptype = this.parseTypeExpr(); }
          params.push({ name: pname, type: ptype });
        } while (this.at("comma") && this.next());
      }
      this.expect("rparen");
    }
    const body = this.parseBlock();
    return { kind: "composition", name, params, body, span: this.spanFrom(t) };
  }

  // ---------- statements ----------
  private parseBlock(): Stmt {
    const t = this.cur;
    this.expect("lbrace");
    const statements: Stmt[] = [];
    while (!this.at("rbrace")) statements.push(this.parseStmt());
    this.expect("rbrace");
    return { kind: "block", statements, span: this.spanFrom(t) };
  }

  private parseStmt(): Stmt {
    if (this.at("lbrace")) return this.parseBlock();
    if (this.atKw("const") || this.atKw("let")) {
      const d = this.parseVarDecl();
      // Decl and Stmt share the same const/let shape; narrow it for the Stmt union.
      return { kind: d.kind as "const" | "let", name: d.name, type: d.type, value: d.value, span: d.span };
    }
    if (this.atKw("return")) {
      const t = this.next();
      let value: Expr | undefined;
      if (!this.at("semi")) value = this.parseExpr();
      this.semi();
      return { kind: "return", value, span: this.spanFrom(t) };
    }
    if (this.atKw("break")) { const t = this.next(); this.semi(); return { kind: "break", span: this.spanFrom(t) }; }
    if (this.atKw("continue")) { const t = this.next(); this.semi(); return { kind: "continue", span: this.spanFrom(t) }; }
    if (this.atKw("if")) return this.parseIf();
    if (this.atKw("for")) return this.parseFor();
    if (this.atKw("while")) return this.parseWhile();
    if (this.atKw("match")) return this.parseMatch();

    // expression or assignment
    const t = this.cur;
    const expr = this.parseExpr();
    if (this.at("assign") || this.at("pluseq") || this.at("minuseq") || this.at("stareq") || this.at("slasheq") || this.at("percenteq")) {
      const op = this.next().value;
      const value = this.parseExpr();
      this.semi();
      return { kind: "assign", target: expr, op, value, span: this.spanFrom(t) };
    }
    if (this.at("semi")) { this.next(); return { kind: "expr", expr, span: this.spanFrom(t) }; }
    // ASI: a bare expression statement is complete at a line end / before '}'.
    const last = this.tokens[this.pos - 1];
    const cur = this.cur;
    if (last && cur && (cur.line > last.line || cur.type === "rbrace" || cur.type === "eof")) {
      return { kind: "expr", expr, span: this.spanFrom(t) };
    }
    this.fail("PARSE_STMT", `Unexpected token in statement: '${this.cur.value}'`, this.cur);
  }

  private parseIf(): Stmt {
    const t = this.cur;
    this.next(); // if
    this.expect("lparen");
    const cond = this.parseExpr();
    this.expect("rparen");
    const then = this.parseStmt();
    let els: Stmt | undefined;
    if (this.atKw("else")) { this.next(); els = this.parseStmt(); }
    return { kind: "if", cond, then, else: els, span: this.spanFrom(t) };
  }

  private parseFor(): Stmt {
    const t = this.cur;
    this.next(); // for
    this.expect("lparen");
    let stmt: ForStmt;
    if (this.at("ident") && this.peek(1).type === "keyword" && this.peek(1).value === "in") {
      const ident = this.next().value;
      this.next(); // in
      const iterable = this.parseExpr();
      this.expect("rparen");
      const body = this.parseStmt();
      stmt = { kind: "for", variant: "iter", ident, iterable, body, span: this.spanFrom(t) };
    } else {
      let init: Stmt | undefined;
      if (!this.at("semi")) init = this.parseStmt();
      else this.next();
      let cond: Expr | undefined;
      if (!this.at("semi")) cond = this.parseExpr();
      this.semi();
      let update: Stmt | undefined;
      if (!this.at("rparen")) update = this.parseStmt();
      else this.next();
      this.expect("rparen");
      const body = this.parseStmt();
      stmt = { kind: "for", variant: "cstyle", init, cond, update, body, span: this.spanFrom(t) };
    }
    return stmt;
  }

  private parseWhile(): Stmt {
    const t = this.cur;
    this.next(); // while
    this.expect("lparen");
    const cond = this.parseExpr();
    this.expect("rparen");
    const body = this.parseStmt();
    return { kind: "while", cond, body, span: this.spanFrom(t) };
  }

  private parseMatch(): Stmt {
    const t = this.cur;
    this.next(); // match
    this.expect("lparen");
    const expr = this.parseExpr();
    this.expect("rparen");
    this.expect("lbrace");
    const arms: { pattern: Expr; body: Stmt }[] = [];
    while (!this.at("rbrace")) {
      const pattern = this.parseExpr();
      this.expect("fatarrow");
      const body = this.parseStmt();
      arms.push({ pattern, body });
    }
    this.expect("rbrace");
    return { kind: "match", expr, arms, span: this.spanFrom(t) };
  }

  // ---------- type expressions ----------
  private parseTypeExpr(): TypeExpr {
    const types: TypeExpr[] = [this.parseTypePrimary()];
    while (this.at("pipe")) {
      this.next();
      types.push(this.parseTypePrimary());
    }
    return types.length === 1 ? types[0] : { kind: "union", types, span: this.spanFrom(this.cur) };
  }
  private parseTypePrimary(): TypeExpr {
    const t = this.cur;
    if (this.at("lbracket")) {
      this.next();
      const inner = this.parseTypeExpr();
      this.expect("rbracket");
      return { kind: "array", inner, span: this.spanFrom(t) };
    }
    if (this.at("lparen")) {
      this.next();
      const inner = this.parseTypeExpr();
      this.expect("rparen");
      return { kind: "paren", inner, span: this.spanFrom(t) };
    }
    if (this.at("ident")) {
      const name = this.next().value;
      if (this.at("lt")) {
        this.next();
        const args: TypeExpr[] = [];
        if (!this.at("gt")) {
          do { args.push(this.parseTypeExpr()); } while (this.at("comma") && this.next());
        }
        this.expect("gt");
        return { kind: "generic", name, args, span: this.spanFrom(t) };
      }
      return { kind: "named", name, span: this.spanFrom(t) };
    }
    this.fail("PARSE_TYPE", `Unexpected token in type expression: '${this.cur.value}'`, this.cur);
  }

  // ---------- expressions ----------
  private parseExpr(): Expr { return this.parseTernary(); }

  private parseTernary(): Expr {
    const t = this.cur;
    const cond = this.parseLogicalOr();
    if (this.at("question")) {
      this.next();
      const then = this.parseExpr();
      this.expect("colon");
      const els = this.parseExpr();
      return { kind: "ternary", cond, then, else: els, span: this.spanFrom(t) };
    }
    return cond;
  }
  private parseLogicalOr(): Expr {
    const t = this.cur;
    let left = this.parseLogicalAnd();
    while (this.at("pipepipe")) {
      const op = this.next().value;
      const right = this.parseLogicalAnd();
      left = { kind: "binary", op, left, right, span: this.spanFrom(t) };
    }
    return left;
  }
  private parseLogicalAnd(): Expr {
    const t = this.cur;
    let left = this.parseEquality();
    while (this.at("ampamp")) {
      const op = this.next().value;
      const right = this.parseEquality();
      left = { kind: "binary", op, left, right, span: this.spanFrom(t) };
    }
    return left;
  }
  private parseEquality(): Expr {
    const t = this.cur;
    let left = this.parseRelational();
    while (this.at("eq") || this.at("noteq")) {
      const op = this.next().value;
      const right = this.parseRelational();
      left = { kind: "binary", op, left, right, span: this.spanFrom(t) };
    }
    return left;
  }
  private parseRelational(): Expr {
    const t = this.cur;
    let left = this.parseAdditive();
    while (this.at("lt") || this.at("gt") || this.at("lte") || this.at("gte")) {
      const op = this.next().value;
      const right = this.parseAdditive();
      left = { kind: "binary", op, left, right, span: this.spanFrom(t) };
    }
    return left;
  }
  private parseAdditive(): Expr {
    const t = this.cur;
    let left = this.parseMultiplicative();
    while (this.at("plus") || this.at("minus")) {
      const op = this.next().value;
      const right = this.parseMultiplicative();
      left = { kind: "binary", op, left, right, span: this.spanFrom(t) };
    }
    return left;
  }
  private parseMultiplicative(): Expr {
    const t = this.cur;
    let left = this.parseUnary();
    while (this.at("star") || this.at("slash") || this.at("percent")) {
      const op = this.next().value;
      const right = this.parseUnary();
      left = { kind: "binary", op, left, right, span: this.spanFrom(t) };
    }
    return left;
  }
  private parseUnary(): Expr {
    const t = this.cur;
    if (this.at("minus") || this.at("plus")) {
      const op = this.next().value;
      const operand = this.parseUnary();
      return { kind: "unary", op, operand, span: this.spanFrom(t) };
    }
    return this.parsePostfix();
  }
  private parsePostfix(): Expr {
    const t0 = this.cur;
    let base = this.parsePrimary();
    for (;;) {
      if (this.at("dot")) {
        this.next();
        const name = this.expect("ident").value;
        base = { kind: "member", object: base, name, span: this.spanFrom(t0) };
      } else if (this.at("lparen")) {
        this.next();
        const args: Arg[] = [];
        if (!this.at("rparen")) {
          do {
            let name: string | undefined;
            // `type:`, `from:`, `duration:` ... are valid named-argument names.
            if ((this.at("ident") || this.at("keyword")) && this.peek(1).type === "colon") {
              name = this.next().value;
              this.next(); // :
            }
            const value = this.parseExpr();
            args.push({ name, value });
          } while (this.at("comma") && this.next());
        }
        this.expect("rparen");
        base = { kind: "call", callee: base, args, span: this.spanFrom(t0) };
      } else if (this.at("lbracket")) {
        this.next();
        const index = this.parseExpr();
        let end: Expr | undefined;
        if (this.at("colon")) { this.next(); if (!this.at("rbracket")) end = this.parseExpr(); }
        this.expect("rbracket");
        base = { kind: "index", object: base, index, end, span: this.spanFrom(t0) };
      } else break;
    }
    return base;
  }

  private parsePrimary(): Expr {
    const t = this.cur;
    switch (this.cur.type) {
      case "int":
      case "float": {
        const numTok = this.next();
        const isFloat = numTok.type === "float";
        // resolution: 1920 x 1080
        if (this.atIdent("x") && this.peek(1).type === "int") {
          this.next(); // x
          const h = this.expect("int");
          return { kind: "resolution", width: numTok.num!, height: h.num!, span: this.spanFrom(t) };
        }
        // unit-suffixed literal: number <unit>
        const afterNum = this.cur;
        if (afterNum.type === "ident" && isUnitWord(afterNum.value)) {
          const unit = this.next().value;
          if (unit in DURATION_UNITS) return { kind: "duration", value: numTok.num! * DURATION_UNITS[unit], unit, span: this.spanFrom(t) };
          if (unit in RATE_UNITS) return { kind: "rate", value: numTok.num! * RATE_UNITS[unit], unit, span: this.spanFrom(t) };
          if (unit in ANGLE_UNITS) return { kind: "angle", value: numTok.num! * ANGLE_UNITS[unit], unit, span: this.spanFrom(t) };
          return { kind: "byterate", value: numTok.num!, unit, span: this.spanFrom(t) };
        }
        return isFloat
          ? { kind: "float", value: numTok.num!, span: this.spanFrom(t) }
          : { kind: "int", value: numTok.num!, span: this.spanFrom(t) };
      }
      case "string": { const tk = this.next(); return { kind: "string", value: tk.value, span: this.spanFrom(t) }; }
      case "rawstring": { const tk = this.next(); return { kind: "rawstring", value: tk.value, span: this.spanFrom(t) }; }
      case "keyword": {
        const kw = this.cur.value;
        if (kw === "true" || kw === "false") { this.next(); return { kind: "bool", value: kw === "true", span: this.spanFrom(t) }; }
        if (kw === "null") { this.next(); return { kind: "null", span: this.spanFrom(t) }; }
        if (kw === "this") { this.next(); return { kind: "this", span: this.spanFrom(t) }; }
        if (kw === "keyframes") return this.parseKeyframes();
        if (kw === "animate") return this.parseAnimate();
        if (kw === "fn") return this.parseLambda();
        this.fail("PARSE_PRIMARY", `Unexpected keyword '${kw}'`, this.cur);
      }
      case "ident": {
        const name = this.next().value;
        // Contextual keywords (VLS §2.1 lists no 'keyframes'/'animate'): they are
        // ordinary identifiers unless followed by '{', where they introduce an
        // animation expression (VEYRA_GRAMMAR.ebnf §7 animationExpr).
        if (name === "keyframes" && this.at("lbrace")) { this.pos--; return this.parseKeyframes(); }
        if (name === "animate" && this.at("lbrace")) { this.pos--; return this.parseAnimate(); }
        if (this.at("lbrace")) {
          // struct literal
          this.next();
          const fields: FieldInit[] = [];
          if (!this.at("rbrace")) {
            do {
              const ft = this.cur;
              const fname = this.fieldName();
              this.expect("colon");
              const fval = this.parseExpr();
              fields.push({ name: fname, value: fval, span: this.spanFrom(ft) });
              if (this.at("comma")) this.next();
            } while (!this.at("rbrace"));
          }
          this.expect("rbrace");
          return { kind: "struct", typeName: name, fields, span: this.spanFrom(t) };
        }
        return { kind: "ident", name, span: this.spanFrom(t) };
      }
      case "lparen": {
        this.next();
        const inner = this.parseExpr();
        this.expect("rparen");
        return { kind: "paren", inner, span: this.spanFrom(t) };
      }
      case "lbrace": {
        this.next();
        const fields: FieldInit[] = [];
        if (!this.at("rbrace")) {
          do {
            const ft = this.cur;
            const fname = this.fieldName();
            this.expect("colon");
            const fval = this.parseExpr();
            fields.push({ name: fname, value: fval, span: this.spanFrom(ft) });
            if (this.at("comma")) this.next();
          } while (!this.at("rbrace"));
        }
        this.expect("rbrace");
        return { kind: "object", fields, span: this.spanFrom(t) };
      }
      case "lbracket": {
        this.next();
        const items: Expr[] = [];
        if (!this.at("rbracket")) {
          do { items.push(this.parseExpr()); } while (this.at("comma") && this.next());
        }
        this.expect("rbracket");
        return { kind: "array", items, span: this.spanFrom(t) };
      }
      case "at": {
        this.next();
        const inner = this.parseExpr();
        this.expect("rparen");
        return { kind: "paren", inner, span: this.spanFrom(t) };
      }
      default:
        this.fail("PARSE_PRIMARY", `Unexpected token '${this.cur.value || this.cur.type}'`, this.cur);
    }
  }

  private parseKeyframes(): Expr {
    const t = this.cur;
    this.next(); // keyframes
    this.expect("lbrace");
    const keyframes: Keyframe[] = [];
    let easing: Expr | undefined;
    while (!this.at("rbrace")) {
      if (this.atIdent("easing")) {
        this.next();
        this.expect("colon");
        easing = this.parseExpr();
        this.semi();
        continue;
      }
      const kt = this.cur;
      if (!this.atIdent("at")) this.fail("PARSE_KEYFRAME", `Expected 'at' but found '${this.cur.value}'`, this.cur);
      this.next(); // at
      const time = this.parseExpr();
      this.expect("colon");
      const value = this.parseExpr();
      this.semi();
      keyframes.push({ time, value, span: this.spanFrom(kt) });
    }
    this.expect("rbrace");
    return { kind: "keyframes", keyframes, easing, span: this.spanFrom(t) };
  }

  private parseAnimate(): Expr {
    const t = this.cur;
    this.next(); // animate
    this.expect("lbrace");
    const fields: Record<string, Expr> = {};
    const allowed = new Set(["from", "to", "duration", "delay", "easing"]);
    while (!this.at("rbrace")) {
      // 'from' and 'to' are reserved keywords; the rest are contextual identifiers.
      let fname: string;
      if (this.atKw("from") || this.atKw("to")) fname = this.next().value;
      else fname = this.expect("ident").value;
      if (!allowed.has(fname)) this.fail("PARSE_ANIMATE", `Unknown animate field '${fname}'`, this.cur);
      this.expect("colon");
      const fval = this.parseExpr();
      this.semi();
      fields[fname] = fval;
    }
    this.expect("rbrace");
    return { kind: "animate", fields, span: this.spanFrom(t) };
  }

  private parseLambda(): Expr {
    const t = this.cur;
    this.next(); // fn
    this.expect("lparen");
    const params: Param[] = [];
    if (!this.at("rparen")) {
      do {
        const pname = this.expect("ident").value;
        let ptype: TypeExpr | undefined;
        if (this.at("colon")) { this.next(); ptype = this.parseTypeExpr(); }
        params.push({ name: pname, type: ptype });
      } while (this.at("comma") && this.next());
    }
    this.expect("rparen");
    let retType: TypeExpr | undefined;
    if (this.at("colon")) { this.next(); retType = this.parseTypeExpr(); }
    const body = this.parseBlock();
    return { kind: "lambda", params, retType, body, span: this.spanFrom(t) };
  }
}
