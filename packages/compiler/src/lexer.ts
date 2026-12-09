// Veyra lexer. Tokenizes source into a span-annotated token stream.
// Unit-suffixed literals (10 s, 30 fps, 90 deg, 8 Mbps) are recognised by the
// parser: a number immediately followed by a unit WORD. The lexer emits the bare
// NUMBER and the unit word as an IDENT, so spaced units work and `x` stays a
// perfectly ordinary identifier (it is only a resolution separator when it sits
// directly between two integers, which the parser decides by lookahead).

export type TokType =
  | "int" | "float" | "string" | "rawstring" | "bool" | "null"
  | "ident" | "keyword"
  | "lparen" | "rparen" | "lbrace" | "rbrace" | "lbracket" | "rbracket"
  | "semi" | "colon" | "comma" | "dot" | "question" | "arrow" | "fatarrow" | "pipe" | "at"
  | "plus" | "minus" | "star" | "slash" | "percent"
  | "assign" | "pluseq" | "minuseq" | "stareq" | "slasheq" | "percenteq"
  | "eq" | "noteq" | "lt" | "gt" | "lte" | "gte" | "ampamp" | "pipepipe"
  | "eof";

export interface Token {
  type: TokType;
  value: string;
  line: number;
  col: number;
  // for numbers
  num?: number;
  isFloat?: boolean;
}

export const KEYWORDS = new Set([
  "import", "export", "as", "from", "const", "let", "fn", "return", "if", "else",
  "for", "in", "while", "break", "continue", "match", "struct", "enum", "type",
  "project", "composition", "true", "false", "null", "this",
]);

const UNIT_WORDS = new Set([
  "s", "ms", "min", "h", "fps", "Hz", "kHz",
  "deg", "rad", "bps", "kbps", "Mbps", "Gbps",
]);

export function isUnitWord(s: string): boolean {
  return UNIT_WORDS.has(s);
}

const PUNCT2: Record<string, TokType> = {
  "::": "colon", "->": "arrow", "=>": "fatarrow", "|>": "pipe",
  "+=": "pluseq", "-=": "minuseq", "*=": "stareq", "/=": "slasheq", "%=": "percenteq",
  "==": "eq", "!=": "noteq", "<=": "lte", ">=": "gte", "&&": "ampamp", "||": "pipepipe",
};

const PUNCT1: Record<string, TokType> = {
  "(": "lparen", ")": "rparen", "{": "lbrace", "}": "rbrace",
  "[": "lbracket", "]": "rbracket", ";": "semi", ":": "colon", ",": "comma",
  ".": "dot", "?": "question", "|": "pipe", "@": "at",
  "+": "plus", "-": "minus", "*": "star", "/": "slash", "%": "percent",
  "=": "assign", "<": "lt", ">": "gt",
};

const ESCAPES: Record<string, string> = {
  n: "\n", t: "\t", r: "\r", "0": "\0", '"': '"', "\\": "\\",
};

export class LexError extends Error {
  constructor(public message: string, public line: number, public col: number) {
    super(message);
  }
}

export function lex(src: string, file = "<input>"): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  let col = 1;

  const advance = () => {
    const c = src[i];
    i++;
    if (c === "\n") { line++; col = 1; } else { col++; }
    return c;
  };
  const peek = (n = 0) => src[i + n];

  while (i < src.length) {
    const c = src[i];

    // whitespace
    if (c === " " || c === "\t" || c === "\r" || c === "\n") {
      advance();
      continue;
    }

    // line comment
    if (c === "/" && peek(1) === "/") {
      while (i < src.length && src[i] !== "\n") advance();
      continue;
    }
    // block comment (non-nesting)
    if (c === "/" && peek(1) === "*") {
      advance(); advance();
      while (i < src.length && !(src[i] === "*" && peek(1) === "/")) advance();
      if (i < src.length) { advance(); advance(); }
      continue;
    }

    const startLine = line;
    const startCol = col;

    // string
    if (c === '"') {
      let raw = "";
      advance();
      while (i < src.length && src[i] !== '"') {
        if (src[i] === "\\") {
          advance();
          const e = src[i];
          raw += ESCAPES[e] ?? e;
          advance();
        } else {
          raw += advance();
        }
      }
      if (i >= src.length) throw new LexError("Unterminated string", startLine, startCol);
      advance(); // closing quote
      tokens.push({ type: "string", value: raw, line: startLine, col: startCol });
      continue;
    }
    // raw string r"..."
    if (c === "r" && peek(1) === '"') {
      advance(); advance(); // r"
      let raw = "";
      while (i < src.length && src[i] !== '"') raw += advance();
      if (i >= src.length) throw new LexError("Unterminated raw string", startLine, startCol);
      advance();
      tokens.push({ type: "rawstring", value: raw, line: startLine, col: startCol });
      continue;
    }

    // number (int/float) + optional exponent
    if (c >= "0" && c <= "9") {
      let num = "";
      let isFloat = false;
      while (i < src.length && /[0-9]/.test(src[i])) num += advance();
      if (src[i] === "." && /[0-9]/.test(peek(1) ?? "")) {
        isFloat = true;
        num += advance(); // .
        while (i < src.length && /[0-9]/.test(src[i])) num += advance();
      }
      if (src[i] === "e" || src[i] === "E") {
        isFloat = true;
        num += advance();
        if (src[i] === "+" || src[i] === "-") num += advance();
        while (i < src.length && /[0-9]/.test(src[i])) num += advance();
      }
      const value = parseFloat(num);
      tokens.push({
        type: isFloat ? "float" : "int",
        value: num,
        num: value,
        isFloat,
        line: startLine,
        col: startCol,
      });
      continue;
    }

    // identifier / keyword
    if (/[A-Za-z_]/.test(c)) {
      let id = "";
      while (i < src.length && /[A-Za-z0-9_]/.test(src[i])) id += advance();
      const type: TokType = KEYWORDS.has(id) ? "keyword" : "ident";
      tokens.push({ type, value: id, line: startLine, col: startCol });
      continue;
    }

    // two-char punctuation
    const two = c + (peek(1) ?? "");
    if (PUNCT2[two]) {
      tokens.push({ type: PUNCT2[two], value: two, line: startLine, col: startCol });
      advance(); advance();
      continue;
    }
    // one-char punctuation
    if (PUNCT1[c]) {
      tokens.push({ type: PUNCT1[c], value: c, line: startLine, col: startCol });
      advance();
      continue;
    }

    throw new LexError(`Unexpected character '${c}'`, startLine, startCol);
  }

  tokens.push({ type: "eof", value: "", line, col });
  return tokens;
}
