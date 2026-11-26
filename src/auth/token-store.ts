/**
 * Local JSON token persistence per account key, with best-effort restrictive
 * file permissions and auto-refresh through the OAuth refresh grant.
 *
 * SECURITY INVARIANTS:
 * - Token values never appear in logs, error messages, or serialized error
 *   state; this module performs no logging at all.
 * - The token file must never be committed (`tokens.json` is gitignored).
 *
 * Windows caveat (honest): `chmod`/`mode: 0o600` on Windows only map to the
 * read-only attribute and do NOT restrict who can read the file; real
 * confidentiality there relies on the per-user profile directory ACLs. On
 * POSIX the file is created 0o600 (owner read/write only).
 */
import { chmodSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname } from "node:path";
import {
  defaultFetch,
  type FetchLike,
  type HttpResponseLike,
} from "../kick/chatroom-id.js";
import {
  refreshGrant,
  type KickOAuthClientOptions,
  type KickTokenSet,
} from "./kick-oauth.js";

/** Filename convention for the token file (gitignore contract with the parent). */
export const DEFAULT_TOKENS_FILENAME = "tokens.json";

export interface TokenStoreOptions {
  /** Full path of the JSON token file (typically `<appData>/tokens.json`). */
  filePath: string;
  /** Injected product-app client id — never hardcoded or defaulted. */
  clientId: string;
  clientSecret?: string;
  fetchImpl?: FetchLike;
  tokenUrl?: string;
  /**
   * Optional RFC 7009 revocation endpoint. Omitted = local-only revoke
   * (Kick's revocation endpoint is unverified, so none is assumed).
   */
  revokeUrl?: string;
  /** Injectable clock in milliseconds. */
  now?: () => number;
  /** Refresh this long before expiry (default 60 s). */
  expirySkewMs?: number;
}

export class TokenStoreError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = new.target.name;
  }
}

export class TokenMissingError extends TokenStoreError {
  readonly accountKey: string;

  constructor(accountKey: string, reason: string) {
    super(`no usable Kick tokens for account "${accountKey}" (${reason}); connect the account first`);
    this.accountKey = accountKey;
  }
}

export class TokenRevocationError extends TokenStoreError {
  readonly status: number;

  constructor(status: number) {
    super(`token revocation endpoint failed (HTTP ${status})`);
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validates one stored entry; throws TokenStoreError without echoing content. */
function parseStoredEntry(accountKey: string, value: unknown): KickTokenSet {
  if (!isRecord(value)) {
    throw new TokenStoreError(`token file entry for "${accountKey}" is malformed`);
  }
  const accessToken = value["accessToken"];
  if (typeof accessToken !== "string" || accessToken === "") {
    throw new TokenStoreError(`token file entry for "${accountKey}" is malformed`);
  }
  const entry: KickTokenSet = {
    accessToken,
    tokenType: typeof value["tokenType"] === "string" ? value["tokenType"] : "Bearer",
    scopes: Array.isArray(value["scopes"])
      ? value["scopes"].filter((scope): scope is string => typeof scope === "string")
      : [],
  };
  const refreshToken = value["refreshToken"];
  if (typeof refreshToken === "string" && refreshToken !== "") {
    entry.refreshToken = refreshToken;
  }
  const expiresAt = value["expiresAt"];
  if (typeof expiresAt === "number" && Number.isFinite(expiresAt)) {
    entry.expiresAt = expiresAt;
  }
  return entry;
}

export class TokenStore {
  #options: TokenStoreOptions;
  #skewMs: number;
  #inflight = new Map<string, Promise<string>>();

  constructor(options: TokenStoreOptions) {
    if (!options.clientId) {
      throw new TokenStoreError("clientId is required (injected config; never defaulted)");
    }
    if (!options.filePath) {
      throw new TokenStoreError("filePath is required");
    }
    this.#options = options;
    this.#skewMs = options.expirySkewMs ?? 60_000;
  }

  /** Persists (or replaces) the token set for one account key. */
  save(accountKey: string, tokens: KickTokenSet): void {
    const accounts = this.#read();
    const entry: KickTokenSet = {
      accessToken: tokens.accessToken,
      tokenType: tokens.tokenType,
      scopes: [...tokens.scopes],
    };
    if (tokens.refreshToken !== undefined) entry.refreshToken = tokens.refreshToken;
    if (tokens.expiresAt !== undefined) entry.expiresAt = tokens.expiresAt;
    accounts.set(accountKey, entry);
    this.#write(accounts);
  }

  /** Reads the stored token set for one account key (a defensive copy). */
  load(accountKey: string): KickTokenSet | undefined {
    const stored = this.#read().get(accountKey);
    return stored ? { ...stored, scopes: [...stored.scopes] } : undefined;
  }

  /**
   * Returns a currently valid access token, refreshing through the OAuth
   * refresh grant when the stored one is expired (within `expirySkewMs`).
   * Concurrent calls for one account share a single refresh.
   */
  getValidAccessToken(accountKey: string): Promise<string> {
    const inflight = this.#inflight.get(accountKey);
    if (inflight) return inflight;
    const run = this.#resolveAccessToken(accountKey).finally(() => {
      this.#inflight.delete(accountKey);
    });
    this.#inflight.set(accountKey, run);
    return run;
  }

