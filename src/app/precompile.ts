/**
 * Precompile the built-in widgets under their fixed ids (S3).
 *
 * Runs at app start (and is safe to re-run whenever the Designer opens): for
 * every built-in type it resolves the design source (a user override if one
 * exists, else the built-in package), compiles it with the saved instance
 * config, and stores it under the fixed id. The result is that every widget has
 * a live URL + preview from the start, with no manual "Compile" step.
 *
 * Pure aside from the injected `resolve` (which reads files); errors are
 * collected per type so one broken package never blocks the others.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { WIDGET_TYPES } from "../catalog/widget-types.js";
import { builtInPackageFor, widgetIdForType } from "../catalog/widget-ids.js";
import type { CompileInput, CompileResult } from "../compiler/compile.js";
import { DEMO_CHANNEL } from "../domain/demo-channel.js";import type { WidgetManifest } from "../compiler/manifest.js";
import { normalizeLegacyTextDefaults } from "./legacy-text-defaults.js";
import type { DesignFiles } from "../store/design-source-store.js";
import type { WidgetInstanceConfig } from "../ui/widget-config.js";

export interface PrecompileDeps {
  /** Root holding the built-in packages (`<appRoot>/widgets`). */
  widgetsRoot: string;
  /** Resolve a widget id's source: override dir (if any) else the built-in dir. */
  resolve: (id: string, builtInDir: string) => DesignFiles;
  /** The saved instance config for a widget id (texts/options/goal). */
  getConfig: (id: string) => WidgetInstanceConfig | undefined;
  /** Store the compiled widget (`runtime.widgets.put`). */
  put: (id: string, widget: { html: string; channelId: string }) => void;
  /** The channel the widgets bind to (the app's first channel in the MVP). */
  channelId: string;
  compile: (input: CompileInput) => CompileResult;
  parseManifest: (source: string) => WidgetManifest;
  /** Only compile these types (default: every built-in type). */
  types?: readonly string[];
  /** Existence check (injectable for tests). */
  exists?: (path: string) => boolean;
}

export interface PrecompileResult {
  compiled: string[];
  errors: Array<{ type: string; message: string }>;
}

/**
 * Channel id used when no real channel is attached (the SSE route needs one)
 * and for the Designer's persisted demo data.
 */
export const PREVIEW_CHANNEL = DEMO_CHANNEL;

const DEFAULT_TYPES: readonly string[] = WIDGET_TYPES.map((type) => type.id).filter(
  (id) => id !== "custom",
);

export function precompileBuiltIns(deps: PrecompileDeps): PrecompileResult {
  const exists = deps.exists ?? existsSync;
  const types = deps.types ?? DEFAULT_TYPES;
  const compiled: string[] = [];
  const errors: Array<{ type: string; message: string }> = [];

  for (const type of types) {
    const pkg = builtInPackageFor(type);
    if (pkg === undefined) continue; // custom has no built-in package
    const id = widgetIdForType(type);
    const builtInDir = join(deps.widgetsRoot, pkg);
    if (!exists(builtInDir)) {
      errors.push({ type, message: `built-in package not found: ${pkg}` });
      continue;
    }
    try {
      const files = deps.resolve(id, builtInDir);
      if (files.manifest.trim() === "") {
        throw new Error(`built-in package "${pkg}" has no widget.json`);
      }
      const manifest = deps.parseManifest(files.manifest);
      // A saved pre-Spanish alert default reads as "no override" so the
      // package's Spanish default compiles instead.
      const config = normalizeLegacyTextDefaults(deps.getConfig(id), type);
      const out = deps.compile({
        design: {
          html: files.html,
          ...(files.css !== undefined ? { css: files.css } : {}),
          ...(files.js !== undefined ? { js: files.js } : {}),
        },
        manifest,
        ...(config !== undefined ? { instanceConfig: config } : {}),
      });
      deps.put(id, { html: out.html, channelId: deps.channelId });
      compiled.push(id);
    } catch (error) {
      errors.push({ type, message: error instanceof Error ? error.message : String(error) });
    }
  }

  return { compiled, errors };
}
