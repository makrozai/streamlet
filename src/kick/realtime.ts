/**
 * Kick realtime client — Centrifugo JSON protocol over the global WebSocket.
 *
 * Kick moved its chat feed from Pusher to Centrifugo (Oct 2026); the Pusher
 * app key no longer works (parent probes + kicksdk KICK.md §6). Verified live
 * 2026-11-26:
 *
 *  1. Discovery: `POST web.kick.com/api/v1/realtime/connection` ->
 *     `data.connections[0].credentials.url` (any region serves any channel).
 *  2. Guest JWT: `POST web.kick.com/api/v1/realtime/auth/connection` with the
 *     same client uuid -> `data.token` (ttl 2700 s). No session needed.
 *  3. Connect: `{"id":1,"connect":{"token":"<JWT>","name":"js"}}`.
 *  4. Ping: the server sends `{}` every ~25 s; the client MUST answer `{}`
 *     (otherwise WS close 3012 "no pong").
 *  5. Subscribe: `{"id":N,"subscribe":{"channel":"<feed>"}}`. A 103 error is
 *     a private feed as guest: skip that feed, keep the rest.
 *  6. Frames may batch commands, ONE JSON PER LINE — parse line by line.
 *  7. Publications: `{"push":{"channel":"<feed>","pub":{"data":{"event":
 *     "<KickEventName>","data":"<JSON string>"},"tags":{"event":"<name>"}}}}`
 *     and surface exactly the `{channel, event, data}` frames the legacy
 *     Pusher client produced, so normalize.ts works unchanged on top.
 *
 * Reconnect policy (typed, timers injectable): codes 3000-3499 / 4000-4499
 * (and abnormal closures) -> reconnect with backoff, fresh guest token (also
 * covers connect error 109 "token expired"); codes 3500-3999 / 4500-4999 ->
 * terminal: wait 5 minutes, then reconnect as a NEW client (new uuid + new
 * guest token).
 */

import { defaultFetch, type FetchLike, type RequestInitLike } from "./chatroom-id.js";
import {
  defaultWebSocketFactory,
  type PusherCloseInfo,
  type PusherFrame,
  type WebSocketFactory,
  type WebSocketLike,
} from "./pusher-client.js";

export const DISCOVERY_URL = "https://web.kick.com/api/v1/realtime/connection";
export const AUTH_URL = "https://web.kick.com/api/v1/realtime/auth/connection";

const TERMINAL_DELAY_MS = 300_000;
const BASE_RECONNECT_DELAY_MS = 1_000;
const MAX_RECONNECT_DELAY_MS = 30_000;

export type DisconnectClass = "reconnect" | "terminal";

/** The four feeds one channel needs (numeric ids — string-id feeds are silent). */
export function kickFeeds(
  chatroomId: string | number,
  channelId: string | number,
): string[] {
  return [
    `chatrooms.${chatroomId}.v2`,
    `chatroom_${chatroomId}`,
    `channel.${channelId}`,
    `channel_${channelId}`,
  ];
}

/** Classifies a Centrifugo disconnect/close code (kicksdk §6.1 conventions). */
export function classifyDisconnectCode(code: number): DisconnectClass {
  if ((code >= 3500 && code <= 3999) || (code >= 4500 && code <= 4999)) {
    return "terminal";
  }
  return "reconnect";
}

export interface RealtimeClientOptions {
  /** Feed names to subscribe to (see `kickFeeds`). */
  feeds: string[];
  /** Injectable HTTP client; defaults to the global `fetch`. */
  fetchImpl?: FetchLike;
  webSocketFactory?: WebSocketFactory;
  /** Injectable client-id generator; defaults to a random UUID. */
  uuidFactory?: () => string;
  /** Injectable timers so tests drive reconnects deterministically. */
  setTimeoutImpl?: (fn: () => void, ms: number) => unknown;
  clearTimeoutImpl?: (handle: unknown) => void;
  onFrame?: (frame: PusherFrame) => void;
  onError?: (error: Error) => void;
  onClose?: (info: PusherCloseInfo) => void;
  onOpen?: () => void;
}

