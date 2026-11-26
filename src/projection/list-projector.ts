/**
 * ListProjector (T9): the in-memory data feed behind the last-n-lists,
 * top-donors and session-counters widgets.
 *
 * Consumes the normalized event stream with the app's sink shape
 * (`(input: AddEventInput) => void` — composable beside `store.addEvent`) and
 * emits `counter_update`-shaped values through the injected `emit(name, value)`
 * callback whenever they change:
 *
 * - `list_<x>` / `top_<x>` — JSON.stringify of the entries array (the frozen
 *   "lists ride as JSON-array-string counters" convention; the bridge also
 *   seeds its local list state from these).
 * - Session counters (`follows_stream`, `subs_stream`, `gifts_stream`,
 *   `kicks_stream`, `redeems_stream`, `chat_messages_stream`) — plain numbers
 *   that reset to 0 on `stream_up`.
 *
 * Frozen semantics:
 * - Entry shapes mirror the bridge's live accumulation (bridge-core LIST_FEEDS)
 *   byte for byte so counter-seeded and live-accumulated rows look identical:
 *   `{name, at}`, donors `{name, at, amount}` (amount `""` when the source
 *   carries none), bans `{user, reason, at}` (reason `""` until a source
 *   provides `payload.reason`; `unban` actions never append).
 * - Lists are newest-first, capped at 50, per channel; they survive
 *   `stream_up` (they are "last N", not session state).
 * - `top_donors_stream` is a SESSION board (design rule: `*_stream` lists use
 *   our stream sessions): it aggregates `donation` events per channel and
 *   session — sum of `amount` per donor name, sorted desc, ties by the most
 *   recent donation — and resets on `stream_up`. Donations without a numeric
 *   amount never reach the board. The weekly/monthly boards come from
 *   `leaderboard_update` arrays passed through as `{name, amount}` entries in
 *   the server's own rank order (Kick's server-side boundaries): a kicks board
 *   (no gifter markers) maps `weekly_leaderboard` → `top_donors_weekly`,
 *   `monthly_leaderboard` → `top_donors_monthly`; a gifts board
 *   (`gifter_id`/`gifted_quantity` present) maps its weekly/monthly arrays →
 *   `top_gifters_weekly`/`top_gifters_monthly`. Bare `leaderboard` arrays and
 *   unknown array keys are ignored (no catalog counter matches them).
 * - Session counters count what their name denotes: one per event
 *   (follow/subscription/gift/redeem/chat), except `kicks_stream`, which sums
 *   donation `amount` values (Kicks are the currency unit).
 * - `viewers_peak` tracks the session max of `viewers` values observed on
 *   `counter_update` inputs (numeric values and numeric strings; everything
 *   else is ignored — never invent a peak) and resets on `stream_up`.
 *
 * Pure: no network, no store coupling — state lives in memory and the emitted
 * counters are the snapshot authority.
 */

import type { AddEventInput } from "../store/event-store.js";

/** Receives one derived counter value (`counter_update`-shaped). */
export type CounterEmit = (name: string, value: string | number) => void;

export interface ListProjectorOptions {
  /** Sink for derived counter values. */
  emit: CounterEmit;
  /** Injectable clock for events without `at` (defaults to `new Date`). */
  clock?: () => Date;
}

type ListName = "followers" | "subs" | "donors" | "redeems" | "bans";

/** Server-side boards passed through from `leaderboard_update` arrays. */
type BoardName = "donors_weekly" | "donors_monthly" | "gifters_weekly" | "gifters_monthly";

type SessionCounterName =
  | "follows_stream"
  | "subs_stream"
  | "gifts_stream"
  | "kicks_stream"
  | "redeems_stream"
  | "chat_messages_stream";

const LIST_NAMES: readonly ListName[] = ["followers", "subs", "donors", "redeems", "bans"];
const SESSION_COUNTERS: readonly SessionCounterName[] = [
  "follows_stream",
  "subs_stream",
  "gifts_stream",
  "kicks_stream",
  "redeems_stream",
  "chat_messages_stream",
];

const LIST_CAP = 50;

