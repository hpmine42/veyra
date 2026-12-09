// Veyra AST node definitions. Every node carries an optional `span` for diagnostics.

export interface SrcSpan {
  file: string;
  startLine: number;
  startCol: number;
  endLine: number;
  endCol: number;
}

export type TypeExpr =
  | { kind: "named"; name: string; span?: SrcSpan }
  | { kind: "optional"; inner: TypeExpr; span?: SrcSpan }
  | { kind: "array"; inner: TypeExpr; span?: SrcSpan }
  | { kind: "ref"; inner: TypeExpr; span?: SrcSpan }
  | { kind: "union"; types: TypeExpr[]; span?: SrcSpan }
  | { kind: "generic"; name: string; args: TypeExpr[]; span?: SrcSpan }
  | { kind: "paren"; inner: TypeExpr; span?: SrcSpan };

export type Expr =
  | { kind: "int"; value: number; span?: SrcSpan }
  | { kind: "float"; value: number; span?: SrcSpan }
  | { kind: "string"; value: string; span?: SrcSpan }
  | { kind: "rawstring"; value: string; span?: SrcSpan }
  | { kind: "bool"; value: boolean; span?: SrcSpan }
  | { kind: "null"; span?: SrcSpan }
  | { kind: "duration"; value: number; unit: string; span?: SrcSpan }      // seconds backing
  | { kind: "rate"; value: number; unit: string; span?: SrcSpan }
  | { kind: "angle"; value: number; unit: string; span?: SrcSpan }        // radians backing
  | { kind: "byterate"; value: number; unit: string; span?: SrcSpan }
  | { kind: "resolution"; width: number; height: number; span?: SrcSpan }
  | { kind: "ident"; name: string; span?: SrcSpan }
  | { kind: "qualified"; qual: string; name: string; span?: SrcSpan }     // veyra.core style
  | { kind: "member"; object: Expr; name: string; span?: SrcSpan }
  | { kind: "call"; callee: Expr; args: Arg[]; span?: SrcSpan }
  | { kind: "index"; object: Expr; index: Expr; end?: Expr; span?: SrcSpan }
  | { kind: "binary"; op: string; left: Expr; right: Expr; span?: SrcSpan }
  | { kind: "unary"; op: string; operand: Expr; span?: SrcSpan }
  | { kind: "ternary"; cond: Expr; then: Expr; else: Expr; span?: SrcSpan }
  | { kind: "object"; fields: FieldInit[]; span?: SrcSpan }               // anonymous record
  | { kind: "struct"; typeName: string; fields: FieldInit[]; span?: SrcSpan }
  | { kind: "array"; items: Expr[]; span?: SrcSpan }
  | { kind: "keyframes"; keyframes: Keyframe[]; easing?: Expr; span?: SrcSpan }
  | { kind: "animate"; fields: Record<string, Expr>; span?: SrcSpan }
  | { kind: "this"; span?: SrcSpan }
  | { kind: "lambda"; params: Param[]; retType?: TypeExpr; body: Stmt; span?: SrcSpan }
  | { kind: "paren"; inner: Expr; span?: SrcSpan };

export interface Arg {
  name?: string;
  value: Expr;
  span?: SrcSpan;
}

export interface FieldInit {
  name: string;
  value: Expr;
  span?: SrcSpan;
}

export interface Keyframe {
  time: Expr;     // expression (per grammar)
  value: Expr;
  span?: SrcSpan;
}

export interface Param {
  name: string;
  type?: TypeExpr;
  default?: Expr;
  span?: SrcSpan;
}

export interface Field {
  name: string;
  type: TypeExpr;
  span?: SrcSpan;
}

export interface EnumMember {
  name: string;
  value?: Expr;
  span?: SrcSpan;
}

export interface ForStmt {
  kind: "for";
  variant: "iter" | "cstyle";
  ident?: string;
  iterable?: Expr;
  init?: Stmt;
  cond?: Expr;
  update?: Stmt;
  body: Stmt;
  span?: SrcSpan;
}

export type Stmt =
  | { kind: "block"; statements: Stmt[]; span?: SrcSpan }
  | { kind: "const"; name: string; type?: TypeExpr; value?: Expr; span?: SrcSpan }
  | { kind: "let"; name: string; type?: TypeExpr; value?: Expr; span?: SrcSpan }
  | { kind: "if"; cond: Expr; then: Stmt; else?: Stmt; span?: SrcSpan }
  | ForStmt
  | { kind: "while"; cond: Expr; body: Stmt; span?: SrcSpan }
  | { kind: "return"; value?: Expr; span?: SrcSpan }
  | { kind: "break"; span?: SrcSpan }
  | { kind: "continue"; span?: SrcSpan }
  | { kind: "match"; expr: Expr; arms: { pattern: Expr; body: Stmt }[]; span?: SrcSpan }
  | { kind: "expr"; expr: Expr; span?: SrcSpan }
  | { kind: "assign"; target: Expr; op: string; value: Expr; span?: SrcSpan };

export type Decl =
  | { kind: "stmt"; stmt: Stmt; exported?: boolean; span?: SrcSpan }   // module-level expression (Example 10)
  | { kind: "import"; names?: string[]; from?: string; qualified?: string; alias?: string; span?: SrcSpan }
  | { kind: "const"; name: string; type?: TypeExpr; value?: Expr; exported?: boolean; span?: SrcSpan }
  | { kind: "let"; name: string; type?: TypeExpr; value?: Expr; exported?: boolean; span?: SrcSpan }
  | { kind: "fn"; name: string; params: Param[]; retType?: TypeExpr; body: Stmt; exported?: boolean; span?: SrcSpan }
  | { kind: "type"; name: string; type: TypeExpr; exported?: boolean; span?: SrcSpan }
  | { kind: "struct"; name: string; fields: Field[]; exported?: boolean; span?: SrcSpan }
  | { kind: "enum"; name: string; members: EnumMember[]; exported?: boolean; span?: SrcSpan }
  | { kind: "project"; name: string; settings: FieldInit[]; span?: SrcSpan }
  | { kind: "composition"; name: string; params: Param[]; body: Stmt; exported?: boolean; span?: SrcSpan };

export interface Program {
  declarations: Decl[];
}
