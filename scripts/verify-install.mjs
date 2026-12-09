#!/usr/bin/env node
// Does a clean install still work?
//
// This exists because of a real failure: `npm ci` passed locally (where the tree had
// been built with --legacy-peer-deps) and failed in CI with ERESOLVE. The lockfile was
// never validated against a fresh resolver.
//
// The check copies package.json and package-lock.json into a temporary directory and
// runs `npm ci --dry-run` there, which resolves the whole tree without downloading
// native binaries or touching this repository's node_modules.
//
// Usage: npm run verify:install

import { mkdtempSync, copyFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "veyra-install-"));

let failed = false;
try {
  for (const file of ["package.json", "package-lock.json"]) {
    copyFileSync(join(ROOT, file), join(dir, file));
  }

  console.log("Verifying a clean `npm ci` resolution…");
  const res = spawnSync("npm", ["ci", "--dry-run", "--ignore-scripts"], {
    cwd: dir,
    encoding: "utf8",
    // Not inherited from the parent: --legacy-peer-deps in the environment is exactly
    // the mistake this script is meant to catch.
    env: { ...process.env, npm_config_legacy_peer_deps: "false" },
  });

  const output = `${res.stdout ?? ""}${res.stderr ?? ""}`;

  if (res.status !== 0) {
    failed = true;
    console.error("\n✗ clean install FAILED — CI will fail at the Install step\n");
    // Show only the actionable part of npm's very long ERESOLVE output.
    const lines = output.split("\n").filter((l) => /ERESOLVE|peer|Found:|Could not resolve|Conflicting|npm error/.test(l));
    console.error(lines.slice(0, 20).join("\n") || output.slice(0, 2000));
  } else {
    const count = /added (\d+) packages/.exec(output)?.[1];
    console.log(`✓ clean install resolves${count ? ` (${count} packages)` : ""}`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

process.exit(failed ? 1 : 0);
