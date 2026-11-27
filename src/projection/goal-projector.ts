/**
 * Goal/milestone projection (T10, specs S3/S4; T17b adds per-instance modes).
 *
 * Consumes the normalized event stream and feeds the goal widgets and the
 * `swc:on.milestone` hook with data derived from it:
 *
 *  - goal current values derive from events — their SOURCE depends on the
 *    goal's counting mode (T17b): `total` reads the absolute counter
 *    (`followers` / `subs_active`; Kicks accumulate donation amounts across
 *    streams — no absolute Kicks counter exists anywhere), `session` reads
 *    the session counter (`follows_stream` / `subs_stream` / `kicks_stream`)
 *    and resets on `stream_up`. Without an instance config the T10 semantics
 *    hold unchanged: followers/subs absolute, Kicks stream-scoped;
 *  - goal targets come from the widget instance config when it carries one
 *    (`widget.<id>.config` via {@link GoalProjectorOptions.getGoalConfig}),
 *    else from settings (`goal.followers.target`, `goal.kicks.target`,
 *    `goal.subs.target`) — a missing or invalid target means NO counters are
 *    emitted for that goal (never invented);
 *  - counters follow the frozen bridge naming (`swc:goal.<g>.<f>` resolves to
 *    `goal_<g>_<f>`; `percent`/`remaining` are derived client-side), so this
 *    projector emits `goal_<g>_current` and `goal_<g>_target` (numbers) only,
 *    and only when they change;
 *  - milestones are `milestone` events with payload
 *    `{ kind: "goal_reached" | "every_n", goal, value, target? }`: a
 *    `goal_reached` per (goal, target) reached in EITHER mode (a session goal
 *    re-arms on `stream_up`), and `every_n` follower thresholds
 *    (`goal.milestones.followers_every`, default 100; `value` is the
 *    threshold crossed — global/absolute in both modes). An in-memory
 *    seen-set guards every milestone against re-firing.
 *
 * Settings and instance configs are re-read on every handled event, so target,
 * mode and interval changes are picked up on the next event of the stream.
 * Drive one projector per channel (the sinks are channel-bound by the wiring).
 */

import type { EventType, Platform } from "../domain/events.js";
import type { AddEventInput } from "../store/event-store.js";

/** Normalized event surface consumed (StreamEvent and AddEventInput fit). */
export interface ProjectableEvent {
  type: EventType;
  platform: Platform;
  channelId: string;
  payload?: Record<string, unknown>;
  at?: string;
}

/** The goals the projector derives counters for (frozen set). */
export type Goal = "followers" | "kicks" | "subs";

/** Absolute-counter current (`total`) vs session growth (`session`). */
export type GoalMode = "total" | "session";

/** The goal part of a widget instance config (`widget.<id>.config.goal`). */
export interface GoalInstanceConfig {
  /** Target override (finite positive number or numeric string). */
  target?: number | string;
  /** Counting mode override; anything else falls back to the goal default. */
  mode?: GoalMode;
}

export interface GoalProjectorOptions {
  /** The store's settings reader (target and interval settings). */
  getSetting(key: string): string | undefined;
  /**
   * Effective per-goal config merged from widget instance configs by the app
   * wiring (absent = settings targets + T10 default semantics).
   */
  getGoalConfig?(goal: Goal): GoalInstanceConfig | undefined;
  /** Sink for derived goal counters (wired to `counter_update` events). */
  emitCounter(name: string, value: number): void;
  /** Sink for milestone events. */
  emitEvent(input: AddEventInput): void;
  /** Clock for emitted milestone timestamps. */
  now(): Date;
}

export type MilestoneKind = "goal_reached" | "every_n";

export type MilestonePayload = {
  kind: MilestoneKind;
  goal: string;
  value: number;
  target?: number;
};

/** The goals the settings define targets for, in emission order. */
const GOALS: readonly Goal[] = ["followers", "kicks", "subs"];

/** Default counting mode per goal: T10 semantics when nothing configures it. */
const DEFAULT_MODE: Record<Goal, GoalMode> = {
  followers: "total",
  kicks: "session", // the "stream Kicks" goal has always been stream-scoped
  subs: "total",
};

const DEFAULT_FOLLOWERS_EVERY = 100;

/** Finite number from a number or numeric string; undefined otherwise. */
function toFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/** A goal target: a finite number > 0 (settings string or config number). */
function parseTarget(raw: number | string | undefined): number | undefined {
  const value = toFiniteNumber(raw);
  if (value === undefined || value <= 0) return undefined;
  return value;
}

/** The milestone interval: a finite number >= 1, defaulting to 100. */
function parseEveryN(raw: string | undefined): number {
  const value = toFiniteNumber(raw);
  if (value === undefined || value < 1) return DEFAULT_FOLLOWERS_EVERY;
  return Math.floor(value);
}

export class GoalProjector {
  #options: GoalProjectorOptions;
  /** Absolute-counter currents per goal (`total` mode; never reset). */
  #total = new Map<Goal, number>();
  /** Session-counter currents per goal (`session` mode; reset on stream_up). */
  #session = new Map<Goal, number>();
  /** Donation accumulation across streams (explicit `total` for Kicks). */
  #kicksTotal: number | undefined;
  /** Donation accumulation, stream-scoped (the T10 default Kicks source). */
  #kicksSession: number | undefined;
  /** Last emitted value per `goal_<g>_<current|target>` counter. */
  #lastEmitted = new Map<string, number>();
  /** Milestone keys already fired (in-memory re-fire guard). */
  #seen = new Set<string>();
  /** Previous followers value for every-N threshold crossing detection. */
  #followersPrev: number | undefined;

