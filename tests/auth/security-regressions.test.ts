/**
 * Security regression probes for T13 (Kick OAuth 2.1 PKCE, TokenStore,
 * connected-extras). Covers S2 (flow/state/PKCE/sanitization), S8 (loopback
 * binding, zero external tools) and S11 (per-user local token handling).
 *
 * Adaptations to the CURRENT (T13b) API, per the correction batch:
 * - The T13b rework mounts `KickOAuth.createCallbackHandler()` on the app's
 *   shared server and `beginFlow()` replaced `startAuthorization()`; the
 *   `startAuthorization` helper below drives the same flow on a real
 *   127.0.0.1 loopback socket so the probe bodies stay as written
 *   (session.redirectUri / state / tokens / abort()).
 * - Kick's token endpoint REQUIRES client_secret (T13b pin, docs.kick.com);
 *   the verifier-era constructions omitted it, so it is injected where a
 *   grant runs. Never product credentials — probe literals only.
 * - P2 is INVERTED per advisory A1 (state is now verified before the error
 *   branch).
 * - The "second hit" probe: the shared app server answers 400 instead of
 *   dropping the connection (the verifier-era listener closed after one
 *   code; the shared server must stay up for widgets). Intent kept: at most
 *   one exchange ever happens.
 * - The form-smuggling probe injects a secret (both grants require one since
 *   T13b) and asserts the injected secret is the ONLY client_secret on the
 *   wire — the smuggled `LEAK` value never lands in any field.
 */
import { describe, expect, it, afterEach } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { tmpdir } from "node:os";
import os from "node:os";
import net from "node:net";
import {
  KickOAuth,
  exchangeCode,
  KickOAuthDeniedError,
  KickOAuthStateMismatchError,
  KickOAuthTokenError,
  type KickAuthorizationFlow,
  type KickCallbackHandler,
} from "../../src/auth/kick-oauth.js";
import {
  TokenStore,
  TokenMissingError,
  TokenStoreError,
} from "../../src/auth/token-store.js";
import {
  KickConnectedExtras,
  KicksLeaderboardError,
  ChannelRewardsError,
} from "../../src/kick/connected-extras.js";
import type { FetchLike } from "../../src/kick/chatroom-id.js";

const LT = String.fromCharCode(60);
const GT = String.fromCharCode(62);
const ROOT = tmpdir();
const PROBE = join(ROOT, "security-regressions");
mkdirSync(PROBE, { recursive: true });

function tokenFile(tag: string): string {
  return join(PROBE, "tokens-" + tag + "-" + randomBytes(4).toString("hex") + ".json");
}

function sha256File(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function cbUrl(session: { redirectUri: string }, params: Record<string, string>): string {
  const u = new URL(session.redirectUri);
  for (const key of Object.keys(params)) {
    u.searchParams.set(key, params[key] ?? "");
  }
  return u.toString();
}

interface SpyCall {
  url: string;
  init: { method?: string; headers?: Record<string, string>; body?: string };
}

function fetchSpy(handler: (url: string, call: SpyCall) => { status: number; body: unknown; jsonThrows?: boolean }) {
  const calls: SpyCall[] = [];
  function impl(url: string, init?: SpyCall["init"]) {
    const call: SpyCall = { url: String(url), init: init === undefined ? {} : init };
    calls.push(call);
    const r = handler(String(url), call);
    return Promise.resolve({
      ok: String(r.status).charAt(0) === "2",
      status: r.status,
      json: function () {
        if (r.jsonThrows) return Promise.reject(new Error("not json"));
        return Promise.resolve(r.body);
      },
    });
  }
  return { calls: calls, impl: impl };
}

const TOKEN_OK = {
  status: 200,
  body: {
    access_token: "at-123",
    refresh_token: "rt-456",
    token_type: "Bearer",
    expires_in: 3600,
    scope: "user:read channel:read",
  },
};

const KICK_TOKENS = {
  accessToken: "at-1",
  tokenType: "Bearer",
  scopes: ["user:read"],
  refreshToken: "rt-1",
  expiresAt: 2000000,
};

const openServers: Server[] = [];
afterEach(async () => {
  for (const server of openServers.splice(0)) {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  }
});

/** Probe adapter driving the mounted callback handler on a loopback socket. */
async function startAuthorization(options: {
  fetchImpl: FetchLike;
  clientId?: string;
  clientSecret?: string;
}): Promise<KickAuthorizationFlow & { abort(): void }> {
  let handler: KickCallbackHandler = (_req, res) => {
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("no handler mounted");
  };
  const server = createServer((req, res) => handler(req, res));
  openServers.push(server);
  const port = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve(address !== null && typeof address === "object" ? address.port : 0);
    });
  });
  const oauth = new KickOAuth({
    clientId: options.clientId ?? "probe-client",
    clientSecret: options.clientSecret ?? "probe-secret",
    fetchImpl: options.fetchImpl,
    redirectUri: `http://127.0.0.1:${port}/callback`,
  });
  handler = oauth.createCallbackHandler();
  const flow = oauth.beginFlow();
  return { ...flow, abort: () => flow.cancel() };
}

