// Asset resolution (M1).
//
// Assets are identified in the IR by id (`asset://7`) and described by a URI. This
// module turns those URIs into drawable resources. It resolves:
//
//   * local files relative to the project file (image/png, jpeg, webp, svg)
//   * `file://` and absolute paths
//
// Remote URIs are reported as unresolved on purpose: a render must never depend on
// the network, or two runs could produce different pixels.

import { existsSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { loadImage } from "@napi-rs/canvas";
import type { AssetIR, VeyraIR } from "../../core/src/types.ts";
import type { ResourceTable } from "./layers.ts";

export interface AssetLoadOptions {
  /** Directory relative URIs are resolved against (normally the .vy file's dir). */
  baseDir: string;
}

export interface AssetLoadResult {
  resources: ResourceTable;
  /** Assets that could not be loaded, with a human-readable reason. */
  unresolved: Array<{ id: string; uri: string; reason: string }>;
  loaded: number;
}

function isRemote(uri: string): boolean {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(uri) && !uri.startsWith("file://");
}

/** Resolve an asset URI to a filesystem path, or null when it is not local. */
export function resolveAssetPath(uri: string, baseDir: string): string | null {
  if (isRemote(uri)) return null;
  if (uri.startsWith("file://")) return uri.slice("file://".length);
  if (isAbsolute(uri)) return uri;
  return resolve(baseDir, uri);
}

/**
 * Load every image asset of a project.
 *
 * Async because image decoding is async. A failed asset is recorded and simply
 * absent from the table; the renderer then draws its documented placeholder, so a
 * broken asset degrades to something visible instead of an empty frame.
 */
export async function loadAssets(ir: VeyraIR, opts: AssetLoadOptions): Promise<AssetLoadResult> {
  const resources: ResourceTable = { images: {} };
  const unresolved: AssetLoadResult["unresolved"] = [];
  let loaded = 0;

  const assets: AssetIR[] = Object.values(ir.assets ?? {});
  for (const asset of assets) {
    if (asset.kind !== "image") continue;

    if (isRemote(asset.uri)) {
      unresolved.push({ id: asset.id, uri: asset.uri, reason: "remote URIs are not fetched (render determinism)" });
      continue;
    }
    const path = resolveAssetPath(asset.uri, opts.baseDir);
    if (!path || !existsSync(path)) {
      unresolved.push({ id: asset.id, uri: asset.uri, reason: `file not found: ${path ?? asset.uri}` });
      continue;
    }
    try {
      const img = await loadImage(path);
      resources.images![asset.id] = img;
      loaded++;
    } catch (err: any) {
      unresolved.push({ id: asset.id, uri: asset.uri, reason: `decode failed: ${err?.message ?? err}` });
    }
  }

  return { resources, unresolved, loaded };
}

/** Convenience wrapper: load assets for a source file's directory. */
export async function loadAssetsForFile(ir: VeyraIR, vyFile: string): Promise<AssetLoadResult> {
  return loadAssets(ir, { baseDir: dirname(resolve(vyFile)) });
}
