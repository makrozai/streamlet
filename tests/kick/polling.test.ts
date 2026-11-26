import { describe, expect, it } from "vitest";
import { KickPoller } from "../../src/kick/polling.js";
import type {
  FetchLike,
  HttpResponseLike,
  RequestInitLike,
} from "../../src/kick/chatroom-id.js";
import type { AddEventInput } from "../../src/store/event-store.js";
import {
  privateLivestreamsResponse,
  publicChannelsResponse,
  publicUsersLivestreamsResponse,
  v2ChannelResponse,
} from "./fixtures.js";

const V2_URL = "https://kick.com/api/v2/channels/lunaneko";
const CHANNELS_URL = "https://api.kick.com/public/v1/channels?slug=lunaneko";
const USERS_LIVESTREAMS_URL =
  "https://api.kick.com/public/v1/users/livestreams?user_id=555";
const PRIVATE_LIVESTREAMS_URL = "https://api.kick.com/private/v1/livestreams";

interface ScheduledTimer {
  fn: () => void;
  ms: number;
  cleared: boolean;
}

function fakeTimers() {
  const scheduled: ScheduledTimer[] = [];
  const cleared: unknown[] = [];
  return {
    scheduled,
    cleared,
    setIntervalImpl: (fn: () => void, ms: number) => {
      const timer: ScheduledTimer = { fn, ms, cleared: false };
      scheduled.push(timer);
      return timer;
    },
    clearIntervalImpl: (handle: unknown) => {
      (handle as ScheduledTimer).cleared = true;
      cleared.push(handle);
    },
  };
}

function ok(body: unknown): HttpResponseLike {
  return { ok: true, status: 200, json: async () => body };
}

function fail(status: number): HttpResponseLike {
  return { ok: false, status, json: async () => ({}) };
}

/** Routed fake HTTP; routes can be swapped between poll cycles. */
function fakeFetch(routes: Record<string, () => Promise<HttpResponseLike>>) {
  const calls: { url: string; init?: RequestInitLike }[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const route = routes[url];
    if (!route) throw new Error(`unexpected request: ${url}`);
    return route();
  };
  return { fetchImpl, calls, routes };
}

function pairs(sink: AddEventInput[]): [unknown, unknown][] {
  return sink.map((event) => [event.payload?.["counter"], event.payload?.["value"]]);
}

