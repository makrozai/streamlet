/**
 * Minimal Kick Pusher protocol client (protocol 7) over the global WebSocket.
 *
 * Kick exposes a public Pusher app whose socket carries every cataloged
 * chatroom/channel event without any auth (capture catalog, "Kick connector").
 * Only the pieces the connector needs are implemented: connect, subscribe to
 * `chatrooms.{chatroomId}.v2` and `channel_{channelId}` once the connection is
 * established, keepalive, and frame surfacing.
 *
 * Notes on ping: the WHATWG WebSocket exposes no protocol-level ping API —
 * RFC 6455 ping/pong is answered inside the implementation. The Pusher-level
 * keepalive (`pusher:ping` -> `pusher:pong`) is handled here.
 *
 * The WebSocket constructor is injectable so tests can drive a fake; the
 * default uses the global `WebSocket` (Node >= 22 ships it, no dependencies).
 */

export const DEFAULT_PUSHER_APP_KEY = "32cbd69e4b950bf97679";
const DEFAULT_PUSHER_BASE = "wss://ws-us2.pusher.com/app";

/** An application frame as surfaced to the connector. */
export interface PusherFrame {
  channel: string;
  event: string;
  /** Parsed when the wire value was a JSON string; kept as-is otherwise. */
  data: unknown;
}

/** Structural subset of the global WebSocket the client uses. */
export interface WebSocketLike {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

export interface PusherCloseInfo {
  code?: number;
  reason?: string;
}

/** The surface the connector depends on. */
export interface PusherLike {
  connect(): void;
  disconnect(): void;
}

export interface PusherClientOptions {
  chatroomId: string | number;
  channelId: string | number;
  /** Public Pusher app key; defaults to Kick's. */
  appKey?: string;
  webSocketFactory?: WebSocketFactory;
  onFrame?: (frame: PusherFrame) => void;
  onError?: (error: Error) => void;
  onClose?: (info: PusherCloseInfo) => void;
  onOpen?: () => void;
}

export type PusherFactory = (options: PusherClientOptions) => PusherLike;

export function defaultWebSocketFactory(url: string): WebSocketLike {
  const ctor = (globalThis as { WebSocket?: unknown }).WebSocket as
    | (new (url: string) => WebSocketLike)
    | undefined;
  if (!ctor) {
    throw new Error("global WebSocket is unavailable; pass webSocketFactory");
  }
  return new ctor(url);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class KickPusherClient implements PusherLike {
  #chatroomChannel: string;
  #channelChannel: string;
  #url: string;
  #webSocketFactory: WebSocketFactory;
  #onFrame: (frame: PusherFrame) => void;
  #onError: (error: Error) => void;
  #onClose: (info: PusherCloseInfo) => void;
  #onOpen: () => void;
  #socket: WebSocketLike | undefined;

  constructor(options: PusherClientOptions) {
    this.#chatroomChannel = `chatrooms.${options.chatroomId}.v2`;
    this.#channelChannel = `channel_${options.channelId}`;
    const key = options.appKey ?? DEFAULT_PUSHER_APP_KEY;
    this.#url = `${DEFAULT_PUSHER_BASE}/${key}?protocol=7&client=swc`;
    this.#webSocketFactory = options.webSocketFactory ?? defaultWebSocketFactory;
    this.#onFrame = options.onFrame ?? (() => {});
    this.#onError = options.onError ?? (() => {});
    this.#onClose = options.onClose ?? (() => {});
    this.#onOpen = options.onOpen ?? (() => {});
  }

  connect(): void {
    if (this.#socket) return;

    const socket = this.#webSocketFactory(this.#url);
    this.#socket = socket;

    socket.onopen = () => {
      this.#onOpen();
    };
    socket.onmessage = (event) => {
      this.#handleMessage(event.data);
    };
    socket.onerror = () => {
      this.#onError(new Error("Kick Pusher socket error"));
    };
    socket.onclose = (event) => {
      this.#socket = undefined;
      this.#onClose({ code: event?.code, reason: event?.reason });
    };
  }

  disconnect(): void {
    this.#socket?.close();
    this.#socket = undefined;
  }

  #send(envelope: { event: string; data: unknown }): void {
    this.#socket?.send(JSON.stringify(envelope));
  }

  #subscribe(channel: string): void {
    this.#send({ event: "pusher:subscribe", data: { auth: "", channel } });
  }

  #handleMessage(rawData: unknown): void {
    let envelope: unknown = rawData;
    if (typeof envelope === "string") {
      try {
        envelope = JSON.parse(envelope);
      } catch {
        this.#onError(new Error("unparseable Pusher frame"));
        return;
      }
    }

    if (!isRecord(envelope) || typeof envelope["event"] !== "string") {
      this.#onError(new Error("Pusher frame without an event name"));
      return;
    }

    const eventName = envelope["event"];
    const channel =
      typeof envelope["channel"] === "string" ? envelope["channel"] : "";
    let data: unknown = envelope["data"];
    // Frames carry `data` as a JSON string inside the JSON (occasionally it
    // is already an object) — decode it once when it is a JSON string.
    if (typeof data === "string") {
      try {
        data = JSON.parse(data);
      } catch {
        // Not JSON: surface the raw string.
      }
    }

    switch (eventName) {
      case "pusher:connection_established":
        this.#subscribe(this.#chatroomChannel);
        this.#subscribe(this.#channelChannel);
        return;
      case "pusher:ping":
        this.#send({ event: "pusher:pong", data: {} });
        return;
      case "pusher:pong":
        return;
      case "pusher:error": {
        const message = isRecord(data) && typeof data["message"] === "string"
          ? data["message"]
          : "Kick Pusher protocol error";
        this.#onError(new Error(message));
        return;
      }
      default:
        this.#onFrame({ channel, event: eventName, data });
    }
  }
}
