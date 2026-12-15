import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { EventEnvelope } from "../../src/bus/sse-bus.js";
import { createApp, type App } from "../../src/app/compose.js";
import { bridgeInjector } from "../../src/app/widget-store.js";
import type { FetchLike } from "../../src/kick/chatroom-id.js";
import type { TransportFactory, TransportParams } from "../../src/kick/connector.js";
import {
  chatMessageEvent,
  followEvent,
  privateLivestreamsResponse,
  v2ChannelResponse,
} from "../kick/fixtures.js";
import { openSseProbe, type SseProbe } from "../bus/sse-harness.js";
import { request } from "../server/http-harness.js";

/** Fake Kick transport capturing the connector's callbacks (no network). */
function fakeTransport(): {
  factory: TransportFactory;
  emit(event: string, data: unknown): void;
  calls: { connect: number; disconnect: number };
} {
  const calls = { connect: 0, disconnect: 0 };
  let params: TransportParams | undefined;
  return {
    calls,
    factory: (p) => {
      params = p;
      return {
        connect() {
          calls.connect += 1;
        },
        disconnect() {
          calls.disconnect += 1;
        },
      };
    },
    emit(event, data) {
      params?.onFrame({ channel: "channel.42", event, data });
    },
  };
}

/** Fake HTTP client serving the recorded Kick responses (no network). */
const fetchImpl: FetchLike = async (url) => {
  const u = String(url);
  if (u.includes("/api/v2/channels/")) {
    return { ok: true, status: 200, json: async () => v2ChannelResponse };
  }
  if (u.includes("/private/v1/livestreams")) {
    return { ok: true, status: 200, json: async () => privateLivestreamsResponse };
  }
  return { ok: false, status: 404, json: async () => ({}) };
};

function fakePollTimers(): {
  timers: { setInterval(callback: () => void, ms: number): unknown; clearInterval(handle: unknown): void };
  registered: (() => void)[];
  cleared: unknown[];
} {
  const registered: (() => void)[] = [];
  const cleared: unknown[] = [];
  return {
    timers: {
      setInterval(callback) {
        registered.push(callback);
        return { callback };
      },
      clearInterval(handle) {
        cleared.push(handle);
      },
    },
    registered,
    cleared,
  };
}

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

interface Harness {
  app: App;
  transport: ReturnType<typeof fakeTransport>;
  poll: ReturnType<typeof fakePollTimers>;
  dir: string;
}

function harness(settings?: Record<string, string>): Harness {
  const dir = mkdtempSync(join(tmpdir(), "swc-compose-"));
  const transport = fakeTransport();
  const poll = fakePollTimers();
  const app = createApp({
    dbPath: join(dir, "swc.db"),
    kick: { slug: "lunaneko" },
    settings,
    transportFactory: transport.factory,
    fetchImpl,
    pollTimers: poll.timers,
    port: 0,
  });
  cleanups.push(async () => {
    await app.stop().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  });
  return { app, transport, poll, dir };
}

function isEventEnvelope(data: unknown): data is EventEnvelope {
  return (
    typeof data === "object" &&
    data !== null &&
    (data as { kind?: unknown }).kind === "event" &&
    typeof (data as { event?: unknown }).event === "object"
  );
}

