import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  SessionTracker,
  type SessionStore,
} from "../../src/kick/session-manager.js";
import type { Platform, StreamEvent, StreamSession } from "../../src/domain/events.js";
import type { AddEventInput } from "../../src/store/event-store.js";
import { EventStore } from "../../src/store/event-store.js";

/** Spy store recording call order; satisfies `SessionStore`. */
class FakeStore implements SessionStore {
  calls: string[] = [];
  session: StreamSession | undefined;
  events: AddEventInput[] = [];

  openSession(channelId: string, platform: Platform, startedAt?: string): StreamSession {
    this.calls.push("openSession");
    const session: StreamSession = {
      id: this.events.length + 1,
      platform,
      channelId,
      startedAt: startedAt ?? "now",
    };
    this.session = session;
    return session;
  }

  closeSession(channelId: string, endedAt?: string): StreamSession | undefined {
    this.calls.push("closeSession");
    const closed = this.session ? { ...this.session, endedAt: endedAt ?? "now" } : undefined;
    this.session = undefined;
    return closed;
  }

  currentSession(channelId: string): StreamSession | undefined {
    this.calls.push("currentSession");
    return this.session;
  }

  addEvent(input: AddEventInput): StreamEvent {
    this.calls.push("addEvent");
    this.events.push(input);
    const event: StreamEvent = {
      id: `e${this.events.length}`,
      platform: input.platform,
      channelId: input.channelId,
      type: input.type,
      payload: input.payload ?? {},
      at: input.at ?? "now",
    };
    if (this.session) event.sessionId = this.session.id;
    return event;
  }
}

function input(type: AddEventInput["type"], at?: string): AddEventInput {
  return { platform: "kick", channelId: "42", type, at };
}

describe("SessionTracker", () => {
  it("opens a session on stream_up before storing the event and reuses it on a second stream_up", () => {
    const store = new FakeStore();
    const tracker = new SessionTracker({ store });

    tracker.handle(input("stream_up", "2026-11-27T10:00:00.000Z"));
    expect(store.calls).toEqual(["currentSession", "openSession", "addEvent"]);
    expect(store.session?.startedAt).toBe("2026-11-27T10:00:00.000Z");

    tracker.handle(input("stream_up", "2026-11-27T10:05:00.000Z"));
    expect(store.calls).toEqual([
      "currentSession",
      "openSession",
      "addEvent",
      "currentSession",
      "addEvent",
    ]);
  });

  it("closes the session on stream_down after storing the close event", () => {
    const store = new FakeStore();
    const tracker = new SessionTracker({ store });
    tracker.handle(input("stream_up"));

    tracker.handle(input("stream_down", "2026-11-27T12:00:00.000Z"));

    expect(store.calls.slice(-3)).toEqual(["addEvent", "currentSession", "closeSession"]);
    expect(store.session).toBeUndefined();
  });

  it("stores a stream_down without an open session and closes nothing", () => {
    const store = new FakeStore();
    const tracker = new SessionTracker({ store });

    tracker.handle(input("stream_down"));

    expect(store.calls).toEqual(["addEvent", "currentSession"]);
  });

  it("passes plain events straight to addEvent", () => {
    const store = new FakeStore();
    const tracker = new SessionTracker({ store });

    tracker.handle(input("chat"));

    expect(store.calls).toEqual(["addEvent"]);
    expect(store.events).toHaveLength(1);
  });
});

describe("SessionTracker with a real EventStore", () => {
  let dir: string;
  let store: EventStore;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "swc-session-"));
    store = new EventStore(join(dir, "test.db"));
  });

  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("wires through the real store API: sessions open/close and events attach", () => {
    const tracker = new SessionTracker({ store });

    tracker.handle(input("stream_up", "2026-11-27T10:00:00.000Z"));
    const session = store.currentSession("42");
    expect(session?.startedAt).toBe("2026-11-27T10:00:00.000Z");

    tracker.handle(input("chat", "2026-11-27T10:01:00.000Z"));
    tracker.handle(input("follow", "2026-11-27T10:02:00.000Z"));

    const chat = store.lastByType("chat", "42", 1)[0];
    expect(chat?.sessionId).toBe(session?.id);
    expect(store.countInSession("chat", session!.id)).toBe(1);

    // A second stream_up must not open a second session (idempotent).
    tracker.handle(input("stream_up", "2026-11-27T10:03:00.000Z"));
    expect(store.currentSession("42")?.id).toBe(session?.id);

    tracker.handle(input("stream_down", "2026-11-27T12:00:00.000Z"));
    expect(store.currentSession("42")).toBeUndefined();

    // The close event attached to the session before it closed.
    const down = store.lastByType("stream_down", "42", 1)[0];
    expect(down?.sessionId).toBe(session?.id);
  });
});
