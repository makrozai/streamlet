/**
 * Per-widget instance configuration (T17b, spec S14) as pure functions.
 *
 * The frozen storage shape is one settings key per widget instance:
 * `widget.<instanceId>.config` = JSON
 * `{ goal?: { target: number, mode: "total" | "session" }, texts?: { slotKey: string } }`.
 *
 * This module owns:
 *  - the settings roundtrip (parse/serialize + the config form → settings
 *    mapping with inline issues, mirroring `goalSettings`: invalid input is
 *    never persisted),
 *  - the completed-state readout (`current/target · percent% · in progress|
 *    completed`; completed exactly when percent >= 100),
 *  - design derivation for the panel: `data-mk-text="<slotKey>"` text slots
 *    (declared label/default, else the slot key and the element's text) and
 *    the goal a design drives (from its `swc:goal.<g>.` tokens),
 *  - the effective goal-config resolver the app wiring feeds the
 *    GoalProjector with (widget instance configs collapsed per goal).
 *
 * Pure and synchronous: no I/O — settings reads/writes live in the Electron
 * shell, which calls these functions.
 */

import { scanTextSlots } from "../compiler/html-scan.js";
import type { WidgetManifest } from "../compiler/manifest.js";
import { positiveNumber, provided, type FieldIssue } from "./settings.js";
import type { WidgetOptionValue } from "./widget-options.js";

export type GoalKey = "followers" | "kicks" | "subs";
export type GoalModeOption = "total" | "session";

/** The frozen per-instance settings JSON (`widget.<instanceId>.config`). */
export interface WidgetInstanceConfig {
  goal?: { target: number; mode: GoalModeOption };
  texts?: Record<string, string>;
  /** Display options (`widget-options.ts` validates them against the type). */
  options?: Record<string, WidgetOptionValue>;
}

/** The settings key holding one instance's config JSON. */
export function widgetConfigSettingKey(widgetId: string): string {
  return `widget.${widgetId}.config`;
}

/** Canonical settings JSON (key order: goal, texts, options). */
export function widgetConfigSettingsValue(config: WidgetInstanceConfig): string {
  return JSON.stringify({
    ...(config.goal !== undefined ? { goal: config.goal } : {}),
    ...(config.texts !== undefined ? { texts: config.texts } : {}),
    ...(config.options !== undefined ? { options: config.options } : {}),
  });
}

/**
 * Parses a stored config JSON tolerantly: broken JSON or non-objects read as
 * undefined (never a crash); malformed goal/texts parts are dropped while the
 * valid ones survive.
 */
export function parseWidgetInstanceConfig(
  json: string | undefined,
): WidgetInstanceConfig | undefined {
  if (typeof json !== "string" || json.trim() === "") return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return undefined;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const config: WidgetInstanceConfig = {};

  const goal = obj.goal;
  if (typeof goal === "object" && goal !== null && !Array.isArray(goal)) {
    const target = positiveNumber((goal as Record<string, unknown>).target as number | string | undefined);
    const mode = (goal as Record<string, unknown>).mode;
    if (target !== undefined && (mode === "total" || mode === "session")) {
      config.goal = { target, mode };
    }
  }

  const texts = obj.texts;
  if (typeof texts === "object" && texts !== null && !Array.isArray(texts)) {
    const normalized: Record<string, string> = {};
    for (const [key, value] of Object.entries(texts)) {
      if (key.trim() !== "" && typeof value === "string") normalized[key] = value;
    }
    config.texts = normalized;
  }

  const options = obj.options;
  if (typeof options === "object" && options !== null && !Array.isArray(options)) {
    const normalized: Record<string, WidgetOptionValue> = {};
    for (const [key, value] of Object.entries(options)) {
      if (
        key.trim() !== "" &&
        (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
      ) {
        normalized[key] = value;
      }
    }
    config.options = normalized;
  }

  return config;
}

/** The config panel's form input (raw field values, hostile by contract). */
export interface WidgetConfigFormInput {
  goalTarget?: string | number;
  goalMode?: string | number;
  texts?: Record<string, string | number | undefined>;
  options?: Record<string, string | number | boolean | undefined>;
}

export interface WidgetConfigFormResult {
  /** Settings writes (one key) — only when the whole form is valid. */
  settings: Record<string, string>;
  /** The normalized config to feed the recompile (same gate as settings). */
  config?: WidgetInstanceConfig;
  /** Invalid fields (shown inline); their values are never persisted. */
  issues: FieldIssue[];
}

/**
 * Maps the config form to its settings write. All-or-nothing like
 * `goalSettings`: any invalid field produces issues and nothing persists.
 * Empty values are omitted — a blank field clears the override (text falls
 * back to the design's default, the goal to the settings screen's target).
 */
export function widgetConfigSettings(
  widgetId: string,
  input: WidgetConfigFormInput,
): WidgetConfigFormResult {
  const issues: FieldIssue[] = [];
  const config: WidgetInstanceConfig = {};

  const targetRaw = input.goalTarget;
  if (provided(targetRaw)) {
    const target = positiveNumber(targetRaw);
    const modeRaw = input.goalMode;
    const mode = typeof modeRaw === "number" ? String(modeRaw) : (modeRaw ?? "").trim();
    if (target === undefined) {
      issues.push({
        field: "goalTarget",
        message: "Enter a number greater than zero, or leave it empty.",
      });
    } else if (mode !== "total" && mode !== "session") {
      issues.push({ field: "goalMode", message: 'Pick "total" or "session" for the goal.' });
    } else {
      config.goal = { target, mode };
    }
  }

  const textsIn = input.texts;
  if (textsIn !== undefined) {
    const texts: Record<string, string> = {};
    for (const [key, value] of Object.entries(textsIn)) {
      if (key.trim() === "") {
        issues.push({ field: "texts", message: "Text slots need a slot name." });
        continue;
      }
      if (value === undefined) continue;
      const text = String(value).trim();
      if (text !== "") texts[key] = text;
    }
    if (Object.keys(texts).length > 0) config.texts = texts;
  }

  const optionsIn = input.options;
  if (optionsIn !== undefined) {
    const options: Record<string, WidgetOptionValue> = {};
    for (const [key, value] of Object.entries(optionsIn)) {
      if (key.trim() === "" || value === undefined) continue;
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
        options[key] = value;
      }
    }
    if (Object.keys(options).length > 0) config.options = options;
  }

  if (issues.length > 0) return { settings: {}, issues };
  return {
    settings: { [widgetConfigSettingKey(widgetId)]: widgetConfigSettingsValue(config) },
    config,
    issues: [],
  };
}

