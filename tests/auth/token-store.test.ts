import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_TOKENS_FILENAME,
  TokenMissingError,
  TokenRevocationError,
  TokenStore,
  TokenStoreError,
} from "../../src/auth/token-store.js";
import {
  KICK_REVOKE_URL,
  KICK_TOKEN_URL,
  KickOAuthConfigError,
  type KickTokenSet,
} from "../../src/auth/kick-oauth.js";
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

const neverFetch: FetchLike = async (url) => {
  throw new Error(`fetch must not be called (${url})`);
};

function tokenSet(overrides: Partial<KickTokenSet> = {}): KickTokenSet {
  return {
    accessToken: "access-a",
    refreshToken: "refresh-a",
    expiresAt: NOW + 3_600_000,
    tokenType: "Bearer",
    scopes: ["user:read", "channel:read"],
    ...overrides,
  };
}

describe("TokenStore", () => {
  let dir: string;
  let filePath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "swc-tokens-"));
    filePath = join(dir, DEFAULT_TOKENS_FILENAME);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("uses a tokens.json filename (gitignore contract with the parent)", () => {
    expect(DEFAULT_TOKENS_FILENAME).toBe("tokens.json");
  });

  it("round-trips tokens per account key across store instances", () => {
    const store = new TokenStore({
      filePath,
      clientId: "client-id-1",
      fetchImpl: neverFetch,
    });
    store.save("kick:42", tokenSet());
    store.save("kick:7", tokenSet({ accessToken: "access-b", scopes: [] }));

    const reloaded = new TokenStore({
      filePath,
      clientId: "client-id-1",
      fetchImpl: neverFetch,
    });
    expect(reloaded.load("kick:42")).toEqual(tokenSet());
    expect(reloaded.load("kick:7")).toEqual(
      tokenSet({ accessToken: "access-b", scopes: [] }),
    );
    expect(reloaded.load("kick:missing")).toBeUndefined();
  });

  it("returns a still-valid access token without hitting the network", async () => {
    const store = new TokenStore({
      filePath,
      clientId: "client-id-1",
      fetchImpl: neverFetch,
      now: () => NOW,
    });
    store.save("kick:1", tokenSet());
    await expect(store.getValidAccessToken("kick:1")).resolves.toBe("access-a");
  });

  it("refreshes an expired token with the injected clock and refresh grant", async () => {
    let now = NOW;
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse(200, {
        access_token: "new-access",
        refresh_token: "new-refresh",
        expires_in: 3600,
        token_type: "Bearer",
      }),
    );
    const store = new TokenStore({
      filePath,
      clientId: "client-id-1",
      clientSecret: "client-secret-1",
      fetchImpl,
      now: () => now,
    });
    store.save("kick:1", tokenSet({ expiresAt: NOW + 1000 }));

    now = NOW + 5000;
    await expect(store.getValidAccessToken("kick:1")).resolves.toBe("new-access");

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe(KICK_TOKEN_URL);
    expect(call.init?.method).toBe("POST");
    const form = new URLSearchParams(call.init?.body ?? "");
    expect(form.get("grant_type")).toBe("refresh_token");
    expect(form.get("refresh_token")).toBe("refresh-a");
    expect(form.get("client_id")).toBe("client-id-1");
    expect(form.get("client_secret")).toBe("client-secret-1");

    expect(store.load("kick:1")).toEqual({
      accessToken: "new-access",
      refreshToken: "new-refresh",
      expiresAt: NOW + 5000 + 3600 * 1000,
      tokenType: "Bearer",
      scopes: [],
    });
  });

  it("keeps the previous refresh token when the refresh response omits one", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse(200, { access_token: "new-access", expires_in: 3600 }),
    );
    const store = new TokenStore({
      filePath,
      clientId: "client-id-1",
      clientSecret: "client-secret-1",
      fetchImpl,
      now: () => NOW,
    });
    store.save("kick:1", tokenSet({ expiresAt: NOW }));

    await expect(store.getValidAccessToken("kick:1")).resolves.toBe("new-access");
    expect(store.load("kick:1")?.refreshToken).toBe("refresh-a");
  });

  it("deduplicates concurrent refreshes for the same account", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse(200, { access_token: "new-access", expires_in: 3600 }),
    );
    const store = new TokenStore({
      filePath,
      clientId: "client-id-1",
      clientSecret: "client-secret-1",
      fetchImpl,
      now: () => NOW,
    });
    store.save("kick:1", tokenSet({ expiresAt: NOW }));

    const [first, second] = await Promise.all([
      store.getValidAccessToken("kick:1"),
      store.getValidAccessToken("kick:1"),
    ]);
    expect(first).toBe("new-access");
    expect(second).toBe("new-access");
    expect(calls).toHaveLength(1);
  });

  it("treats tokens without expiry as non-expiring (no invented lifetime)", async () => {
    const store = new TokenStore({
      filePath,
      clientId: "client-id-1",
      fetchImpl: neverFetch,
      now: () => NOW,
    });
    store.save("kick:1", tokenSet({ expiresAt: undefined }));
    await expect(store.getValidAccessToken("kick:1")).resolves.toBe("access-a");
  });

  it("raises a typed error for a missing account or an expired token without refresh token", async () => {
    const store = new TokenStore({
      filePath,
      clientId: "client-id-1",
      fetchImpl: neverFetch,
      now: () => NOW,
    });
    await expect(store.getValidAccessToken("kick:none")).rejects.toBeInstanceOf(
      TokenMissingError,
    );

    store.save("kick:1", tokenSet({ expiresAt: NOW, refreshToken: undefined }));
    await expect(store.getValidAccessToken("kick:1")).rejects.toBeInstanceOf(
      TokenMissingError,
    );
  });

  it("raises a typed config error on refresh when no client secret is configured, keeping stored tokens", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse(200, {}));
    const store = new TokenStore({
      filePath,
      clientId: "client-id-1",
      fetchImpl,
      now: () => NOW,
    });
    store.save("kick:1", tokenSet({ expiresAt: NOW }));

    const failure = await store
      .getValidAccessToken("kick:1")
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(KickOAuthConfigError);
    expect(calls).toHaveLength(0);
    expect(store.load("kick:1")).toEqual(tokenSet({ expiresAt: NOW }));
  });

  it("clear() removes one account or all of them", () => {
    const store = new TokenStore({
      filePath,
      clientId: "client-id-1",
      fetchImpl: neverFetch,
    });
    store.save("kick:1", tokenSet());
    store.save("kick:2", tokenSet({ accessToken: "access-b" }));

    store.clear("kick:1");
    expect(store.load("kick:1")).toBeUndefined();
    expect(store.load("kick:2")).toBeDefined();

    store.clear();
    expect(store.load("kick:2")).toBeUndefined();
  });

  it("revoke() clears local tokens without any network call when no revocation endpoint is configured", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse(200, {}));
    const store = new TokenStore({
      filePath,
      clientId: "client-id-1",
      fetchImpl,
    });
    store.save("kick:1", tokenSet());

    await store.revoke("kick:1");
    expect(store.load("kick:1")).toBeUndefined();
    expect(calls).toHaveLength(0);
  });

  it("revoke() posts the token with token_hint_type to the Kick revoke endpoint and clears locally", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse(200, {}));
    const store = new TokenStore({
      filePath,
      clientId: "client-id-1",
      clientSecret: "client-secret-1",
      fetchImpl,
      revokeUrl: KICK_REVOKE_URL,
    });
    store.save("kick:1", tokenSet());

    await store.revoke("kick:1");
    expect(store.load("kick:1")).toBeUndefined();
    expect(KICK_REVOKE_URL).toBe("https://id.kick.com/oauth/revoke");
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe(KICK_REVOKE_URL);
    expect(call.init?.method).toBe("POST");
    const form = new URLSearchParams(call.init?.body ?? "");
    expect(form.get("token")).toBe("refresh-a");
    expect(form.get("token_hint_type")).toBe("refresh_token");
    expect(form.get("client_id")).toBe("client-id-1");
    expect(form.get("client_secret")).toBe("client-secret-1");
  });

  it("revoke() hints access_token when only an access token is stored", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse(200, {}));
    const store = new TokenStore({
      filePath,
      clientId: "client-id-1",
      clientSecret: "client-secret-1",
      fetchImpl,
      revokeUrl: KICK_REVOKE_URL,
    });
    store.save("kick:1", tokenSet({ refreshToken: undefined }));

    await store.revoke("kick:1");
    expect(store.load("kick:1")).toBeUndefined();
    const form = new URLSearchParams(calls[0]!.init?.body ?? "");
    expect(form.get("token")).toBe("access-a");
    expect(form.get("token_hint_type")).toBe("access_token");
  });

  it("revoke() clears locally even when remote revocation fails, raising a typed error", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse(500, {}));
    const store = new TokenStore({
      filePath,
      clientId: "client-id-1",
      fetchImpl,
      revokeUrl: "https://id.kick.com/oauth/revoke",
    });
    store.save("kick:1", tokenSet());

    await expect(store.revoke("kick:1")).rejects.toBeInstanceOf(TokenRevocationError);
    expect(store.load("kick:1")).toBeUndefined();
  });

  it("raises a typed error on a corrupt token file without echoing its content", async () => {
    writeFileSync(filePath, "SECRET-ACCESS-AAAA is not JSON at all", "utf8");
    const store = new TokenStore({
      filePath,
      clientId: "client-id-1",
      fetchImpl: neverFetch,
    });

    const failure = await store
      .getValidAccessToken("kick:1")
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(TokenStoreError);
    expect((failure as Error).message).not.toContain("SECRET-ACCESS-AAAA");
  });

  it("never includes token material in error strings", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse(400, { error: "invalid_grant" }));
    const store = new TokenStore({
      filePath,
      clientId: "client-id-1",
      clientSecret: "SECRET-CLIENT-CCCC",
      fetchImpl,
      now: () => NOW,
    });
    store.save(
      "kick:1",
      tokenSet({
        accessToken: "SECRET-ACCESS-AAAA",
        refreshToken: "SECRET-REFRESH-BBBB",
        expiresAt: NOW,
      }),
    );

    const failure = await store
      .getValidAccessToken("kick:1")
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    const dump = `${(failure as Error).message}${String(failure)}${JSON.stringify(failure)}`;
    expect(dump).not.toContain("SECRET-ACCESS-AAAA");
    expect(dump).not.toContain("SECRET-REFRESH-BBBB");
    expect(dump).not.toContain("SECRET-CLIENT-CCCC");
  });

  it("auth and extras sources contain no logging calls (tokens must never be logged)", () => {
    const sources = [
      "../../src/auth/pkce.ts",
      "../../src/auth/kick-oauth.ts",
      "../../src/auth/token-store.ts",
      "../../src/kick/connected-extras.ts",
      "../../src/app/credentials.ts",
      "../../src/app/account-auth.ts",
    ];
    for (const relative of sources) {
      const source = readFileSync(new URL(relative, import.meta.url), "utf8");
      expect(source, relative).not.toMatch(/console\./);
    }
  });
});
