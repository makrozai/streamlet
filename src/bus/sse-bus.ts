/**
 * Local state/event bus (S4/S9): Server-Sent Events over `node:http`, zero
 * dependencies. Widgets subscribe once and receive state + events live — no
 * polling, no reloads.
 *
 * FROZEN WIRE CONTRACT (the widget-side bridge consumes exactly this):
 * - Transport: SSE at `GET <busUrl>?channel=<channelId>` (busUrl = "/live").
 * - Named SSE event `snapshot` → data JSON
 *   `{ kind:"snapshot", channelId, counters: {<name>: string|number|boolean}, last: {<event_type>: StreamEvent} }`.
 * - Named SSE event `event` → data JSON
 *   `{ kind:"event", channelId, event: StreamEvent }`.
 *
 * Snapshot assembly reads through an injected store-reader exposing the
 * EventStore `lastByType` semantics (newest first) — an `EventStore` satisfies
 * {@link StoreReader} directly and is never reimplemented here:
 * - `last[type]` = newest event per type (`lastByType(type, channelId, 1)`).
 * - `counters` = latest `counter_update` per `payload.counter` name.
 * Missing data yields omitted keys — never invented zeros.
 */

import type { ServerResponse } from "node:http";
import { EVENT_TYPES } from "../domain/events.js";
import type { EventType, StreamEvent } from "../domain/events.js";

/** Store query surface consumed by snapshot assembly (EventStore matches it). */
export interface StoreReader {
  /** EventStore.lastByType semantics: newest first, at most `limit` events. */
  lastByType(type: EventType, channelId: string, limit: number): StreamEvent[];
}

/** `snapshot` SSE event payload (frozen contract). */
export interface SnapshotEnvelope {
  kind: "snapshot";
  channelId: string;
  /** Latest value per `counter_update` name; absent counters are absent keys. */
  counters: Record<string, string | number | boolean>;
  /** Newest event per event type; absent types are absent keys. */
  last: Record<string, StreamEvent>;
}

/** `event` SSE event payload (frozen contract). */
export interface EventEnvelope {
  kind: "event";
  channelId: string;
  event: StreamEvent;
}

/** Injectable timer hooks (tests); defaults to the global timers. */
export interface BusTimers {
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface SseBusOptions {
  /** Store reader for snapshot assembly; an `EventStore` passes directly. */
  store: StoreReader;
  /** Heartbeat comment period in ms (default 15_000). `0` disables heartbeats. */
  heartbeatMs?: number;
  /** Injectable timer hooks (tests). */
  timers?: BusTimers;
  /** Recent `counter_update` events scanned per snapshot (default 500). */
  counterScanLimit?: number;
}

const DEFAULT_HEARTBEAT_MS = 15_000;
const DEFAULT_COUNTER_SCAN_LIMIT = 500;

interface Client {
  res: ServerResponse;
  channelId: string;
}

/** One SSE frame: `event: <name>\ndata: <json>\n\n`. */
function frame(name: string, data: unknown): string {
  return `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
}

function isPrimitive(value: unknown): value is string | number | boolean {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

export class SseBus {
  readonly #store: StoreReader;
  readonly #heartbeatMs: number;
  readonly #counterScanLimit: number;
  readonly #timers: BusTimers;
  readonly #clients = new Map<string, Set<Client>>();
  #heartbeat: unknown = undefined;

  constructor(options: SseBusOptions) {
    this.#store = options.store;
    this.#heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
    this.#counterScanLimit = options.counterScanLimit ?? DEFAULT_COUNTER_SCAN_LIMIT;
    this.#timers = options.timers ?? {
      setInterval: (callback, ms) => globalThis.setInterval(callback, ms),
      clearInterval: (handle) => {
        globalThis.clearInterval(handle as NodeJS.Timeout);
      },
    };
  }

  /**
   * Registers an SSE client for `channelId`: sends the frozen `snapshot`
   * framing, keeps the client, and removes it when the response closes.
   */
  addClient(res: ServerResponse, channelId: string): void {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    const client: Client = { res, channelId };
    res.on("close", () => this.#remove(client));
    res.on("error", () => this.#remove(client));

    let channel = this.#clients.get(channelId);
    if (channel === undefined) {
      channel = new Set<Client>();
      this.#clients.set(channelId, channel);
    }
    channel.add(client);
    this.#ensureHeartbeat();

    // Synchronous assembly + write: no publish() can interleave between the
    // snapshot and the client's registration.
    this.#write(client, frame("snapshot", this.snapshot(channelId)));
  }

  /** Fans the frozen `event` envelope out to that channel's clients only. */
  publish(event: StreamEvent): void {
    const envelope: EventEnvelope = { kind: "event", channelId: event.channelId, event };
    const text = frame("event", envelope);
    for (const client of [...(this.#clients.get(event.channelId) ?? [])]) {
      this.#write(client, text);
    }
  }

  /** Assembles the frozen snapshot envelope for one channel. */
  snapshot(channelId: string): SnapshotEnvelope {
    const last: Record<string, StreamEvent> = {};
    for (const type of EVENT_TYPES) {
      const newest = this.#store.lastByType(type, channelId, 1)[0];
      if (newest !== undefined) last[type] = newest;
    }

    const counters: Record<string, string | number | boolean> = {};
    const updates = this.#store.lastByType("counter_update", channelId, this.#counterScanLimit);
    for (const event of updates) {
      // lastByType is newest-first, so the first update per name is the latest.
      const name = event.payload["counter"];
      const value = event.payload["value"];
      if (typeof name === "string" && name !== "" && isPrimitive(value) && !(name in counters)) {
        counters[name] = value;
      }
    }

    return { kind: "snapshot", channelId, counters, last };
  }

  /** Connected clients: all channels, or one channel when given. */
  clientCount(channelId?: string): number {
    if (channelId !== undefined) return this.#clients.get(channelId)?.size ?? 0;
    let total = 0;
    for (const channel of this.#clients.values()) total += channel.size;
    return total;
  }

  #write(client: Client, text: string): void {
    try {
      client.res.write(text);
    } catch {
      this.#remove(client);
    }
  }

  #remove(client: Client): void {
    const channel = this.#clients.get(client.channelId);
    channel?.delete(client);
    if (channel !== undefined && channel.size === 0) this.#clients.delete(client.channelId);
    if (this.clientCount() === 0) this.#stopHeartbeat();
  }

  #ensureHeartbeat(): void {
    if (this.#heartbeat !== undefined || this.#heartbeatMs <= 0) return;
    this.#heartbeat = this.#timers.setInterval(() => {
      for (const channel of this.#clients.values()) {
        for (const client of [...channel]) this.#write(client, ": ping\n\n");
      }
    }, this.#heartbeatMs);
  }

  #stopHeartbeat(): void {
    if (this.#heartbeat === undefined) return;
    this.#timers.clearInterval(this.#heartbeat);
    this.#heartbeat = undefined;
  }
}
