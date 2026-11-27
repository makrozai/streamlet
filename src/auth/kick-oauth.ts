/**
 * Kick OAuth 2.1 authorization-code flow with PKCE and the app server's
 * callback route (T13b).
 *
 * The redirect URI MUST match the app registration EXACTLY and uses
 * `localhost` (NOT `127.0.0.1` — a documented NextJS bug rewrites it and
 * breaks matching). The registered URI is {@link KICK_REDIRECT_URI}; the
 * callback is served by the app's own server (port 8710) through the handler
 * from {@link KickOAuth.createCallbackHandler}.
 *
 * Client credentials are ALWAYS injected (`{clientId, clientSecret}`) — never
 * hardcoded or defaulted. Kick's token endpoint REQUIRES `client_secret` in
 * the body (authorization_code and refresh_token grants): it is always sent
 * when present, and its absence is a typed error before any request.
 *
 * Security invariants:
 * - Token and secret values never appear in logs, error messages, or
 *   serialized error state; typed errors carry only codes and HTTP status.
 *   Provider-supplied `error`/`error_description` values are sanitized before
 *   they are kept on an error.
 * - `state` is verified before the code is exchanged; PKCE S256 is mandatory.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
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
/** RFC 7009 revocation endpoint (verified in Kick's OAuth docs). */
export const KICK_REVOKE_URL = "https://id.kick.com/oauth/revoke";
/**
 * The REGISTERED redirect URI — exact-match, `localhost` host (never
 * `127.0.0.1`), fixed port 8710 (the app server's port).
 */
export const KICK_REDIRECT_URI = "http://localhost:8710/oauth/callback";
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

/** Missing required client configuration (e.g. `client_secret`). */
export class KickOAuthConfigError extends KickOAuthError {}

export interface KickOAuthClientOptions {
  /** Injected product-app client id — never hardcoded or defaulted. */
  clientId: string;
  /** Injected client secret (Kick's token endpoint requires it). */
  clientSecret?: string;
  fetchImpl?: FetchLike;
  tokenUrl?: string;
  /** Injectable clock in milliseconds. */
  now?: () => number;
}

export interface KickOAuthOptions extends Omit<KickOAuthClientOptions, "clientSecret"> {
  /** Injected client secret — REQUIRED by Kick's token endpoint. */
  clientSecret: string;
  authorizeUrl?: string;
  scopes?: readonly string[];
  /** Exact-match redirect URI (default the registered {@link KICK_REDIRECT_URI}). */
  redirectUri?: string;
}

export interface KickAuthorizationFlow {
  /** Open this URL in the system browser. */
  authorizeUrl: string;
  /** The exact `redirect_uri` sent to Kick and the token endpoint. */
  redirectUri: string;
  state: string;
  codeVerifier: string;
  /** Resolves after the callback + code exchange; typed errors on failure. */
  tokens: Promise<KickTokenSet>;
  /**
   * Abandons the flow at ANY phase: rejects `tokens` with
   * KickOAuthAbortedError and aborts an in-flight code exchange. A no-op
   * once the outcome has settled.
   */
  cancel(): void;
}

export type KickCallbackHandler = (req: IncomingMessage, res: ServerResponse) => void;

/** Descriptions are kept as data only when short and plain (no token material). */
function safeDescription(value: string | null): string | undefined {
  if (value === null) return undefined;
  return SAFE_CODE.test(value) || /^[\w .,:-]{1,120}$/.test(value) ? value : undefined;
}

/** Internal record for the single pending authorization. */
interface PendingFlow {
  state: string;
  codeVerifier: string;
  /** The callback has been consumed (code path started or terminal error). */
  settled: boolean;
  /** The tokens outcome has been delivered (resolve/reject fired once). */
  done: boolean;
  /** Cancels the in-flight code exchange when the flow is abandoned. */
  controller: AbortController;
  resolve(tokens: KickTokenSet): void;
  reject(error: unknown): void;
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
const NO_FLOW_PAGE =
  "<!doctype html><meta charset=\"utf-8\"><title>No sign-in</title>" +
  "<p>No sign-in is in progress. Start one from the app, then try again.</p>";

export class KickOAuth {
  #options: KickOAuthOptions;
  #pending: PendingFlow | undefined;