/** The live goal readout shown by the config panel. */
export interface GoalStatus {
  current?: number;
  target?: number;
  percent?: number;
  completed: boolean;
  label: string;
}

/**
 * Computes the readout `current/target · percent% · in progress|completed`.
 * "completed" is exactly `percent >= 100`; the displayed percent floors so it
 * never overstates progress.
 */
export function goalStatus(current: number | undefined, target: number | undefined): GoalStatus {
  const okTarget = target !== undefined && Number.isFinite(target) && target > 0 ? target : undefined;
  if (okTarget === undefined) return { completed: false, label: "no target set" };
  if (current === undefined || !Number.isFinite(current)) {
    return { completed: false, label: "no data yet" };
  }
  const percent = (current / okTarget) * 100;
  const completed = percent >= 100;
  return {
    current,
    target: okTarget,
    percent,
    completed,
    label: `${current}/${okTarget} · ${Math.floor(percent)}% · ${completed ? "completed" : "in progress"}`,
  };
}

/** One `data-mk-text` slot as the panel's text editor shows it. */
export interface TextSlotEntry {
  key: string;
  label: string;
  default: string;
}

/**
 * The slot editor entries of a design: every `data-mk-text` mark in document
 * order (unique keys), labeled/defaulted by the manifest's `config.texts`
 * declaration when it has one, else by the slot key and the element's text.
 */
export function textSlotEntries(html: string, manifest: WidgetManifest): TextSlotEntry[] {
  const declared = manifest.config?.texts ?? {};
  const entries = new Map<string, TextSlotEntry>();
  for (const slot of scanTextSlots(html)) {
    if (entries.has(slot.key)) continue;
    const entry = declared[slot.key];
    entries.set(slot.key, {
      key: slot.key,
      label: entry?.label ?? slot.key,
      default: entry?.default ?? slot.text,
    });
  }
  return [...entries.values()];
}

const GOAL_TOKEN_RE = /swc:goal\.(followers|kicks|subs)\./;

/** The goal a design drives, from its `swc:goal.<g>.` tokens (document order). */
export function goalKeyOfHtml(html: string): GoalKey | undefined {
  const match = GOAL_TOKEN_RE.exec(html);
  return match?.[1] as GoalKey | undefined;
}

/** Read surface the resolver needs (the app's widget registry + settings). */
export interface GoalConfigSource {
  listWidgets(): { id: string }[];
  getWidget(id: string): { html: string } | undefined;
  getSetting(key: string): string | undefined;
}

export type GoalConfigResolver = (
  goal: GoalKey,
) => { target?: number; mode?: GoalModeOption } | undefined;

/**
 * Collapses widget instance configs into one effective config per goal: the
 * first widget (sorted by id — deterministic) that both drives the goal and
 * stores a `goal` block wins. Instances without one leave the goal to the
 * settings screen's target and the T10 default modes.
 */
export function createGoalConfigResolver(source: GoalConfigSource): GoalConfigResolver {
  // The goal of a compiled design never changes with its HTML reference, so
  // the derivation is memoized per distinct HTML string.
  const goalByHtml = new Map<string, GoalKey | undefined>();
  return (goal) => {
    const widgets = [...source.listWidgets()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const { id } of widgets) {
      const html = source.getWidget(id)?.html;
      if (html === undefined) continue;
      if (!goalByHtml.has(html)) goalByHtml.set(html, goalKeyOfHtml(html));
      if (goalByHtml.get(html) !== goal) continue;
      const config = parseWidgetInstanceConfig(source.getSetting(widgetConfigSettingKey(id)));
      if (config?.goal !== undefined) return config.goal;
    }
    return undefined;
  };
}
