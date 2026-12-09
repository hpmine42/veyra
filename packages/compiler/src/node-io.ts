// Node-only glue for the compiler: filesystem module loading.
//
// Kept out of index.ts so the compiler itself stays platform-neutral and can be
// bundled for the browser (the playground compiles in a Web Worker). The CLI and
// the tests import this; the web bundle never does.

import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { makeLoaderFromResolver } from "./index.ts";
import type { ModuleLoader } from "./typecheck.ts";

/**
 * A ModuleLoader that resolves `import "./other.vy"` against the importing file.
 *
 * `baseDir` anchors relative imports coming from a synthetic file name (for
 * example a source string compiled as "main.vy").
 */
export function makeLoader(baseDir: string): ModuleLoader {
  return makeLoaderFromResolver((importPath, fromFile) => {
    const base = fromFile ? dirname(resolve(baseDir, fromFile)) : baseDir;
    const resolved = resolve(base, importPath);
    if (!existsSync(resolved)) return null;
    try {
      return readFileSync(resolved, "utf8");
    } catch {
      return null;
    }
  });
}
