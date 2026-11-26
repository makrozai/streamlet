/**
 * Kick REST polling for counters and stream state (T3, specs S4/S10).
 *
 * Source priority (the owner's Kick app does not exist yet — T13 — so both
 * worlds are supported):
 *
 *  With token:
 *    a. `GET /public/v1/channels?slug=<slug>` -> subscriber counts and
 *       `stream` {is_live, viewer_count, title, category};
 *    b. `GET /public/v1/users/livestreams?user_id=<id>` -> `viewer_count`
 *       (~60 s server refresh); the user id comes from (a)'s broadcaster id.
 *
 *  Without token (fallbacks, verified live 2026-11-26):
 *    a. `kick.com/api/v2/channels/<slug>` followers_count — via
 *       `resolveChannelIds` (reused, not re-parsed ad hoc);
 *    b. `api.kick.com/private/v1/livestreams` -> matched by
 *       `streamer.user.username` == slug (case-insensitive) -> `viewer_count`;
 *       absence from the live list means offline.
 *
 * Emissions are `counter_update` AddEventInputs with `{ counter, value }`
 * payloads (the exact shape normalize.ts uses for FollowersUpdated). Stream
 * state is reported in counter payloads (`stream_is_live` etc.) — polling
 * NEVER synthesizes `stream_up`/`stream_down` session events; those are the
 * socket's job. A single source failure degrades to a gap (never a wrong
 * zero) and surfaces through `onError`; the poller never throws per-source.
 */

import type { AddEventInput } from "../store/event-store.js";
import {
  resolveChannelIds,
  type FetchLike,
  type RequestInitLike,
} from "./chatroom-id.js";
import type { EventSink } from "./connector.js";

export const PUBLIC_CHANNELS_URL = "https://api.kick.com/public/v1/channels";
export const PUBLIC_USERS_LIVESTREAMS_URL =
  "https://api.kick.com/public/v1/users/livestreams";
export const PRIVATE_LIVESTREAMS_URL =
  "https://api.kick.com/private/v1/livestreams";

const DEFAULT_INTERVAL_MS = 60_000;

