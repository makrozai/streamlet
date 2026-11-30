/**
 * Kick connector: id resolution + transport + normalizer -> EventSink.
 *
 * The default transport is the Centrifugo realtime client (Kick's live feed
 * since Oct 2026) subscribed to all four channel feeds via `kickFeeds()`; the
 * legacy Pusher client is an explicit opt-in injection (default off). The same
 * event can arrive on several feeds (e.g. stream stop on `chatrooms.<id>.v2`
 * and `channel.<id>`), so frames are deduplicated by identity (event name +
 * payload id or stable content hash + timestamp) inside a small TTL window
 * before normalization. The sink is deliberately decoupled from the
 * EventStore — a later task wires it to persistence and the bus.
 */

import type { AddEventInput } from "../store/event-store.js";
import {
  resolveChannelIds,
  type FetchLike,
  type IdCache,
  type KickChannelIds,
} from "./chatroom-id.js";
import { normalizeFrame } from "./normalize.js";
import type {
  PusherCloseInfo,
  PusherFactory,
  PusherFrame,
  WebSocketFactory,
} from "./pusher-client.js";
import { KickRealtimeClient, kickFeeds } from "./realtime.js";

/** Receives every normalized event produced by the connector. */
export interface EventSink {
  (input: AddEventInput): void;
}

/** Connection state the capture panel reports (never inferred from events). */
export type ConnectorState = "idle" | "connecting" | "connected" | "disconnected" | "stopped";

/** What a transport receives from the connector. */
export interface TransportParams {
  /** Feed names to subscribe to (all four Kick feeds, numeric ids). */
  feeds: string[];
  onFrame: (frame: PusherFrame) => void;
  onError: (error: Error) => void;
  onClose: (info: PusherCloseInfo) => void;
  /** Fired when the underlying socket (re)opens, when the transport can tell. */
  onOpen?: () => void;
}

/** The surface the connector depends on in a transport. */
export interface KickTransport {
  connect(): void | Promise<void>;
  disconnect(): void;
}

export type TransportFactory = (params: TransportParams) => KickTransport;

export interface KickConnectorOptions {
  /** Kick channel slug to bind to. */
  slug: string;
  /** Pre-resolved ids; when omitted they are resolved on `start()`. */
  ids?: KickChannelIds;
  /** Custom transport; defaults to the Centrifugo realtime client. */
  transportFactory?: TransportFactory;
  /** Legacy Pusher transport, opt-in (default off). */
  pusherFactory?: PusherFactory;
  /** Injectable HTTP client for id resolution; defaults to global fetch. */
  fetchImpl?: FetchLike;
  /** Optional slug -> ids cache shared with the app settings store later. */
  cache?: IdCache;
  webSocketFactory?: WebSocketFactory;
  /** Client-id generator for the realtime transport. */
  uuidFactory?: () => string;
  /** Injectable timers so tests drive realtime reconnects deterministically. */
  setTimeoutImpl?: (fn: () => void, ms: number) => unknown;
  clearTimeoutImpl?: (handle: unknown) => void;
  /** Cross-feed duplicate window in ms (default 30 s). */
  dedupeTtlMs?: number;
  /** Injectable clock for dedupe expiry (epoch ms). */
  now?: () => number;
  sink: EventSink;
  /** Optional observability hooks for transport-level errors/closes. */
  onError?: (error: Error) => void;
  onClose?: (info: PusherCloseInfo) => void;
}

