/**
 * Account-connect wiring (T13b): composes KickOAuth + TokenStore and mounts
 * the OAuth callback route on the app's SHARED server (the widget server owns
 * port 8710; the callback rides the same `node:http` server through
 * {@link mountExtraRoute}, so no second port and no proxy hop exist).
 *
 * Tokens are saved per account key ({@link KICK_ACCOUNT_KEY}) on flow
 * completion; `getAccessToken` is the poller's `tokenProvider` glue (returns
 * `undefined` while disconnected so the verified fallbacks stay in charge).
 */
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import {
  KICK_REDIRECT_URI,
  KICK_REVOKE_URL,
  KickOAuth,
  type KickAuthorizationFlow,
  type KickCallbackHandler,
} from "../auth/kick-oauth.js";
import { TokenStore } from "../auth/token-store.js";
import type { FetchLike } from "../kick/chatroom-id.js";
import type { KickAppCredentials } from "./credentials.js";

/** Token-store account key for the connected Kick account. */
export const KICK_ACCOUNT_KEY = "kick";

export interface KickAccountOptions {
  credentials: KickAppCredentials;
  /** Per-user token file path (TokenStore JSON, e.g. `<userData>/tokens.json`). */
  tokenFile: string;
}

export interface AccountAuthOptions extends KickAccountOptions {
  fetchImpl?: FetchLike;
  now?: () => number;
  onError?: (error: Error) => void;
}

export interface AccountAuth {
  /** The exact redirect URI this account flow uses. */
  readonly redirectUri: string;
  /** Whether stored tokens exist (the account is connected). */
  isConnected(): boolean;
  /** Poller-friendly access token; `undefined` when not connected. */
  getAccessToken(): Promise<string | undefined>;
  /** Access-token expiry (epoch ms) when the stored token carries one. */
  tokenExpiresAt(): number | undefined;
  /** Starts the connect flow; completed tokens are saved automatically. */
  beginFlow(): KickAuthorizationFlow;
  /** Mounts the OAuth callback route on the shared app server. */
  mountCallback(server: Server): void;
  /** Remote revoke (Kick's revocation endpoint) + unconditional local clear. */
  disconnect(): Promise<void>;
}

type RequestListener = (req: IncomingMessage, res: ServerResponse) => void;

/**
 * Injects one extra route into an existing `node:http` server without
 * touching its own handler: requests for `pathname` go to `handler`, every
 * other request reaches the original listeners unchanged.
 */
export function mountExtraRoute(
  server: Server,
  pathname: string,
  handler: KickCallbackHandler,
): void {
  const existing = server.listeners("request") as RequestListener[];
  server.removeAllListeners("request");
  server.on("request", (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (url.pathname === pathname) {
      handler(req, res);
      return;
    }
    for (const listener of existing) listener.call(server, req, res);
  });
}

export function createAccountAuth(options: AccountAuthOptions): AccountAuth {
  const { credentials, tokenFile, fetchImpl, now, onError } = options;
  const redirectUri = credentials.redirectUri ?? KICK_REDIRECT_URI;

  const oauth = new KickOAuth({
    clientId: credentials.clientId,
    clientSecret: credentials.clientSecret,
    redirectUri,
    ...(fetchImpl !== undefined ? { fetchImpl } : {}),
    ...(now !== undefined ? { now } : {}),
  });
  const tokenStore = new TokenStore({
    filePath: tokenFile,
    clientId: credentials.clientId,
    clientSecret: credentials.clientSecret,
    // Kick's revocation endpoint (verified): remote revoke on disconnect.
    revokeUrl: KICK_REVOKE_URL,
    ...(fetchImpl !== undefined ? { fetchImpl } : {}),
    ...(now !== undefined ? { now } : {}),
  });

  const report = (error: unknown): void => {
    onError?.(error instanceof Error ? error : new Error(String(error)));
  };

  return {
    redirectUri,
    isConnected: () => tokenStore.load(KICK_ACCOUNT_KEY) !== undefined,
    getAccessToken: async () => {
      try {
        return await tokenStore.getValidAccessToken(KICK_ACCOUNT_KEY);
      } catch {
        // Not connected (or refresh failed): the poller's verified fallbacks
        // stay in charge — a gap, never a crash.
        return undefined;
      }
    },
    tokenExpiresAt: () => tokenStore.load(KICK_ACCOUNT_KEY)?.expiresAt,
    beginFlow(): KickAuthorizationFlow {
      const flow = oauth.beginFlow();
      const tokens = flow.tokens.then((set) => {
        tokenStore.save(KICK_ACCOUNT_KEY, set);
        return set;
      });
      tokens.catch((error) => report(error));
      return { ...flow, tokens };
    },
    mountCallback(server) {
      mountExtraRoute(
        server,
        new URL(redirectUri, "http://localhost").pathname,
        oauth.createCallbackHandler(),
      );
    },
    async disconnect() {
      await tokenStore.revoke(KICK_ACCOUNT_KEY);
    },
  };
}
