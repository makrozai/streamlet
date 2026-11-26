import { describe, expect, it } from "vitest";
import {
  ChannelRewardsError,
  ConnectedExtrasError,
  KickConnectedExtras,
  KicksLeaderboardError,
} from "../../src/kick/connected-extras.js";
import type {
  FetchLike,
  HttpResponseLike,
  RequestInitLike,
} from "../../src/kick/chatroom-id.js";

const TOKEN = "user-token-XYZ";
const API_BASE = "https://api.kick.com/public/v1";

interface RecordedCall {
  url: string;
  init: RequestInitLike | undefined;
}

function jsonResponse(status: number, body: unknown): HttpResponseLike {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function fakeFetch(
  handler: (url: string, init?: RequestInitLike) => HttpResponseLike,
): { fetchImpl: FetchLike; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  return { fetchImpl, calls };
}

function extrasWith(
  fetchImpl: FetchLike,
  getAccessToken: () => string | Promise<string> = async () => TOKEN,
): KickConnectedExtras {
  return new KickConnectedExtras({ getAccessToken, fetchImpl });
}

describe("KickConnectedExtras.getKicksLeaderboard", () => {
  it("sends the Bearer token and maps the leaderboard into ranked entries", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse(200, {
        data: [
          { username: "lunaneko", amount: 1200 },
          { name: "kaori", kicks: "350" },
          { user: { name: "majo" }, total: 12 },
          { amount: 5 },
        ],
      }),
    );

    const board = await extrasWith(fetchImpl).getKicksLeaderboard();

    expect(board.entries).toEqual([
      { rank: 1, name: "lunaneko", amount: 1200 },
      { rank: 2, name: "kaori", amount: 350 },
      { rank: 3, name: "majo", amount: 12 },
    ]);

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe(`${API_BASE}/kicks/leaderboard`);
    expect(call.init?.method).toBe("GET");
    expect(call.init?.headers?.["Authorization"]).toBe(`Bearer ${TOKEN}`);
  });

  it("accepts a bare-array payload", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse(200, [{ name: "solo", amount: 10 }]),
    );
    const board = await extrasWith(fetchImpl).getKicksLeaderboard();
    expect(board.entries).toEqual([{ rank: 1, name: "solo", amount: 10 }]);
  });

  it("surfaces a typed error on 4xx without leaking the token", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse(403, { error: "insufficient_scope" }),
    );
    const failure = await extrasWith(fetchImpl)
      .getKicksLeaderboard()
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(KicksLeaderboardError);
    expect(failure).toBeInstanceOf(ConnectedExtrasError);
    const apiError = failure as KicksLeaderboardError;
    expect(apiError.status).toBe(403);
    expect(apiError.code).toBe("insufficient_scope");
    expect(apiError.message).not.toContain(TOKEN);
  });

  it("surfaces a typed error on 5xx and on network failure", async () => {
    const serverError = fakeFetch(() => jsonResponse(500, {}));
    const failure = await extrasWith(serverError.fetchImpl)
      .getKicksLeaderboard()
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(KicksLeaderboardError);
    expect((failure as KicksLeaderboardError).status).toBe(500);

    const brokenNetwork = fakeFetch(() => {
      throw new Error("connection reset");
    });
    const netFailure = await extrasWith(brokenNetwork.fetchImpl)
      .getKicksLeaderboard()
      .catch((error: unknown) => error);
    expect(netFailure).toBeInstanceOf(KicksLeaderboardError);
    expect((netFailure as KicksLeaderboardError).code).toBe("network_error");
  });

  it("surfaces a typed error when the access token cannot be obtained", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse(200, { data: [] }));
    const failure = await extrasWith(fetchImpl, async () => {
      throw new Error("SECRET-TOKEN-EEEE unavailable");
    })
      .getKicksLeaderboard()
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(KicksLeaderboardError);
    expect((failure as KicksLeaderboardError).code).toBe("token_unavailable");
    expect((failure as Error).message).not.toContain("SECRET-TOKEN-EEEE");
    expect(calls).toHaveLength(0);
  });

  it("surfaces a typed error when the body carries no data rows", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse(200, "not-a-payload"));
    const failure = await extrasWith(fetchImpl)
      .getKicksLeaderboard()
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(KicksLeaderboardError);
    expect((failure as KicksLeaderboardError).code).toBe("invalid_response");
  });
});

describe("KickConnectedExtras.getChannelRewards", () => {
  it("sends the Bearer token and maps the rewards catalog", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse(200, {
        data: [
          { id: 7, title: "Hydrate", cost: 500, is_paused: true, prompt: "Say it" },
          { id: "r2", name: "Lurk", points_cost: "250" },
          { title: "No id" },
          { id: "r3", title: "No cost" },
        ],
      }),
    );

    const rewards = await extrasWith(fetchImpl).getChannelRewards();

    expect(rewards).toEqual([
      { id: "7", title: "Hydrate", cost: 500, isPaused: true, prompt: "Say it" },
      { id: "r2", title: "Lurk", cost: 250, isPaused: false },
    ]);

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe(`${API_BASE}/channels/rewards`);
    expect(call.init?.method).toBe("GET");
    expect(call.init?.headers?.["Authorization"]).toBe(`Bearer ${TOKEN}`);
  });

  it("surfaces a typed error on 5xx without leaking the token", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse(503, {}));
    const failure = await extrasWith(fetchImpl)
      .getChannelRewards()
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ChannelRewardsError);
    expect(failure).toBeInstanceOf(ConnectedExtrasError);
    expect((failure as ChannelRewardsError).status).toBe(503);
    expect((failure as Error).message).not.toContain(TOKEN);
  });

  it("surfaces a typed error when the body carries no data rows", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse(200, { unexpected: true }));
    const failure = await extrasWith(fetchImpl)
      .getChannelRewards()
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ChannelRewardsError);
    expect((failure as ChannelRewardsError).code).toBe("invalid_response");
  });
});