  constructor(options: GoalProjectorOptions) {
    this.#options = options;
  }

  /** Feeds one normalized event through the projection. */
  handle(event: ProjectableEvent): void {
    this.#ingest(event);
    this.#evaluate(event);
  }

  #ingest(event: ProjectableEvent): void {
    const payload = event.payload ?? {};
    if (event.type === "counter_update") {
      const name = payload["counter"];
      const value = toFiniteNumber(payload["value"]);
      if (value === undefined) return;
      if (name === "followers") this.#total.set("followers", value);
      else if (name === "subs_active") this.#total.set("subs", value);
      else if (name === "follows_stream") this.#session.set("followers", value);
      else if (name === "subs_stream") this.#session.set("subs", value);
      else if (name === "kicks_stream") this.#session.set("kicks", value);
    } else if (event.type === "donation") {
      const amount = toFiniteNumber(payload["amount"]);
      if (amount === undefined || amount < 0) return;
      this.#kicksTotal = (this.#kicksTotal ?? 0) + amount;
      this.#kicksSession = (this.#kicksSession ?? 0) + amount;
    } else if (event.type === "stream_up") {
      // Stream-scoped state resets: the session counters and the stream-scoped
      // Kicks accumulator; total-mode state (and its milestones) holds.
      this.#session.set("followers", 0);
      this.#session.set("kicks", 0);
      this.#session.set("subs", 0);
      this.#kicksSession = 0;
      for (const goal of GOALS) {
        if (!this.#isStreamScoped(goal)) continue;
        for (const key of [...this.#seen]) {
          if (key.startsWith(`goal_reached:${goal}:`)) this.#seen.delete(key);
        }
      }
    }
  }

  /** Explicit instance mode when valid; the goal default otherwise. */
  #modeOf(goal: Goal): GoalMode {
    const mode = this.#options.getGoalConfig?.(goal)?.mode;
    return mode === "total" || mode === "session" ? mode : DEFAULT_MODE[goal];
  }

  /** Whether the goal's current resets on `stream_up` (its milestones re-arm). */
  #isStreamScoped(goal: Goal): boolean {
    return this.#modeOf(goal) === "session";
  }

  /**
   * The goal's current value from the mode's source. Explicit `session` reads
   * the session counter; explicit `total` the absolute one (Kicks accumulate
   * donations — no absolute Kicks counter exists); without an instance mode
   * the T10 default sources hold (Kicks accumulation is stream-scoped).
   */
  #currentFor(goal: Goal): number | undefined {
    const explicit = this.#options.getGoalConfig?.(goal)?.mode;
    if (explicit === "session") return this.#session.get(goal);
    if (explicit === "total") return goal === "kicks" ? this.#kicksTotal : this.#total.get(goal);
    return goal === "kicks" ? this.#kicksSession : this.#total.get(goal);
  }

  #evaluate(event: ProjectableEvent): void {
    for (const goal of GOALS) {
      const config = this.#options.getGoalConfig?.(goal);
      const target =
        parseTarget(config?.target) ??
        parseTarget(this.#options.getSetting(`goal.${goal}.target`));
      if (target === undefined) continue; // no target: never invent one
      const current = this.#currentFor(goal);

      this.#emitCounter(`goal_${goal}_current`, current);
      this.#emitCounter(`goal_${goal}_target`, target);

      if (current !== undefined && current >= target) {
        this.#fire(event, `goal_reached:${goal}:${target}`, {
          kind: "goal_reached",
          goal,
          value: current,
          target,
        });
      }
    }

    this.#evaluateEveryN(event);
  }

  /** Fires every `goal.milestones.followers_every`-th follower crossing. */
  #evaluateEveryN(event: ProjectableEvent): void {
    // Global milestones: absolute follower thresholds in both modes.
    const current = this.#total.get("followers");
    const prev = this.#followersPrev;
    if (current === undefined) return;
    if (prev === undefined) {
      // First observation is the baseline: historical thresholds never replay.
      this.#followersPrev = current;
      return;
    }
    if (current > prev) {
      const step = parseEveryN(this.#options.getSetting("goal.milestones.followers_every"));
      const first = Math.floor(prev / step) + 1;
      const last = Math.floor(current / step);
      for (let k = first; k <= last; k += 1) {
        const threshold = k * step;
        this.#fire(event, `every_n:followers:${threshold}`, {
          kind: "every_n",
          goal: "followers",
          value: threshold,
        });
      }
    }
    this.#followersPrev = current;
  }

  /** Emits one goal counter when its value changed since the last emission. */
  #emitCounter(name: string, value: number | undefined): void {
    if (value === undefined) return;
    if (this.#lastEmitted.get(name) === value) return;
    this.#lastEmitted.set(name, value);
    this.#options.emitCounter(name, value);
  }

  /** Emits one milestone event unless its key was already seen. */
  #fire(event: ProjectableEvent, key: string, payload: MilestonePayload): void {
    if (this.#seen.has(key)) return;
    this.#seen.add(key);
    this.#options.emitEvent({
      platform: event.platform,
      channelId: event.channelId,
      type: "milestone",
      payload: { ...payload },
      at: this.#options.now().toISOString(),
    });
  }
}
