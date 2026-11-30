import { describe, expect, it } from "vitest";
import {
  ChatroomIdResolutionError,
  resolveChannelIds,
  type FetchLike,
  type HttpResponseLike,
  type IdCache,
  type KickChannelIds,
} from "../../src/kick/chatroom-id.js";
import {
  v2ChannelResponse,
  v2ChannelResponseOpaqueIds,
  v2ChannelResponseStringFollowers,
} from "./fixtures.js";

const V2_URL = "https://kick.com/api/v2/channels/lunaneko";

function jsonResponse(body: unknown): HttpResponseLike {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  };
}

function errorResponse(status: number): HttpResponseLike {
  return {
    ok: false,
    status,
    json: async () => ({}),
  };
}

/** Fetch mock that records requested URLs and answers per-URL. */
function fakeFetch(
  answers: Record<string, () => Promise<HttpResponseLike>>,
): { fetchImpl: FetchLike; calls: string[] } {
  const calls: string[] = [];
  const fetchImpl: FetchLike = async (url) => {
    calls.push(url);
    const answer = answers[url];
    if (!answer) throw new Error(`unexpected request: ${url}`);
    return answer();
  };
  return { fetchImpl, calls };
}

async function captureFailure(
  promise: Promise<KickChannelIds>,
): Promise<ChatroomIdResolutionError> {
  const failure = await promise.catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ChatroomIdResolutionError);
  return failure as ChatroomIdResolutionError;
}

describe("resolveChannelIds", () => {
  it("resolves numeric ids and the follower count from kick.com/api/v2/channels/:slug", async () => {
    const { fetchImpl, calls } = fakeFetch({
      [V2_URL]: async () => jsonResponse(v2ChannelResponse),
    });

    const ids = await resolveChannelIds("lunaneko", { fetchImpl });

    expect(ids).toEqual({
      channelId: "42",
      chatroomId: "1177",
      followersCount: 1234,
    });
    expect(calls).toEqual([V2_URL]);
  });

  it("keeps the public profile (avatar, name, live) for the topbar", async () => {
    const { fetchImpl } = fakeFetch({
      [V2_URL]: async () =>
        jsonResponse({
          ...v2ChannelResponse,
          user: { username: "LunaNeko", profile_pic: "https://cdn.example/luna.png" },
          livestream: { is_live: true, viewer_count: 321 },
        }),
    });

    const ids = await resolveChannelIds("lunaneko", { fetchImpl });

    expect(ids.avatarUrl).toBe("https://cdn.example/luna.png");
    expect(ids.displayName).toBe("LunaNeko");
    expect(ids.live).toBe(true);
    expect(ids.viewers).toBe(321);
  });

  it("parses followers_count when it arrives as a numeric string", async () => {
    const { fetchImpl } = fakeFetch({
      [V2_URL]: async () => jsonResponse(v2ChannelResponseStringFollowers),
    });

    const ids = await resolveChannelIds("lunaneko", { fetchImpl });

    expect(ids.followersCount).toBe(1234);
  });

  it("raises the typed error when v2 fails — no fallback source is attempted", async () => {
    const { fetchImpl, calls } = fakeFetch({
      [V2_URL]: async () => errorResponse(403),
    });

    const failure = await captureFailure(resolveChannelIds("lunaneko", { fetchImpl }));

    expect(failure.name).toBe("ChatroomIdResolutionError");
    expect(failure.slug).toBe("lunaneko");
    expect(failure.attempts).toHaveLength(1);
    expect(failure.attempts[0]?.source).toContain("kick.com/api/v2");
    expect(calls).toEqual([V2_URL]);
  });

  it("raises the typed error when the response lacks a chatroom id", async () => {
    const { fetchImpl } = fakeFetch({
      [V2_URL]: async () => jsonResponse({ id: 42, slug: "lunaneko" }),
    });

    const failure = await captureFailure(resolveChannelIds("lunaneko", { fetchImpl }));

    expect(failure.attempts[0]?.reason).toContain("missing");
  });

  it("raises the typed error when ids are opaque strings (numeric ids unobtainable)", async () => {
    const { fetchImpl } = fakeFetch({
      [V2_URL]: async () => jsonResponse(v2ChannelResponseOpaqueIds),
    });

    const failure = await captureFailure(resolveChannelIds("lunaneko", { fetchImpl }));

    expect(failure.attempts[0]?.reason).toContain("numeric");
  });

  it("returns cached ids without touching HTTP", async () => {
    const cached: KickChannelIds = {
      channelId: "42",
      chatroomId: "1177",
      followersCount: 1234,
    };
    const cache: IdCache = new Map([["lunaneko", cached]]);
    const { fetchImpl, calls } = fakeFetch({});

    const ids = await resolveChannelIds("lunaneko", { fetchImpl, cache });

    expect(ids).toEqual(cached);
    expect(calls).toEqual([]);
  });

  it("stores resolved ids (with follower count) in the cache", async () => {
    const cache: IdCache = new Map();
    const { fetchImpl, calls } = fakeFetch({
      [V2_URL]: async () => jsonResponse(v2ChannelResponse),
    });

    await resolveChannelIds("lunaneko", { fetchImpl, cache });
    const second = await resolveChannelIds("lunaneko", { fetchImpl, cache });

    expect(cache.get("lunaneko")).toEqual({
      channelId: "42",
      chatroomId: "1177",
      followersCount: 1234,
    });
    expect(second).toEqual(cache.get("lunaneko"));
    expect(calls).toEqual([V2_URL]);
  });
});
