import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  KICK_ACCOUNT_KEY,
  createAccountAuth,
  mountExtraRoute,
} from "../../src/app/account-auth.js";
import { createApp, type App } from "../../src/app/compose.js";
import {
  KICK_TOKEN_URL,
  type KickTokenSet,
} from "../../src/auth/kick-oauth.js";
import { TokenStore } from "../../src/auth/token-store.js";
import type { FetchLike, HttpResponseLike, RequestInitLike } from "../../src/kick/chatroom-id.js";
import type { TransportFactory } from "../../src/kick/connector.js";
import {
  createWidgetServer,
  type WidgetServerBus,
} from "../../src/server/widget-server.js";
import {
  privateLivestreamsResponse,
  publicChannelsResponse,
  publicUsersLivestreamsResponse,
  v2ChannelResponse,
} from "../kick/fixtures.js";
import { request } from "../server/http-harness.js";

const V2_URL = "https://kick.com/api/v2/channels/lunaneko";
const CHANNELS_URL = "https://api.kick.com/public/v1/channels?slug=lunaneko";
const USERS_LIVESTREAMS_URL =
  "https://api.kick.com/public/v1/users/livestreams?user_id=555";
const PRIVATE_LIVESTREAMS_URL = "https://api.kick.com/private/v1/livestreams";

const CREDENTIALS = { clientId: "client-id-1", clientSecret: "client-secret-1" };

function jsonResponse(status: number, body: unknown): HttpResponseLike {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function routedFetch(routes: Record<string, () => HttpResponseLike>): {
  fetchImpl: FetchLike;
  calls: { url: string; init?: RequestInitLike }[];
} {
  const calls: { url: string; init?: RequestInitLike }[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    const route = routes[url];
    if (!route) throw new Error(`unexpected request: ${url}`);
    return route();
  };
  return { fetchImpl, calls };
}

const neverFetch: FetchLike = async (url) => {
  throw new Error(`fetch must not be called (${url})`);
};

/** Fake Kick transport (no network) — the compose harness convention. */
const fakeTransportFactory: TransportFactory = () => ({
  connect() {},
  disconnect() {},
});

function fakePollTimers(): {
  timers: { setInterval(callback: () => void, ms: number): unknown; clearInterval(handle: unknown): void };
} {
  return {
    timers: {
      setInterval() {
        return {};
      },
      clearInterval() {},
    },
  };
}

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  // LIFO: stop apps/servers (pushed later) before removing their temp dirs.
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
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

function tempDir(prefix: string): { dir: string; tokenFile: string } {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, tokenFile: join(dir, "tokens.json") };
}

describe("mountExtraRoute", () => {
  it("serves its path through the injected handler and delegates everything else", async () => {
    const server = createServer((_req, res) => {
      res.writeHead(418, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("base-handler");
    });
    track(server);
    mountExtraRoute(server, "/oauth/callback", (_req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("callback-handler");
    });
    const port = await new Promise<number>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        resolve(address !== null && typeof address === "object" ? address.port : 0);
      });
    });

    const callback = await request(port, "/oauth/callback?code=x&state=y");
    expect(callback.status).toBe(200);
    expect(callback.body).toBe("callback-handler");

    const delegated = await request(port, "/anything-else");
    expect(delegated.status).toBe(418);
    expect(delegated.body).toBe("base-handler");
  });
});