export interface KickPollerOptions {
  /** Kick channel slug to poll. */
  slug: string;
  /** Injectable HTTP client; defaults to the global `fetch`. */
  fetchImpl?: FetchLike;
  /** Optional token provider (the owner's Kick app, T13). */
  tokenProvider?: () => string | undefined | Promise<string | undefined>;
  sink: EventSink;
  onError?: (error: Error) => void;
  /** Poll interval in ms (default 60 s). */
  intervalMs?: number;
  /** Injectable timers so tests drive the interval deterministically. */
  setIntervalImpl?: (fn: () => void, ms: number) => unknown;
  clearIntervalImpl?: (handle: unknown) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Numeric value from a number or a numeric string (kicksdk §5.1). */
function asCount(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function pick(record: Record<string, unknown>, path: string): unknown {
  let current: unknown = record;
  for (const segment of path.split(".")) {
    if (!isRecord(current)) return undefined;
    current = current[segment];
  }
  return current;
}

function defaultSetInterval(fn: () => void, ms: number): unknown {
  return setInterval(fn, ms);
}

function defaultClearInterval(handle: unknown): void {
  clearInterval(handle as ReturnType<typeof setInterval>);
}

export class KickPoller {
  #slug: string;
  #fetchImpl: FetchLike;
  #tokenProvider: (() => string | undefined | Promise<string | undefined>) | undefined;
  #sink: EventSink;
  #onError: (error: Error) => void;
  #intervalMs: number;
  #setIntervalImpl: (fn: () => void, ms: number) => unknown;
  #clearIntervalImpl: (handle: unknown) => void;
  #timer: unknown;
  #polling = false;
  /** Last successfully resolved channel id (degrade to last known). */
  #lastChannelId: string | undefined;

  constructor(options: KickPollerOptions) {
    this.#slug = options.slug;
    this.#fetchImpl =
      options.fetchImpl ??
      ((url: string, init?: RequestInitLike) => {
        const impl = (globalThis as { fetch?: FetchLike }).fetch;
        if (!impl) {
          throw new Error("global fetch is unavailable; pass an explicit fetchImpl");
        }
        return impl(url, init);
      });
    this.#tokenProvider = options.tokenProvider;
    this.#sink = options.sink;
    this.#onError = options.onError ?? (() => {});
    this.#intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
    this.#setIntervalImpl = options.setIntervalImpl ?? defaultSetInterval;
    this.#clearIntervalImpl = options.clearIntervalImpl ?? defaultClearInterval;
  }

  /**
   * One immediate poll emitting current counters (startup resync, so widgets
   * are never stale after app start). Never rejects on source failures.
   */
  async resync(): Promise<void> {
    if (this.#polling) return;
    this.#polling = true;
    try {
      await this.#poll();
    } finally {
      this.#polling = false;
    }
  }

  /** Startup resync first, then poll on the interval. */
  async start(): Promise<void> {
    if (this.#timer !== undefined) return;
    await this.resync();
    this.#timer = this.#setIntervalImpl(() => {
      void this.resync();
    }, this.#intervalMs);
  }

  stop(): void {
    if (this.#timer !== undefined) {
      this.#clearIntervalImpl(this.#timer);
      this.#timer = undefined;
    }
  }

  async #poll(): Promise<void> {
    // Followers + channel id: the v2 source via the shared resolver (the
    // official API has no follower count). Fresh each cycle on purpose — the
    // id cache would freeze followersCount.
    let channelId: string | undefined;
    try {
      const ids = await resolveChannelIds(this.#slug, {
        fetchImpl: this.#fetchImpl,
      });
      channelId = ids.channelId;
      this.#lastChannelId = ids.channelId;
      if (ids.followersCount !== undefined) {
        this.#emit(ids.channelId, "followers", ids.followersCount);
      }
    } catch (error) {
      this.#report(error);
    }
    channelId = channelId ?? this.#lastChannelId;
    if (!channelId) return; // no known channel: a gap, never a wrong channel.

    const token = await this.#token();
    if (token) await this.#pollOfficial(channelId, token);
    else await this.#pollFallback(channelId);
  }

  async #token(): Promise<string | undefined> {
    if (!this.#tokenProvider) return undefined;
    try {
      const token = await this.#tokenProvider();
      return token === "" ? undefined : token;
    } catch (error) {
      this.#report(error);
      return undefined;
    }
  }

  /** Official endpoints (app/user token). */
  async #pollOfficial(channelId: string, token: string): Promise<void> {
    let viewersHandled = false;
    let viewersFallback: number | undefined;
    let offline = false;
    let broadcasterId: string | undefined;

    try {
      const body = await this.#getJson(
        `${PUBLIC_CHANNELS_URL}?slug=${encodeURIComponent(this.#slug)}`,
        token,
      );
      const channel = this.#pickChannel(body);
      if (!channel) throw new Error("channels response missing the channel entry");

      for (const [counter, field] of [
        ["subs_active", "active_subscribers_count"],
        ["subs_gifted", "active_gifted_subscribers_count"],
        ["subs_canceled", "canceled_subscribers_count"],
      ] as const) {
        const value = asCount(channel[field]);
        if (value !== undefined) this.#emit(channelId, counter, value);
      }

      const stream = isRecord(channel["stream"]) ? channel["stream"] : undefined;
      if (stream) {
        this.#emit(channelId, "stream_is_live", stream["is_live"] === true);
        const title = stream["title"];
        if (typeof title === "string") this.#emit(channelId, "stream_title", title);
        const category = stream["category"];
        const categoryName = isRecord(category) ? category["name"] : category;
        if (typeof categoryName === "string") {
          this.#emit(channelId, "stream_category", categoryName);
        }
        viewersFallback = asCount(stream["viewer_count"]);
        offline = stream["is_live"] !== true;
      } else {
        this.#emit(channelId, "stream_is_live", false);
        offline = true;
      }

      const rawBroadcasterId = asCount(channel["broadcaster_user_id"]);
      broadcasterId =
        rawBroadcasterId !== undefined ? String(rawBroadcasterId) : undefined;
    } catch (error) {
      this.#report(error);
    }

