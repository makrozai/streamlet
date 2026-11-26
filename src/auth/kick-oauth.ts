/**
 * Kick OAuth 2.1 authorization-code flow with PKCE and a loopback redirect.
 *
 * Client credentials are ALWAYS injected (`{clientId, clientSecret?}`) — the
 * product-owned Kick developer app does not exist yet (the owner registers it
 * later), so nothing here is hardcoded or defaulted.
 *
 * Security invariants:
 * - Token and secret values never appear in logs, error messages, or
 *   serialized error state; typed errors carry only codes and HTTP status.
 *   Provider-supplied `error`/`error_description` values are sanitized before
 *   they are kept on an error, so a hostile token endpoint cannot smuggle
 *   token material into error fields either.
 * - The loopback listener binds `127.0.0.1` only (RFC 8252) and closes after
 *   exactly one `/callback` hit.
 * - `state` is verified before the code is exchanged; PKCE S256 is mandatory.
 */
import { createServer, type Server } from "node:http";
import {
  defaultFetch,
  type FetchLike,
  type HttpResponseLike,
} from "../kick/chatroom-id.js";
import {
  generateCodeChallenge,
  generateCodeVerifier,
  generateNonce,
  generateState,
} from "./pkce.js";

export const KICK_AUTHORIZE_URL = "https://id.kick.com/oauth/authorize";
export const KICK_TOKEN_URL = "https://id.kick.com/oauth/token";
export const KICK_SCOPES: readonly string[] = [
  "user:read",
  "channel:read",
  "events:subscribe",
  "kicks:read",
  "channel:rewards:read",
];

export interface KickTokenSet {
  accessToken: string;
  refreshToken?: string;
  /** Epoch milliseconds; omitted when the token response carried no `expires_in`. */
  expiresAt?: number;
  tokenType: string;
  scopes: string[];
}

/** Base class for every typed OAuth failure. */
export class KickOAuthError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = new.target.name;
  }
}

export class KickOAuthStateMismatchError extends KickOAuthError {
  constructor() {
    super("kick OAuth state mismatch (possible CSRF); authorization aborted");
  }
}

export class KickOAuthDeniedError extends KickOAuthError {
  readonly code: string;
  readonly description?: string;

  constructor(code: string, description?: string) {
    super(`kick authorization denied (${code})`);
    this.code = code;
    if (description !== undefined) this.description = description;
  }
}

export class KickOAuthTokenError extends KickOAuthError {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, options?: { cause?: unknown }) {
    super(`kick token endpoint failed (HTTP ${status}, ${code})`, options);
    this.status = status;
    this.code = code;
  }
}

export class KickOAuthCallbackError extends KickOAuthError {}

export class KickOAuthAbortedError extends KickOAuthError {
  constructor() {
    super("kick authorization aborted before completion");
  }
}

export interface KickOAuthClientOptions {
  /** Injected product-app client id — never hardcoded or defaulted. */
  clientId: string;
  /** Injected client secret (confidential client); omit for public clients. */
  clientSecret?: string;
  fetchImpl?: FetchLike;
  tokenUrl?: string;
  /** Injectable clock in milliseconds. */
  now?: () => number;
}

export interface KickOAuthOptions extends KickOAuthClientOptions {
  authorizeUrl?: string;
  scopes?: readonly string[];
  /** Loopback port; 0 (default) picks an ephemeral port. */
  listenPort?: number;
}

export interface KickAuthorizationSession {
  /** Open this URL in the system browser. */
  authorizeUrl: string;
  /** `http://127.0.0.1:<port>/callback` — also the token exchange `redirect_uri`. */
  redirectUri: string;
  state: string;
  codeVerifier: string;
  /** Resolves after the single callback + code exchange; typed errors on failure. */
  tokens: Promise<KickTokenSet>;
  /** Closes the loopback listener and rejects `tokens` with KickOAuthAbortedError. */
  abort(): void;
}

/** Provider error codes are kept as data only when they are short and plain. */
const SAFE_CODE = /^[\w.-]{1,64}$/;

