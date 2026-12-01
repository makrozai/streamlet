/**
 * Fixed widget ids (S2): exactly one widget instance per type, with an
 * app-owned, stable, non-editable id used in the OBS URL (`/w/<id>`).
 *
 * The id is a clean slug (not the internal type id) so the URL is friendly, and
 * it never changes when a template is replaced or a config is saved. The map is
 * the single source of truth; `widgetIdForType` throws for an unknown type so a
 * new type cannot ship without an id.
 */

import { WIDGET_TYPES } from "./widget-types.js";

export const WIDGET_ID_BY_TYPE: Readonly<Record<string, string>> = Object.freeze({
  "pill-last-follower": "last-follower",
  "pill-last-subscriber": "last-subscriber",
  "pill-last-donor": "last-donor",
  "goal-followers": "goal-followers",
  "goal-subs": "goal-subs",
  "goal-stream-kicks": "goal-kicks",
  "alert-follow": "alert-follow",
  "alert-sub": "alert-sub",
  "alert-gift": "alert-gift",
  "alert-donation": "alert-donation",
  "alert-redeem": "alert-redeem",
  "alert-host": "alert-host",
  "alerts-combined": "alerts",
  "last-n-lists": "last-lists",
  "top-donors": "top-donors",
  "session-counters": "session-counters",
  "viewers-uptime": "viewers",
  "chat-overlay": "chat",
  "poll-overlay": "poll",
  "pin-banner": "pin-banner",
  "redeem-moderation": "redeem-moderation",
  custom: "custom",
});

/** The fixed widget id for a type; throws for an unknown type. */
export function widgetIdForType(typeId: string): string {
  const id = WIDGET_ID_BY_TYPE[typeId];
  if (id === undefined) {
    throw new Error(`No fixed widget id for type "${typeId}"`);
  }
  return id;
}

/**
 * Built-in package directory (under `widgets/`) for each type. `custom` has
 * none: it requires an uploaded template. Used by precompile and the built-in
 * picker to map a type to its default design source.
 */
export const WIDGET_PACKAGE_BY_TYPE: Readonly<Record<string, string>> = Object.freeze({
  "pill-last-follower": "stream-pill-follower",
  "pill-last-subscriber": "stream-pill-subscriber",
  "pill-last-donor": "stream-pill-donor",
  "goal-followers": "goal-followers",
  "goal-subs": "goal-subs",
  "goal-stream-kicks": "goal-stream-kicks",
  "alert-follow": "alert-follow",
  "alert-sub": "alert-sub",
  "alert-gift": "alert-gift",
  "alert-donation": "alert-donation",
  "alert-redeem": "alert-redeem",
  "alert-host": "alert-host",
  "alerts-combined": "alerts-combined",
  "last-n-lists": "last-n-lists",
  "top-donors": "top-donors",
  "session-counters": "session-counters",
  "viewers-uptime": "viewers-uptime",
  "chat-overlay": "chat-overlay",
  "poll-overlay": "poll-overlay",
  "pin-banner": "pin-banner",
  "redeem-moderation": "redeem-moderation",
});

/** The built-in package dir for a type, or undefined for `custom`. */
export function builtInPackageFor(typeId: string): string | undefined {
  return WIDGET_PACKAGE_BY_TYPE[typeId];
}

const TYPE_BY_ID: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(Object.entries(WIDGET_ID_BY_TYPE).map(([type, id]) => [id, type])),
);

/** The widget type for a fixed id (reverse of {@link widgetIdForType}). */
export function widgetTypeForId(id: string): string | undefined {
  return TYPE_BY_ID[id];
}

/** Every registered type paired with its fixed id, in registry order. */
export function fixedWidgets(): ReadonlyArray<{ type: string; id: string }> {
  return WIDGET_TYPES.map((type) => ({ type: type.id, id: widgetIdForType(type.id) }));
}
