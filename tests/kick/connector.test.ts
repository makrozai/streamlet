import { describe, expect, it } from "vitest";
import {
  ChatroomIdResolutionError,
  type FetchLike,
  type HttpResponseLike,
} from "../../src/kick/chatroom-id.js";
import {
  KickConnector,
  type EventSink,
  type KickTransport,
  type TransportFactory,
  type TransportParams,
} from "../../src/kick/connector.js";
import { AUTH_URL, DISCOVERY_URL, kickFeeds } from "../../src/kick/realtime.js";
import type {
  PusherClientOptions,
  PusherFactory,
  PusherFrame,
  PusherLike,
} from "../../src/kick/pusher-client.js";
import type { AddEventInput } from "../../src/store/event-store.js";
import {
  chatMessageEvent,
  followEvent,
  stopStreamBroadcast,
  subscriptionEvent,
  unknownEventData,
  unknownEventName,
  v2ChannelResponse,
} from "./fixtures.js";

interface FakePusher extends PusherLike {
  options: PusherClientOptions;
  connected: boolean;
  disconnected: boolean;
}

function fakePusherFactory(): { pusherFactory: PusherFactory; created: FakePusher[] } {
  const created: FakePusher[] = [];
  const pusherFactory: PusherFactory = (options) => {
    const fake: FakePusher = {
      options,
      connected: false,
      disconnected: false,
      connect() {
        fake.connected = true;
      },
      disconnect() {
        fake.disconnected = true;
      },
    };
    created.push(fake);
    return fake;
  };
  return { pusherFactory, created };
}

function fakeFetch(body: unknown): { fetchImpl: FetchLike; calls: string[] } {
  const calls: string[] = [];
  const fetchImpl: FetchLike = async (url) => {
    calls.push(url);
    return { ok: true, status: 200, json: async () => body };
  };
  return { fetchImpl, calls };
}

describe("KickConnector", () => {
  it("resolves ids, connects and delivers normalized events to the sink", async () => {
    const { pusherFactory, created } = fakePusherFactory();
    const { fetchImpl, calls } = fakeFetch(v2ChannelResponse);
    const sink: AddEventInput[] = [];
    const connector = new KickConnector({
      slug: "lunaneko",
      pusherFactory,
      fetchImpl,
      sink: (input) => sink.push(input),
    });

    await connector.start();

    expect(calls).toEqual(["https://kick.com/api/v2/channels/lunaneko"]);
    const fake = created[0];
    expect(fake?.connected).toBe(true);
    expect(fake?.options.chatroomId).toBe("1177");
    expect(fake?.options.channelId).toBe("42");

    fake?.options.onFrame?.({
      channel: "channel_42",
      event: "FollowEvent",
      data: followEvent,
    });
    fake?.options.onFrame?.({
      channel: "chatrooms.1177.v2",
      event: "App\\Events\\ChatMessageEvent",
      data: chatMessageEvent,
    });
    fake?.options.onFrame?.({
      channel: "chatrooms.1177.v2",
      event: "SubscriptionEvent",
      data: subscriptionEvent,
    });
    fake?.options.onFrame?.({
      channel: "chatrooms.1177.v2",
      event: unknownEventName,
      data: unknownEventData,
    });

    expect(sink.map((event) => event.type)).toEqual([
      "follow",
      "chat",
      "subscription",
      "raw",
    ]);
    expect(sink[0]?.actor?.name).toBe("NewFollower");
    expect(sink[0]?.channelId).toBe("42");
    expect(sink[1]?.payload?.["content"]).toBe("hello [emote:123:wave]");
    expect(sink[2]?.payload).toEqual({ months: 8 });
    expect(sink[3]?.payload).toEqual({ rawEvent: unknownEventName, data: unknownEventData });
  });

  it("skips id resolution when ids are provided", async () => {
    const { pusherFactory, created } = fakePusherFactory();
    const fetchImpl: FetchLike = async () => {
      throw new Error("fetch must not be called");
    };
    const connector = new KickConnector({
      slug: "lunaneko",
      ids: { channelId: "42", chatroomId: "1177" },
      pusherFactory,
      fetchImpl,
      sink: () => {},
    });

    await connector.start();

    expect(created[0]?.connected).toBe(true);
    expect(created[0]?.options.chatroomId).toBe("1177");
  });

  it("stop() disconnects the socket", async () => {
    const { pusherFactory, created } = fakePusherFactory();
    const { fetchImpl } = fakeFetch(v2ChannelResponse);
    const connector = new KickConnector({
      slug: "lunaneko",
      pusherFactory,
      fetchImpl,
      sink: () => {},
    });
    await connector.start();

    connector.stop();

    expect(created[0]?.disconnected).toBe(true);
  });

  it("rejects with ChatroomIdResolutionError when resolution fails", async () => {
    const { pusherFactory, created } = fakePusherFactory();
    const fetchImpl: FetchLike = async () => ({
      ok: false,
      status: 403,
      json: async () => ({}),
    });
    const connector = new KickConnector({
      slug: "lunaneko",
      pusherFactory,
      fetchImpl,
      sink: () => {},
    });

    const failure = await connector.start().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ChatroomIdResolutionError);
    expect(created).toHaveLength(0);
  });

  it("forwards socket errors and survives a throwing sink", async () => {
    const { pusherFactory, created } = fakePusherFactory();
    const { fetchImpl } = fakeFetch(v2ChannelResponse);
    const errors: Error[] = [];
    const connector = new KickConnector({
      slug: "lunaneko",
      pusherFactory,
      fetchImpl,
      sink: () => {
        throw new Error("store exploded");
      },
      onError: (error) => errors.push(error),
    });
    await connector.start();

    const fake = created[0];
    expect(() =>
      fake?.options.onFrame?.({
        channel: "channel_42",
        event: "FollowEvent",
        data: followEvent,
      }),
    ).not.toThrow();
    fake?.options.onError?.(new Error("socket died"));

    expect(errors.map((error) => error.message)).toEqual([
      "store exploded",
      "socket died",
    ]);
  });

  it("reports its transport state for the capture panel", async () => {
    const { pusherFactory, created } = fakePusherFactory();
    const { fetchImpl } = fakeFetch(v2ChannelResponse);
    const connector = new KickConnector({
      slug: "lunaneko",
      pusherFactory,
      fetchImpl,
      sink: () => {},
    });

    expect(connector.state).toBe("idle");
    const starting = connector.start();
    expect(connector.state).toBe("connecting");
    await starting;
    expect(connector.state).toBe("connected");

    created[0]?.options.onClose?.({ code: 1006, reason: "lost" });
    expect(connector.state).toBe("disconnected");

    connector.stop();
    expect(connector.state).toBe("stopped");
  });

  it("forwards close events", async () => {
    const { pusherFactory, created } = fakePusherFactory();
    const { fetchImpl } = fakeFetch(v2ChannelResponse);
    const closes: { code?: number; reason?: string }[] = [];
    const connector = new KickConnector({
      slug: "lunaneko",
      pusherFactory,
      fetchImpl,
      sink: () => {},
      onClose: (info) => closes.push(info),
    });
    await connector.start();

    created[0]?.options.onClose?.({ code: 1006, reason: "lost" });

    expect(closes).toEqual([{ code: 1006, reason: "lost" }]);
  });
});

