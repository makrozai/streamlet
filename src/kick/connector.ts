/**
 * Kick connector: wires id resolution, the Pusher client and the normalizer
 * together and hands every normalized event to a sink.
 *
 * The sink is deliberately decoupled from the EventStore — a later task wires
 * it to persistence and the bus. All platform specifics stay inside src/kick/
 * so other platforms can slot in behind the same shape later.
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
  PusherLike,
} from "./pusher-client.js";

/** Receives every normalized event produced by the connector. */
export interface EventSink {
  (input: AddEventInput): void;
}

export interface KickConnectorOptions {
  /** Kick channel slug to bind to. */
  slug: string;
  /** Pre-resolved ids; when omitted they are resolved on `start()`. */
  ids?: KickChannelIds;
  /** Creates the Pusher client (injectable for tests / transport swaps). */
  pusherFactory: PusherFactory;
  /** Injectable HTTP client for id resolution; defaults to global fetch. */
  fetchImpl?: FetchLike;
  /** Optional slug -> ids cache shared with the app settings store later. */
  cache?: IdCache;
  sink: EventSink;
  /** Optional observability hooks for socket-level errors/closes. */
  onError?: (error: Error) => void;
  onClose?: (info: PusherCloseInfo) => void;
}

export class KickConnector {
  #slug: string;
  #givenIds: KickChannelIds | undefined;
  #pusherFactory: PusherFactory;
  #fetchImpl: FetchLike | undefined;
  #cache: IdCache | undefined;
  #sink: EventSink;
  #onError: (error: Error) => void;
  #onClose: (info: PusherCloseInfo) => void;
  #ids: KickChannelIds | undefined;
  #client: PusherLike | undefined;

  constructor(options: KickConnectorOptions) {
    this.#slug = options.slug;
    this.#givenIds = options.ids;
    this.#pusherFactory = options.pusherFactory;
    this.#fetchImpl = options.fetchImpl;
    this.#cache = options.cache;
    this.#sink = options.sink;
    this.#onError = options.onError ?? (() => {});
    this.#onClose = options.onClose ?? (() => {});
  }

  /** The resolved ids once `start()` succeeded. */
  get ids(): KickChannelIds | undefined {
    return this.#ids;
  }

  /**
   * Resolves the channel/chatroom ids (unless provided), connects the socket
   * and normalizes every application frame into the sink. Rejects with
   * `ChatroomIdResolutionError` when no id source could answer.
   */
  async start(): Promise<void> {
    if (this.#client) return;

    const ids =
      this.#givenIds ??
      (await resolveChannelIds(this.#slug, {
        fetchImpl: this.#fetchImpl,
        cache: this.#cache,
      }));
    this.#ids = ids;

    const client = this.#pusherFactory({
      chatroomId: ids.chatroomId,
      channelId: ids.channelId,
      onFrame: (frame) => {
        for (const input of normalizeFrame(frame, { channelId: ids.channelId })) {
          try {
            this.#sink(input);
          } catch (error) {
            // A failing sink must never take the socket down; report it.
            this.#onError(error instanceof Error ? error : new Error(String(error)));
          }
        }
      },
      onError: (error) => this.#onError(error),
      onClose: (info) => this.#onClose(info),
    });
    this.#client = client;
    client.connect();
  }

  /** Disconnects the socket. Safe to call before `start()`. */
  stop(): void {
    this.#client?.disconnect();
    this.#client = undefined;
  }
}
