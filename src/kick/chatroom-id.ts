/**
 * Kick channel/chatroom id resolution for the realtime socket.
 *
 * Subscribing to the socket needs the NUMERIC chatroom id (`chatrooms.{id}.v2`
 * & `chatroom_{id}`) and the NUMERIC channel id (`channel.{id}` & `channel_{id}`
 * string-id feeds are silent — verified live 2026-11-26). The single source
 * that pairs them is the v2 website API:
 *
 *   `GET https://kick.com/api/v2/channels/<slug>` with a PLAIN user agent
 *   (never spoof a browser UA) ->
 *   `{id, user_id, slug, chatroom: {id, chatable_id, ...}, followers_count, ...}`
 *
 * `api.kick.com/private/v1/channels/:slug` was evaluated and dropped: it
 * returns opaque string ids and no chatroom id, so it cannot feed the socket
 * naming. When numeric ids are unobtainable the typed
 * `ChatroomIdResolutionError` is raised. The response's `followers_count` is
 * kept in the result (T3 consumes it).
 */

export interface KickChannelIds {
  /** Numeric Kick channel id (feeds `channel.{id}` / `channel_{id}`). */
  channelId: string;
  /** Numeric Kick chatroom id (feeds `chatrooms.{id}.v2` / `chatroom_{id}`). */
  chatroomId: string;
  /** Follower total when the source carried one (string or number upstream). */
  followersCount?: number;
  /** Public avatar URL (`user.profile_pic`), when present. */
  avatarUrl?: string;
  /** Public display name (`user.username`), when present. */
  displayName?: string;
  /** Live state from the channel payload (`livestream.is_live`). */
  live?: boolean;
  /** Viewer count from the channel payload, when live. */
  viewers?: number;
}

/** Map-like cache: slug -> resolved ids. A `Map<string, KickChannelIds>` fits. */
export interface IdCache {
  get(slug: string): KickChannelIds | undefined;
  set(slug: string, ids: KickChannelIds): void;
}

/** Minimal structural HTTP response (so tests can mock HTTP without DOM lib). */
export interface HttpResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

/** Minimal request init so POST clients (realtime auth) can share the type. */
export interface RequestInitLike {
  /** Optional abort signal for cancellable requests (flow cancel/supersede). */
  signal?: AbortSignal;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

export type FetchLike = (
  url: string,
  init?: RequestInitLike,
) => Promise<HttpResponseLike>;

/** Thrown when the numeric channel/chatroom ids cannot be resolved. */
export class ChatroomIdResolutionError extends Error {
  readonly slug: string;
  readonly attempts: readonly { source: string; reason: string }[];

  constructor(slug: string, attempts: readonly { source: string; reason: string }[]) {
    super(`unable to resolve Kick channel/chatroom ids for "${slug}"`);
    this.name = "ChatroomIdResolutionError";
    this.slug = slug;
    this.attempts = attempts;
  }
}

export interface ResolveChannelIdsOptions {
  /** Injectable HTTP client; defaults to the global `fetch`. */
  fetchImpl?: FetchLike;
  /** Optional slug -> ids cache; a hit avoids HTTP entirely. */
  cache?: IdCache;
}

const SOURCE = "https://kick.com/api/v2/channels";

export function defaultFetch(url: string, init?: RequestInitLike): Promise<HttpResponseLike> {
  const impl = (globalThis as { fetch?: FetchLike }).fetch;
  if (!impl) {
    throw new Error("global fetch is unavailable; pass an explicit fetchImpl");
  }
  return impl(url, init);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asIdString(value: unknown): string | undefined {
  if (typeof value === "string" && value !== "") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

function isNumericId(value: string): boolean {
  return /^\d+$/.test(value);
}

function asCount(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

/**
 * Extracts the numeric ids from the verified v2 channel shape. Tolerant of
 * `chatroom_id`/`followersCount` spellings; a body missing either numeric id
 * is rejected so a wrong answer can never reach the socket.
 */
function extractIds(
  body: unknown,
): { ids: KickChannelIds } | { reason: string } {
  if (!isRecord(body)) return { reason: "response shape missing channel/chatroom id" };

  const chatroom = isRecord(body["chatroom"]) ? body["chatroom"] : undefined;
  const chatroomId = asIdString(chatroom?.["id"] ?? body["chatroom_id"]);
  const channelId = asIdString(chatroom?.["chatable_id"] ?? body["id"]);

  if (chatroomId === undefined || channelId === undefined) {
    return { reason: "response shape missing channel/chatroom id" };
  }
  if (!isNumericId(chatroomId) || !isNumericId(channelId)) {
    return { reason: `non-numeric ids are unusable for the socket (${channelId}/${chatroomId})` };
  }

  const ids: KickChannelIds = { channelId, chatroomId };
  const followersCount = asCount(body["followers_count"] ?? body["followersCount"]);
  if (followersCount !== undefined) ids.followersCount = followersCount;

  const user = isRecord(body["user"]) ? body["user"] : undefined;
  const avatar = user?.["profile_pic"];
  if (typeof avatar === "string" && avatar !== "") ids.avatarUrl = avatar;
  const displayName = user?.["username"] ?? user?.["name"];
  if (typeof displayName === "string" && displayName !== "") ids.displayName = displayName;

  const stream = isRecord(body["livestream"]) ? body["livestream"] : undefined;
  if (stream !== undefined) {
    ids.live = stream["is_live"] === true;
    const viewers = asCount(stream["viewer_count"]);
    if (viewers !== undefined) ids.viewers = viewers;
  }
  return { ids };
}

/**
 * Resolves the numeric Kick channel and chatroom ids (plus the follower
 * total) for a channel slug, caching the successful answer.
 */
export async function resolveChannelIds(
  slug: string,
  options: ResolveChannelIdsOptions = {},
): Promise<KickChannelIds> {
  const { cache } = options;
  const fetchImpl = options.fetchImpl ?? defaultFetch;

  const cached = cache?.get(slug);
  if (cached) return cached;

  const label = `${SOURCE}/:slug`;
  const attempts: { source: string; reason: string }[] = [];

  try {
    const response = await fetchImpl(`${SOURCE}/${encodeURIComponent(slug)}`);
    if (!response.ok) {
      attempts.push({ source: label, reason: `HTTP ${response.status}` });
    } else {
      const body = await response.json();
      const result = extractIds(body);
      if ("ids" in result) {
        cache?.set(slug, result.ids);
        return result.ids;
      }
      attempts.push({ source: label, reason: result.reason });
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    attempts.push({ source: label, reason });
  }

  throw new ChatroomIdResolutionError(slug, attempts);
}