  /**
   * Disconnects an account: clears local tokens and, when a revocation
   * endpoint is configured, revokes them remotely (RFC 7009, best effort).
   * Local clearing ALWAYS happens; a remote failure raises a typed error
   * after the local clear so tokens can never be left behind.
   */
  async revoke(accountKey: string): Promise<void> {
    const stored = this.load(accountKey);
    const revokeUrl = this.#options.revokeUrl;
    let failure: TokenRevocationError | undefined;

    if (revokeUrl !== undefined && stored !== undefined) {
      try {
        const fetchImpl = this.#options.fetchImpl ?? defaultFetch;
        const form: Record<string, string> = {
          token: stored.refreshToken ?? stored.accessToken,
          token_hint_type: stored.refreshToken !== undefined ? "refresh_token" : "access_token",
          client_id: this.#options.clientId,
        };
        if (this.#options.clientSecret) form["client_secret"] = this.#options.clientSecret;
        const response = await fetchImpl(revokeUrl, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams(form).toString(),
        });
        if (!response.ok) failure = new TokenRevocationError(response.status);
      } catch {
        failure = new TokenRevocationError(0);
      }
    }

    this.clear(accountKey);
    if (failure) throw failure;
  }

  /** Removes stored tokens for one account key, or for all when omitted. */
  clear(accountKey?: string): void {
    let accounts: Map<string, KickTokenSet>;
    try {
      accounts = this.#read();
    } catch {
      // Clearing must always succeed — even over a corrupt file.
      accounts = new Map();
    }
    if (accountKey === undefined) {
      accounts.clear();
    } else {
      accounts.delete(accountKey);
    }
    this.#write(accounts);
  }

  async #resolveAccessToken(accountKey: string): Promise<string> {
    const stored = this.load(accountKey);
    if (stored === undefined) {
      throw new TokenMissingError(accountKey, "no stored tokens");
    }
    const now = (this.#options.now ?? Date.now)();
    const expired = stored.expiresAt !== undefined && stored.expiresAt - this.#skewMs <= now;
    if (!expired) return stored.accessToken;
    if (stored.refreshToken === undefined) {
      throw new TokenMissingError(accountKey, "access token expired and no refresh token is stored");
    }

    const client: KickOAuthClientOptions = {
      clientId: this.#options.clientId,
      ...(this.#options.clientSecret !== undefined
        ? { clientSecret: this.#options.clientSecret }
        : {}),
      ...(this.#options.fetchImpl !== undefined
        ? { fetchImpl: this.#options.fetchImpl }
        : {}),
      ...(this.#options.tokenUrl !== undefined ? { tokenUrl: this.#options.tokenUrl } : {}),
      now: this.#options.now ?? Date.now,
    };
    const fresh = await refreshGrant(client, stored.refreshToken);
    // Providers may omit a rotated refresh token — keep the previous one.
    const merged: KickTokenSet = {
      ...fresh,
      refreshToken: fresh.refreshToken ?? stored.refreshToken,
    };
    this.save(accountKey, merged);
    return merged.accessToken;
  }

  /**
   * Parses the token file into a Map (B1 hardening): account keys are opaque
   * strings — reserved names like `__proto__` can never reach the
   * `Object.prototype` setter, so explicit keys always round-trip and
   * hand-edited files can neither poison prototypes nor crash a load with an
   * untyped TypeError.
   */
  #read(): Map<string, KickTokenSet> {
    let raw: string;
    try {
      raw = readFileSync(this.#options.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return new Map();
      }
      throw new TokenStoreError("unable to read the token file", { cause: error });
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // Never echo file content: it is secret-bearing.
      throw new TokenStoreError("token file is not valid JSON; sign in again to recreate it");
    }
    if (!isRecord(parsed) || !isRecord(parsed["accounts"])) {
      throw new TokenStoreError("token file shape is unrecognized; sign in again to recreate it");
    }

    const accounts = new Map<string, KickTokenSet>();
    for (const [accountKey, value] of Object.entries(parsed["accounts"])) {
      accounts.set(accountKey, parseStoredEntry(accountKey, value));
    }
    return accounts;
  }

  /**
   * Serializes and replaces the token file atomically (A2): the JSON is
   * written to a temp file in the same directory and renamed over the
   * target, so a crash mid-write can never truncate the store. The
   * restrictive mode is applied to the temp file (which becomes the target).
   */
  #write(accounts: Map<string, KickTokenSet>): void {
    const { filePath } = this.#options;
    mkdirSync(dirname(filePath), { recursive: true });
    // Object.fromEntries defines own properties (no `__proto__` setter) and
    // JSON.stringify serializes them, so explicit account keys round-trip.
    const body = JSON.stringify({ version: 1, accounts: Object.fromEntries(accounts) }, null, 2);
    const tempPath = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    try {
      writeFileSync(tempPath, body, { mode: 0o600 });
      try {
        chmodSync(tempPath, 0o600);
      } catch {
        // Best effort: some platforms (e.g. network shares) reject chmod.
      }
      renameSync(tempPath, filePath);
    } catch (error) {
      try {
        unlinkSync(tempPath);
      } catch {
        // Best effort temp cleanup; the original file is untouched.
      }
      throw error;
    }
    try {
      chmodSync(filePath, 0o600);
    } catch {
      // Best effort (Windows: chmod maps only to the read-only attribute).
    }
  }
}