const DEFAULT_DEDUPE_TTL_MS = 30_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Deterministic JSON with sorted object keys (stable across feed copies). */
function stableStringify(value: unknown): string {
  if (value === undefined) return "null";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`);
  return `{${entries.join(",")}}`;
}

/** FNV-1a 32-bit hash as hex (content identity for payloads without an id). */
function hashString(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16);
}

/**
 * Duplicate identity: event name + (payload id ?? stable content hash) +
 * timestamp — the same event copied onto two feeds shares all three.
 */
function frameIdentity(frame: PusherFrame): string {
  const data = isRecord(frame.data) ? frame.data : undefined;
  const rawId = data?.["id"];
  const idPart =
    typeof rawId === "string" && rawId !== ""
      ? rawId
      : typeof rawId === "number" && Number.isFinite(rawId)
        ? String(rawId)
        : hashString(stableStringify(frame.data));
  const rawTimestamp = data
    ? (data["created_at"] ?? data["at"] ?? data["timestamp"] ?? data["redeemed_at"])
    : undefined;
  const timestampPart = rawTimestamp === undefined ? "" : String(rawTimestamp);
  return `${frame.event}\u0000${idPart}\u0000${timestampPart}`;
}

export class KickConnector {
  #slug: string;
  #givenIds: KickChannelIds | undefined;
  #transportFactory: TransportFactory | undefined;
  #pusherFactory: PusherFactory | undefined;
  #fetchImpl: FetchLike | undefined;
  #cache: IdCache | undefined;
  #webSocketFactory: WebSocketFactory | undefined;
  #uuidFactory: (() => string) | undefined;
  #setTimeoutImpl: ((fn: () => void, ms: number) => unknown) | undefined;
  #clearTimeoutImpl: ((handle: unknown) => void) | undefined;
  #dedupeTtlMs: number;
  #now: () => number;
  #sink: EventSink;
  #onError: (error: Error) => void;
  #onClose: (info: PusherCloseInfo) => void;
  #ids: KickChannelIds | undefined;
  #transport: KickTransport | undefined;
  #state: ConnectorState = "idle";
  #seen = new Map<string, number>();

  constructor(options: KickConnectorOptions) {
    this.#slug = options.slug;
    this.#givenIds = options.ids;
    this.#transportFactory = options.transportFactory;
    this.#pusherFactory = options.pusherFactory;
    this.#fetchImpl = options.fetchImpl;
    this.#cache = options.cache;
    this.#webSocketFactory = options.webSocketFactory;
    this.#uuidFactory = options.uuidFactory;
    this.#setTimeoutImpl = options.setTimeoutImpl;
    this.#clearTimeoutImpl = options.clearTimeoutImpl;
    this.#dedupeTtlMs = options.dedupeTtlMs ?? DEFAULT_DEDUPE_TTL_MS;
    this.#now = options.now ?? Date.now;
    this.#sink = options.sink;
    this.#onError = options.onError ?? (() => {});
    this.#onClose = options.onClose ?? (() => {});
  }

  /** The resolved ids once `start()` succeeded. */
  get ids(): KickChannelIds | undefined {
    return this.#ids;
  }

  /** Current transport state, for the capture panel (never inferred). */
  get state(): ConnectorState {
    return this.#state;
  }

  /**
   * Resolves the channel/chatroom ids (unless provided), connects the default
   * Centrifugo transport (or the injected one) and normalizes every
   * application frame into the sink. Rejects with
   * `ChatroomIdResolutionError` when the numeric ids are unobtainable.
   */
  async start(): Promise<void> {
    if (this.#transport) return;
    this.#state = "connecting";

    const ids =
      this.#givenIds ??
      (await resolveChannelIds(this.#slug, {
        fetchImpl: this.#fetchImpl,
        cache: this.#cache,
      }));
    this.#ids = ids;

    const params: TransportParams = {
      feeds: kickFeeds(ids.chatroomId, ids.channelId),
      onFrame: (frame) => this.#handleFrame(frame, ids),
      onError: (error) => this.#onError(error),
      onClose: (info) => {
        this.#state = "disconnected";
        this.#onClose(info);
      },
      onOpen: () => {
        this.#state = "connected";
      },
    };

    const transport = this.#makeTransport(ids, params);
    this.#transport = transport;
    await transport.connect();
    // The transport may not expose an open callback; a successful connect is
    // the best available signal then.
    if (this.#state === "connecting") this.#state = "connected";
  }

  /** Disconnects the transport. Safe to call before `start()`. */
  stop(): void {
    this.#transport?.disconnect();
    this.#transport = undefined;
    this.#state = "stopped";
    this.#seen.clear();
  }

  #makeTransport(ids: KickChannelIds, params: TransportParams): KickTransport {
    if (this.#transportFactory) return this.#transportFactory(params);
    if (this.#pusherFactory) {
      // Legacy opt-in: the Pusher client subscribes its own two channels.
      return this.#pusherFactory({
        chatroomId: ids.chatroomId,
        channelId: ids.channelId,
        onFrame: params.onFrame,
        onError: params.onError,
        onClose: params.onClose,
      });
    }
    return new KickRealtimeClient({
      feeds: params.feeds,
      fetchImpl: this.#fetchImpl,
      webSocketFactory: this.#webSocketFactory,
      uuidFactory: this.#uuidFactory,
      setTimeoutImpl: this.#setTimeoutImpl,
      clearTimeoutImpl: this.#clearTimeoutImpl,
      onFrame: params.onFrame,
      onError: params.onError,
      onClose: params.onClose,
      ...(params.onOpen !== undefined ? { onOpen: params.onOpen } : {}),
    });
  }

  #handleFrame(frame: PusherFrame, ids: KickChannelIds): void {
    if (this.#isDuplicate(frame)) return;
    for (const input of normalizeFrame(frame, { channelId: ids.channelId })) {
      try {
        this.#sink(input);
      } catch (error) {
        // A failing sink must never take the transport down; report it.
        this.#onError(error instanceof Error ? error : new Error(String(error)));
      }
    }
  }

  /** Cross-feed duplicate suppression inside the TTL window. */
  #isDuplicate(frame: PusherFrame): boolean {
    const nowMs = this.#now();
    for (const [key, seenAt] of this.#seen) {
      if (nowMs - seenAt >= this.#dedupeTtlMs) this.#seen.delete(key);
    }
    const key = frameIdentity(frame);
    const seenAt = this.#seen.get(key);
    if (seenAt !== undefined && nowMs - seenAt < this.#dedupeTtlMs) return true;
    this.#seen.set(key, nowMs);
    return false;
  }
}
