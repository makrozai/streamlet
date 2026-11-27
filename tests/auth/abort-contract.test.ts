/**
 * Cancel-contract regression tests (independent refuter finding
 * R4-abort-after-callback, corroborated): cancel() must abandon the flow at
 * ANY phase — including while the token exchange is in flight — aborting the
 * exchange and rejecting `tokens` with KickOAuthAbortedError. A no-op only
 * after the outcome settled.
 */
import { describe, expect, it } from "vitest";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  KickOAuth,
  KickOAuthAbortedError,
} from "../../src/auth/kick-oauth.js";

const TOKENS_OK = {
  access_token: "at-1",
  token_type: "Bearer",
  refresh_token: "rt-1",
  expires_in: 3600,
};

function makeReq(path: string): IncomingMessage {
  return { url: path } as IncomingMessage;
}

function makeRes(): ServerResponse {
  return {
    writeHead: () => undefined,
    end: () => undefined,
    headersSent: false,
  } as unknown as ServerResponse;
}

type HangingFetch = (
  url: string,
  init?: { signal?: AbortSignal },
) => Promise<unknown>;

function hangingFetch(): { fetchImpl: HangingFetch; signal: () => AbortSignal | undefined } {
  const state: { signal: AbortSignal | undefined } = { signal: undefined };
  const fetchImpl: HangingFetch = (_url, init) =>
    new Promise<never>((_resolve, reject) => {
      state.signal = init?.signal;
      init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    });
  return { fetchImpl, signal: () => state.signal };
}

function pendingOutcome(promise: Promise<unknown>): Promise<unknown> {
  return Promise.race([
    promise.then(
      () => "resolved",
      (error: unknown) => error,
    ),
    new Promise<"pending">((resolve) => setTimeout(() => resolve("pending"), 100)),
  ]);
}

describe("cancel() contract", () => {
  it("cancels an in-flight exchange: aborts the fetch and rejects with KickOAuthAbortedError", async () => {
    const hang = hangingFetch();
    const oauth = new KickOAuth({
      clientId: "client",
      clientSecret: "secret",
      fetchImpl: hang.fetchImpl as unknown as typeof fetch,
    });
    const flow = oauth.beginFlow();
    oauth.createCallbackHandler()(
      makeReq(`/oauth/callback?code=C&state=${flow.state}`),
      makeRes(),
    );

    flow.cancel();

    expect(await pendingOutcome(flow.tokens)).toBeInstanceOf(KickOAuthAbortedError);
    expect(hang.signal()?.aborted).toBe(true);
  });

  it("a late exchange resolution after cancel cannot flip the outcome", async () => {
    let resolveFetch!: (value: unknown) => void;
    const lateFetch = () =>
      new Promise((resolve) => {
        resolveFetch = resolve;
      });
    const oauth = new KickOAuth({
      clientId: "client",
      clientSecret: "secret",
      fetchImpl: lateFetch as unknown as typeof fetch,
    });
    const flow = oauth.beginFlow();
    oauth.createCallbackHandler()(
      makeReq(`/oauth/callback?code=C&state=${flow.state}`),
      makeRes(),
    );

    flow.cancel();
    resolveFetch({ ok: true, status: 200, json: async () => TOKENS_OK });

    expect(await pendingOutcome(flow.tokens)).toBeInstanceOf(KickOAuthAbortedError);
  });

  it("beginFlow() supersedes a mid-exchange flow with KickOAuthAbortedError", async () => {
    const hang = hangingFetch();
    const oauth = new KickOAuth({
      clientId: "client",
      clientSecret: "secret",
      fetchImpl: hang.fetchImpl as unknown as typeof fetch,
    });
    const first = oauth.beginFlow();
    oauth.createCallbackHandler()(
      makeReq(`/oauth/callback?code=C&state=${first.state}`),
      makeRes(),
    );

    const second = oauth.beginFlow();

    expect(await pendingOutcome(first.tokens)).toBeInstanceOf(KickOAuthAbortedError);
    expect(hang.signal()?.aborted).toBe(true);
    expect(second.state).not.toBe(first.state);
  });

  it("cancel() after the outcome settled is a no-op", async () => {
    const okFetch = (async () => ({
      ok: true,
      status: 200,
      json: async () => TOKENS_OK,
    })) as unknown as typeof fetch;
    const oauth = new KickOAuth({
      clientId: "client",
      clientSecret: "secret",
      fetchImpl: okFetch,
    });
    const flow = oauth.beginFlow();
    oauth.createCallbackHandler()(
      makeReq(`/oauth/callback?code=C&state=${flow.state}`),
      makeRes(),
    );

    const tokens = await flow.tokens;
    expect(tokens.accessToken).toBe("at-1");
    expect(() => flow.cancel()).not.toThrow();
    await expect(flow.tokens).resolves.toHaveProperty("accessToken", "at-1");
  });
});