// ---------------------------------------------------------------------------
// Default Centrifugo transport, 4-feed subscription and cross-feed dedupe.
// ---------------------------------------------------------------------------

/** Minimal fake of the global WebSocket surface the realtime client uses. */
class FakeWebSocket {
  static instances: FakeWebSocket[] = [];

  url: string;
  readonly sent: string[] = [];
  closed = false;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
  }

  open(): void {
    this.onopen?.({});
  }

  message(payload: unknown): void {
    this.onmessage?.({
      data: typeof payload === "string" ? payload : JSON.stringify(payload),
    });
  }

  closeFromServer(code: number, reason: string): void {
    this.onclose?.({ code, reason });
  }
}

const connectReply = {
  id: 1,
  connect: { client: "server-uuid", version: "6.9.7 PRO", ping: 25, pong: true },
};

function publication(channel: string, event: string, data: unknown): unknown {
  return {
    push: {
      channel,
      pub: {
        data: { event, data: JSON.stringify(data) },
        tags: { event },
      },
    },
  };
}

function subscribeChannels(ws: FakeWebSocket): string[] {
  return ws.sent
    .map((raw) => JSON.parse(raw) as { subscribe?: { channel: string } })
    .filter((cmd) => cmd.subscribe)
    .map((cmd) => cmd.subscribe!.channel);
}

/** Routes the resolver's v2 request and the realtime discovery/auth calls. */
function routedFetch(): { fetchImpl: FetchLike; calls: string[] } {
  const calls: string[] = [];
  const fetchImpl: FetchLike = async (url) => {
    calls.push(url);
    if (url === "https://kick.com/api/v2/channels/lunaneko") {
      return { ok: true, status: 200, json: async () => v2ChannelResponse };
    }
    if (url === DISCOVERY_URL) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            connections: [
              {
                provider: "centrifugo",
                credentials: {
                  url: "wss://realtime.us-west-2.platform.kick.com/connection/websocket",
                },
              },
            ],
          },
        }),
      };
    }
    if (url === AUTH_URL) {
      return { ok: true, status: 200, json: async () => ({ data: { token: "jwt-1" } }) };
    }
    throw new Error(`unexpected request: ${url}`);
  };
  return { fetchImpl, calls };
}

