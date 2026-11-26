/**
 * Bridge core behavior: snapshot full-apply (idempotent), event updates,
 * swc.on hook dispatch, data-swc-anim restart (class toggle + forced reflow),
 * list accumulation, and missing-element skip.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ANIM_CLASS,
  createBridge,
  type BridgeHook,
} from "../../src/runtime/bridge-core.js";
import {
  eventEnvelope,
  snapshotEnvelope,
  streamEvent,
  widgetFixture,
} from "./fixtures.js";
import { asTextNode } from "./helpers/fake-dom.js";
import { fakeEventSourceFactory } from "./helpers/fake-event-source.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("createBridge — snapshot", () => {
  it("applies a snapshot to every binding and is idempotent on re-apply", () => {
    const fixture = widgetFixture();
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: fixture.doc,
      eventSourceFactory: harness.factory,
    });
    bridge.init({ busUrl: "http://localhost:7331/live", channelId: "chan-1" });

    const snapshot = snapshotEnvelope(
      "chan-1",
      { followers: 1280 },
      { follow: streamEvent("follow", { actor: { name: "ana", avatar: "https://img/a.png" } }) },
    );
    harness.last().emit("snapshot", snapshot);
    expect(fixture.textOf("name")).toBe("ana");
    expect(fixture.textOf("count")).toBe("Followers: 1280");
    expect(fixture.byKey("avatar").getAttribute("src")).toBe("https://img/a.png");

    // Idempotent full re-apply: the same envelope performs no further writes.
    const nameNode = asTextNode(fixture.byKey("name").childNodes[0]);
    const writes = nameNode.writes;
    harness.last().emit("snapshot", snapshot);
    expect(fixture.textOf("name")).toBe("ana");
    expect(nameNode.writes).toBe(writes);
    bridge.destroy();
  });

  it("applies table initialValues before any snapshot", () => {
    const fixture = widgetFixture({
      initialValues: { "swc:last_follow.name": "Ana", "swc:count.followers": 7 },
    });
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: fixture.doc,
      eventSourceFactory: harness.factory,
    });
    bridge.init({ busUrl: "http://localhost:7331/live", channelId: "chan-1" });
    expect(fixture.textOf("name")).toBe("Ana");
    expect(fixture.textOf("count")).toBe("Followers: 7");
    bridge.destroy();
  });

  it("skips bindings whose DOM element is missing without failing the rest", () => {
    const fixture = widgetFixture({
      extraBindings: {
        "swc:last_sub.name": [{ kind: "text", key: "ghost" }],
      },
    });
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: fixture.doc,
      eventSourceFactory: harness.factory,
    });
    bridge.init({ busUrl: "http://localhost:7331/live", channelId: "chan-1" });

    expect(() =>
      harness
        .last()
        .emit(
          "snapshot",
          snapshotEnvelope("chan-1", { followers: 1 }, {
            follow: streamEvent("follow", { actor: { name: "ana" } }),
            subscription: streamEvent("subscription", { actor: { name: "beto" } }),
          }),
        ),
    ).not.toThrow();
    expect(fixture.textOf("name")).toBe("ana");
    bridge.destroy();
  });
});

describe("createBridge — events, hooks and animations", () => {
  it("updates the bindings an event affects and fires swc.on hooks", () => {
    const fixture = widgetFixture();
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: fixture.doc,
      eventSourceFactory: harness.factory,
    });
    bridge.init({ busUrl: "http://localhost:7331/live", channelId: "chan-1" });

    const calls: Array<{ payload: Record<string, unknown>; event: unknown }> = [];
    const unsubscribe = bridge.on("follow", ((payload, event) => {
      calls.push({ payload, event });
    }) satisfies BridgeHook);

    const follow = streamEvent("follow", {
      actor: { name: "ana", avatar: "https://img/a.png" },
      payload: { note: "hello" },
    });
    harness.last().emit("event", eventEnvelope("chan-1", follow));

    expect(fixture.textOf("name")).toBe("ana");
    expect(fixture.byKey("avatar").getAttribute("src")).toBe("https://img/a.png");
    expect(calls).toHaveLength(1);
    // First argument: payload merged with the resolved swc:last_follow.* values.
    expect(calls[0]?.payload).toMatchObject({
      note: "hello",
      name: "ana",
      avatar: "https://img/a.png",
      at: follow.at,
    });
    // toEqual: the envelope round-trips JSON on the wire, so the hook gets a
    // deep-equal copy of the event, not the caller's object identity.
    expect(calls[0]?.event).toEqual(follow);

    unsubscribe();
    harness.last().emit("event", eventEnvelope("chan-1", follow));
    expect(calls).toHaveLength(1);
    bridge.destroy();
  });

  it("restarts data-swc-anim elements by toggling the class with a forced reflow", () => {
    const fixture = widgetFixture();
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: fixture.doc,
      eventSourceFactory: harness.factory,
    });
    bridge.init({ busUrl: "http://localhost:7331/live", channelId: "chan-1" });
    const badge = fixture.byKey("badge");
    fixture.doc.timeline.length = 0;

    harness
      .last()
      .emit("event", eventEnvelope("chan-1", streamEvent("follow", { actor: { name: "ana" } })));

    expect(fixture.doc.timeline).toEqual([
      `remove:${ANIM_CLASS}`,
      "reflow",
      `add:${ANIM_CLASS}`,
    ]);
    expect(badge.classes.has(ANIM_CLASS)).toBe(true);
    bridge.destroy();
  });

  it("updates counter bindings from counter_update events without hooks or anims", () => {
    const fixture = widgetFixture();
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: fixture.doc,
      eventSourceFactory: harness.factory,
    });
    bridge.init({ busUrl: "http://localhost:7331/live", channelId: "chan-1" });
    const followCalls: string[] = [];
    bridge.on("follow", () => followCalls.push("follow"));

    harness.last().emit(
      "event",
      eventEnvelope(
        "chan-1",
        streamEvent("counter_update", { payload: { counter: "followers", value: 2000 } }),
      ),
    );
    expect(fixture.textOf("count")).toBe("Followers: 2000");
    expect(followCalls).toHaveLength(0);
    expect(fixture.doc.timeline).toHaveLength(0);
    bridge.destroy();
  });

  it("accumulates list entries from events (newest first)", () => {
    const fixture = widgetFixture();
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: fixture.doc,
      eventSourceFactory: harness.factory,
    });
    bridge.init({ busUrl: "http://localhost:7331/live", channelId: "chan-1" });

    harness.last().emit(
      "event",
      eventEnvelope(
        "chan-1",
        streamEvent("donation", {
          actor: { name: "ana" },
          payload: { amount: 500 },
          at: "2026-11-26T12:00:00.000Z",
        }),
      ),
    );
    harness.last().emit(
      "event",
      eventEnvelope(
        "chan-1",
        streamEvent("donation", {
          actor: { name: "beto" },
          payload: { amount: 50 },
          at: "2026-11-26T12:01:00.000Z",
        }),
      ),
    );

    expect(fixture.textOf("donor0")).toBe("beto (50)");
    bridge.destroy();
  });

  it("lets list counters replace accumulated entries (snapshot wins)", () => {
    const fixture = widgetFixture();
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: fixture.doc,
      eventSourceFactory: harness.factory,
    });
    bridge.init({ busUrl: "http://localhost:7331/live", channelId: "chan-1" });

    harness.last().emit(
      "event",
      eventEnvelope(
        "chan-1",
        streamEvent("donation", { actor: { name: "live" }, payload: { amount: 1 } }),
      ),
    );
    harness.last().emit(
      "snapshot",
      snapshotEnvelope(
        "chan-1",
        { list_donors: JSON.stringify([{ name: "stored", at: "t", amount: 9 }]) },
        {},
      ),
    );
    expect(fixture.textOf("donor0")).toBe("stored (9)");
    bridge.destroy();
  });

  it("fires the keyword hook only for chat events carrying a match marker", () => {
    const fixture = widgetFixture();
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: fixture.doc,
      eventSourceFactory: harness.factory,
    });
    bridge.init({ busUrl: "http://localhost:7331/live", channelId: "chan-1" });

    const keywordCalls: Array<Record<string, unknown>> = [];
    bridge.on("keyword", (payload) => keywordCalls.push(payload));

    harness.last().emit(
      "event",
      eventEnvelope(
        "chan-1",
        streamEvent("chat", { actor: { name: "caro" }, payload: { content: "hello" } }),
      ),
    );
    expect(keywordCalls).toHaveLength(0);

    harness.last().emit(
      "event",
      eventEnvelope(
        "chan-1",
        streamEvent("chat", {
          actor: { name: "caro" },
          payload: { content: "hello", keyword: "hello" },
        }),
      ),
    );
    expect(keywordCalls).toHaveLength(1);
    expect(keywordCalls[0]).toMatchObject({ content: "hello", user: "caro" });
    bridge.destroy();
  });

  it("fires the per-message swc.on('chat') hook for every chat event", () => {
    const fixture = widgetFixture();
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: fixture.doc,
      eventSourceFactory: harness.factory,
    });
    bridge.init({ busUrl: "http://localhost:7331/live", channelId: "chan-1" });

    const chatCalls: Array<Record<string, unknown>> = [];
    const keywordCalls: Array<Record<string, unknown>> = [];
    bridge.on("chat", (payload) => chatCalls.push(payload));
    bridge.on("keyword", (payload) => keywordCalls.push(payload));

    harness.last().emit(
      "event",
      eventEnvelope(
        "chan-1",
        streamEvent("chat", {
          actor: { name: "caro" },
          payload: { content: "hello", color: "#123456" },
        }),
      ),
    );
    expect(chatCalls).toHaveLength(1);
    expect(chatCalls[0]).toMatchObject({ content: "hello", color: "#123456", user: "caro" });
    // A plain chat is not a keyword match.
    expect(keywordCalls).toHaveLength(0);
    bridge.destroy();
  });

  it("fires chat AND keyword (in that order) for keyword-marked chats", () => {
    const fixture = widgetFixture();
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: fixture.doc,
      eventSourceFactory: harness.factory,
    });
    bridge.init({ busUrl: "http://localhost:7331/live", channelId: "chan-1" });

    const fired: string[] = [];
    bridge.on("chat", () => fired.push("chat"));
    bridge.on("keyword", () => fired.push("keyword"));

    harness.last().emit(
      "event",
      eventEnvelope(
        "chan-1",
        streamEvent("chat", {
          actor: { name: "caro" },
          payload: { content: "hello", keyword: "hello" },
        }),
      ),
    );
    expect(fired).toEqual(["chat", "keyword"]);
    bridge.destroy();
  });

  it("keeps one throwing subscriber from blocking the others", () => {
    const fixture = widgetFixture();
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: fixture.doc,
      eventSourceFactory: harness.factory,
    });
    bridge.init({ busUrl: "http://localhost:7331/live", channelId: "chan-1" });

    let second = 0;
    bridge.on("follow", () => {
      throw new Error("design bug");
    });
    bridge.on("follow", () => {
      second += 1;
    });
    harness
      .last()
      .emit("event", eventEnvelope("chan-1", streamEvent("follow", { actor: { name: "ana" } })));
    expect(second).toBe(1);
    bridge.destroy();
  });
});

describe("createBridge — uptime ticker and destroy", () => {
  it("ticks swc:stream.uptime with the injected clock while bound", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-26T12:00:00.000Z"));
    const fixture = widgetFixture({
      extraBindings: { "swc:stream.uptime": [{ kind: "text", key: "uptime" }] },
    });
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: fixture.doc,
      eventSourceFactory: harness.factory,
      now: () => new Date(),
    });
    bridge.init({ busUrl: "http://localhost:7331/live", channelId: "chan-1" });

    harness.last().emit(
      "snapshot",
      snapshotEnvelope("chan-1", { stream_is_live: true }, {
        stream_up: streamEvent("stream_up", {
          payload: { created_at: "2026-11-26T12:00:00.000Z" },
        }),
      }),
    );
    expect(fixture.textOf("uptime")).toBe("Uptime: 0");
    vi.advanceTimersByTime(1000);
    expect(fixture.textOf("uptime")).toBe("Uptime: 1");
    vi.advanceTimersByTime(1000);
    expect(fixture.textOf("uptime")).toBe("Uptime: 2");
    bridge.destroy();
  });

  it("closes the event stream on destroy", () => {
    const fixture = widgetFixture();
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: fixture.doc,
      eventSourceFactory: harness.factory,
    });
    bridge.init({ busUrl: "http://localhost:7331/live", channelId: "chan-1" });
    bridge.destroy();
    expect(harness.last().closed).toBe(true);
  });
});
