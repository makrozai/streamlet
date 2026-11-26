import { describe, expect, it } from "vitest";
import {
  ChatroomIdResolutionError,
  type FetchLike,
} from "../../src/kick/chatroom-id.js";
import { KickConnector, type EventSink } from "../../src/kick/connector.js";
import type {
  PusherClientOptions,
  PusherFactory,
  PusherLike,
} from "../../src/kick/pusher-client.js";
import type { AddEventInput } from "../../src/store/event-store.js";
import {
  chatMessageEvent,
  followEvent,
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