describe("S2 state/CSRF ordering", () => {
  it("wrong state with valid code: typed mismatch and the token endpoint is never called", async () => {
    const spy = fetchSpy(() => TOKEN_OK);
    const session = await startAuthorization({ fetchImpl: spy.impl });
    const res = await fetch(cbUrl(session, { code: "C", state: "FORGED" }));
    expect(res.status).toBe(400);
    const err = await session.tokens.then(() => null, (e) => e);
    expect(err).toBeInstanceOf(KickOAuthStateMismatchError);
    expect(spy.calls.length).toBe(0);
  });

  // Advisory A1 FIXED: when the callback carries `state`, it is verified
  // BEFORE the error branch — a forged error param can no longer abort the
  // pending flow (RFC 6749 §4.1.2.1: discard error responses on mismatch).
  it("error path: state is verified before the error branch (forged error discarded)", async () => {
    const spy = fetchSpy(() => TOKEN_OK);
    const session = await startAuthorization({ fetchImpl: spy.impl });
    const res = await fetch(cbUrl(session, { error: "access_denied", state: "FORGED", error_description: "hello" }));
    expect(res.status).toBe(400);
    const err = await session.tokens.then(() => null, (e) => e);
    expect(err).toBeInstanceOf(KickOAuthStateMismatchError);
    expect(spy.calls.length).toBe(0);
  });

  it("hostile error code/description are sanitized (no markup, no oversize)", async () => {
    const spy = fetchSpy(() => TOKEN_OK);
    const session = await startAuthorization({ fetchImpl: spy.impl });
    const hostileDesc = LT + "img src=x onerror=alert(1)" + GT + "A".repeat(300);
    const hostileCode = LT + "script" + GT + "alert(1)" + LT + "/script" + GT;
    await fetch(cbUrl(session, { error: hostileCode, error_description: hostileDesc }));
    const err = (await session.tokens.then(() => null, (e) => e)) as InstanceType<typeof KickOAuthDeniedError>;
    expect(err).toBeInstanceOf(KickOAuthDeniedError);
    expect(err.code).toBe("authorization_error");
    expect(err.description).toBeUndefined();
    expect(err.message).not.toContain(LT);
    expect(JSON.stringify(err)).not.toContain(LT);
  });

  it("safe-but-plain description survives at the 120-char boundary", async () => {
    const mk = async (desc: string) => {
      const spy = fetchSpy(() => TOKEN_OK);
      const session = await startAuthorization({ fetchImpl: spy.impl });
      await fetch(cbUrl(session, { error: "access_denied", error_description: desc }));
      return (await session.tokens.then(() => null, (e) => e)) as InstanceType<typeof KickOAuthDeniedError>;
    };
    expect((await mk("a".repeat(120))).description).toBe("a".repeat(120));
    expect((await mk("a".repeat(121))).description).toBeUndefined();
  });

  it("listener serves exactly one /callback: a second hit exchanges nothing", async () => {
    const spy = fetchSpy(() => TOKEN_OK);
    const session = await startAuthorization({ fetchImpl: spy.impl });
    await fetch(cbUrl(session, { code: "C", state: session.state }));
    await session.tokens;
    expect(spy.calls.length).toBe(1);
    const second = await fetch(cbUrl(session, { code: "C2", state: session.state })).catch((e: unknown) => e);
    // Adapted: the shared app server answers 400 (it must stay up for
    // widgets) instead of dropping the connection; the exchange stays single.
    expect(second).not.toBeInstanceOf(Error);
    expect((second as { status?: number }).status).toBe(400);
    expect(spy.calls.length).toBe(1);
  });

  it("S8 loopback listener is not reachable on non-loopback interfaces", async () => {
    const spy = fetchSpy(() => TOKEN_OK);
    const session = await startAuthorization({ fetchImpl: spy.impl });
    expect(session.redirectUri.startsWith("http://127.0.0.1:")).toBe(true);
    const port = Number(new URL(session.redirectUri).port);
    const external: string[] = [];
    const ifaces = os.networkInterfaces();
    for (const name of Object.keys(ifaces)) {
      const list = ifaces[name];
      if (list === undefined) continue;
      for (const item of list) {
        if (item.family === "IPv4" && item.internal === false) {
          external.push(item.address);
        }
      }
    }
    if (external.length === 0) {
      session.abort();
      return;
    }
    const outcome = await new Promise<string>((resolve) => {
      const sock = net.connect({ host: external[0], port: port });
      function done(v: string) {
        try {
          sock.destroy();
        } catch (ignore) {
          void ignore;
        }
        resolve(v);
      }
      sock.setTimeout(500, () => done("timeout"));
      sock.on("connect", () => done("CONNECTED"));
      sock.on("error", (e: NodeJS.ErrnoException) => done("error:" + e.code));
    });
    session.abort();
    expect(outcome).not.toBe("CONNECTED");
  });
});

