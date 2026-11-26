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

export interface WidgetManifest {
  type: string;
  size: WidgetSize;
  /** Catalog variable ids the design declares (validated against the catalog). */
  variables?: readonly string[];
}

export type ManifestErrorCode =
  | "invalid_json"
  | "invalid_shape"
  | "unknown_type"
  | "invalid_size"
  | "unknown_variable";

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

  return variables ? { type, size, variables } : { type, size };
}