describe("KickConnector (Centrifugo default transport)", () => {
  it("resolves numeric ids, subscribes all four feeds and delivers normalized events end-to-end", async () => {
    const { fetchImpl, calls } = routedFetch();
    const sink: AddEventInput[] = [];
    const connector = new KickConnector({
      slug: "lunaneko",
      fetchImpl,
      webSocketFactory: (url) => new FakeWebSocket(url),
      sink: (input) => sink.push(input),
    });

    await connector.start();
    const ws = FakeWebSocket.instances[0]!;
    ws.open();
    ws.message(connectReply);

    expect(subscribeChannels(ws)).toEqual([
      "chatrooms.1177.v2",
      "chatroom_1177",
      "channel.42",
      "channel_42",
    ]);

    ws.message(publication("chatrooms.1177.v2", "App\\Events\\FollowEvent", followEvent));
    ws.message(publication("chatrooms.1177.v2", "SubscriptionEvent", subscriptionEvent));

    expect(sink.map((event) => event.type)).toEqual(["follow", "subscription"]);
    expect(sink[0]?.actor?.name).toBe("NewFollower");
    expect(sink[1]?.payload).toEqual({ months: 8 });
    expect(calls[0]).toBe("https://kick.com/api/v2/channels/lunaneko");

    connector.stop();
    expect(ws.closed).toBe(true);
  });

  it("passes the four numeric feeds to an injected transport", async () => {
    const captured: TransportParams[] = [];
    const made: KickTransport[] = [];
    const transportFactory: TransportFactory = (params) => {
      captured.push(params);
      const transport: KickTransport = {
        connect: () => {},
        disconnect: () => {},
      };
      made.push(transport);
      return transport;
    };
    const sink: AddEventInput[] = [];
    const connector = new KickConnector({
      slug: "lunaneko",
      ids: { channelId: "42", chatroomId: "1177" },
      transportFactory,
      fetchImpl: async () => {
        throw new Error("fetch must not be called when ids are provided");
      },
      sink: (input) => sink.push(input),
    });

    await connector.start();

    expect(captured).toHaveLength(1);
    expect(captured[0]?.feeds).toEqual(kickFeeds("1177", "42"));
    expect(made).toHaveLength(1);

    captured[0]?.onFrame({
      channel: "chatrooms.1177.v2",
      event: "FollowEvent",
      data: followEvent,
    });
    expect(sink.map((event) => event.type)).toEqual(["follow"]);
  });

  it("collapses a duplicated event arriving on two feeds into one sink delivery", async () => {
    const captured: TransportParams[] = [];
    const transportFactory: TransportFactory = (params) => {
      captured.push(params);
      return { connect: () => {}, disconnect: () => {} };
    };
    const sink: AddEventInput[] = [];
    const connector = new KickConnector({
      slug: "lunaneko",
      ids: { channelId: "42", chatroomId: "1177" },
      transportFactory,
      sink: (input) => sink.push(input),
    });
    await connector.start();
    const onFrame = captured[0]!.onFrame;

    // Stream stop seen on both chatrooms.<id>.v2 and channel.<id>.
    onFrame({
      channel: "chatrooms.1177.v2",
      event: "StopStreamBroadcast",
      data: stopStreamBroadcast,
    });
    onFrame({
      channel: "channel.42",
      event: "StopStreamBroadcast",
      data: stopStreamBroadcast,
    });
    // A chat message duplicated across feeds (payload id identity).
    onFrame({
      channel: "chatrooms.1177.v2",
      event: "ChatMessageEvent",
      data: chatMessageEvent,
    });
    onFrame({
      channel: "channel.42",
      event: "ChatMessageEvent",
      data: chatMessageEvent,
    });

    expect(sink.map((event) => event.type)).toEqual(["stream_down", "chat"]);
  });

  it("lets a repeated event through after the TTL window", async () => {
    const captured: TransportParams[] = [];
    const transportFactory: TransportFactory = (params) => {
      captured.push(params);
      return { connect: () => {}, disconnect: () => {} };
    };
    const sink: AddEventInput[] = [];
    let clock = 0;
    const connector = new KickConnector({
      slug: "lunaneko",
      ids: { channelId: "42", chatroomId: "1177" },
      transportFactory,
      dedupeTtlMs: 1000,
      now: () => clock,
      sink: (input) => sink.push(input),
    });
    await connector.start();
    const onFrame = captured[0]!.onFrame;
    const frame: PusherFrame = {
      channel: "chatrooms.1177.v2",
      event: "StopStreamBroadcast",
      data: stopStreamBroadcast,
    };

    clock = 0;
    onFrame(frame);
    clock = 500;
    onFrame(frame);
    expect(sink).toHaveLength(1);

    clock = 2500;
    onFrame(frame);
    expect(sink).toHaveLength(2);
    expect(sink[1]?.type).toBe("stream_down");
  });
});