describe("S2 token exchange hardening", () => {
  it("code containing ampersands cannot smuggle extra form fields", async () => {
    const spy = fetchSpy(() => TOKEN_OK);
    await exchangeCode(
      // Adapted: T13b pins client_secret as REQUIRED on both grants, so it is
      // injected here — the smuggled `LEAK` value must never reach the wire.
      { clientId: "probe-client", clientSecret: "s3cret", fetchImpl: spy.impl },
      {
        code: "abc&client_secret=LEAK&grant_type=refresh_token",
        redirectUri: "http://127.0.0.1:1/callback",
        codeVerifier: "v".repeat(43),
      },
    );
    const params = new URLSearchParams(spy.calls[0]!.init.body ?? "");
    expect(params.get("code")).toBe("abc&client_secret=LEAK&grant_type=refresh_token");
    expect(params.getAll("client_secret")).toEqual(["s3cret"]);
    expect(params.get("grant_type")).toBe("authorization_code");
    expect(Array.from(params.keys())).toEqual(["grant_type", "code", "redirect_uri", "client_id", "code_verifier", "client_secret"]);
  });

  it("client secret is sent only when injected", async () => {
    const spy = fetchSpy(() => TOKEN_OK);
    await exchangeCode(
      { clientId: "probe-client", clientSecret: "s3cret", fetchImpl: spy.impl },
      { code: "c", redirectUri: "r", codeVerifier: "v".repeat(43) },
    );
    const params = new URLSearchParams(spy.calls[0]!.init.body ?? "");
    expect(params.get("client_secret")).toBe("s3cret");
  });

  it("provider/token-endpoint material never reaches error text or serialized state", async () => {
    const SENT = "SECRETSENTINEL-XYZ";
    const s1 = fetchSpy(() => ({ status: 400, body: { error: "invalid_grant", error_description: SENT } }));
    const e1 = await exchangeCode({ clientId: "c", clientSecret: "probe-secret", fetchImpl: s1.impl }, { code: "x", redirectUri: "r", codeVerifier: "v".repeat(43) }).catch((e: unknown) => e);
    expect(e1).toBeInstanceOf(KickOAuthTokenError);
    expect((e1 as Error).message).not.toContain(SENT);
    expect(JSON.stringify(e1)).not.toContain(SENT);
    expect((e1 as InstanceType<typeof KickOAuthTokenError>).code).toBe("invalid_grant");

    const s2 = fetchSpy(() => ({ status: 400, body: { error: LT + "script" + GT + SENT } }));
    const e2 = await exchangeCode({ clientId: "c", clientSecret: "probe-secret", fetchImpl: s2.impl }, { code: "x", redirectUri: "r", codeVerifier: "v".repeat(43) }).catch((e: unknown) => e);
    expect((e2 as InstanceType<typeof KickOAuthTokenError>).code).toBe("token_error");
    expect((e2 as Error).message).not.toContain(SENT);

    const s3 = fetchSpy(() => ({ status: 200, body: { foo: SENT } }));
    const e3 = await exchangeCode({ clientId: "c", clientSecret: "probe-secret", fetchImpl: s3.impl }, { code: "x", redirectUri: "r", codeVerifier: "v".repeat(43) }).catch((e: unknown) => e);
    expect(e3).toBeInstanceOf(KickOAuthTokenError);
    expect((e3 as InstanceType<typeof KickOAuthTokenError>).code).toBe("invalid_response");
    expect((e3 as Error).message).not.toContain(SENT);
    expect(JSON.stringify(e3)).not.toContain(SENT);
  });

  it("state mismatch: no exchange request is ever attempted", async () => {
    const spy = fetchSpy(() => ({ status: 500, body: { error: "server_error" } }));
    const session = await startAuthorization({ fetchImpl: spy.impl });
    await fetch(cbUrl(session, { code: "C", state: "WRONG" }));
    await expect(session.tokens).rejects.toBeInstanceOf(KickOAuthStateMismatchError);
    expect(spy.calls.length).toBe(0);
  });
});

