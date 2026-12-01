/**
 * Per-widget display options (`widget.<id>.config.options`).
 *
 * These are the "Opciones de pantalla" the Designer exposes: they do not change
 * what the widget shows (that is live data) but how it behaves (exclusions,
 * limits, toggles, alert duration). Each widget type declares its options; a
 * stored value is validated/clamped against that declaration, and absent values
 * fall back to the declared default.
 *
 * The compile/serve step injects the resolved options into the widget (e.g.
 * `window.swc.config`) and the widget's `widget.js` reads them; this module is
 * the pure schema/validation half.
 */

export type WidgetOptionValue = string | number | boolean;

export interface WidgetOptionDef {
  key: string;
  label: string;
  type: "text" | "number" | "boolean";
  default: WidgetOptionValue;
  /** Inclusive bounds for number options. */
  min?: number;
  max?: number;
}

const CHAT_OPTIONS: readonly WidgetOptionDef[] = [
  {
    key: "excludedUsers",
    label: "Excluir usuarios (bots)",
    type: "text",
    default: "streamelements, botrix, nightbot, streamlabs",
  },
  { key: "maxMessages", label: "Máximo de mensajes", type: "number", default: 30, min: 1, max: 100 },
  { key: "hideCommands", label: "Ocultar comandos que empiezan con !", type: "boolean", default: true },
  { key: "showBadges", label: "Mostrar badges", type: "boolean", default: true },
  { key: "showColors", label: "Mostrar colores de usuario", type: "boolean", default: true },
];

const ALERT_OPTIONS: readonly WidgetOptionDef[] = [
  { key: "durationSeconds", label: "Duración en pantalla (s)", type: "number", default: 5, min: 1, max: 30 },
  { key: "soundUrl", label: "Sonido del evento (URL o ruta, vacío = sin sonido)", type: "text", default: "" },
];

/** Pills: what to show while there is no captured event yet. */
const PILL_OPTIONS: readonly WidgetOptionDef[] = [
  { key: "emptyText", label: "Texto sin datos", type: "text", default: "Sin datos" },
];

/** Options declared by a widget type (empty when it has none). */
export function widgetOptionDefs(typeId: string): readonly WidgetOptionDef[] {
  if (typeId === "chat-overlay") return CHAT_OPTIONS;
  if (typeId.startsWith("alert-")) return ALERT_OPTIONS;
  if (typeId.startsWith("pill-")) return PILL_OPTIONS;
  return [];
}

/** The declared default for every option of a type. */
export function defaultWidgetOptions(typeId: string): Record<string, WidgetOptionValue> {
  const out: Record<string, WidgetOptionValue> = {};
  for (const def of widgetOptionDefs(typeId)) out[def.key] = def.default;
  return out;
}

function normalizeOne(def: WidgetOptionDef, value: unknown): WidgetOptionValue | undefined {
  if (def.type === "boolean") return typeof value === "boolean" ? value : undefined;
  if (def.type === "text") return typeof value === "string" ? value.trim() : undefined;
  // number
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n)) return undefined;
  let clamped = Math.floor(n);
  if (def.min !== undefined) clamped = Math.max(def.min, clamped);
  if (def.max !== undefined) clamped = Math.min(def.max, clamped);
  return clamped;
}

/**
 * Validates a raw `options` bag against the type's schema. Only known keys with
 * the right primitive type survive (numbers are clamped); anything else is
 * dropped, so a malformed stored value never reaches the widget.
 */
export function normalizeWidgetOptions(
  typeId: string,
  raw: unknown,
): Record<string, WidgetOptionValue> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const record = raw as Record<string, unknown>;
  const out: Record<string, WidgetOptionValue> = {};
  for (const def of widgetOptionDefs(typeId)) {
    if (!(def.key in record)) continue;
    const value = normalizeOne(def, record[def.key]);
    if (value !== undefined) out[def.key] = value;
  }
  return out;
}

/** Effective options for a widget: defaults merged with the stored (valid) ones. */
export function resolveWidgetOptions(
  typeId: string,
  stored: unknown,
): Record<string, WidgetOptionValue> {
  return { ...defaultWidgetOptions(typeId), ...normalizeWidgetOptions(typeId, stored) };
}