    if (broadcasterId !== undefined) {
      try {
        const body = await this.#getJson(
          `${PUBLIC_USERS_LIVESTREAMS_URL}?user_id=${broadcasterId}`,
          token,
        );
        const entry = this.#pickLivestream(body, broadcasterId);
        const viewers = entry ? asCount(entry["viewer_count"]) : undefined;
        if (viewers !== undefined) {
          this.#emit(channelId, "viewers", viewers);
          viewersHandled = true;
        }
      } catch (error) {
        this.#report(error);
      }
    }

    if (!viewersHandled) {
      if (viewersFallback !== undefined) {
        this.#emit(channelId, "viewers", viewersFallback);
      } else if (offline) {
        // The source answered and the channel is not live: a real zero.
        this.#emit(channelId, "viewers", 0);
      }
      // else: gap — never a wrong zero.
    }
  }

  /** Unofficial fallbacks (no token). */
  async #pollFallback(channelId: string): Promise<void> {
    try {
      const body = await this.#getJson(PRIVATE_LIVESTREAMS_URL);
      const livestreams = this.#pickLivestreams(body);
      const slug = this.#slug.toLowerCase();
      const match = livestreams.find((entry) => {
        const username = pick(entry, "streamer.user.username");
        return typeof username === "string" && username.toLowerCase() === slug;
      });
      if (match) {
        this.#emit(channelId, "stream_is_live", true);
        const viewers = asCount(match["viewer_count"]);
        if (viewers !== undefined) this.#emit(channelId, "viewers", viewers);
      } else {
        // The live list answered and this channel is not in it: offline.
        this.#emit(channelId, "stream_is_live", false);
        this.#emit(channelId, "viewers", 0);
      }
    } catch (error) {
      this.#report(error);
    }
  }

  async #getJson(url: string, token?: string): Promise<unknown> {
    const init: RequestInitLike | undefined = token
      ? { headers: { Authorization: `Bearer ${token}` } }
      : undefined;
    const response = await this.#fetchImpl(url, init);
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
    return response.json();
  }

  #pickChannel(body: unknown): Record<string, unknown> | undefined {
    if (!isRecord(body)) return undefined;
    const data = body["data"];
    if (Array.isArray(data)) {
      const entry = data.find(
        (item) => isRecord(item) && item["slug"] === this.#slug,
      );
      return isRecord(entry) ? entry : isRecord(data[0]) ? data[0] : undefined;
    }
    return isRecord(data) ? data : body;
  }

  #pickLivestreams(body: unknown): Record<string, unknown>[] {
    if (!isRecord(body)) return [];
    const data = body["data"];
    const container = isRecord(data) ? data : body;
    const list = Array.isArray(container["livestreams"])
      ? container["livestreams"]
      : Array.isArray(data)
        ? data
        : [];
    return list.filter(isRecord);
  }

  #pickLivestream(body: unknown, broadcasterId: string): Record<string, unknown> | undefined {
    const entries = this.#pickLivestreams(body);
    // Only an id match counts: falling back to "first entry" would leak
    // another streamer's viewer count. No match -> a gap, never wrong data.
    return entries.find((entry) => {
      const id = pick(entry, "broadcaster_user.id") ?? pick(entry, "broadcaster_user_id");
      return id !== undefined && String(asCount(id) ?? id) === broadcasterId;
    });
  }

  #emit(channelId: string, counter: string, value: unknown): void {
    const input: AddEventInput = {
      platform: "kick",
      channelId,
      type: "counter_update",
      payload: { counter, value },
    };
    try {
      this.#sink(input);
    } catch (error) {
      this.#report(error);
    }
  }

  #report(error: unknown): void {
    this.#onError(error instanceof Error ? error : new Error(String(error)));
  }
}