/** `leaderboard_update` array key → board slot per leaderboard kind. */
const TOP_SLOTS: Readonly<Record<string, { kicks?: BoardName; gifts?: BoardName }>> = {
  weekly_leaderboard: { kicks: "donors_weekly", gifts: "gifters_weekly" },
  monthly_leaderboard: { kicks: "donors_monthly", gifts: "gifters_monthly" },
};

interface DonorTotal {
  total: number;
  /** Date.parse of the donor's most recent donation (recency tie-break). */
  lastMs: number;
}

interface ChannelState {
  lists: Record<ListName, Record<string, unknown>[]>;
  counters: Record<SessionCounterName, number>;
  /** Session donor totals feeding the `top_donors_stream` board. */
  donorTotals: Map<string, DonorTotal>;
  /** Session max of observed `viewers` values. */
  viewersPeak: number;
  /** Last emitted value per counter name (emit-on-change gate). */
  emitted: Map<string, string | number>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function freshChannel(): ChannelState {
  return {
    lists: { followers: [], subs: [], donors: [], redeems: [], bans: [] },
    counters: {
      follows_stream: 0,
      subs_stream: 0,
      gifts_stream: 0,
      kicks_stream: 0,
      redeems_stream: 0,
      chat_messages_stream: 0,
    },
    donorTotals: new Map(),
    viewersPeak: 0,
    emitted: new Map(),
  };
}

/** Entry shapes, mirroring the bridge's LIST_FEEDS accumulation exactly. */
function listEntry(
  list: ListName,
  input: AddEventInput,
  at: string,
): Record<string, unknown> | undefined {
  const payload = input.payload ?? {};
  switch (list) {
    case "followers":
    case "subs":
    case "redeems":
      return { name: input.actor?.name ?? "", at };
    case "donors":
      return { name: input.actor?.name ?? "", at, amount: payload["amount"] ?? "" };
    case "bans":
      return {
        user: payload["user"] ?? input.actor?.name ?? "",
        reason: payload["reason"] ?? "",
        at,
      };
    default:
      return undefined;
  }
}

/** Leaderboard entries pass through as `{name, amount}` in server rank order. */
function topEntry(raw: unknown): Record<string, unknown> | undefined {
  if (!isRecord(raw)) return undefined;
  const name = raw["username"] ?? raw["name"];
  const amount = raw["quantity"] ?? raw["amount"];
  return {
    name: typeof name === "string" ? name : name == null ? "" : String(name),
    amount:
      typeof amount === "number" ? amount : typeof amount === "string" ? amount : amount == null ? "" : String(amount),
  };
}

/** Finite numeric value (numbers and numeric strings); NaN for anything else. */
function finiteNumber(value: unknown): number {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function numericAmount(payload: Record<string, unknown>): number {
  return finiteNumber(payload["amount"]);
}

export class ListProjector {
  readonly #emit: CounterEmit;
  readonly #clock: () => Date;
  readonly #channels = new Map<string, ChannelState>();

  constructor(options: ListProjectorOptions) {
    this.#emit = options.emit;
    this.#clock = options.clock ?? (() => new Date());
  }

  /**
   * Sink-shaped handler: composable with `(input: AddEventInput) => void`
   * consumers (`store.addEvent`, `bus.publish`) in the app's event pipeline.
   */
  addEvent(input: AddEventInput): void {
    const channel = this.#channel(input.channelId);
    const at = input.at ?? this.#clock().toISOString();
    const payload = input.payload ?? {};

    switch (input.type) {
      case "follow":
      case "subscription":
      case "donation":
      case "redeem":
        this.#append(channel, feedListFor(input.type), input, at);
        break;
      case "moderation":
        // Bans only: `unban` actions never append to the moderation log.
        if (payload["action"] !== "unban") {
          this.#append(channel, "bans", input, at);
        }
        break;
      case "chat":
        this.#bump(channel, "chat_messages_stream", 1);
        break;
      case "gift":
        this.#bump(channel, "gifts_stream", 1);
        break;
      case "stream_up":
        for (const name of SESSION_COUNTERS) {
          channel.counters[name] = 0;
          this.#set(channel, name, 0);
        }
        channel.donorTotals.clear();
        this.#set(channel, "top_donors_stream", "[]");
        channel.viewersPeak = 0;
        this.#set(channel, "viewers_peak", 0);
        break;
      case "counter_update": {
        // The viewers_peak feed: session max of observed `viewers` values.
        if (payload["counter"] === "viewers") {
          const value = finiteNumber(payload["value"]);
          if (!Number.isNaN(value) && value > channel.viewersPeak) {
            channel.viewersPeak = value;
            this.#set(channel, "viewers_peak", value);
          }
        }
        break;
      }
      case "leaderboard_update":
        this.#applyBoards(channel, payload);
        break;
      default:
        break;
    }

    // Session counter increments ride the same events as the lists.
    switch (input.type) {
      case "follow":
        this.#bump(channel, "follows_stream", 1);
        break;
      case "subscription":
        this.#bump(channel, "subs_stream", 1);
        break;
      case "redeem":
        this.#bump(channel, "redeems_stream", 1);
        break;
      case "donation": {
        const amount = numericAmount(payload);
        if (!Number.isNaN(amount)) {
          this.#creditDonor(channel, input.actor?.name ?? "", amount, at);
          this.#bump(channel, "kicks_stream", amount);
        }
        break;
      }
      default:
        break;
    }
  }

  #channel(channelId: string): ChannelState {
    let channel = this.#channels.get(channelId);
    if (channel === undefined) {
      channel = freshChannel();
      this.#channels.set(channelId, channel);
    }
    return channel;
  }

  #set(channel: ChannelState, name: string, value: string | number): void {
    if (channel.emitted.get(name) === value) return;
    channel.emitted.set(name, value);
    this.#emit(name, value);
  }