describe("OAuth callback on the shared widget-server port", () => {
  it("completes the flow on the mounted route while every widget route keeps working", async () => {
    const { tokenFile } = tempDir("swc-oauth-mount-");
    const bus: WidgetServerBus = { addClient: () => {}, publish: () => {} };
    const server = createWidgetServer({
      port: 0,
      bus,
      widgetStore: { get: () => undefined },
      bridgeInjector: (html) => html,
      bridgeSource: "/*bridge-source*/",
    });
    track(server.server);

    const { fetchImpl, calls } = routedFetch({
      [KICK_TOKEN_URL]: () =>
        jsonResponse(200, {
          access_token: "access-1",
          refresh_token: "refresh-1",
          expires_in: 3600,
          token_type: "Bearer",
        }),
    });
    const auth = createAccountAuth({ credentials: CREDENTIALS, tokenFile, fetchImpl });
    auth.mountCallback(server.server);
    const port = await server.listen();

    const flow = auth.beginFlow();
    const callback = await request(
      port,
      `/oauth/callback?code=auth-code-1&state=${encodeURIComponent(flow.state)}`,
    );
    expect(callback.status).toBe(200);
    const tokens: KickTokenSet = await flow.tokens;
    expect(tokens.accessToken).toBe("access-1");

    // Saved under the account key (wizard "connect account" contract).
    const stored = new TokenStore({
      filePath: tokenFile,
      clientId: CREDENTIALS.clientId,
      clientSecret: CREDENTIALS.clientSecret,
    }).load(KICK_ACCOUNT_KEY);
    expect(stored).toMatchObject({ accessToken: "access-1", refreshToken: "refresh-1" });
    expect(auth.isConnected()).toBe(true);

    // Delegation preserved: the widget server's own routes still answer.
    const bridge = await request(port, "/bridge.js");
    expect(bridge.status).toBe(200);
    expect(bridge.body).toBe("/*bridge-source*/");
    const missing = await request(port, "/w/missing");
    expect(missing.status).toBe(404);

    expect(calls.map((call) => call.url)).toEqual([KICK_TOKEN_URL]);
  });

  it("rejects a state mismatch on the mounted route without exchanging", async () => {
    const { tokenFile } = tempDir("swc-oauth-state-");
    const bus: WidgetServerBus = { addClient: () => {}, publish: () => {} };
    const server = createWidgetServer({
      port: 0,
      bus,
      widgetStore: { get: () => undefined },
      bridgeInjector: (html) => html,
      bridgeSource: "/*bridge-source*/",
    });
    track(server.server);
    const { fetchImpl, calls } = routedFetch({});
    const auth = createAccountAuth({ credentials: CREDENTIALS, tokenFile, fetchImpl });
    auth.mountCallback(server.server);
    const port = await server.listen();

    const flow = auth.beginFlow();
    const callback = await request(port, "/oauth/callback?code=auth-code-1&state=attacker");
    expect(callback.status).toBe(400);
    await expect(flow.tokens).rejects.toThrow(/state mismatch/i);
    expect(calls).toHaveLength(0);
  });
});

describe("wizard Connect-account wiring (compose)", () => {
  it("end-to-end: beginFlow returns the authorize URL and the mounted callback saves tokens", async () => {
    const { dir, tokenFile } = tempDir("swc-wizard-");
    const { fetchImpl, calls } = routedFetch({
      [KICK_TOKEN_URL]: () =>
        jsonResponse(200, {
          access_token: "access-1",
          refresh_token: "refresh-1",
          expires_in: 3600,
          token_type: "Bearer",
        }),
    });
    const app: App = createApp({
      dbPath: join(dir, "swc.db"),
      kick: { slug: "" },
      account: { credentials: CREDENTIALS, tokenFile },
      fetchImpl,
      port: 0,
    });
    cleanups.push(async () => {
      await app.stop().catch(() => {});
    });

    expect(app.accountState().enabled).toBe(true);
    expect(app.accountState().label).toBe("Conectar cuenta");

    const port = await app.start();
    const flow = app.beginAccountFlow();
    const authorize = new URL(flow.authorizeUrl);
    expect(authorize.searchParams.get("redirect_uri")).toBe(
      "http://localhost:8710/oauth/callback",
    );

    const callback = await request(
      port,
      `/oauth/callback?code=auth-code-1&state=${encodeURIComponent(flow.state)}`,
    );
    expect(callback.status).toBe(200);
    await flow.tokens;

    const stored = new TokenStore({
      filePath: tokenFile,
      clientId: CREDENTIALS.clientId,
      clientSecret: CREDENTIALS.clientSecret,
    }).load(KICK_ACCOUNT_KEY);
    expect(stored).toMatchObject({ accessToken: "access-1", refreshToken: "refresh-1" });
    expect(app.accountState()).toMatchObject({ enabled: false, label: "Cuenta conectada" });

    // The shared port keeps serving widgets.
    const bridge = await request(port, "/bridge.js");
    expect(bridge.status).toBe(200);

    expect(calls.map((call) => call.url)).toEqual([KICK_TOKEN_URL]);
  });

  it("keeps the action disabled without credentials and refuses to begin a flow", async () => {
    const { dir } = tempDir("swc-no-creds-");
    const app: App = createApp({
      dbPath: join(dir, "swc.db"),
      kick: { slug: "" },
      fetchImpl: neverFetch,
      port: 0,
    });
    cleanups.push(async () => {
      await app.stop().catch(() => {});
    });

    const state = app.accountState();
    expect(state.enabled).toBe(false);
    expect(state.label).toBe("Conectar cuenta");
    expect(state.hint).toBe("Llega con las credenciales de tu app de Kick.");
    // S14/L14: no "public data works without logging in" contradiction.
    expect(state.hint).not.toMatch(/sin iniciar sesión|sin login/i);
    expect(() => app.beginAccountFlow()).toThrow(/credential/i);
  });
});

