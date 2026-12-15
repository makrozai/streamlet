/**
 * Pre-Spanish alert text defaults (T3/S5 residue).
 *
 * T3 translated the six alert packages' `config.texts[*].default` to Spanish,
 * but instance configs saved before that still hold the OLD English defaults
 * and override them on every compile (save keeps every non-empty text field).
 * A saved value that EXACTLY equals the pre-Spanish default for its slot is
 * therefore read as "no override" so the package's Spanish default applies.
 *
 * Only slots whose default actually changed are listed: for the untouched ones
 * ("subs", "Kicks", "viewers") the old default IS today's default.
 */

import type { WidgetInstanceConfig } from "../ui/widget-config.js";

export const LEGACY_ALERT_TEXT_DEFAULTS: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = Object.freeze({
  "alert-follow": Object.freeze({
    followHeadline: "New follower",
    followDetail: "joined the community",
  }),
  "alert-sub": Object.freeze({
    subHeadline: "New subscriber",
    subMonthsSuffix: "-month subscriber",
    subGiftedPrefix: "gifted by",
  }),
  "alert-gift": Object.freeze({
    giftHeadline: "Gifted subs",
    giftCountPrefix: "gifted",
    giftGifteesPrefix: "to",
  }),
  "alert-donation": Object.freeze({ donationHeadline: "New donation" }),
  "alert-redeem": Object.freeze({ redeemHeadline: "Reward redeemed" }),
  "alert-host": Object.freeze({ hostHeadline: "Incoming host", hostViewersPrefix: "brought" }),
});

/**
 * Drops saved text overrides that are the exact pre-T3 English default of
 * their slot; every other value (including a value equal to the new Spanish
 * default) is kept. Pure: the input config is never mutated.
 */
export function normalizeLegacyTextDefaults(
  config: WidgetInstanceConfig | undefined,
  widgetType: string,
): WidgetInstanceConfig | undefined {
  if (config === undefined || config.texts === undefined) return config;
  const legacy = LEGACY_ALERT_TEXT_DEFAULTS[widgetType];
  if (legacy === undefined) return config;
  let dropped = false;
  const texts: Record<string, string> = {};
  for (const [key, value] of Object.entries(config.texts)) {
    if (legacy[key] === value) {
      dropped = true;
      continue;
    }
    texts[key] = value;
  }
  if (!dropped) return config;
  const next: WidgetInstanceConfig = { ...config };
  if (Object.keys(texts).length > 0) next.texts = texts;
  else delete next.texts;
  return next;
}
