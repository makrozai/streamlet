import { request as httpRequest } from "node:http";
import { describe, expect, it } from "vitest";
import {
  KICK_AUTHORIZE_URL,
  KICK_SCOPES,
  KICK_TOKEN_URL,
  KickOAuth,
  KickOAuthAbortedError,
  KickOAuthCallbackError,
  KickOAuthDeniedError,
  KickOAuthStateMismatchError,
  KickOAuthTokenError,
  type KickTokenSet,
} from "../../src/auth/kick-oauth.js";
import { generateCodeChallenge } from "../../src/auth/pkce.js";
import type {
  FetchLike,
  HttpResponseLike,
  RequestInitLike,
} from "../../src/kick/chatroom-id.js";

const NOW = 1_700_000_000_000;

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

/** Fetch mock that records requests and answers through a handler. */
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

/** Minimal loopback GET client (test scratch is loopback-only, never external). */
function httpGet(url: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        body += chunk;
      });
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

function callbackUrl(session: { redirectUri: string; state: string }, query: string): string {
  return `${session.redirectUri}?${query}&state=${encodeURIComponent(session.state)}`;
}

describe("KickOAuth", () => {
  it("requires injected client credentials and never defaults them", () => {
    expect(() => new KickOAuth({ clientId: "" })).toThrow(/clientId/);
  });

  it("builds the authorize URL with scopes, loopback redirect, PKCE challenge and state", async () => {
    const { fetchImpl } = fakeFetch(() => {
      throw new Error("token endpoint must not be called");
    });
    const client = new KickOAuth({ clientId: "client-id-1", fetchImpl });
    const session = await client.startAuthorization();
    try {
      const url = new URL(session.authorizeUrl);
      expect(`${url.origin}${url.pathname}`).toBe(KICK_AUTHORIZE_URL);
      expect(session.redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
      expect(url.searchParams.get("response_type")).toBe("code");
      expect(url.searchParams.get("client_id")).toBe("client-id-1");
      expect(url.searchParams.get("redirect_uri")).toBe(session.redirectUri);
      expect(url.searchParams.get("scope")).toBe(
        "user:read channel:read events:subscribe kicks:read channel:rewards:read",
      );
      expect(url.searchParams.get("scope")).toBe(KICK_SCOPES.join(" "));
      expect(url.searchParams.get("state")).toBe(session.state);
      expect(session.state.length).toBeGreaterThanOrEqual(32);
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
      expect(url.searchParams.get("code_challenge")).toBe(
        generateCodeChallenge(session.codeVerifier),
      );
      expect(url.searchParams.get("nonce")).toBeTruthy();
    } finally {
      session.abort();
    }
  });

  it("runs the loopback happy path and exchanges the code with PKCE form encoding", async () => {
    const { fetchImpl, calls } = fakeFetch((url) => {
      if (url === KICK_TOKEN_URL) {
        return jsonResponse(200, {
          access_token: "access-1",
          refresh_token: "refresh-1",
          expires_in: 3600,
          token_type: "Bearer",
          scope: "user:read channel:read",
        });
      }
      throw new Error(`unexpected request: ${url}`);
    });

    const client = new KickOAuth({
      clientId: "client-id-1",
      clientSecret: "client-secret-1",
      fetchImpl,
      now: () => NOW,
    });
    const session = await client.startAuthorization();

    const callback = await httpGet(
      callbackUrl(session, "code=auth-code-1"),
    );
    expect(callback.status).toBe(200);

    const tokens: KickTokenSet = await session.tokens;
    expect(tokens).toEqual({
      accessToken: "access-1",
      refreshToken: "refresh-1",
      expiresAt: NOW + 3600 * 1000,
      tokenType: "Bearer",
      scopes: ["user:read", "channel:read"],
    });

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe(KICK_TOKEN_URL);
    expect(call.init?.method).toBe("POST");
    expect(call.init?.headers).toEqual({
      "Content-Type": "application/x-www-form-urlencoded",
    });
    const form = new URLSearchParams(call.init?.body ?? "");
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("code")).toBe("auth-code-1");
    expect(form.get("redirect_uri")).toBe(session.redirectUri);
    expect(form.get("client_id")).toBe("client-id-1");
    expect(form.get("client_secret")).toBe("client-secret-1");
    expect(form.get("code_verifier")).toBe(session.codeVerifier);

    // The loopback server must close after exactly one code.
    await expect(
      httpGet(callbackUrl(session, "code=again")),
    ).rejects.toThrow();
  });

  it("rejects with a typed state-mismatch error and never exchanges the code", async () => {
    const { fetchImpl, calls } = fakeFetch(() => {
      throw new Error("token endpoint must not be called");
    });
    const client = new KickOAuth({ clientId: "client-id-1", fetchImpl });
    const session = await client.startAuthorization();

    const callback = await httpGet(
      `${session.redirectUri}?code=auth-code-1&state=attacker-state`,
    );
    expect(callback.status).toBe(400);
    await expect(session.tokens).rejects.toBeInstanceOf(KickOAuthStateMismatchError);
    expect(calls).toHaveLength(0);
  });

  it("rejects with a typed error when the user denies authorization", async () => {
    const { fetchImpl, calls } = fakeFetch(() => {
      throw new Error("token endpoint must not be called");
    });
    const client = new KickOAuth({ clientId: "client-id-1", fetchImpl });
    const session = await client.startAuthorization();

    const callback = await httpGet(
      callbackUrl(session, "error=access_denied&error_description=User+denied"),
    );
    expect(callback.status).toBe(400);
    const failure = await session.tokens.catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(KickOAuthDeniedError);
    expect((failure as KickOAuthDeniedError).code).toBe("access_denied");
    expect(calls).toHaveLength(0);
  });

  it("rejects with a typed error when the callback carries neither code nor error", async () => {
    const { fetchImpl } = fakeFetch(() => {
      throw new Error("token endpoint must not be called");
    });
    const client = new KickOAuth({ clientId: "client-id-1", fetchImpl });
    const session = await client.startAuthorization();

    const callback = await httpGet(callbackUrl(session, "foo=bar"));
    expect(callback.status).toBe(400);
    await expect(session.tokens).rejects.toBeInstanceOf(KickOAuthCallbackError);
  });

  it("rejects with a typed token error on endpoint failure, never leaking secrets", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse(400, { error: "invalid_grant" }));
    const client = new KickOAuth({
      clientId: "client-id-1",
      clientSecret: "SECRET-CLIENT-CCCC",
      fetchImpl,
    });
    const session = await client.startAuthorization();

    await httpGet(callbackUrl(session, "code=bad-code"));
    const failure = await session.tokens.catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(KickOAuthTokenError);
    const tokenError = failure as KickOAuthTokenError;
    expect(tokenError.status).toBe(400);
    expect(tokenError.code).toBe("invalid_grant");

    const dump = `${tokenError.message}${String(tokenError)}${JSON.stringify(tokenError)}`;
    expect(dump).not.toContain("SECRET-CLIENT-CCCC");
    expect(dump).not.toContain(session.codeVerifier);
  });

  it("rejects with a typed token error when the token response is malformed", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse(200, { nope: true }));
    const client = new KickOAuth({ clientId: "client-id-1", fetchImpl });
    const session = await client.startAuthorization();

    await httpGet(callbackUrl(session, "code=auth-code-1"));
    const failure = await session.tokens.catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(KickOAuthTokenError);
    expect((failure as KickOAuthTokenError).code).toBe("invalid_response");
  });

  it("abort() closes the loopback server and rejects the pending authorization", async () => {
    const { fetchImpl, calls } = fakeFetch(() => {
      throw new Error("token endpoint must not be called");
    });
    const client = new KickOAuth({ clientId: "client-id-1", fetchImpl });
    const session = await client.startAuthorization();

    session.abort();
    await expect(session.tokens).rejects.toBeInstanceOf(KickOAuthAbortedError);
    await expect(
      httpGet(`${session.redirectUri}?code=x&state=y`),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});
