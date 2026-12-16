/**
 * Startup/recompile support for the `custom` widget (T14/S4).
 *
 * `custom` has no built-in package, so `precompileBuiltIns` skips it. When a
 * template override has been persisted under `userData/designs/custom/`, this
 * helper compiles it with the saved instance config and publishes it under the
 * fixed `custom` id so `/w/custom` keeps working after a restart.
 *
 * Pure aside from the injected store and callbacks; failures are collected so
 * a broken custom override never blocks the rest of the startup precompile.
 */

import { widgetIdForType } from "../src/catalog/widget-ids.js";
import type { CompileInput, CompileResult } from "../src/compiler/compile.js";
import type { WidgetManifest } from "../src/compiler/manifest.js";
import type { DesignSourceStoreLike } from "../src/store/design-source-store.js";
import type { WidgetInstanceConfig } from "../src/ui/widget-config.js";

export interface CustomPrecompileDeps {
  /** Resolves and checks the persisted custom override. */
  store: Pick<DesignSourceStoreLike, "hasOverride" | "resolve">;
  /** The saved instance config for the custom widget id. */
  getConfig: (id: string) => WidgetInstanceConfig | undefined;
  /** Publishes the compiled widget (`runtime.widgets.put`). */
  put: (id: string, widget: { html: string; channelId: string }) => void;
  /** Channel the widget binds to. */
  channelId: string;
  compile: (input: CompileInput) => CompileResult;
  parseManifest: (source: string) => WidgetManifest;
}

export interface CustomPrecompileResult {
  compiled: string[];
  errors: Array<{ type: string; message: string }>;
}

export function precompileCustomOverride(deps: CustomPrecompileDeps): CustomPrecompileResult {
  const id = widgetIdForType("custom");
  const compiled: string[] = [];
  const errors: Array<{ type: string; message: string }> = [];

  if (!deps.store.hasOverride(id)) return { compiled, errors };

  try {
    const files = deps.store.resolve(id, "");
    const manifest = deps.parseManifest(files.manifest);
    const config = deps.getConfig(id);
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
    errors.push({
      type: id,
      message: error instanceof Error ? error.message : String(error),
    });
  }

  return { compiled, errors };
}