  constructor(options: KickOAuthOptions) {
    if (!options.clientId) {
      throw new KickOAuthError("clientId is required (injected config; never defaulted)");
    }
    if (!options.clientSecret) {
      throw new KickOAuthConfigError(
        "clientSecret is required by Kick's token endpoint (injected config; never defaulted)",
      );
    }
    this.#options = options;
  }

  /** The exact redirect URI used for this instance. */
  get redirectUri(): string {
    return this.#options.redirectUri ?? KICK_REDIRECT_URI;
  }

  /**
   * Starts a pending authorization; a previous pending flow (if any) is
   * aborted with KickOAuthAbortedError. Mount
   * {@link createCallbackHandler} once at the redirect URI's path to complete
   * it.
   */
  beginFlow(): KickAuthorizationFlow {
    const options = this.#options;
    const previous = this.#pending;
    if (previous !== undefined && !previous.done) {
      previous.settled = true;
      previous.reject(new KickOAuthAbortedError());
      previous.controller.abort();
    }

    const state = generateState();
    const codeVerifier = generateCodeVerifier();
    const nonce = generateNonce();
    const redirectUri = this.redirectUri;

    const authorizeUrl = new URL(options.authorizeUrl ?? KICK_AUTHORIZE_URL);
    authorizeUrl.searchParams.set("response_type", "code");
    authorizeUrl.searchParams.set("client_id", options.clientId);
    // Exact-match contract with the app registration: never alter this value.
    authorizeUrl.searchParams.set("redirect_uri", redirectUri);
    authorizeUrl.searchParams.set("scope", (options.scopes ?? KICK_SCOPES).join(" "));
    authorizeUrl.searchParams.set("state", state);
    authorizeUrl.searchParams.set("code_challenge", generateCodeChallenge(codeVerifier));
    authorizeUrl.searchParams.set("code_challenge_method", "S256");
    authorizeUrl.searchParams.set("nonce", nonce);

    let resolveTokens!: (tokens: KickTokenSet) => void;
    let rejectTokens!: (error: unknown) => void;
    const tokens = new Promise<KickTokenSet>((res, rej) => {
      resolveTokens = res;
      rejectTokens = rej;
    });
    // A cancelled/aborted flow must never surface as an unhandled rejection.
    tokens.catch(() => {});

    const controller = new AbortController();
    const pending: PendingFlow = {
      state,
      codeVerifier,
      settled: false,
      done: false,
      controller,
      resolve: (tokens) => {
        if (pending.done) return;
        pending.done = true;
        if (this.#pending === pending) this.#pending = undefined;
        resolveTokens(tokens);
      },
      reject: (error) => {
        if (pending.done) return;
        pending.done = true;
        if (this.#pending === pending) this.#pending = undefined;
        rejectTokens(error);
      },
    };
    this.#pending = pending;

    return {
      authorizeUrl: authorizeUrl.toString(),
      redirectUri,
      state,
      codeVerifier,
      tokens,
      cancel: () => {
        if (pending.done) return;
        if (this.#pending === pending) this.#pending = undefined;
        pending.settled = true;
        pending.reject(new KickOAuthAbortedError());
        pending.controller.abort();
      },
    };
  }

  /**
   * `node:http` handler to mount at the redirect URI's path on the app
   * server; completes the pending flow exactly once. Never throws: errors
   * become HTTP responses so the shared server stays healthy.
   */
  createCallbackHandler(): KickCallbackHandler {
    return (req, res) => {
      try {
        this.#handleCallback(req, res);
      } catch {
        if (!res.headersSent) {
          res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
          res.end("Internal Server Error");
        } else {
          res.end();
        }
      }
    };
  }

  #handleCallback(req: IncomingMessage, res: ServerResponse): void {
    const url = new URL(req.url ?? "/", "http://localhost");
    const respond = (status: number, page: string): void => {
      res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
      res.end(page);
    };

    if (url.pathname !== new URL(this.redirectUri, "http://localhost").pathname) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }

    const pending = this.#pending;
    if (pending === undefined || pending.settled) {
      respond(400, NO_FLOW_PAGE);
      return;
    }

    const error = url.searchParams.get("error");
    const code = url.searchParams.get("code");
    const returnedState = url.searchParams.get("state");

    // RFC 6749 §4.1.2.1 (advisory A1): when the callback carries `state`,
    // verify it BEFORE processing any provider error — a forged `error` param
    // must not abort the pending flow (error responses with a mismatched
    // state are discarded entirely).
    if (returnedState !== null && returnedState !== pending.state) {
      pending.settled = true;
      this.#pending = undefined;
      respond(400, FAILURE_PAGE);
      pending.reject(new KickOAuthStateMismatchError());
      return;
    }

    if (error !== null) {
      pending.settled = true;
      this.#pending = undefined;
      respond(400, DENIED_PAGE);
      pending.reject(
        new KickOAuthDeniedError(
          safeCode(error, "authorization_error"),
          safeDescription(url.searchParams.get("error_description")),
        ),
      );
      return;
    }
    if (code === null) {
      pending.settled = true;
      this.#pending = undefined;
      respond(400, FAILURE_PAGE);
      pending.reject(
        new KickOAuthCallbackError("kick callback carried neither code nor error"),
      );
      return;
    }
    // An authorization-code response MUST carry the exact state we sent —
    // a code without (or with the wrong) state is never exchanged.
    if (returnedState !== pending.state) {
      pending.settled = true;
      this.#pending = undefined;
      respond(400, FAILURE_PAGE);
      pending.reject(new KickOAuthStateMismatchError());
      return;
    }

    // Verified state: consume the flow and exchange the code (PKCE). The
    // exchange is cancelable: `cancel()` aborts the in-flight request. The
    // pending record stays live until the outcome settles so a newer
    // beginFlow() can supersede (and abort) a mid-exchange flow.
    pending.settled = true;
    respond(200, SUCCESS_PAGE);
    void exchangeCode(this.#options, {
      code,
      redirectUri: this.redirectUri,
      codeVerifier: pending.codeVerifier,
      signal: pending.controller.signal,
    }).then(pending.resolve, pending.reject);
  }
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
  signal?: AbortSignal,
): Promise<KickTokenSet> {
  if (!client.clientId) {
    throw new KickOAuthError("clientId is required (injected config; never defaulted)");
  }
  // Kick's token endpoint REQUIRES client_secret (both grants): enforce before
  // any request so the typed error is immediate and no half-request escapes.
  if (!client.clientSecret) {
    throw new KickOAuthConfigError(
      "clientSecret is required by Kick's token endpoint (injected config; never defaulted)",
    );
  }
  const fetchImpl = client.fetchImpl ?? defaultFetch;
  const body = new URLSearchParams(form).toString();

  let response: HttpResponseLike;
  try {
    response = await fetchImpl(client.tokenUrl ?? KICK_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal,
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
  params: { code: string; redirectUri: string; codeVerifier: string; signal?: AbortSignal },
): Promise<KickTokenSet> {
  const form: Record<string, string> = {
    grant_type: "authorization_code",
    code: params.code,
    redirect_uri: params.redirectUri,
    client_id: client.clientId,
    code_verifier: params.codeVerifier,
  };
  if (client.clientSecret) form["client_secret"] = client.clientSecret;
  return requestToken(client, form, params.signal);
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