function safeCode(value: unknown, fallback: string): string {
  return typeof value === "string" && SAFE_CODE.test(value) ? value : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asSeconds(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

async function readJson(response: HttpResponseLike): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return {};
  }
}

function parseTokenSet(payload: unknown, now: () => number): KickTokenSet {
  const record = isRecord(payload) ? payload : {};
  const accessToken = record["access_token"];
  if (typeof accessToken !== "string" || accessToken === "") {
    throw new KickOAuthTokenError(200, "invalid_response");
  }
  const tokenSet: KickTokenSet = {
    accessToken,
    tokenType:
      typeof record["token_type"] === "string" && record["token_type"] !== ""
        ? record["token_type"]
        : "Bearer",
    scopes:
      typeof record["scope"] === "string"
        ? record["scope"].split(/\s+/).filter((scope) => scope !== "")
        : [],
  };
  const refreshToken = record["refresh_token"];
  if (typeof refreshToken === "string" && refreshToken !== "") {
    tokenSet.refreshToken = refreshToken;
  }
  // No `expires_in` means the lifetime is unknown: omit `expiresAt` rather
  // than invent one (consumers treat the token as non-expiring).
  const expiresIn = asSeconds(record["expires_in"]);
  if (expiresIn !== undefined) {
    tokenSet.expiresAt = now() + expiresIn * 1000;
  }
  return tokenSet;
}

/**
 * POSTs a grant to the token endpoint (form-encoded) and parses the token set.
 * Shared by the authorization-code exchange and the refresh grant so the token
 * endpoint protocol exists in exactly one place.
 */