describe("S11 token-file handling", () => {
  it("hostile/corrupt token file: errors never echo file content", async () => {
    const SENT = "SECRETSENTINEL-XYZ";
    const f1 = tokenFile("corrupt");
    writeFileSync(f1, "not-json " + SENT);
    const s1 = new TokenStore({ filePath: f1, clientId: "c" });
    let e1: unknown = null;
    try {
      s1.load("me");
    } catch (e: unknown) {
      e1 = e;
    }
    expect(e1).toBeInstanceOf(TokenStoreError);
    expect((e1 as Error).message).not.toContain(SENT);
    expect(JSON.stringify(e1)).not.toContain(SENT);

    const f2 = tokenFile("malformed-entry");
    writeFileSync(f2, JSON.stringify({ version: 1, accounts: { me: { accessToken: 42 }, you: { accessToken: SENT } } }));
    const s2 = new TokenStore({ filePath: f2, clientId: "c" });
    let e2: unknown = null;
    try {
      s2.load("you");
    } catch (e: unknown) {
      e2 = e;
    }
    expect(e2).toBeInstanceOf(TokenStoreError);
    expect((e2 as Error).message).not.toContain(SENT);
  });

  it("rejected loads and failed refreshes leave the token file byte-identical", async () => {
    const f = tokenFile("invariant");
    writeFileSync(f, JSON.stringify({ version: 1, accounts: { me: { accessToken: 42 } } }));
    const before = sha256File(f);
    const store = new TokenStore({ filePath: f, clientId: "c" });
    expect(() => store.load("me")).toThrow(TokenStoreError);
    expect(sha256File(f)).toBe(before);

    const f2 = tokenFile("refresh-fail");
    const now = () => 1000000;
    const s2 = new TokenStore({
      filePath: f2,
      clientId: "c",
      clientSecret: "probe-secret",
      now: now,
      fetchImpl: async () => ({ ok: false, status: 400, json: async () => ({ error: "invalid_grant" }) }),
    });
    s2.save("me", { accessToken: "at", tokenType: "Bearer", scopes: [], refreshToken: "rt", expiresAt: 500000 });
    const before2 = sha256File(f2);
    await expect(s2.getValidAccessToken("me")).rejects.toBeInstanceOf(KickOAuthTokenError);
    expect(sha256File(f2)).toBe(before2);

    const f3 = join(PROBE, "absent-" + randomBytes(4).toString("hex") + ".json");
    const s3 = new TokenStore({ filePath: f3, clientId: "c" });
    await expect(s3.getValidAccessToken("nobody")).rejects.toBeInstanceOf(TokenMissingError);
    expect(existsSync(f3)).toBe(false);
  });

  it("clear() succeeds over a corrupt file and leaves valid empty JSON", async () => {
    const f = tokenFile("clear-corrupt");
    writeFileSync(f, "%%%corrupt%%%");
    const store = new TokenStore({ filePath: f, clientId: "c" });
    store.clear();
    const raw = JSON.parse(readFileSync(f, "utf8"));
    expect(raw.accounts).toEqual({});
  });

  // Regression for blocker B1: an explicit account key must never be silently
  // dropped and must never poison prototypes. Accepts either safe fix shape
  // (persist + round-trip, or typed rejection); FAILS against the silent drop.
  it("account key __proto__ is never silently dropped and never pollutes prototypes", async () => {
    const f = tokenFile("proto");
    const store = new TokenStore({ filePath: f, clientId: "c" });
    store.save("me", KICK_TOKENS);
    let threw: unknown = null;
    try {
      store.save("__proto__", { ...KICK_TOKENS, accessToken: "at-proto" });
    } catch (e: unknown) {
      threw = e;
    }
    if (threw !== null) {
      expect(threw).toBeInstanceOf(TokenStoreError);
    } else {
      expect(store.load("__proto__")?.accessToken).toBe("at-proto");
    }
    const raw = JSON.parse(readFileSync(f, "utf8"));
    expect(Object.getPrototypeOf(raw.accounts)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>)["accessToken"]).toBeUndefined();
    expect(store.load("me")?.accessToken).toBe("at-1");
  });

  it("hand-edited file with a __proto__ account key cannot crash loads with TypeError", async () => {
    const f = tokenFile("proto-file");
    const accounts: Record<string, unknown> = {};
    Object.defineProperty(accounts, "__proto__", {
      value: { accessToken: "at-x", tokenType: "Bearer", scopes: [] },
      enumerable: true,
      configurable: true,
    });
    writeFileSync(f, JSON.stringify({ version: 1, accounts: accounts }));
    const store = new TokenStore({ filePath: f, clientId: "c" });
    expect(store.load("nobody")).toBeUndefined();
    let result: unknown = "no-throw";
    try {
      result = store.load("accessToken");
    } catch (e: unknown) {
      result = e;
    }
    if (result instanceof Error) {
      expect(result).toBeInstanceOf(TokenStoreError);
    } else {
      expect(result).toBeUndefined();
    }
  });

  it("expiry boundary: refresh at exactly now+skew, none at now+skew+1", async () => {
    const now = () => 1000000;
    const mk = (expiresAt: number) => {
      const spy = fetchSpy(() => TOKEN_OK);
      const store = new TokenStore({ filePath: tokenFile("boundary"), clientId: "c", clientSecret: "probe-secret", now: now, fetchImpl: spy.impl });
      store.save("me", { accessToken: "stale", tokenType: "Bearer", scopes: [], refreshToken: "rt", expiresAt: expiresAt });
      return { spy: spy, store: store };
    };
    const atBoundary = mk(1060000);
    expect(await atBoundary.store.getValidAccessToken("me")).toBe("at-123");
    expect(atBoundary.spy.calls.length).toBe(1);

    const justOutside = mk(1060001);
    expect(await justOutside.store.getValidAccessToken("me")).toBe("stale");
    expect(justOutside.spy.calls.length).toBe(0);
  });
});

