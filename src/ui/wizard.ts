/**
 * Connection-wizard logic as pure functions (T14, specs S6/S8).
 *
 * The wizard adds a Kick channel by slug with NO login (public data), and
 * carries the disabled "Conectar cuenta" state until Kick app credentials
 * land (T13). Pure and synchronous: no I/O — the Electron shell calls these
 * and persists through the store's settings API.
 */

export type SlugCheck =
  | { ok: true; slug: string }
  | { ok: false; message: string };

/** Settings key holding the channel list (JSON array of Kick slugs). */
export const CHANNELS_SETTINGS_KEY = "channels";

/** Disabled OAuth action state until credentials load (T13/T13b). */
export interface AccountConnectionState {
  enabled: boolean;
  label: string;
  hint: string;
}

export const ACCOUNT_CONNECTION: AccountConnectionState = {
  enabled: false,
  label: "Conectar cuenta",
  hint: "Llega con las credenciales de tu app de Kick.",
};

/**
 * Pure builder for the wizard's account action state: enabled once the Kick
 * app credentials load, showing "Cuenta conectada" once tokens exist. The
 * optional `hint` override carries a human reason (e.g. a load failure) to
 * the UI.
 */
export function accountConnectionState(input: {
  hasCredentials: boolean;
  connected?: boolean;
  hint?: string;
}): AccountConnectionState {
  if (!input.hasCredentials) {
    return input.hint !== undefined
      ? { enabled: false, label: "Conectar cuenta", hint: input.hint }
      : { ...ACCOUNT_CONNECTION };
  }
  if (input.connected === true) {
    return {
      enabled: false,
      label: "Cuenta conectada",
      hint: "El leaderboard de Kicks y las recompensas del canal quedan desbloqueados para tus widgets.",
    };
  }
  return {
    enabled: true,
    label: "Conectar cuenta",
    hint: "Abre Kick en tu navegador para dar los permisos.",
  };
}

/**
 * Validates and normalizes a Kick channel slug (trimmed, lowercase — Kick
 * slugs are the lowercase channel names in `kick.com/<slug>`).
 */
export function normalizeChannelSlug(input: string): SlugCheck {
  let slug = input.trim().toLowerCase();
  if (slug === "") {
    return { ok: false, message: "Ingresá el nombre del canal de Kick (el que aparece en kick.com/<nombre>)." };
  }
  // Accept pasted Kick URLs (kick.com/<slug>...) and @handles: extract the slug.
  const urlMatch = slug.match(/^(?:https?:\/\/)?(?:www\.)?kick\.com\/([^/?#\s]+)/);
  if (urlMatch?.[1] !== undefined) {
    slug = urlMatch[1];
  } else if (slug.startsWith("@")) {
    slug = slug.slice(1);
  }
  if (!/^[a-z0-9_-]{2,30}$/.test(slug)) {
    return {
      ok: false,
      message: "El nombre del canal usa 2–30 letras, números, guiones bajos o guiones.",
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