  #bump(channel: ChannelState, name: SessionCounterName, delta: number): void {
    if (!Number.isFinite(delta) || delta === 0) return;
    const next = channel.counters[name] + delta;
    channel.counters[name] = next;
    this.#set(channel, name, next);
  }

  #append(
    channel: ChannelState,
    list: ListName,
    input: AddEventInput,
    at: string,
  ): void {
    const entry = listEntry(list, input, at);
    if (entry === undefined) return;
    const entries = channel.lists[list];
    entries.unshift(entry);
    if (entries.length > LIST_CAP) entries.length = LIST_CAP;
    this.#set(channel, `list_${list}`, JSON.stringify(entries));
  }

  /** Credits one numeric donation to the session donor board. */
  #creditDonor(channel: ChannelState, name: string, amount: number, at: string): void {
    const parsed = Date.parse(at);
    const lastMs = Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
    const prev = channel.donorTotals.get(name);
    channel.donorTotals.set(name, {
      total: (prev?.total ?? 0) + amount,
      lastMs: Math.max(prev?.lastMs ?? Number.NEGATIVE_INFINITY, lastMs),
    });
    this.#emitDonorBoard(channel);
  }

  /** Re-emits `top_donors_stream`: totals desc, ties by most recent donation. */
  #emitDonorBoard(channel: ChannelState): void {
    const entries = [...channel.donorTotals.entries()]
      .map(([name, donor]) => ({ name, amount: donor.total, lastMs: donor.lastMs }))
      .sort((a, b) => b.amount - a.amount || b.lastMs - a.lastMs)
      .map(({ name, amount }) => ({ name, amount }));
    this.#set(channel, "top_donors_stream", JSON.stringify(entries));
  }

  #applyBoards(channel: ChannelState, payload: Record<string, unknown>): void {
    const kind: "kicks" | "gifts" =
      payload["gifter_id"] !== undefined || payload["gifted_quantity"] !== undefined
        ? "gifts"
        : "kicks";
    for (const [key, slot] of Object.entries(TOP_SLOTS)) {
      const target = kind === "gifts" ? slot.gifts : slot.kicks;
      if (target === undefined) continue;
      const raw = payload[key];
      if (!Array.isArray(raw)) continue;
      const entries: Record<string, unknown>[] = [];
      for (const item of raw) {
        const entry = topEntry(item);
        if (entry !== undefined) entries.push(entry);
      }
      this.#set(channel, `top_${target}`, JSON.stringify(entries));
    }
  }
}

function feedListFor(type: "follow" | "subscription" | "donation" | "redeem"): ListName {
  switch (type) {
    case "follow":
      return "followers";
    case "subscription":
      return "subs";
    case "donation":
      return "donors";
    default:
      return "redeems";
  }
}
