/**
 * OAuth-only Kick extras (per the capture catalog's OAuth-dependency matrix):
 * the official KICKs leaderboard and the channel rewards catalog. Everything
 * else in the widget pack works without a connected account; these two are the
 * only endpoints in the MVP that require a user (Bearer) token.
 *
 * Failures are per-source and typed: a broken source rejects with its own
 * error class and never crashes the caller. Token material never appears in
 * error messages. Upstream payload shapes are not yet verifiable (the
 * product-owned Kick app is not registered), so the mapping is deliberately
 * tolerant of field aliases and skips rows it cannot normalize instead of
 * inventing values.
 */
import {
  defaultFetch,
  type FetchLike,
  type HttpResponseLike,
} from "./chatroom-id.js";

const API_BASE = "https://api.kick.com/public/v1";

/** Normalized leaderboard entry (frozen `{name, amount}` entry convention). */
export interface KicksLeaderboardEntry {
  /** 1-based position in the normalized list. */
  rank: number;
  name: string;
  amount: number;
}

export interface KicksLeaderboard {
  entries: KicksLeaderboardEntry[];
}

export interface ChannelReward {
  id: string;
  title: string;
  cost: number;
  isPaused: boolean;
  prompt?: string;
}

export interface ConnectedExtrasOptions {
  /** Supplies a current user access token (e.g. TokenStore.getValidAccessToken). */
  getAccessToken: () => string | Promise<string>;
  fetchImpl?: FetchLike;
  /** API root override (tests). */
  baseUrl?: string;
}

export class ConnectedExtrasError extends Error {
  readonly status?: number;
  readonly code?: string;

  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.name = new.target.name;
    if (status !== undefined) this.status = status;
    if (code !== undefined) this.code = code;
  }
}

export class KicksLeaderboardError extends ConnectedExtrasError {}

export class ChannelRewardsError extends ConnectedExtrasError {}

type ErrorCtor = new (
  message: string,
  status?: number,
  code?: string,
) => ConnectedExtrasError;

/** Provider error codes are kept as data only when they are short and plain. */
const SAFE_CODE = /^[\w.-]{1,64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeCode(value: unknown): string | undefined {
  return typeof value === "string" && SAFE_CODE.test(value) ? value : undefined;
}

function firstString(values: readonly unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value !== "") return value;
  }
  return undefined;
}

function firstCount(values: readonly unknown[]): number | undefined {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

function firstBool(values: readonly unknown[]): boolean | undefined {
  for (const value of values) {
    if (typeof value === "boolean") return value;
  }
  return undefined;
}

/** Accepts `{data: [...]}` envelopes and bare arrays; anything else is invalid. */
function extractRows(body: unknown): unknown[] | undefined {
  if (Array.isArray(body)) return body;
  if (isRecord(body) && Array.isArray(body["data"])) return body["data"];
  return undefined;
}

function normalizeLeaderboardEntry(row: unknown): { name: string; amount: number } | undefined {
  if (!isRecord(row)) return undefined;
  const user = isRecord(row["user"]) ? row["user"] : undefined;
  const name = firstString([
    row["name"],
    row["username"],
    row["display_name"],
    user?.["name"],
    user?.["username"],
  ]);
  const amount = firstCount([
    row["amount"],
    row["kicks"],
    row["total"],
    row["total_kicks"],
    row["value"],
  ]);
  if (name === undefined || amount === undefined) return undefined;
  return { name, amount };
}

function normalizeReward(row: unknown): ChannelReward | undefined {
  if (!isRecord(row)) return undefined;
  const rawId = row["id"] ?? row["reward_id"];
  const id =
    typeof rawId === "string" && rawId !== ""
      ? rawId
      : typeof rawId === "number" && Number.isFinite(rawId)
        ? String(rawId)
        : undefined;
  const title = firstString([row["title"], row["name"]]);
  const cost = firstCount([row["cost"], row["points_cost"], row["channel_points"]]);
  if (id === undefined || title === undefined || cost === undefined) return undefined;

  const reward: ChannelReward = {
    id,
    title,
    cost,
    isPaused: firstBool([row["is_paused"], row["isPaused"]]) ?? false,
  };
  const prompt = firstString([row["prompt"], row["user_input"]]);
  if (prompt !== undefined) reward.prompt = prompt;
  return reward;
}

/**
 * Connected-account Kick extras. Construct one with a token supplier (for
 * example `TokenStore.getValidAccessToken`) and call the two endpoints.
 */
export class KickConnectedExtras {
  #options: ConnectedExtrasOptions;

  constructor(options: ConnectedExtrasOptions) {
    if (typeof options.getAccessToken !== "function") {
      throw new ConnectedExtrasError("getAccessToken is required");
    }
    this.#options = options;
  }

  /** `GET /public/v1/kicks/leaderboard` (authenticated broadcaster). */
  async getKicksLeaderboard(): Promise<KicksLeaderboard> {
    const body = await this.#get("/kicks/leaderboard", KicksLeaderboardError, "KICKs leaderboard");
    const rows = extractRows(body);
    if (rows === undefined) {
      throw new KicksLeaderboardError(
        "kick KICKs leaderboard response carried no data rows",
        undefined,
        "invalid_response",
      );
    }
    const entries: KicksLeaderboardEntry[] = [];
    for (const row of rows) {
      const entry = normalizeLeaderboardEntry(row);
      if (entry !== undefined) {
        entries.push({ rank: entries.length + 1, ...entry });
      }
    }
    return { entries };
  }

  /** `GET /public/v1/channels/rewards` (scope `channel:rewards:read`). */
  async getChannelRewards(): Promise<ChannelReward[]> {
    const body = await this.#get("/channels/rewards", ChannelRewardsError, "channel rewards");
    const rows = extractRows(body);
    if (rows === undefined) {
      throw new ChannelRewardsError(
        "kick channel rewards response carried no data rows",
        undefined,
        "invalid_response",
      );
    }
    const rewards: ChannelReward[] = [];
    for (const row of rows) {
      const reward = normalizeReward(row);
      if (reward !== undefined) rewards.push(reward);
    }
    return rewards;
  }

  async #get(
    path: string,
    ErrorCtor: ErrorCtor,
    label: string,
  ): Promise<unknown> {
    const { getAccessToken, fetchImpl = defaultFetch, baseUrl = API_BASE } = this.#options;

    let token: string;
    try {
      token = await getAccessToken();
    } catch {
      // Never propagate the token supplier's message: it may be secret-bearing.
      throw new ErrorCtor(`kick ${label}: no usable access token`, undefined, "token_unavailable");
    }

    let response: HttpResponseLike;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      });
    } catch {
      throw new ErrorCtor(`kick ${label} request failed (network error)`, undefined, "network_error");
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new ErrorCtor(
        `kick ${label} response was not JSON`,
        response.status,
        "invalid_response",
      );
    }

    if (!response.ok) {
      const code = isRecord(payload) ? safeCode(payload["error"]) : undefined;
      throw new ErrorCtor(
        `kick ${label} request failed (HTTP ${response.status})`,
        response.status,
        code ?? "http_error",
      );
    }
    return payload;
  }
}
