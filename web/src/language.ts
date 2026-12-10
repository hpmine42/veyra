// Monaco language definition for Veyra.
//
// Highlighting only — all real analysis is done by the compiler. Keeping this file
// purely lexical means it can never disagree with the compiler about semantics.

export const VEYRA_LANGUAGE_ID = "veyra";

import type { languages, editor } from "monaco-editor/editor/editor.api.js";

export const veyraTokensProvider: languages.IMonarchLanguage = {
  defaultToken: "",
  tokenPostfix: ".vy",

  keywords: [
    "project", "composition", "import", "from", "export", "fn", "let", "return",
    "if", "else", "for", "while", "in", "true", "false", "null", "struct",
    "keyframes", "animate", "easing", "at", "as", "match", "assert",
  ],

  // Library types carry most of the vocabulary of a Veyra program.
  typeKeywords: [
    "Timeline", "Track", "Clip", "SolidLayer", "TextLayer", "ShapeLayer",
    "ImageLayer", "VideoLayer", "AudioLayer", "NullLayer", "Scene3DLayer",
    "Transform", "Font", "Color", "Vec2", "Vec3", "Vec4", "Shape", "Fill",
    "Stroke", "Mask", "Effect", "Transition", "Camera", "Scene3D", "Mesh",
    "Material", "Light", "Geometry", "Asset", "Duration", "Angle", "Project",
    "ExportConfig", "Sequence2D",
  ],

  // `Color.solid(...)` — the namespace in front of the dot.
  namespaces: [
    "Color", "Shape", "Fill", "Stroke", "Mask", "Effect", "Transition", "Asset",
    "Geometry", "Light", "Material", "Camera", "Easing", "Alignment", "TrackKind",
    "BlendMode", "Time", "Vec2", "Vec3", "Math",
  ],

  operators: [
    "=", ">", "<", "!", "~", "?", ":", "==", "<=", ">=", "!=", "&&", "||", "++",
    "--", "+", "-", "*", "/", "&", "|", "^", "%", "->",
  ],

  symbols: /[=><!~?:&|+\-*/^%]+/,

  tokenizer: {
    root: [
      // Comments
      [/\/\/.*$/, "comment"],
      [/\/\*/, "comment", "@comment"],

      // Numbers with units: 10, 3.5, 500 ms, 2 s, 30 fps, 90 deg
      [/\d+(\.\d+)?\s*(ms|s|fps|deg|rad|px|KB|MB)\b/, "number.unit"],
      [/\d+(\.\d+)?/, "number"],

      // Strings
      [/"([^"\\]|\\.)*$/, "string.invalid"],
      [/"/, { token: "string.quote", bracket: "@open", next: "@string" }],

      // Resolution literal: 1920 x 1080
      [/\b\d+\s*x\s*\d+\b/, "number"],

      // Annotations: @animatable, @clip-valid
      [/@\w+/, "annotation"],

      // Identifiers and keywords
      [/[A-Z][A-Za-z0-9_]*/, {
        cases: {
          "@typeKeywords": "type",
          "@namespaces": "namespace",
          "@default": "identifier",
        },
      }],
      [/[a-zA-Z_]\w*/, {
        cases: {
          "@keywords": "keyword",
          "@default": "identifier",
        },
      }],

      // Delimiters
      [/[{}()[\]]/, "@brackets"],
      [/[<>](?!@symbols)/, "@brackets"],

      // Operators
      [/@symbols/, {
        cases: {
          "@operators": "operator",
          "@default": "",
        },
      }],

      // Whitespace and punctuation
      [/\s+/, "white"],
      [/[;,.]/, "delimiter"],
    ],

    comment: [
      [/[^/*]+/, "comment"],
      [/\*\//, "comment", "@pop"],
      [/[/*]/, "comment"],
    ],

    string: [
      [/[^\\"]+/, "string"],
      [/\\./, "string.escape"],
      [/"/, { token: "string.quote", bracket: "@close", next: "@pop" }],
    ],
  },
};

export const veyraLanguageConfig: languages.LanguageConfiguration = {
  comments: {
    lineComment: "//",
    blockComment: ["/*", "*/"] as [string, string],
  },
  brackets: [
    ["{", "}"],
    ["[", "]"],
    ["(", ")"],
  ] as [string, string][],
  autoClosingPairs: [
    { open: "{", close: "}" },
    { open: "[", close: "]" },
    { open: "(", close: ")" },
    { open: '"', close: '"', notIn: ["string", "comment"] },
  ],
  surroundingPairs: [
    { open: "{", close: "}" },
    { open: "[", close: "]" },
    { open: "(", close: ")" },
    { open: '"', close: '"' },
  ],
  indentationRules: {
    increaseIndentPattern: /^.*\{[^}"']*$/,
    decreaseIndentPattern: /^\s*\}/,
  },
};

/**
 * Editor theme. Matches the playground chrome: dark navy surface, amber accent, no
 * colour noise — reserved hues only for strings, numbers and the library vocabulary.
 */
export const IDE_DEFAULTS: editor.IStandaloneThemeData = {
  base: "vs-dark",
  inherit: true,
  rules: [
    { token: "", foreground: "e6edf8", background: "0b1120" },
    { token: "comment", foreground: "5d6b82", fontStyle: "italic" },
    { token: "keyword", foreground: "ff9f68" },
    { token: "type", foreground: "8ecae6" },
    { token: "namespace", foreground: "c9a227" },
    { token: "annotation", foreground: "8494ad", fontStyle: "italic" },
    { token: "number", foreground: "a8d8b9" },
    { token: "number.unit", foreground: "a8d8b9" },
    { token: "string", foreground: "d4b483" },
    { token: "string.escape", foreground: "ffc860" },
    { token: "operator", foreground: "8494ad" },
    { token: "delimiter", foreground: "5d6b82" },
    { token: "identifier", foreground: "e6edf8" },
  ],
  colors: {
    "editor.background": "#0b1120",
    "editor.foreground": "#e6edf8",
    "editorLineNumber.foreground": "#33415c",
    "editorLineNumber.activeForeground": "#8494ad",
    "editor.lineHighlightBackground": "#101a2b",
    "editor.selectionBackground": "#22406b",
    "editor.inactiveSelectionBackground": "#1a2c48",
    "editorCursor.foreground": "#ffb703",
    "editorIndentGuide.background1": "#172235",
    "editorIndentGuide.activeBackground1": "#243147",
    "editorWidget.background": "#141f33",
    "editorWidget.border": "#1e2b42",
    "editorSuggestWidget.background": "#141f33",
    "editorSuggestWidget.selectedBackground": "#1b2b4d",
    "editorError.foreground": "#ff6b81",
    "editorWarning.foreground": "#ffc860",
    // Monaco draws a #FFD700 bar at the right edge for every warning and a bright red one
    // for every error. Both read as stray pixels on this surface, and the theme's own
    // warning and error colours are already softer. Only the keys Monaco registers are
    // used here — anything else is silently ignored.
    "editorOverviewRuler.border": "#00000000",
    "editorOverviewRuler.background": "#00000000",
    "editorOverviewRuler.warningForeground": "#a8863f",
    "editorOverviewRuler.errorForeground": "#b4455a",
    "editorOverviewRuler.infoForeground": "#3f5876",
    "editorOverviewRuler.rangeHighlightForeground": "#2b3d5c",
    "editorOverviewRuler.findMatchForeground": "#456485",
    "editorOverviewRuler.selectionHighlightForeground": "#2b3d5c",
    "scrollbarSlider.background": "#1e2b4266",
    "scrollbarSlider.hoverBackground": "#2b3d5c99",
    "scrollbarSlider.activeBackground": "#2b3d5ccc",
  },
};
