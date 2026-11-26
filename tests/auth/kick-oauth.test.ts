import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import {
  KICK_AUTHORIZE_URL,
  KICK_REDIRECT_URI,
  KICK_SCOPES,
  KICK_TOKEN_URL,
  KickOAuth,
  KickOAuthAbortedError,
  KickOAuthCallbackError,
  KickOAuthConfigError,
  KickOAuthDeniedError,
  KickOAuthStateMismatchError,
  KickOAuthTokenError,
  exchangeCode,
  refreshGrant,
  type KickCallbackHandler,
  type KickTokenSet,
} from "../../src/auth/kick-oauth.js";
import { generateCodeChallenge } from "../../src/auth/pkce.js";
import type {
  FetchLike,
  HttpResponseLike,
  RequestInitLike,
} from "../../src/kick/chatroom-id.js";
import { request } from "../server/http-harness.js";

const NOW = 1_700_000_000_000;
const CALLBACK_PATH = "/oauth/callback";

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

/** Real loopback server (port 0) with a swappable callback handler. */
async function startServer(): Promise<{
  port: number;
  server: Server;
  setHandler(handler: KickCallbackHandler): void;
}> {
  let current: KickCallbackHandler = (_req, res) => {
    res.writeHead(500);
    res.end("no handler");
  };
  const server = createServer((req, res) => current(req, res));
  const port = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve(address !== null && typeof address === "object" ? address.port : 0);
    });
  });
  return { port, server, setHandler: (handler) => { current = handler; } };
}

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

function track(server: Server): void {
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  );
}

