/**
 * Linked-account identity parsing (S4/S5): turns Kick's `users` + `channels`
 * payloads into the shape the topbar/account card render.
 *
 * Pure: the network call and the token live in the app wiring; this module only
 * decides what the response means and never invents fields.
 */

export interface AccountProfile {
  connected: boolean;
  platform: "kick";
  user?: { name: string; avatarUrl?: string };
  channel?: { slug: string; id?: string; live: boolean };
  /** ISO expiry of the stored access token, when known. */
  tokenExpiresAt?: string;
  /** False when the stored token is expired (reconnect needed). */
  tokenValid?: boolean;
}

/** The disconnected baseline (also the shape for "no account configured"). */
export const DISCONNECTED_ACCOUNT: AccountProfile = { connected: false, platform: "kick" };

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}

function firstData(body: unknown): Record<string, unknown> | undefined {
  const record = asRecord(body);
  const data = record?.["data"];
  return Array.isArray(data) && data.length > 0 ? asRecord(data[0]) : undefined;
}

/** Builds the profile from the two API bodies; malformed input stays empty. */
export function parseAccountProfile(users: unknown, channels: unknown): AccountProfile {
  const user = firstData(users);
  const channel = firstData(channels);

  const name = typeof user?.["name"] === "string" ? user["name"] : undefined;
  const avatar =
    typeof user?.["profile_picture"] === "string" ? user["profile_picture"] : undefined;
  const slug = typeof channel?.["slug"] === "string" ? channel["slug"] : undefined;
  const rawId = channel?.["broadcaster_user_id"];
  const id = typeof rawId === "number" || typeof rawId === "string" ? String(rawId) : undefined;
  const stream = asRecord(channel?.["stream"]);
  const live = stream?.["is_live"] === true;

  return {
    connected: true,
    platform: "kick",
    ...(name !== undefined
      ? { user: { name, ...(avatar !== undefined ? { avatarUrl: avatar } : {}) } }
      : {}),
    ...(slug !== undefined
      ? { channel: { slug, ...(id !== undefined ? { id } : {}), live } }
      : {}),
  };
}
