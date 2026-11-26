/**
 * swc.init wiring: EventSource URL construction, named SSE listeners,
 * envelope validation (channel mismatch, malformed JSON), re-init and
 * missing-table failures.
 */

import { describe, expect, it } from "vitest";

import { createBridge } from "../../src/runtime/bridge-core.js";
import {
  eventEnvelope,
  snapshotEnvelope,
  streamEvent,
  widgetFixture,
} from "./fixtures.js";
import { fakeEventSourceFactory } from "./helpers/fake-event-source.js";

describe("swc.init wiring", () => {
  it("opens the event stream at <busUrl>?channel=<channelId> with named listeners", () => {
    const fixture = widgetFixture();
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: fixture.doc,
      eventSourceFactory: harness.factory,
    });
    bridge.init({ busUrl: "http://localhost:7331/live", channelId: "chan 1" });

    expect(harness.last().url).toBe("http://localhost:7331/live?channel=chan%201");
    expect(harness.last().listenerCount("snapshot")).toBe(1);
    expect(harness.last().listenerCount("event")).toBe(1);
    bridge.destroy();
  });

  it("appends the channel with & when the busUrl already carries a query", () => {
    const fixture = widgetFixture();
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: fixture.doc,
      eventSourceFactory: harness.factory,
    });
    bridge.init({ busUrl: "http://localhost:7331/live?token=x", channelId: "chan-1" });
    expect(harness.last().url).toBe("http://localhost:7331/live?token=x&channel=chan-1");
    bridge.destroy();
  });

  it("applies a snapshot then an event through the fake EventSource", () => {
    const fixture = widgetFixture();
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: fixture.doc,
      eventSourceFactory: harness.factory,
    });
    const seenFollowNames: string[] = [];
    bridge.on("follow", (payload) => seenFollowNames.push(String(payload["name"] ?? "")));
    bridge.init({ busUrl: "http://localhost:7331/live", channelId: "chan-1" });

    harness
      .last()
      .emit(
        "snapshot",
        snapshotEnvelope("chan-1", { followers: 5 }, {
          follow: streamEvent("follow", { actor: { name: "ana" } }),
        }),
      );
    expect(fixture.textOf("name")).toBe("ana");
    expect(fixture.textOf("count")).toBe("Followers: 5");

    harness
      .last()
      .emit(
        "event",
        eventEnvelope("chan-1", streamEvent("follow", { actor: { name: "beto" } })),
      );
    expect(fixture.textOf("name")).toBe("beto");
    // Snapshots never fire hooks (no alert replay on reconnect) — only events do.
    expect(seenFollowNames).toEqual(["beto"]);
    bridge.destroy();
  });

  it("ignores envelopes for another channel and malformed JSON", () => {
    const fixture = widgetFixture();
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: fixture.doc,
      eventSourceFactory: harness.factory,
    });
    bridge.init({ busUrl: "http://localhost:7331/live", channelId: "chan-1" });

    const source = harness.last();
    expect(() => {
      source.emit(
        "snapshot",
        snapshotEnvelope("other-channel", { followers: 999 }, {}),
      );
      source.emit("snapshot", "{not json");
      source.emit("event", JSON.stringify({ kind: "event", channelId: "chan-1" }));
    }).not.toThrow();
    expect(fixture.textOf("count")).toBe("Followers: ");
    bridge.destroy();
  });

  it("re-init closes the previous stream and keeps on() subscriptions", () => {
    const fixture = widgetFixture();
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: fixture.doc,
      eventSourceFactory: harness.factory,
    });
    const seen: string[] = [];
    bridge.on("follow", (payload) => seen.push(String(payload["name"] ?? "")));

    bridge.init({ busUrl: "http://localhost:7331/live", channelId: "chan-1" });
    const first = harness.last();
    bridge.init({ busUrl: "http://localhost:7331/live", channelId: "chan-1" });
    expect(first.closed).toBe(true);
    expect(harness.created).toHaveLength(2);

    harness
      .last()
      .emit("event", eventEnvelope("chan-1", streamEvent("follow", { actor: { name: "ana" } })));
    expect(seen).toEqual(["ana"]);
    bridge.destroy();
  });

  it("throws when the embedded binding table is missing or unparseable", () => {
    const missing = widgetFixture({ omitTableScript: true });
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({
      doc: missing.doc,
      eventSourceFactory: harness.factory,
    });
    expect(() => bridge.init({ busUrl: "/live", channelId: "chan-1" })).toThrow(/binding table/i);

    const broken = widgetFixture({ tableJson: "{oops" });
    const bridge2 = createBridge({
      doc: broken.doc,
      eventSourceFactory: harness.factory,
    });
    expect(() => bridge2.init({ busUrl: "/live", channelId: "chan-1" })).toThrow(/binding table/i);
  });
});