interface PendingCommand {
  kind: "connect" | "subscribe" | "refresh";
  channel?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function defaultUuid(): string {
  // Lazy access keeps the module importable where node:crypto is absent.
  const nodeCrypto = (globalThis as {
    crypto?: { randomUUID?: () => string };
  }).crypto;
  if (nodeCrypto?.randomUUID) return nodeCrypto.randomUUID();
  return `swc-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function defaultSetTimeout(fn: () => void, ms: number): unknown {
  return setTimeout(fn, ms);
}

function defaultClearTimeout(handle: unknown): void {
  clearTimeout(handle as ReturnType<typeof setTimeout>);
}

export class KickRealtimeClient {
  #feeds: string[];
  #fetchImpl: FetchLike;
  #webSocketFactory: WebSocketFactory;
  #uuidFactory: () => string;
  #setTimeoutImpl: (fn: () => void, ms: number) => unknown;
  #clearTimeoutImpl: (handle: unknown) => void;
  #onFrame: (frame: PusherFrame) => void;
  #onError: (error: Error) => void;
  #onClose: (info: PusherCloseInfo) => void;
  #onOpen: () => void;

  #clientId: string;
  #url: string | undefined;
  #token: string | undefined;
  #socket: WebSocketLike | undefined;
  #connecting = false;
  #stopped = false;
  #reconnectScheduled = false;
  #attempts = 0;
  #nextCommandId = 0;
  #pending = new Map<number, PendingCommand>();
  #timer: unknown;

  constructor(options: RealtimeClientOptions) {
    this.#feeds = options.feeds;
    this.#fetchImpl = options.fetchImpl ?? defaultFetch;
    this.#webSocketFactory = options.webSocketFactory ?? defaultWebSocketFactory;
    this.#uuidFactory = options.uuidFactory ?? defaultUuid;
    this.#setTimeoutImpl = options.setTimeoutImpl ?? defaultSetTimeout;
    this.#clearTimeoutImpl = options.clearTimeoutImpl ?? defaultClearTimeout;
    this.#onFrame = options.onFrame ?? (() => {});
    this.#onError = options.onError ?? (() => {});
    this.#onClose = options.onClose ?? (() => {});
    this.#onOpen = options.onOpen ?? (() => {});
    this.#clientId = this.#uuidFactory();
  }

  async connect(): Promise<void> {
    if (this.#socket || this.#connecting || this.#stopped) return;
    await this.#open({ freshClient: false, freshToken: false });
  }

  /**
   * Refreshes the guest token on demand and sends the Centrifugo `refresh`
   * command so an established connection outlives the 45-minute JWT.
   */
  async refresh(): Promise<void> {
    await this.#fetchToken();
    const id = this.#allocCommandId();
    this.#pending.set(id, { kind: "refresh" });
    this.#send({ id, refresh: { token: this.#token } });
  }

  disconnect(): void {
    this.#stopped = true;
    this.#reconnectScheduled = false;
    if (this.#timer !== undefined) {
      this.#clearTimeoutImpl(this.#timer);
      this.#timer = undefined;
    }
    const socket = this.#socket;
    this.#socket = undefined;
    socket?.close();
  }

  async #open(opts: { freshClient: boolean; freshToken: boolean }): Promise<void> {
    this.#connecting = true;
    try {
      if (opts.freshClient) {
        this.#clientId = this.#uuidFactory();
        this.#url = undefined;
        this.#token = undefined;
      }
      if (!this.#url) await this.#discover();
      if (!this.#token || opts.freshToken || opts.freshClient) await this.#fetchToken();
      this.#startSocket(this.#url!);
    } finally {
      this.#connecting = false;
    }
  }

  async #discover(): Promise<void> {
    const response = await this.#fetchImpl(DISCOVERY_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client: { id: this.#clientId, type: "web" },
        capabilities: {
          accepted_providers: [{ provider: "pusher" }, { provider: "centrifugo" }],
        },
      }),
    });
    if (!response.ok) {
      throw new Error(`realtime discovery failed: HTTP ${response.status}`);
    }
    const body = await response.json();
    const data = isRecord(body) && isRecord(body["data"]) ? body["data"] : undefined;
    const connections = Array.isArray(data?.["connections"]) ? data["connections"] : [];
    const chosen =
      connections.find(
        (entry) => isRecord(entry) && entry["provider"] === "centrifugo",
      ) ?? connections[0];
    const credentials = isRecord(chosen) && isRecord(chosen["credentials"])
      ? chosen["credentials"]
      : undefined;
    const url = typeof credentials?.["url"] === "string" ? credentials["url"] : undefined;
    if (!url) {
      throw new Error("realtime discovery response missing connection URL");
    }
    this.#url = url;
  }

  async #fetchToken(): Promise<void> {
    const response = await this.#fetchImpl(AUTH_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_id: this.#clientId }),
    });
    if (!response.ok) {
      throw new Error(`realtime auth failed: HTTP ${response.status}`);
    }
    const body = await response.json();
    const data = isRecord(body) && isRecord(body["data"]) ? body["data"] : undefined;
    const token = typeof data?.["token"] === "string" ? data["token"] : undefined;
    if (!token) {
      throw new Error("realtime auth response missing guest token");
    }
    this.#token = token;
  }

  #startSocket(url: string): void {
    const socket = this.#webSocketFactory(url);
    this.#socket = socket;
    this.#pending.clear();
    this.#nextCommandId = 0;

    socket.onopen = () => {
      this.#onOpen();
      const id = this.#allocCommandId();
      this.#pending.set(id, { kind: "connect" });
      this.#send({ id, connect: { token: this.#token, name: "js" } });
    };
    socket.onmessage = (event) => {
      this.#handleFrame(event.data);
    };
    socket.onerror = () => {
      this.#onError(new Error("Kick realtime socket error"));
    };
    socket.onclose = (event) => {
      if (this.#socket === socket) this.#socket = undefined;
      const info = { code: event?.code, reason: event?.reason };
      this.#onClose(info);
      if (this.#stopped || this.#reconnectScheduled) return;
      const cls = classifyDisconnectCode(
        typeof info.code === "number" ? info.code : 1006,
      );
      this.#scheduleReconnect({
        freshClient: cls === "terminal",
        freshToken: true,
      });
    };
  }

  #allocCommandId(): number {
    this.#nextCommandId += 1;
    return this.#nextCommandId;
  }

  #send(command: unknown): void {
    this.#socket?.send(JSON.stringify(command));
  }

  #sendRaw(text: string): void {
    this.#socket?.send(text);
  }

  #subscribe(feed: string): void {
    const id = this.#allocCommandId();
    this.#pending.set(id, { kind: "subscribe", channel: feed });
    this.#send({ id, subscribe: { channel: feed } });
  }

  /** One WS text frame may batch several commands, one JSON per line. */
  #handleFrame(rawData: unknown): void {
    const text = typeof rawData === "string" ? rawData : String(rawData);
    if (text.trim() === "") {
      // Wholly empty frame: server ping, answer `{}`.
      this.#sendRaw("{}");
      return;
    }
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed === "") continue;
      let message: unknown;
      try {
        message = JSON.parse(trimmed);
      } catch {
        this.#onError(new Error("unparseable realtime frame line"));
        continue;
      }
      this.#handleCommand(message);
    }
  }

  #handleCommand(message: unknown): void {
    if (!isRecord(message)) return;

    if (message["push"] !== undefined) {
      this.#handlePush(message["push"]);
      return;
    }

    const id = message["id"];
    if (typeof id !== "number") {
      // `{}` (and bare objects) are server pings — answer `{}`.
      this.#sendRaw("{}");
      return;
    }

    const pending = this.#pending.get(id);
    this.#pending.delete(id);

    const error = isRecord(message["error"]) ? message["error"] : undefined;
    if (error) {
      this.#handleCommandError(pending, error);
      return;
    }

    if (pending?.kind === "connect") {
      this.#attempts = 0;
      for (const feed of this.#feeds) this.#subscribe(feed);
    }
    // subscribe/refresh replies need no further action.
  }

  #handleCommandError(
    pending: PendingCommand | undefined,
    error: Record<string, unknown>,
  ): void {
    const code = typeof error["code"] === "number" ? error["code"] : undefined;
    const message =
      typeof error["message"] === "string" ? error["message"] : "realtime command failed";

    if (pending?.kind === "connect") {
      // 109 "token expired" and other refused connects: retry with a fresh
      // guest token under backoff.
      this.#onError(new Error(`realtime connect refused: ${message}`));
      this.#teardownSocket();
      this.#scheduleReconnect({ freshClient: false, freshToken: true });
      return;
    }
    if (pending?.kind === "subscribe") {
      // e.g. 103 "permission denied" on a private feed as guest: skip that
      // feed (non-fatal), keep the connection and the other feeds.
      this.#onError(
        new Error(`realtime subscribe ${pending.channel ?? ""} refused: ${message}`),
      );
      return;
    }
    this.#onError(new Error(`realtime refresh refused: ${message}`));
    if (code === 109) {
      this.#teardownSocket();
      this.#scheduleReconnect({ freshClient: false, freshToken: true });
    }
  }

  #handlePush(push: unknown): void {
    if (!isRecord(push)) return;

    const disconnect = isRecord(push["disconnect"]) ? push["disconnect"] : undefined;
    if (disconnect) {
      const code = typeof disconnect["code"] === "number" ? disconnect["code"] : 1006;
      const cls = classifyDisconnectCode(code);
      this.#teardownSocket();
      this.#scheduleReconnect({
        freshClient: cls === "terminal",
        freshToken: true,
      });
      return;
    }

    const pub = isRecord(push["pub"]) ? push["pub"] : undefined;
    if (!pub) return;
    const channel = typeof push["channel"] === "string" ? push["channel"] : "";
    const inner = isRecord(pub["data"]) ? pub["data"] : undefined;
    const tags = isRecord(pub["tags"]) ? pub["tags"] : undefined;
    const event =
      (typeof inner?.["event"] === "string" ? inner["event"] : undefined) ??
      (typeof tags?.["event"] === "string" ? tags["event"] : undefined);
    if (event === undefined) {
      this.#onError(new Error("realtime publication without an event name"));
      return;
    }
    let data: unknown = inner !== undefined ? inner["data"] : pub["data"];
    if (typeof data === "string") {
      try {
        data = JSON.parse(data);
      } catch {
        // Not JSON: surface the raw string.
      }
    }
    this.#onFrame({ channel, event, data });
  }

  #teardownSocket(): void {
    const socket = this.#socket;
    this.#socket = undefined;
    socket?.close();
  }

  #scheduleReconnect(opts: { freshClient: boolean; freshToken: boolean }): void {
    if (this.#stopped || this.#reconnectScheduled) return;
    this.#reconnectScheduled = true;

    const delay = opts.freshClient
      ? TERMINAL_DELAY_MS
      : Math.min(
          BASE_RECONNECT_DELAY_MS * 2 ** this.#attempts,
          MAX_RECONNECT_DELAY_MS,
        );
    if (!opts.freshClient) this.#attempts += 1;

    this.#timer = this.#setTimeoutImpl(() => {
      this.#timer = undefined;
      this.#reconnectScheduled = false;
      void this.#open(opts).catch((error: unknown) => {
        this.#onError(error instanceof Error ? error : new Error(String(error)));
        this.#scheduleReconnect({ freshClient: false, freshToken: true });
      });
    }, delay);
  }
}
