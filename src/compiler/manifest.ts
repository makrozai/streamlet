/**
 * `widget.json` manifest parsing and validation.
 *
 * The manifest is ours (no external contract): `type` and `size` are required,
 * `variables` declarations are optional. Unknown types, malformed shapes and
 * bad sizes fail with a typed {@link ManifestError}.
 */

import { getWidgetType } from "../catalog/widget-types.js";
import { getVariable } from "../catalog/variables.js";

export interface WidgetSize {
  width: number;
  height: number;
}

/** Goal counting mode: absolute counter (`total`) vs session growth (`session`). */
export type GoalMode = "total" | "session";

/** Declared goal defaults for a goal-carrying design (`config.goal`). */
export interface ManifestGoalConfig {
  target: number;
  mode: GoalMode;
}

/** One declared overridable text slot (`config.texts.<slotKey>`). */
export interface ManifestTextSlot {
  label: string;
  default: string;
}

/** The optional `config` block of widget.json (T17b). */
export interface WidgetConfigBlock {
  goal?: ManifestGoalConfig;
  texts?: Record<string, ManifestTextSlot>;
}

export interface WidgetManifest {
  type: string;
  size: WidgetSize;
  /** Catalog variable ids the design declares (validated against the catalog). */
  variables?: readonly string[];
  /** Optional owner-editable config declarations (goal defaults + text slots). */
  config?: WidgetConfigBlock;
  /**
   * Whether the compiler injects the MakroZai design-system layer (tokens,
   * primitives, motion, icon sprite). Absent means ON — the system is the
   * default. Self-contained designs (the built-in pack inlines it) declare
   * `false` to opt out.
   */
  designSystem?: boolean;
}

export type ManifestErrorCode =
  | "invalid_json"
  | "invalid_shape"
  | "unknown_type"
  | "invalid_size"
  | "unknown_variable"
  | "invalid_config";

export class ManifestError extends Error {
  readonly code: ManifestErrorCode;

  constructor(code: ManifestErrorCode, message: string) {
    super(message);
    this.name = "ManifestError";
    this.code = code;
  }
}

function parseSize(value: unknown): WidgetSize {
  const size = value as Partial<Record<keyof WidgetSize, unknown>> | null;
  const width = size?.width;
  const height = size?.height;
  const isDimension = (d: unknown): d is number =>
    typeof d === "number" && Number.isInteger(d) && d > 0;
  if (!isDimension(width) || !isDimension(height)) {
    throw new ManifestError(
      "invalid_size",
      'manifest "size" must be { width, height } with positive integers',
    );
  }
  return { width, height };
}

/** Validates `config.goal`: `{ target, mode }` with a positive number and mode. */
function parseGoalConfig(value: unknown): ManifestGoalConfig {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ManifestError(
      "invalid_config",
      'manifest "config.goal" must be { target, mode }',
    );
  }
  const goal = value as Partial<Record<keyof ManifestGoalConfig, unknown>>;
  const target = goal.target;
  if (typeof target !== "number" || !Number.isFinite(target) || target <= 0) {
    throw new ManifestError(
      "invalid_config",
      'manifest "config.goal.target" must be a positive number',
    );
  }
  const mode = goal.mode;
  if (mode !== "total" && mode !== "session") {
    throw new ManifestError(
      "invalid_config",
      'manifest "config.goal.mode" must be "total" or "session"',
    );
  }
  return { target, mode };
}

/** Validates `config.texts`: slotKey → `{ label, default }` plain-text entries. */
function parseTexts(value: unknown): Record<string, ManifestTextSlot> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ManifestError(
      "invalid_config",
      'manifest "config.texts" must be an object of slot entries',
    );
  }
  const texts: Record<string, ManifestTextSlot> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (key.trim() === "") {
      throw new ManifestError(
        "invalid_config",
        'manifest "config.texts" slot keys must be non-empty strings',
      );
    }
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
      throw new ManifestError(
        "invalid_config",
        `manifest "config.texts.${key}" must be { label, default }`,
      );
    }
    const entry = raw as Partial<Record<keyof ManifestTextSlot, unknown>>;
    const label = entry.label;
    if (typeof label !== "string" || label.trim().length === 0) {
      throw new ManifestError(
        "invalid_config",
        `manifest "config.texts.${key}.label" must be a non-empty string`,
      );
    }
    const def = entry.default;
    if (typeof def !== "string") {
      throw new ManifestError(
        "invalid_config",
        `manifest "config.texts.${key}.default" must be a string`,
      );
    }
    texts[key] = { label, default: def };
  }
  return texts;
}

/**
 * Parses and validates a `widget.json` source. Extra keys are ignored (forward
 * compatibility); the returned manifest is a normalized copy.
 */
export function parseManifest(source: string): WidgetManifest {
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new ManifestError("invalid_json", `manifest is not valid JSON: ${detail}`);
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new ManifestError("invalid_shape", "manifest must be a JSON object");
  }
  const obj = raw as Record<string, unknown>;

  const type = obj["type"];
  if (typeof type !== "string" || type.length === 0) {
    throw new ManifestError(
      "invalid_shape",
      'manifest "type" must be a non-empty string',
    );
  }
  if (!getWidgetType(type)) {
    throw new ManifestError("unknown_type", `unknown widget type: "${type}"`);
  }

  const size = parseSize(obj["size"]);

  let variables: string[] | undefined;
  if (obj["variables"] !== undefined) {
    const declared = obj["variables"];
    if (!Array.isArray(declared)) {
      throw new ManifestError(
        "invalid_shape",
        'manifest "variables" must be an array of catalog variable ids',
      );
    }
    variables = [];
    for (const entry of declared) {
      if (typeof entry !== "string" || entry.length === 0) {
        throw new ManifestError(
          "invalid_shape",
          'manifest "variables" entries must be non-empty strings',
        );
      }
      if (!getVariable(entry)) {
        throw new ManifestError(
          "unknown_variable",
          `manifest declares a variable outside the catalog: "${entry}"`,
        );
      }
      variables.push(entry);
    }
  }

  let designSystem: boolean | undefined;
  if (obj["designSystem"] !== undefined) {
    if (typeof obj["designSystem"] !== "boolean") {
      throw new ManifestError(
        "invalid_shape",
        'manifest "designSystem" must be true or false',
      );
    }
    designSystem = obj["designSystem"];
  }

  let config: WidgetConfigBlock | undefined;
  if (obj["config"] !== undefined) {
    const rawConfig = obj["config"];
    if (typeof rawConfig !== "object" || rawConfig === null || Array.isArray(rawConfig)) {
      throw new ManifestError("invalid_config", 'manifest "config" must be a JSON object');
    }
    const block = rawConfig as Record<string, unknown>;
    config = {};
    if (block["goal"] !== undefined) config.goal = parseGoalConfig(block["goal"]);
    if (block["texts"] !== undefined) config.texts = parseTexts(block["texts"]);
  }

  return {
    type,
    size,
    ...(variables ? { variables } : {}),
    ...(config ? { config } : {}),
    ...(designSystem !== undefined ? { designSystem } : {}),
  };
}
