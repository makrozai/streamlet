/**
 * Designer / variable-inserter logic as pure functions (T14, spec S6 — the
 * product's signature feature): pick a widget type → ordered variable guide
 * with insertion guidance → compile an imported design → compiled output +
 * widget URL, or human-readable inline issues (unknown tokens etc.).
 *
 * Variable governance (frozen): the widget TYPE is authoritative for the
 * guided flow only; `compileWidget` validates tokens against the CATALOG.
 *
 * Pure and synchronous: no I/O — folder dialogs and persistence live in the
 * Electron shell, which calls these functions.
 */

import {
  getWidgetGuide,
  WIDGET_TYPES,
  type VariableGuideEntry,
  type WidgetType,
} from "../catalog/widget-types.js";
import {
  CompileError,
  compileWidget,
  type BindingTable,
} from "../compiler/compile.js";
import { ManifestError, parseManifest } from "../compiler/manifest.js";
import { widgetUrl } from "../app/widget-store.js";
import {
  goalKeyOfHtml,
  textSlotEntries,
  type GoalKey,
  type TextSlotEntry,
  type WidgetInstanceConfig,
} from "./widget-config.js";
import { explainIssue } from "./errors.js";

export interface DesignSource {
  /** index.html (required). */
  html: string;
  css?: string;
  js?: string;
  /** widget.json manifest source. */
  manifest: string;
}

export interface DesignIssue {
  /** Machine code (manifest/compile error code, or "missing_html"). */
  code: string;
  /** Human-readable raw technical message (kept as secondary debug detail). */
  message: string;
  /** Plain-language Spanish cause (primary message, from errors.ts). */
  why?: string;
  /** Plain-language Spanish way forward (from errors.ts). */
  fix?: string;
  /** Offending token or event name, when the error names one. */
  token?: string;
}

export type DesignOutcome =
  | {
      ok: true;
      widgetId: string;
      url: string;
      html: string;
      bindingTable: BindingTable;
      assets: string[];
      /** Whether the compiled output carries the design-system layer. */
      designSystem: boolean;
      /** The config panel's text editor entries (`data-mk-text` slots). */
      textSlots: TextSlotEntry[];
      /** The goal the design drives, when it binds goal variables. */
      goal?: GoalKey;
    }
  | { ok: false; issues: DesignIssue[] };

/** The widget types the guided flow offers (14 pack types + custom). */
export function widgetTypeOptions(): readonly WidgetType[] {
  return WIDGET_TYPES;
}

/**
 * Whether a design applies the MakroZai design system: the manifest's
 * `designSystem` flag, defaulting to true when it is absent, malformed or the
 * manifest itself is unreadable (compile surfaces the real error inline).
 */
export function designSystemEnabled(manifestSource: string): boolean {
  try {
    const parsed: unknown = JSON.parse(manifestSource);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return true;
    return (parsed as Record<string, unknown>)["designSystem"] !== false;
  } catch {
    return true;
  }
}

/** Ordered variable guide with insertion guidance for one widget type. */
export function variableGuide(typeId: string): VariableGuideEntry[] {
  return getWidgetGuide(typeId); // throws on unknown types
}

/** Maps a thrown manifest/compile error to an explained inline issue. */
function issueFrom(error: unknown): DesignIssue {
  if (error instanceof ManifestError) {
    return explainIssue({ code: error.code, message: error.message });
  }
  if (error instanceof CompileError) {
    const token = error.token ?? error.event;
    return explainIssue({
      code: error.code,
      message: error.message,
      ...(token !== undefined ? { token } : {}),
    });
  }
  if (error instanceof Error) {
    return explainIssue({ code: "compile", message: error.message });
  }
  return explainIssue({ code: "compile", message: String(error) });
}

/**
 * Compiles one imported design: manifest + files → self-contained widget and
 * its OBS URL, or the validation issues to show inline (never thrown). The
 * optional instance config resolves `data-mk-text` slots into static text at
 * compile time (T17b).
 */
export function compileDesign(
  source: DesignSource,
  options: {
    widgetId: string;
    baseUrl: string;
    instanceConfig?: WidgetInstanceConfig;
    /**
     * Panel toggle override for the manifest's `designSystem` flag. Absent
     * keeps the manifest (default on) — the panel only overrides what the
     * owner changed.
     */
    designSystem?: boolean;
  },
): DesignOutcome {
  if (source.html.trim() === "") {
    return {
      ok: false,
      issues: [
        explainIssue({
          code: "missing_html",
          message: "The design needs an index.html — the folder picker only counts with one.",
        }),
      ],
    };
  }
  try {
    const parsed = parseManifest(source.manifest);
    const manifest =
      options.designSystem === undefined
        ? parsed
        : { ...parsed, designSystem: options.designSystem };
    const result = compileWidget({
      design: {
        html: source.html,
        ...(source.css !== undefined ? { css: source.css } : {}),
        ...(source.js !== undefined ? { js: source.js } : {}),
      },
      manifest,
      ...(options.instanceConfig !== undefined
        ? { instanceConfig: options.instanceConfig }
        : {}),
    });
    const goal = goalKeyOfHtml(result.html);
    return {
      ok: true,
      widgetId: options.widgetId,
      url: widgetUrl(options.baseUrl, options.widgetId),
      html: result.html,
      bindingTable: result.bindingTable,
      assets: result.assets,
      designSystem: manifest.designSystem !== false,
      textSlots: textSlotEntries(source.html, manifest),
      ...(goal !== undefined ? { goal } : {}),
    };
  } catch (error) {
    return { ok: false, issues: [issueFrom(error)] };
  }
}
