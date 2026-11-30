import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EventStore } from "../../src/store/event-store.js";

describe("EventStore", () => {
  let dir: string;
  let store: EventStore;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "swc-store-"));
    store = new EventStore(join(dir, "test.db"));
  });

  afterEach(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("persists events keyed by channel and returns the newest first", () => {
    store.addEvent({
      platform: "kick",
      channelId: "chan-1",
      type: "follow",
      actor: { id: "u1", name: "LunaNeko" },
      at: "2026-11-26T10:00:00.000Z",
    });
    store.addEvent({
      platform: "kick",
      channelId: "chan-1",
      type: "follow",
      actor: { id: "u2", name: "AstralMochi" },
      at: "2026-11-26T11:00:00.000Z",
    });

    const last = store.lastByType("follow", "chan-1", 10);

    expect(last).toHaveLength(2);
    expect(last[0]?.actor?.name).toBe("AstralMochi");
    expect(last[1]?.actor?.name).toBe("LunaNeko");
    expect(last[0]?.id).toBeTruthy();
  });

  it("lists the newest events across every type for the capture panel", () => {
    store.addEvent({
      platform: "kick",
      channelId: "chan-1",
      type: "follow",
      actor: { name: "LunaNeko" },
      at: "2026-11-26T10:00:00.000Z",
    });
    store.addEvent({
      platform: "kick",
      channelId: "chan-1",
      type: "counter_update",
      payload: { counter: "viewers", value: 10 },
      at: "2026-11-26T10:01:00.000Z",
    });
    store.addEvent({
      platform: "kick",
      channelId: "chan-1",
      type: "chat",
      actor: { name: "Kai" },
      payload: { content: "hola" },
      at: "2026-11-26T10:02:00.000Z",
    });

    const recent = store.recentEvents("chan-1", 2);

    expect(recent).toHaveLength(2);
    expect(recent[0]?.type).toBe("chat");
    expect(recent[1]?.type).toBe("counter_update");
    expect(store.recentEvents("chan-2", 10)).toHaveLength(0);

    const meaningful = store.recentEvents("chan-1", 10, ["counter_update"]);
    expect(meaningful.map((event) => event.type)).toEqual(["chat", "follow"]);
  });

  it("scopes queries to one channel and one type", () => {    store.addEvent({ platform: "kick", channelId: "chan-1", type: "follow", at: "2026-11-26T10:00:00.000Z" });
    store.addEvent({ platform: "kick", channelId: "chan-2", type: "follow", at: "2026-11-26T10:05:00.000Z" });
    store.addEvent({ platform: "kick", channelId: "chan-1", type: "donation", at: "2026-11-26T10:10:00.000Z" });

    expect(store.lastByType("follow", "chan-1", 10)).toHaveLength(1);
    expect(store.lastByType("follow", "chan-2", 10)).toHaveLength(1);
    expect(store.lastByType("donation", "chan-1", 10)).toHaveLength(1);
    expect(store.lastByType("donation", "chan-2", 10)).toHaveLength(0);
  });

  it("respects the limit and keeps newest-first order", () => {
    for (let i = 0; i < 5; i++) {
      store.addEvent({
        platform: "kick",
        channelId: "chan-1",
        type: "follow",
        actor: { name: `user-${i}` },
        at: `2026-11-26T10:0${i}:00.000Z`,
      });
    }

    const last2 = store.lastByType("follow", "chan-1", 2);

    expect(last2).toHaveLength(2);
    expect(last2[0]?.actor?.name).toBe("user-4");
    expect(last2[1]?.actor?.name).toBe("user-3");
  });

  it("attaches events to the open session and counts by type", () => {
    const session = store.openSession("chan-1", "kick", "2026-11-26T10:00:00.000Z");

    expect(store.currentSession("chan-1")?.id).toBe(session.id);

    const e1 = store.addEvent({ platform: "kick", channelId: "chan-1", type: "follow", at: "2026-11-26T10:01:00.000Z" });
    const e2 = store.addEvent({ platform: "kick", channelId: "chan-1", type: "follow", at: "2026-11-26T10:02:00.000Z" });
    store.addEvent({ platform: "kick", channelId: "chan-1", type: "donation", at: "2026-11-26T10:03:00.000Z" });

    expect(e1.sessionId).toBe(session.id);
    expect(e2.sessionId).toBe(session.id);
    expect(store.countInSession("follow", session.id)).toBe(2);
    expect(store.countInSession("donation", session.id)).toBe(1);
  });

  it("closes the session and stops attaching new events to it", () => {
    store.openSession("chan-1", "kick", "2026-11-26T10:00:00.000Z");
    const closed = store.closeSession("chan-1", "2026-11-26T12:00:00.000Z");

    expect(closed?.endedAt).toBe("2026-11-26T12:00:00.000Z");
    expect(store.currentSession("chan-1")).toBeUndefined();

    const after = store.addEvent({ platform: "kick", channelId: "chan-1", type: "follow", at: "2026-11-26T12:05:00.000Z" });
    expect(after.sessionId).toBeUndefined();
  });

  it("stores settings as string key/value pairs", () => {
    expect(store.getSetting("goal.followers.target")).toBeUndefined();

    store.setSetting("goal.followers.target", "500");
    store.setSetting("goal.followers.target", "750");

    expect(store.getSetting("goal.followers.target")).toBe("750");
  });
});
