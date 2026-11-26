/**
 * Stream-session lifecycle driven by normalized events (T3).
 *
 * `stream_up` opens the channel's session, `stream_down` closes it, and every
 * event is stored through the injected store's `addEvent` (which attaches it
 * to the open session). The store's own session helpers are the single
 * implementation of session logic — this tracker only sequences them:
 *
 *  - `stream_up`: `currentSession` guard (idempotent) -> `openSession` ->
 *    `addEvent` (so the open event itself attaches to the new session);
 *  - `stream_down`: `addEvent` first (the close event belongs to the session)
 *    -> `closeSession` when a session is open.
 */

import type { Platform, StreamEvent, StreamSession } from "../domain/events.js";
import type { AddEventInput } from "../store/event-store.js";

/**
 * The shared-state surface the tracker drives on the injected store — the
 * EventStore method signatures (never reimplemented here).
 */
export interface SessionStore {
  openSession(channelId: string, platform: Platform, startedAt?: string): StreamSession;
  closeSession(channelId: string, endedAt?: string): StreamSession | undefined;
  currentSession(channelId: string): StreamSession | undefined;
  addEvent(input: AddEventInput): StreamEvent;
}

export interface SessionTrackerOptions {
  store: SessionStore;
}

export class SessionTracker {
  #store: SessionStore;

  constructor(options: SessionTrackerOptions) {
    this.#store = options.store;
  }

  /** Stores one normalized event, opening/closing sessions as it goes. */
  handle(event: AddEventInput): StreamEvent {
    const store = this.#store;

    if (event.type === "stream_up") {
      if (!store.currentSession(event.channelId)) {
        store.openSession(event.channelId, event.platform, event.at);
      }
      return store.addEvent(event);
    }

    if (event.type === "stream_down") {
      const stored = store.addEvent(event);
      if (store.currentSession(event.channelId)) {
        store.closeSession(event.channelId, event.at);
      }
      return stored;
    }

    return store.addEvent(event);
  }
}