describe("S2 connected-extras hostile input", () => {
  it("hostile token value yields typed error, no header-injection crash, no token echo", async () => {
    const SENT = "bad" + String.fromCharCode(13, 10) + "X: injected: SECRETSENTINEL";
    const extras = new KickConnectedExtras({
      getAccessToken: () => SENT,
      baseUrl: "http://127.0.0.1:9",
    });
    const err = (await extras.getKicksLeaderboard().then(() => null, (e: unknown) => e)) as InstanceType<typeof KicksLeaderboardError>;
    expect(err).toBeInstanceOf(KicksLeaderboardError);
    expect(err.message).not.toContain("SECRETSENTINEL");
    expect(err.code).toBe("network_error");
  });

  it("token supplier failure and provider error bodies are sanitized", async () => {
    const SENT = "SECRETSENTINEL-XYZ";
    const e1 = (await new KickConnectedExtras({
      getAccessToken: () => {
        throw new Error(SENT);
      },
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ data: [] }) }),
    })
      .getKicksLeaderboard()
      .then(() => null, (e: unknown) => e)) as { message: string; code?: string };
    expect(e1.message).not.toContain(SENT);
    expect(e1.code).toBe("token_unavailable");

    const e2 = (await new KickConnectedExtras({
      getAccessToken: () => "tok",
      fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ error: "unauthorized", note: SENT }) }),
    })
      .getChannelRewards()
      .then(() => null, (e: unknown) => e)) as InstanceType<typeof ChannelRewardsError>;
    expect(e2).toBeInstanceOf(ChannelRewardsError);
    expect(e2.message).not.toContain(SENT);
    expect(JSON.stringify(e2)).not.toContain(SENT);
    expect(e2.code).toBe("unauthorized");
  });

  it("hostile rows are skipped without throwing; ranks stay sequential", async () => {
    const hostile: unknown[] = [];
    const protoRow: Record<string, unknown> = {};
    Object.defineProperty(protoRow, "__proto__", {
      value: { x: 1 },
      enumerable: true,
      configurable: true,
    });
    hostile.push(protoRow);
    hostile.push({ name: "A", amount: "1e400" });
    hostile.push({ name: { x: 1 }, amount: 5 });
    hostile.push({ name: "B", amount: "3" });
    hostile.push({ name: "C", amount: -2 });
    hostile.push("junk");
    hostile.push(null);
    hostile.push({ name: "D", amount: 12.5 });
    hostile.push({ name: "E", amount: " 7 " });
    const extras = new KickConnectedExtras({
      getAccessToken: () => "tok",
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ data: hostile }) }),
    });
    const board = await extras.getKicksLeaderboard();
    expect(board.entries).toEqual([
      { rank: 1, name: "B", amount: 3 },
      { rank: 2, name: "C", amount: -2 },
      { rank: 3, name: "D", amount: 12.5 },
      { rank: 4, name: "E", amount: 7 },
    ]);

    const e = (await new KickConnectedExtras({
      getAccessToken: () => "tok",
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ data: { nope: true } }) }),
    })
      .getChannelRewards()
      .then(() => null, (e2: unknown) => e2)) as InstanceType<typeof ChannelRewardsError>;
    expect(e).toBeInstanceOf(ChannelRewardsError);
    expect(e.code).toBe("invalid_response");
  });
});
