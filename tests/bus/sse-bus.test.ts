import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import type {
  EventEnvelope,
  SseBusOptions,
  SnapshotEnvelope,
  StoreReader,
} from "../../src/bus/sse-bus.js";
import { SseBus } from "../../src/bus/sse-bus.js";
import type { EventType, StreamEvent } from "../../src/domain/events.js";
import { openSseProbe, waitFor, type SseProbe } from "./sse-harness.js";

function makeEvent(type: EventType, at: string, over: Partial<StreamEvent> = {}): StreamEvent {
  return {
    id: `id-${at}`,
    platform: "kick",
    channelId: "chan-1",
    type,
    payload: {},
    at,
    ...over,
  };
}

/** Fake store-reader honouring EventStore.lastByType semantics (newest first). */
function fakeReader(events: StreamEvent[]): StoreReader {
  return {
    lastByType(type, channelId, limit) {
      return events
        .filter((event) => event.type === type && event.channelId === channelId)
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, limit);
    },
  };
}

describe("SseBus", () => {
  describe("snapshot assembly (injected store-reader)", () => {
    it("builds last[type] as the newest event per type and omits absent types", () => {
      const bus = new SseBus({
        store: fakeReader([
          makeEvent("follow", "2026-11-26T12:00:00.000Z", { id: "f2" }),
          makeEvent("follow", "2026-11-26T11:00:00.000Z", { id: "f1" }),
          makeEvent("donation", "2026-11-26T10:00:00.000Z", { id: "d1" }),
        ]),
        heartbeatMs: 0,
      });

      const snapshot = bus.snapshot("chan-1");

      expect(snapshot.kind).toBe("snapshot");
      expect(snapshot.channelId).toBe("chan-1");
      expect(snapshot.last["follow"]?.id).toBe("f2");
      expect(snapshot.last["donation"]?.id).toBe("d1");
      expect(snapshot.last["chat"]).toBeUndefined();
    });

    it("dedupes counters to the latest counter_update per payload.counter name", () => {
      const bus = new SseBus({
        store: fakeReader([
          makeEvent("counter_update", "2026-11-26T12:00:00.000Z", {
            payload: { counter: "viewers", value: 5 },
          }),
          makeEvent("counter_update", "2026-11-26T11:00:00.000Z", {
            payload: { counter: "followers", value: 10 },
          }),
          makeEvent("counter_update", "2026-11-26T10:00:00.000Z", {
            payload: { counter: "viewers", value: 3 },
          }),
          makeEvent("counter_update", "2026-11-26T09:00:00.000Z", {
            payload: { counter: "stream_title", value: "Dark Souls III" },
          }),
          makeEvent("counter_update", "2026-11-26T08:00:00.000Z", {
            payload: { counter: "stream_is_live", value: true },
          }),
        ]),
        heartbeatMs: 0,
      });

      expect(bus.snapshot("chan-1").counters).toEqual({
        viewers: 5,
        followers: 10,
        stream_title: "Dark Souls III",
        stream_is_live: true,
      });
    });

    it("omits missing data as absent keys — never invented zeros", () => {
      const empty = new SseBus({ store: fakeReader([]), heartbeatMs: 0 }).snapshot("chan-1");
      expect(empty.counters).toEqual({});
      expect(empty.last).toEqual({});
      expect(empty.counters["followers"]).toBeUndefined();
      expect(empty.last["follow"]).toBeUndefined();

      // A follow with no counter updates still yields no counters at all.
      const onlyFollow = new SseBus({
        store: fakeReader([makeEvent("follow", "2026-11-26T12:00:00.000Z")]),
        heartbeatMs: 0,
      }).snapshot("chan-1");
      expect(onlyFollow.counters).toEqual({});
      expect(Object.keys(onlyFollow.counters)).toHaveLength(0);

      // Non-primitive counter values are omitted, not coerced.
      const weird = new SseBus({
        store: fakeReader([
          makeEvent("counter_update", "2026-11-26T12:00:00.000Z", {
            payload: { counter: "weird", value: { nested: 1 } },
          }),
        ]),
        heartbeatMs: 0,
      }).snapshot("chan-1");
      expect(weird.counters).toEqual({});
    });
  });

  describe("wire contract (loopback server)", () => {
    let server: Server | undefined;
    let port: number;
    let bus: SseBus;
    let probes: SseProbe[] = [];

    afterEach(async () => {
      for (const probe of probes) probe.close();
      probes = [];
      const running = server;
      server = undefined;
      if (running !== undefined) {
        await new Promise<void>((resolve) => {
          running.close(() => resolve());
          running.closeAllConnections();
        });
      }
    });

    async function start(options: SseBusOptions): Promise<void> {
      bus = new SseBus(options);
      const created = createServer((req, res) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        bus.addClient(res, url.searchParams.get("channel") ?? "chan-1");
      });
      server = created;
      port = await new Promise<number>((resolve, reject) => {
        created.once("error", reject);
        created.listen(0, "127.0.0.1", () => {
          const address = created.address();
          resolve(address !== null && typeof address === "object" ? address.port : 0);
        });
      });
    }

    async function openProbe(channel: string): Promise<SseProbe> {
      const probe = await openSseProbe(`http://127.0.0.1:${port}/live?channel=${channel}`);
      probes.push(probe);
      return probe;
    }

    it("sends the frozen snapshot framing on connect", async () => {
      const follow = makeEvent("follow", "2026-11-26T12:00:00.000Z", { id: "f1" });
      await start({ store: fakeReader([follow]), heartbeatMs: 0 });
      const probe = await openProbe("chan-1");
      await probe.waitFor(() => probe.raw().includes("\n\n"), "initial snapshot frame");

      // Exact framing bytes: `event: snapshot\ndata: {...}\n\n`.
      expect(probe.raw().startsWith('event: snapshot\ndata: {"kind":"snapshot","channelId":"chan-1"')).toBe(true);
      expect(probe.raw().endsWith("\n\n")).toBe(true);

      const frames = probe.frames();
      expect(frames).toHaveLength(1);
      expect(frames[0]?.name).toBe("snapshot");
      expect(frames[0]?.data).toEqual({
        kind: "snapshot",
        channelId: "chan-1",
        counters: {},
        last: { follow },
      } satisfies SnapshotEnvelope);
    });

    it("fans publish() out to that channel's clients only", async () => {
      await start({ store: fakeReader([]), heartbeatMs: 0 });
      const a1 = await openProbe("chan-1");
      const a2 = await openProbe("chan-1");
      const b = await openProbe("chan-2");

      const e1 = makeEvent("follow", "2026-11-26T12:00:00.000Z", { id: "f1", channelId: "chan-1" });
      const e2 = makeEvent("follow", "2026-11-26T12:01:00.000Z", { id: "f2", channelId: "chan-2" });
      bus.publish(e1);
      bus.publish(e2);

      for (const probe of [a1, a2, b]) {
        await probe.waitFor(
          () => probe.frames().some((frame) => frame.name === "event"),
          "event frame",
        );
      }

      // Exact framing bytes for the event envelope.
      expect(a1.raw()).toContain('event: event\ndata: {"kind":"event","channelId":"chan-1"');

      for (const probe of [a1, a2]) {
        const events = probe.frames().filter((frame) => frame.name === "event");
        expect(events).toHaveLength(1);
        expect(events[0]?.data).toEqual({
          kind: "event",
          channelId: "chan-1",
          event: e1,
        } satisfies EventEnvelope);
      }

      // chan-2 received its own (later) event, so a chan-1 leak would be
      // visible already — and there is none.
      const bEvents = b.frames().filter((frame) => frame.name === "event");
      expect(bEvents).toHaveLength(1);
      expect(bEvents[0]?.data).toEqual({
        kind: "event",
        channelId: "chan-2",
        event: e2,
      } satisfies EventEnvelope);
    });

    it("sends the heartbeat comment through the injected timer", async () => {
      let tick: (() => void) | undefined;
      let intervalMs: number | undefined;
      const cleared: unknown[] = [];
      await start({
        store: fakeReader([]),
        heartbeatMs: 15_000,
        timers: {
          setInterval: (callback, ms) => {
            tick = callback;
            intervalMs = ms;
            return "h1";
          },
          clearInterval: (handle) => {
            cleared.push(handle);
          },
        },
      });
      const probe = await openProbe("chan-1");
      await probe.waitFor(() => probe.raw().startsWith("event: snapshot"), "snapshot frame");
      expect(intervalMs).toBe(15_000);
      expect(probe.raw()).not.toContain(": ping");

      tick?.();
      await probe.waitFor(() => probe.raw().includes(": ping\n\n"), "heartbeat comment");
      expect(probe.raw().endsWith(": ping\n\n")).toBe(true);

      // The heartbeat timer is torn down with the last client.
      probe.close();
      await waitFor(() => cleared.includes("h1"), "heartbeat cleared on last client close");
    });

    it("keeps clients and removes them on close", async () => {
      await start({ store: fakeReader([]), heartbeatMs: 0 });
      const a = await openProbe("chan-1");
      const b = await openProbe("chan-1");
      expect(bus.clientCount("chan-1")).toBe(2);

      a.close();
      await waitFor(() => bus.clientCount() === 1, "closed client removed");

      const event = makeEvent("donation", "2026-11-26T12:00:00.000Z", {
        id: "d1",
        channelId: "chan-1",
      });
      bus.publish(event);
      await b.waitFor(() => b.frames().some((frame) => frame.name === "event"), "event to survivor");
      const bEvents = b.frames().filter((frame) => frame.name === "event");
      expect(bEvents).toHaveLength(1);
      expect((bEvents[0]?.data as EventEnvelope).event.id).toBe("d1");
      expect(bus.clientCount("chan-1")).toBe(1);

      b.close();
      await waitFor(() => bus.clientCount() === 0, "all clients removed");
    });
  });
});