describe("KickOAuth", () => {
  it("requires injected client credentials and never defaults them", () => {
    expect(() => new KickOAuth({ clientId: "", clientSecret: "s" })).toThrow(/clientId/);
    expect(() => new KickOAuth({ clientId: "id", clientSecret: "" })).toThrow(/clientSecret|client_secret/);
  });

  it("carries the exact registered redirect URI in the authorize URL by default", () => {
    const { fetchImpl } = fakeFetch(() => {
      throw new Error("token endpoint must not be called");
    });
    const oauth = new KickOAuth({ clientId: "client-id-1", clientSecret: "client-secret-1", fetchImpl });
    const flow = oauth.beginFlow();

    expect(KICK_REDIRECT_URI).toBe("http://localhost:8710/oauth/callback");
    expect(flow.redirectUri).toBe(KICK_REDIRECT_URI);

    const url = new URL(flow.authorizeUrl);
    expect(`${url.origin}${url.pathname}`).toBe(KICK_AUTHORIZE_URL);
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:8710/oauth/callback");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe("client-id-1");
    expect(url.searchParams.get("scope")).toBe(
      "user:read channel:read events:subscribe kicks:read channel:rewards:read",
    );
    expect(url.searchParams.get("scope")).toBe(KICK_SCOPES.join(" "));
    expect(url.searchParams.get("state")).toBe(flow.state);
    expect(flow.state.length).toBeGreaterThanOrEqual(32);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toBe(generateCodeChallenge(flow.codeVerifier));
    expect(url.searchParams.get("nonce")).toBeTruthy();
    flow.cancel();
  });

  it("uses a configured redirect URI verbatim (localhost host, fixed port)", async () => {
    const { port, server, setHandler } = await startServer();
    track(server);
    const redirectUri = `http://localhost:${port}${CALLBACK_PATH}`;
    const { fetchImpl } = fakeFetch(() => {
      throw new Error("token endpoint must not be called");
    });
    const oauth = new KickOAuth({
      clientId: "client-id-1",
      clientSecret: "client-secret-1",
      fetchImpl,
      redirectUri,
    });
    setHandler(oauth.createCallbackHandler());
    const flow = oauth.beginFlow();

    expect(flow.redirectUri).toBe(redirectUri);
    expect(new URL(flow.authorizeUrl).searchParams.get("redirect_uri")).toBe(redirectUri);
    flow.cancel();
  });

  it("completes the flow on the mounted callback route and exchanges the code with PKCE form encoding", async () => {
    const { port, server, setHandler } = await startServer();
    track(server);
    const redirectUri = `http://localhost:${port}${CALLBACK_PATH}`;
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
    const oauth = new KickOAuth({
      clientId: "client-id-1",
      clientSecret: "client-secret-1",
      fetchImpl,
      redirectUri,
      now: () => NOW,
    });
    setHandler(oauth.createCallbackHandler());
    const flow = oauth.beginFlow();

    const callback = await request(
      port,
      `${CALLBACK_PATH}?code=auth-code-1&state=${encodeURIComponent(flow.state)}`,
    );
    expect(callback.status).toBe(200);

    const tokens: KickTokenSet = await flow.tokens;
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
    expect(form.get("redirect_uri")).toBe(redirectUri);
    expect(form.get("client_id")).toBe("client-id-1");
    expect(form.get("client_secret")).toBe("client-secret-1");
    expect(form.get("code_verifier")).toBe(flow.codeVerifier);
  });

  it("rejects a state mismatch before any exchange and keeps answering the server", async () => {
    const { port, server, setHandler } = await startServer();
    track(server);
    const { fetchImpl, calls } = fakeFetch(() => {
      throw new Error("token endpoint must not be called");
    });
    const oauth = new KickOAuth({
      clientId: "client-id-1",
      clientSecret: "client-secret-1",
      fetchImpl,
      redirectUri: `http://localhost:${port}${CALLBACK_PATH}`,
    });
    setHandler(oauth.createCallbackHandler());
    const flow = oauth.beginFlow();

    const callback = await request(port, `${CALLBACK_PATH}?code=auth-code-1&state=attacker`);
    expect(callback.status).toBe(400);
    await expect(flow.tokens).rejects.toBeInstanceOf(KickOAuthStateMismatchError);
    expect(calls).toHaveLength(0);
  });

  it("rejects with a typed error when the user denies authorization", async () => {
    const { port, server, setHandler } = await startServer();
    track(server);
    const { fetchImpl, calls } = fakeFetch(() => {
      throw new Error("token endpoint must not be called");
    });
    const oauth = new KickOAuth({
      clientId: "client-id-1",
      clientSecret: "client-secret-1",
      fetchImpl,
      redirectUri: `http://localhost:${port}${CALLBACK_PATH}`,
    });
    setHandler(oauth.createCallbackHandler());
    const flow = oauth.beginFlow();

    const callback = await request(
      port,
      `${CALLBACK_PATH}?error=access_denied&error_description=User+denied&state=${encodeURIComponent(flow.state)}`,
    );
    expect(callback.status).toBe(400);
    const failure = await flow.tokens.catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(KickOAuthDeniedError);
    expect((failure as KickOAuthDeniedError).code).toBe("access_denied");
    expect(calls).toHaveLength(0);
  });

  it("rejects with a typed error when the callback carries neither code nor error", async () => {
    const { port, server, setHandler } = await startServer();
    track(server);
    const { fetchImpl } = fakeFetch(() => {
      throw new Error("token endpoint must not be called");
    });
    const oauth = new KickOAuth({
      clientId: "client-id-1",
      clientSecret: "client-secret-1",
      fetchImpl,
      redirectUri: `http://localhost:${port}${CALLBACK_PATH}`,
    });
    setHandler(oauth.createCallbackHandler());
    const flow = oauth.beginFlow();

    const callback = await request(port, `${CALLBACK_PATH}?foo=bar`);
    expect(callback.status).toBe(400);
    await expect(flow.tokens).rejects.toBeInstanceOf(KickOAuthCallbackError);
  });

  it("rejects with a typed token error on endpoint failure, never leaking secrets", async () => {
    const { port, server, setHandler } = await startServer();
    track(server);
    const { fetchImpl } = fakeFetch(() => jsonResponse(400, { error: "invalid_grant" }));
    const oauth = new KickOAuth({
      clientId: "client-id-1",
      clientSecret: "SECRET-CLIENT-CCCC",
      fetchImpl,
      redirectUri: `http://localhost:${port}${CALLBACK_PATH}`,
    });
    setHandler(oauth.createCallbackHandler());
    const flow = oauth.beginFlow();

    await request(port, `${CALLBACK_PATH}?code=bad-code&state=${encodeURIComponent(flow.state)}`);
    const failure = await flow.tokens.catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(KickOAuthTokenError);
    const tokenError = failure as KickOAuthTokenError;
    expect(tokenError.status).toBe(400);
    expect(tokenError.code).toBe("invalid_grant");

    const dump = `${tokenError.message}${String(tokenError)}${JSON.stringify(tokenError)}`;
    expect(dump).not.toContain("SECRET-CLIENT-CCCC");
    expect(dump).not.toContain(flow.codeVerifier);
  });

  it("rejects with a typed config error when client_secret is absent, before any request", async () => {
    const { fetchImpl, calls } = fakeFetch(() => {
      throw new Error("token endpoint must not be called");
    });

    // Both grants enforce the secret (authorization_code and refresh_token).
    await expect(
      exchangeCode(
        { clientId: "client-id-1", fetchImpl },
        { code: "c", redirectUri: KICK_REDIRECT_URI, codeVerifier: "v" },
      ),
    ).rejects.toBeInstanceOf(KickOAuthConfigError);
    await expect(
      refreshGrant({ clientId: "client-id-1", fetchImpl }, "refresh-1"),
    ).rejects.toBeInstanceOf(KickOAuthConfigError);
    expect(calls).toHaveLength(0);
  });

  it("404s paths outside the redirect URI and leaves the pending flow intact", async () => {
    const { port, server, setHandler } = await startServer();
    track(server);
    const { fetchImpl } = fakeFetch(() => jsonResponse(200, { access_token: "a" }));
    const oauth = new KickOAuth({
      clientId: "client-id-1",
      clientSecret: "client-secret-1",
      fetchImpl,
      redirectUri: `http://localhost:${port}${CALLBACK_PATH}`,
    });
    setHandler(oauth.createCallbackHandler());
    const flow = oauth.beginFlow();

    const other = await request(port, `/other?code=x&state=${encodeURIComponent(flow.state)}`);
    expect(other.status).toBe(404);

    const done = await request(
      port,
      `${CALLBACK_PATH}?code=auth-code-1&state=${encodeURIComponent(flow.state)}`,
    );
    expect(done.status).toBe(200);
    await expect(flow.tokens).resolves.toMatchObject({ accessToken: "a" });
  });

  it("answers 400 when no authorization is pending", async () => {
    const { port, server, setHandler } = await startServer();
    track(server);
    const { fetchImpl } = fakeFetch(() => {
      throw new Error("token endpoint must not be called");
    });
    const oauth = new KickOAuth({
      clientId: "client-id-1",
      clientSecret: "client-secret-1",
      fetchImpl,
      redirectUri: `http://localhost:${port}${CALLBACK_PATH}`,
    });
    setHandler(oauth.createCallbackHandler());

    const callback = await request(port, `${CALLBACK_PATH}?code=x&state=y`);
    expect(callback.status).toBe(400);
  });

  it("cancel() aborts the pending flow with a typed error", async () => {
    const { fetchImpl } = fakeFetch(() => {
      throw new Error("token endpoint must not be called");
    });
    const oauth = new KickOAuth({ clientId: "client-id-1", clientSecret: "client-secret-1", fetchImpl });
    const flow = oauth.beginFlow();
    flow.cancel();
    await expect(flow.tokens).rejects.toBeInstanceOf(KickOAuthAbortedError);
  });

  it("a new flow supersedes the previous pending one", async () => {
    const { fetchImpl } = fakeFetch(() => {
      throw new Error("token endpoint must not be called");
    });
    const oauth = new KickOAuth({ clientId: "client-id-1", clientSecret: "client-secret-1", fetchImpl });
    const first = oauth.beginFlow();
    const second = oauth.beginFlow();
    await expect(first.tokens).rejects.toBeInstanceOf(KickOAuthAbortedError);
    expect(second.state).not.toBe(first.state);
    second.cancel();
  });
});
