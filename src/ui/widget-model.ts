/**
 * The read model behind the widget-first Designer (S2/S5).
 *
 * Given a widget's resolved source (override or built-in), its type metadata
 * and its saved config, it produces everything the detail view needs: the OBS
 * URL, the measured/declared size, the overridable text slots, the goal (when
 * the design binds one) and the display options with their effective values.
 *
 * Pure (the caller does the file I/O and passes the manifest source), so the
 * shape the UI renders is pinned by tests.
 */

import { widgetUrl } from "../app/widget-store.js";
import { parseManifest } from "../compiler/manifest.js";
import type { DesignFiles } from "../store/design-source-store.js";
import {
  resolveWidgetOptions,
  widgetOptionDefs,
  type WidgetOptionValue,
} from "./widget-options.js";
import {
  goalKeyOfHtml,
  textSlotEntries,
  type GoalKey,
  type TextSlotEntry,
  type WidgetInstanceConfig,
} from "./widget-config.js";

export interface WidgetOptionView {
  key: string;
  label: string;
  type: "text" | "number" | "boolean";
  value: WidgetOptionValue;
}

export interface WidgetDetail {
  type: string;
  id: string;
  name: string;
  description: string;
  /** Missing for `empty` custom details (no template uploaded yet). */
  size?: { width: number; height: number };
  /** OBS Browser Source URL (`<base>/w/<id>`). */
  url: string;
  source: "builtin" | "override" | "empty";
  designSystem: boolean;
  /** Editable `data-mk-text` slots, in document order. */
  textSlots: TextSlotEntry[];
  /** The goal the design drives, when it binds `swc:goal.*`. */
  goal?: GoalKey;
  /** Per-widget display options with effective (defaults-merged) values. */
  options: WidgetOptionView[];
  config: WidgetInstanceConfig;
}

export interface WidgetDetailInput {
  type: string;
  id: string;
  name: string;
  description: string;
  /** Resolved source files (override dir or built-in package). */
  files: DesignFiles;
  config?: WidgetInstanceConfig;
  baseUrl: string;
  hasOverride: boolean;
}

export interface EmptyWidgetDetailInput {
  type: string;
  id: string;
  name: string;
  description: string;
  config?: WidgetInstanceConfig;
  baseUrl: string;
}

export function buildWidgetDetail(input: WidgetDetailInput): WidgetDetail {
  const manifest = parseManifest(input.files.manifest);
  const config = input.config ?? {};
  const resolved = resolveWidgetOptions(input.type, config.options);
  const options = widgetOptionDefs(input.type).map((def) => ({
    key: def.key,
    label: def.label,
    type: def.type,
    value: resolved[def.key] ?? def.default,
  }));
  const goal = goalKeyOfHtml(input.files.html);
  return {
    type: input.type,
    id: input.id,
    name: input.name,
    description: input.description,
    size: manifest.size,
    url: widgetUrl(input.baseUrl, input.id),
    source: input.hasOverride ? "override" : "builtin",
    designSystem: manifest.designSystem !== false,
    textSlots: textSlotEntries(input.files.html, manifest),
    ...(goal !== undefined ? { goal } : {}),
    options,
    config,
  };
}

/**
 * Detail for a widget type with no built-in design (T14): `custom` before a
 * template is uploaded. It keeps the fixed id, OBS URL and metadata so the
 * Designer can show the copy/open actions plus its template upload empty state.
 */
export function buildEmptyWidgetDetail(input: EmptyWidgetDetailInput): WidgetDetail {
  const config = input.config ?? {};
  return {
    type: input.type,
    id: input.id,
    name: input.name,
    description: input.description,
    url: widgetUrl(input.baseUrl, input.id),
    source: "empty",
    designSystem: true,
    textSlots: [],
    options: [],
    config,
  };
}