describe("app composition", () => {
  it("wires fake sources into the store and the bus, and serves widgets with the injected bridge", async () => {
    const { app, transport } = harness();
    const port = await app.start();
    expect(transport.calls.connect).toBe(1);

    const probe: SseProbe = await openSseProbe(`http://127.0.0.1:${port}/live?channel=42`);
    transport.emit("FollowEvent", followEvent);

    await probe.waitFor(
      () =>
        probe
          .frames()
          .some(
            (frame) =>
              frame.name === "event" &&
              isEventEnvelope(frame.data) &&
              frame.data.event.type === "follow",
          ),
      "follow event envelope on the bus",
    );

    const follows = app.store.lastByType("follow", "42", 5);
    expect(follows).toHaveLength(1);
    expect(follows[0]?.actor?.name).toBe("NewFollower");

    // Widget serving: stored HTML + the exact bridge init for its channel.
    app.widgets.put("w1", { html: "<html><body><!--swc:bridge--></body></html>", channelId: "42" });
    const served = await request(port, "/w/w1");
    expect(served.status).toBe(200);
    expect(served.body).toContain('window.swc.init({"busUrl":"/live","channelId":"42"})');
    expect(served.body).toBe(
      bridgeInjector("<html><body><!--swc:bridge--></body></html>", {
        busUrl: "/live",
        channelId: "42",
      }),
    );

    probe.close();
  });

  it("bounds the projector feedback loop: derived counters re-enter the sink without amplifying", async () => {
    const { app } = harness({ "goal.followers.target": "100" });
    await app.start(); // poller startup resync: followers 1234, live with 17 viewers

    const counters = app.store
      .lastByType("counter_update", "42", 50)
      .map((event) => event.payload["counter"]);
    expect([...counters].sort()).toEqual([
      "followers",
      "goal_followers_current",
      "goal_followers_target",
      "stream_is_live",
      "viewers",
      "viewers_peak",
    ]);

    const goals = app.store
      .lastByType("counter_update", "42", 50)
      .filter((event) => String(event.payload["counter"]).startsWith("goal_"));
    for (const goal of goals) {
      if (goal.payload["counter"] === "goal_followers_current") {
        expect(goal.payload["value"]).toBe(1234);
      }
      if (goal.payload["counter"] === "goal_followers_target") {
        expect(goal.payload["value"]).toBe(100);
      }
    }

    const peaks = app.store
      .lastByType("counter_update", "42", 50)
      .filter((event) => event.payload["counter"] === "viewers_peak");
    expect(peaks).toHaveLength(1);
    expect(peaks[0]?.payload["value"]).toBe(17);

    const milestones = app.store.lastByType("milestone", "42", 10);
    expect(milestones).toHaveLength(1);
    expect(milestones[0]?.payload).toMatchObject({
      kind: "goal_reached",
      goal: "followers",
      value: 1234,
      target: 100,
    });
  });

  it("applies per-widget instance goal config to the projector wiring (T17b)", async () => {
    const { app, transport } = harness({
      "goal.followers.target": "1000",
      "widget.goal-a.config": JSON.stringify({ goal: { target: 50, mode: "session" } }),
    });
    // The instance drives the followers goal (its compiled bindings say so).
    app.widgets.put("goal-a", {
      html: "<p>{{swc:goal.followers.current}}</p>",
      channelId: "42",
    });
    await app.start(); // startup resync: absolute followers 1234

    const value = (name: string) =>
      app.store
        .lastByType("counter_update", "42", 50)
        .find((event) => event.payload["counter"] === name)
        ?.payload["value"];
    // The instance target (50) overrides the settings target (1000)…
    expect(value("goal_followers_target")).toBe(50);
    // …and session mode ignores the absolute counter until a session input.
    expect(value("goal_followers_current")).toBeUndefined();

    // A follow makes ListProjector emit follows_stream — the session source.
    transport.emit("FollowEvent", followEvent);
    expect(value("goal_followers_current")).toBe(1);
  });

  it("annotates chat through the keyword matcher and passes it through exactly once", async () => {
    const { app, transport } = harness({
      "keyword.rules": '[{"pattern":"hello","label":"greeting"}]',
    });
    await app.start();
    transport.emit("ChatMessageEvent", chatMessageEvent);

    const chats = app.store.lastByType("chat", "42", 10);
    expect(chats).toHaveLength(1);
    expect(chats[0]?.payload).toMatchObject({ keyword: "hello", rule: "greeting" });

    // The projector fan-in saw the chat input exactly once (no double pass).
    const chatCounters = app.store
      .lastByType("counter_update", "42", 50)
      .filter((event) => event.payload["counter"] === "chat_messages_stream");
    expect(chatCounters).toHaveLength(1);
    expect(chatCounters[0]?.payload["value"]).toBe(1);
  });

  it("lifecycle: start connects and resyncs; stop is clean even with SSE clients open", async () => {
    const { app, transport, poll } = harness();
    const port = await app.start();
    expect(transport.calls.connect).toBe(1);
    expect(poll.registered).toHaveLength(1); // interval armed after the startup resync
    expect(poll.cleared).toHaveLength(0);

    const probe = await openSseProbe(`http://127.0.0.1:${port}/live?channel=42`);
    await probe.waitFor(() => probe.frames().length > 0, "snapshot frame");

    await app.stop(); // resolves only because open SSE connections are dropped
    expect(transport.calls.disconnect).toBe(1);
    expect(poll.cleared).toHaveLength(1);

    await app.stop(); // idempotent
    probe.close();
  });

  it("projects the chat text into the capture panel's recent events (S25)", async () => {
    const { app, transport } = harness();
    await app.start();
    transport.emit("ChatMessageEvent", chatMessageEvent);
    transport.emit("FollowEvent", followEvent);

    const capture = app.captureState();
    const chat = capture.recent.find((event) => event.type === "chat");
    const follow = capture.recent.find((event) => event.type === "follow");
    // The panel shows a snippet, so the chat text rides along as `message`.
    expect(chat).toMatchObject({
      type: "chat",
      actor: "LunaNeko",
      message: "hello [emote:123:wave]",
    });
    // Events without text keep the projected shape: no empty message field.
    expect(follow).toMatchObject({ type: "follow", actor: "NewFollower" });
    expect(follow).not.toHaveProperty("message");
  });

  it("projects the pinned text from a pin's message object into the capture snippet (L14)", async () => {
    const { app, transport } = harness();
    await app.start();

    // The wire pin payload carries `message` as a full chat-message object, so a
    // naive `typeof payload.message === "string"` projection drops the snippet.
    transport.emit("PinnedMessageCreatedEvent", {
      message: { id: 7, content: "mirá esto", sender: { username: "LunaNeko" } },
      duration: "1200",
    });

    const pin = app.captureState().recent.find((event) => event.type === "pin");
    expect(pin).toBeDefined();
    expect(pin).toMatchObject({ type: "pin", actor: "LunaNeko", message: "mirá esto" });
    // CaptureEvent stays `message?: string` only, and bounded to its four keys.
    expect(typeof pin?.message).toBe("string");
    for (const key of Object.keys(pin ?? {})) {
      expect(["type", "at", "actor", "message"], `pin.${key}`).toContain(key);
    }
  });

  it("reads text and user_message inside a pin's message object (L14)", async () => {
    const { app, transport } = harness();
    await app.start();

    // Only `content` is copied to the pin payload's own `content` field; `text`
    // and `user_message` live inside the verbatim `message` object.
    transport.emit("PinnedMessageCreatedEvent", {
      message: { id: 8, text: "solo text", sender: { username: "UnoPin" } },
      duration: "60",
    });
    transport.emit("PinnedMessageCreatedEvent", {
      message: { id: 9, user_message: "solo user_message", sender: { username: "DosPin" } },
      duration: "60",
    });

    const pins = app.captureState().recent.filter((event) => event.type === "pin");
    const byActor = new Map(pins.map((event) => [event.actor, event.message]));
    expect(byActor.get("UnoPin")).toBe("solo text");
    expect(byActor.get("DosPin")).toBe("solo user_message");
  });

  it("projects no message key when no usable text exists and keeps the shape bounded (S25/L14)", async () => {
    const { app, transport } = harness();
    await app.start();

    // A pin whose message object carries no usable string (whitespace only).
    transport.emit("PinnedMessageCreatedEvent", {
      message: { id: 10, content: "   ", sender: { username: "SinTexto" } },
      duration: "1200",
    });
    // Chat `content` is kept verbatim by the normalizer; whitespace must not project.
    transport.emit("ChatMessageEvent", { ...chatMessageEvent, id: "blank-chat", content: "   " });

    const recent = app.captureState().recent;
    const pin = recent.find((event) => event.type === "pin");
    const chat = recent.find((event) => event.type === "chat");
    expect(pin).toBeDefined();
    expect(chat).toBeDefined();

    for (const [label, event] of [
      ["pin", pin],
      ["chat", chat],
    ] as const) {
      expect(event, label).not.toHaveProperty("message");
      for (const key of Object.keys(event ?? {})) {
        expect(["type", "at", "actor", "message"], `${label}.${key}`).toContain(key);
      }
    }
  });

  it("adds a channel by slug at runtime with no login (wizard action)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "swc-compose-"));
    const transport = fakeTransport();
    const poll = fakePollTimers();
    const app = createApp({
      dbPath: join(dir, "swc.db"),
      kick: { slug: "" },
      transportFactory: transport.factory,
      fetchImpl,
      pollTimers: poll.timers,
      port: 0,
    });
    cleanups.push(async () => {
      await app.stop().catch(() => {});
      rmSync(dir, { recursive: true, force: true });
    });

    expect(app.listChannels()).toEqual([]);
    await app.start();
    await app.addChannel("LunaNeko"); // the wizard's slug normalization is reused here

    expect(app.listChannels()).toEqual([
      { slug: "lunaneko", channelId: "42", platform: "kick", live: true, viewers: 17 },
    ]);
    expect(transport.calls.connect).toBe(1);

    const capture = app.captureState();
    expect(capture.channels[0]).toMatchObject({
      slug: "lunaneko",
      channelId: "42",
      socket: "connected",
    });
    expect(capture.errors).toEqual([]);
  });
});