describe("poller wiring (dual-world priority)", () => {
  function pollerHarness(options: {
    withAccount: boolean;
    connected: boolean;
  }): { app: App; calls: { url: string; init?: RequestInitLike }[]; dir: string } {
    const { dir, tokenFile } = tempDir("swc-poller-wiring-");
    if (options.connected) {
      new TokenStore({
        filePath: tokenFile,
        clientId: CREDENTIALS.clientId,
        clientSecret: CREDENTIALS.clientSecret,
      }).save(KICK_ACCOUNT_KEY, { accessToken: "user-token-XYZ", tokenType: "Bearer", scopes: [] });
    }
    const { fetchImpl, calls } = routedFetch({
      [V2_URL]: () => jsonResponse(200, v2ChannelResponse),
      [CHANNELS_URL]: () => jsonResponse(200, publicChannelsResponse),
      [USERS_LIVESTREAMS_URL]: () => jsonResponse(200, publicUsersLivestreamsResponse),
      [PRIVATE_LIVESTREAMS_URL]: () => jsonResponse(200, privateLivestreamsResponse),
    });
    const app = createApp({
      dbPath: join(dir, "swc.db"),
      kick: { slug: "lunaneko" },
      ...(options.withAccount
        ? { account: { credentials: CREDENTIALS, tokenFile } }
        : {}),
      fetchImpl,
      transportFactory: fakeTransportFactory,
      pollTimers: fakePollTimers().timers,
      port: 0,
    });
    cleanups.push(async () => {
      await app.stop().catch(() => {});
    });
    return { app, calls, dir };
  }

  it("with a connected account, hits the official endpoints with its Bearer token", async () => {
    const { app, calls } = pollerHarness({ withAccount: true, connected: true });
    await app.start();

    expect([...new Set(calls.map((call) => call.url))]).toEqual([
      V2_URL,
      CHANNELS_URL,
      USERS_LIVESTREAMS_URL,
    ]);
    const channelsCall = calls.find((call) => call.url === CHANNELS_URL);
    expect(channelsCall?.init?.headers?.["Authorization"]).toBe("Bearer user-token-XYZ");
  });

  it("without a connected account, stays on the verified fallback endpoints", async () => {
    const { app, calls } = pollerHarness({ withAccount: true, connected: false });
    await app.start();

    expect([...new Set(calls.map((call) => call.url))]).toEqual([
      V2_URL,
      PRIVATE_LIVESTREAMS_URL,
    ]);
    expect(calls.some((call) => call.url === CHANNELS_URL)).toBe(false);
    expect(
      calls.every((call) => call.init?.headers?.["Authorization"] === undefined),
    ).toBe(true);
  });
});
