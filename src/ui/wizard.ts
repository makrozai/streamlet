/**
 * Connection-wizard logic as pure functions (T14, specs S6/S8).
 *
 * The wizard adds a Kick channel by slug with NO login (public data), and
 * carries the disabled "Connect account" state until Kick app credentials
 * land (T13). Pure and synchronous: no I/O — the Electron shell calls these
 * and persists through the store's settings API.
 */

export type SlugCheck =
  | { ok: true; slug: string }
  | { ok: false; message: string };

/** Settings key holding the channel list (JSON array of Kick slugs). */
export const CHANNELS_SETTINGS_KEY = "channels";

/** Disabled OAuth action state until T13 lands. */
export interface AccountConnectionState {
  enabled: false;
  label: string;
  hint: string;
}

export const ACCOUNT_CONNECTION: AccountConnectionState = {
  enabled: false,
  label: "Connect account",
  hint: "Coming with your Kick app credentials. Public channel data already works without logging in.",
};

/**
 * Validates and normalizes a Kick channel slug (trimmed, lowercase — Kick
 * slugs are the lowercase channel names in `kick.com/<slug>`).
 */
export function normalizeChannelSlug(input: string): SlugCheck {
  const slug = input.trim().toLowerCase();
  if (slug === "") {
    return { ok: false, message: "Enter the Kick channel name (the one in kick.com/<name>)." };
  }
  if (!/^[a-z0-9_-]{2,30}$/.test(slug)) {
    return {
      ok: false,
      message: "Channel names use 2–30 letters, numbers, underscores or hyphens.",
    };
  }
  return { ok: true, slug };
}

/** Serializes the channel list for the settings API. */
export function channelsSettingsValue(slugs: readonly string[]): string {
  return JSON.stringify([...slugs]);
}

/** Tolerant parse of the stored channel list; garbage means empty, never a crash. */
export function parseChannelsSettings(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === "") return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((entry): entry is string => typeof entry === "string" && entry !== "");
}