async function requestToken(
  client: KickOAuthClientOptions,
  form: Record<string, string>,
): Promise<KickTokenSet> {
  if (!client.clientId) {
    throw new KickOAuthError("clientId is required (injected config; never defaulted)");
  }
  const fetchImpl = client.fetchImpl ?? defaultFetch;
  const body = new URLSearchParams(form).toString();

  let response: HttpResponseLike;
  try {
    response = await fetchImpl(client.tokenUrl ?? KICK_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
  } catch (error) {
    throw new KickOAuthTokenError(0, "network_error", { cause: error });
  }

  const payload = await readJson(response);
  const record = isRecord(payload) ? payload : {};
  if (!response.ok) {
    throw new KickOAuthTokenError(
      response.status,
      safeCode(record["error"], "token_error"),
    );
  }
  return parseTokenSet(payload, client.now ?? Date.now);
}

/** Exchanges an authorization code for tokens (PKCE, form-encoded). */
export async function exchangeCode(
  client: KickOAuthClientOptions,
  params: { code: string; redirectUri: string; codeVerifier: string },
): Promise<KickTokenSet> {
  const form: Record<string, string> = {
    grant_type: "authorization_code",
    code: params.code,
    redirect_uri: params.redirectUri,
    client_id: client.clientId,
    code_verifier: params.codeVerifier,
  };
  if (client.clientSecret) form["client_secret"] = client.clientSecret;
  return requestToken(client, form);
}

/** Exchanges a refresh token for a fresh token set (form-encoded). */
export async function refreshGrant(
  client: KickOAuthClientOptions,
  refreshToken: string,
): Promise<KickTokenSet> {
  const form: Record<string, string> = {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: client.clientId,
  };
  if (client.clientSecret) form["client_secret"] = client.clientSecret;
  return requestToken(client, form);
}

const SUCCESS_PAGE =
  "<!doctype html><meta charset=\"utf-8\"><title>Connected</title>" +
  "<p>Kick account connected. You can close this window.</p>";
const DENIED_PAGE =
  "<!doctype html><meta charset=\"utf-8\"><title>Sign-in denied</title>" +
  "<p>Sign-in was cancelled or denied. You can close this window.</p>";
const FAILURE_PAGE =
  "<!doctype html><meta charset=\"utf-8\"><title>Sign-in failed</title>" +
  "<p>Sign-in failed. You can close this window.</p>";

export class KickOAuth {
  #options: KickOAuthOptions;

  constructor(options: KickOAuthOptions) {
    if (!options.clientId) {
      throw new KickOAuthError("clientId is required (injected config; never defaulted)");
    }
    this.#options = options;
  }

  /**
   * Starts the loopback listener and returns the pending authorization
   * session: open `authorizeUrl` in the system browser, then await `tokens`.
   * The listener serves exactly one `/callback` and closes.
   */
  startAuthorization(): Promise<KickAuthorizationSession> {
    const options = this.#options;
    const state = generateState();
    const codeVerifier = generateCodeVerifier();
    const codeChallenge = generateCodeChallenge(codeVerifier);
    const nonce = generateNonce();

    return new Promise((resolve, reject) => {
      let settled = false;
      // Assigned before the first request can arrive (listen callback runs first).
      let redirectUri = "";
      let resolveTokens!: (tokens: KickTokenSet) => void;
      let rejectTokens!: (error: unknown) => void;
      const tokens = new Promise<KickTokenSet>((res, rej) => {
        resolveTokens = res;
        rejectTokens = rej;
      });
      // A rejected session must never surface as an unhandled rejection when
      // the UI aborts without awaiting `tokens`.
      tokens.catch(() => {});

      const closeServer = (): void => {
        server.close();
        // Open keep-alive sockets would delay close(); drop them (same
        // pattern as the widget server).
        (server as Server & { closeAllConnections?: () => void }).closeAllConnections?.();
      };

      const server = createServer((req, res) => {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        const respond = (status: number, page: string): void => {
          res.writeHead(status, {
            "Content-Type": "text/html; charset=utf-8",
            Connection: "close",
          });
          res.end(page, () => closeServer());
        };

        if (url.pathname !== "/callback") {
          res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Not found.");
          return;
        }
        if (settled) return;
        settled = true;

        const error = url.searchParams.get("error");
        const code = url.searchParams.get("code");
        const returnedState = url.searchParams.get("state");

        if (error !== null) {
          respond(400, DENIED_PAGE);
          rejectTokens(
            new KickOAuthDeniedError(
              safeCode(error, "authorization_error"),
              safeDescription(url.searchParams.get("error_description")),
            ),
          );
          return;
        }
        if (code === null) {
          respond(400, FAILURE_PAGE);
          rejectTokens(
            new KickOAuthCallbackError("kick callback carried neither code nor error"),
          );
          return;
        }
        if (returnedState !== state) {
          respond(400, FAILURE_PAGE);
          rejectTokens(new KickOAuthStateMismatchError());
          return;
        }

        respond(200, SUCCESS_PAGE);
        void exchangeCode(options, { code, redirectUri, codeVerifier }).then(
          resolveTokens,
          rejectTokens,
        );
      });

      server.once("error", reject);
      server.listen(options.listenPort ?? 0, "127.0.0.1", () => {
        server.off("error", reject);
        const address = server.address();
        const port = typeof address === "object" && address !== null ? address.port : 0;
        redirectUri = `http://127.0.0.1:${port}/callback`;

        const authorizeUrl = new URL(options.authorizeUrl ?? KICK_AUTHORIZE_URL);
        authorizeUrl.searchParams.set("response_type", "code");
        authorizeUrl.searchParams.set("client_id", options.clientId);
        authorizeUrl.searchParams.set("redirect_uri", redirectUri);
        authorizeUrl.searchParams.set("scope", (options.scopes ?? KICK_SCOPES).join(" "));
        authorizeUrl.searchParams.set("state", state);
        authorizeUrl.searchParams.set("code_challenge", codeChallenge);
        authorizeUrl.searchParams.set("code_challenge_method", "S256");
        authorizeUrl.searchParams.set("nonce", nonce);

        resolve({
          authorizeUrl: authorizeUrl.toString(),
          redirectUri,
          state,
          codeVerifier,
          tokens,
          abort: () => {
            if (settled) return;
            settled = true;
            closeServer();
            rejectTokens(new KickOAuthAbortedError());
          },
        });
      });
    });
  }
}

/** Descriptions are kept as data only when short and plain (no token material). */
function safeDescription(value: string | null): string | undefined {
  if (value === null) return undefined;
  return SAFE_CODE.test(value) || /^[\w .,:-]{1,120}$/.test(value) ? value : undefined;
}