/** Flushes the async poll chain. */
function tick(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe("KickPoller", () => {
  it("emits followers, subscriber, stream-state and viewer counters from the official API when a token is available", async () => {
    const { fetchImpl, calls } = fakeFetch({
      [V2_URL]: async () => ok(v2ChannelResponse),
      [CHANNELS_URL]: async () => ok(publicChannelsResponse),
      [USERS_LIVESTREAMS_URL]: async () => ok(publicUsersLivestreamsResponse),
    });
    const sink: AddEventInput[] = [];
    const poller = new KickPoller({
      slug: "lunaneko",
      fetchImpl,
      tokenProvider: () => "app-token",
      sink: (input) => sink.push(input),
    });

    await poller.resync();

    expect(pairs(sink)).toEqual([
      ["followers", 1234],
      ["subs_active", 10],
      ["subs_gifted", 3],
      ["subs_canceled", 1],
      ["stream_is_live", true],
      ["stream_title", "Speedrun night"],
      ["stream_category", "Gaming"],
      ["viewers", 40],
    ]);
    for (const event of sink) {
      expect(event.platform).toBe("kick");
      expect(event.channelId).toBe("42");
      expect(event.type).toBe("counter_update");
    }
    // Official calls carry the token; the v2 fallback call does not.
    const channelsCall = calls.find((call) => call.url === CHANNELS_URL);
    expect(channelsCall?.init?.headers?.["Authorization"]).toBe("Bearer app-token");
    const v2Call = calls.find((call) => call.url === V2_URL);
    expect(v2Call?.init?.headers?.["Authorization"]).toBeUndefined();
  });

  it("falls back to the unofficial sources when no token is available", async () => {
    const { fetchImpl, calls } = fakeFetch({
      [V2_URL]: async () => ok(v2ChannelResponse),
      [PRIVATE_LIVESTREAMS_URL]: async () => ok(privateLivestreamsResponse),
    });
    const sink: AddEventInput[] = [];
    const poller = new KickPoller({
      slug: "lunaneko",
      fetchImpl,
      tokenProvider: () => undefined,
      sink: (input) => sink.push(input),
    });

    await poller.resync();

    expect(pairs(sink)).toEqual([
      ["followers", 1234],
      ["stream_is_live", true],
      ["viewers", 17],
    ]);
    expect(calls.map((call) => call.url)).toEqual([
      V2_URL,
      PRIVATE_LIVESTREAMS_URL,
    ]);
  });

  it("with a token, hits ONLY the official endpoints (exact URL set, never the fallback)", async () => {
    const { fetchImpl, calls } = fakeFetch({
      [V2_URL]: async () => ok(v2ChannelResponse),
      [CHANNELS_URL]: async () => ok(publicChannelsResponse),
      [USERS_LIVESTREAMS_URL]: async () => ok(publicUsersLivestreamsResponse),
    });
    const sink: AddEventInput[] = [];
    const poller = new KickPoller({
      slug: "lunaneko",
      fetchImpl,
      tokenProvider: () => "user-token",
      sink: (input) => sink.push(input),
    });

    await poller.resync();

    expect([...new Set(calls.map((call) => call.url))]).toEqual([
      V2_URL,
      CHANNELS_URL,
      USERS_LIVESTREAMS_URL,
    ]);
    expect(calls.some((call) => call.url === PRIVATE_LIVESTREAMS_URL)).toBe(false);
  });

  it("reports offline when the fallback live list has no match", async () => {
    const { fetchImpl } = fakeFetch({
      [V2_URL]: async () => ok(v2ChannelResponse),
      [PRIVATE_LIVESTREAMS_URL]: async () =>
        ok({
          data: {
            livestreams: [
              { viewer_count: 3, streamer: { user: { username: "OtherChannel" } } },
            ],
          },
        }),
    });
    const sink: AddEventInput[] = [];
    const poller = new KickPoller({
      slug: "lunaneko",
      fetchImpl,
      sink: (input) => sink.push(input),
    });

    await poller.resync();

    expect(pairs(sink)).toEqual([
      ["followers", 1234],
      ["stream_is_live", false],
      ["viewers", 0],
    ]);
  });

  it("uses the channels viewer count when the livestreams source fails", async () => {
    const { fetchImpl } = fakeFetch({
      [V2_URL]: async () => ok(v2ChannelResponse),
      [CHANNELS_URL]: async () => ok(publicChannelsResponse),
      [USERS_LIVESTREAMS_URL]: async () => fail(500),
    });
    const sink: AddEventInput[] = [];
    const errors: Error[] = [];
    const poller = new KickPoller({
      slug: "lunaneko",
      fetchImpl,
      tokenProvider: () => "app-token",
      sink: (input) => sink.push(input),
      onError: (error) => errors.push(error),
    });

    await poller.resync();

    expect(pairs(sink)).toEqual([
      ["followers", 1234],
      ["subs_active", 10],
      ["subs_gifted", 3],
      ["subs_canceled", 1],
      ["stream_is_live", true],
      ["stream_title", "Speedrun night"],
      ["stream_category", "Gaming"],
      ["viewers", 42],
    ]);
    expect(errors).toHaveLength(1);
  });

  it("never throws when the sources fail and surfaces per-source errors", async () => {
    const routes = {
      [V2_URL]: async () => ok(v2ChannelResponse),
      [PRIVATE_LIVESTREAMS_URL]: async () => ok(privateLivestreamsResponse),
    };
    const { fetchImpl } = fakeFetch(routes);
    const sink: AddEventInput[] = [];
    const errors: Error[] = [];
    const poller = new KickPoller({
      slug: "lunaneko",
      fetchImpl,
      sink: (input) => sink.push(input),
      onError: (error) => errors.push(error),
    });

    await poller.resync();
    const healthy = sink.length;
    expect(healthy).toBe(3);

    // Both sources fail on the next cycle: no throw, per-source errors, and
    // no bogus emissions (a gap, not a wrong zero).
    routes[V2_URL] = async () => fail(500);
    routes[PRIVATE_LIVESTREAMS_URL] = async () => {
      throw new Error("ECONNRESET");
    };
    await expect(poller.resync()).resolves.toBeUndefined();

    expect(sink).toHaveLength(healthy);
    expect(errors).toHaveLength(2);
  });

  it("start() resyncs immediately, repeats on the injected interval, and stop() clears it", async () => {
    const timers = fakeTimers();
    const { fetchImpl } = fakeFetch({
      [V2_URL]: async () => ok(v2ChannelResponse),
      [PRIVATE_LIVESTREAMS_URL]: async () => ok(privateLivestreamsResponse),
    });
    const sink: AddEventInput[] = [];
    const poller = new KickPoller({
      slug: "lunaneko",
      fetchImpl,
      sink: (input) => sink.push(input),
      setIntervalImpl: timers.setIntervalImpl,
      clearIntervalImpl: timers.clearIntervalImpl,
    });

    await poller.start();

    // Resync happened before any timer fired.
    expect(sink).toHaveLength(3);
    expect(timers.scheduled).toHaveLength(1);
    expect(timers.scheduled[0]?.ms).toBe(60_000);

    timers.scheduled[0]?.fn();
    await tick();
    expect(sink).toHaveLength(6);

    poller.stop();
    expect(timers.cleared).toHaveLength(1);
  });
});
