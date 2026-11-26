/**
 * Goal/milestone projection (T10, specs S3/S4).
 *
 * Consumes the normalized event stream and feeds the goal widgets and the
 * `swc:on.milestone` hook with data derived from it:
 *
 *  - goal current values derive from events — `followers` / `subs_active`
 *    from `counter_update` payloads, the stream Kicks goal from accumulating
 *    `donation` amounts (stream-scoped), `stream_up` resets stream-scoped
 *    state;
 *  - goal targets live in settings (`goal.followers.target`,
 *    `goal.kicks.target`, `goal.subs.target`) — a missing or invalid target
 *    means NO counters are emitted for that goal (never invented);
 *  - counters follow the frozen bridge naming (`swc:goal.<g>.<f>` resolves to
 *    `goal_<g>_<f>`; `percent`/`remaining` are derived client-side), so this
 *    projector emits `goal_<g>_current` and `goal_<g>_target` (numbers) only,
 *    and only when they change;
 *  - milestones are `milestone` events with payload
 *    `{ kind: "goal_reached" | "every_n", goal, value, target? }`: a
 *    `goal_reached` per (goal, target) reached, and `every_n` follower
 *    thresholds (`goal.milestones.followers_every`, default 100; `value` is
 *    the threshold crossed). An in-memory seen-set guards every milestone
 *    against re-firing; `stream_up` re-arms the stream-scoped Kicks goal.
 *
 * Settings are re-read on every handled event, so target and interval changes
 * are picked up on the next event of the stream. Drive one projector per
 * channel (the sinks are channel-bound by the wiring).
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

export interface GoalProjectorOptions {
  /** The store's settings reader (target and interval settings). */
  getSetting(key: string): string | undefined;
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
const GOALS = ["followers", "kicks", "subs"] as const;
type Goal = (typeof GOALS)[number];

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

/** A goal target: a settings string holding a finite number > 0. */
function parseTarget(raw: string | undefined): number | undefined {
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
  /** Derived current value per goal (absent until an input arrived). */
  #current = new Map<Goal, number>();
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
      if (name === "followers") this.#current.set("followers", value);
      else if (name === "subs_active") this.#current.set("subs", value);
    } else if (event.type === "donation") {
      const amount = toFiniteNumber(payload["amount"]);
      if (amount === undefined || amount < 0) return;
      this.#current.set("kicks", (this.#current.get("kicks") ?? 0) + amount);
    } else if (event.type === "stream_up") {
      // Session reset for stream-scoped goals: the Kicks accumulator and its
      // goal_reached milestone re-arm; global state (followers, subs) holds.
      this.#current.set("kicks", 0);
      for (const key of [...this.#seen]) {
        if (key.startsWith("goal_reached:kicks:")) this.#seen.delete(key);
      }
    }
  }

  #evaluate(event: ProjectableEvent): void {
    for (const goal of GOALS) {
      const target = parseTarget(this.#options.getSetting(`goal.${goal}.target`));
      if (target === undefined) continue; // no target: never invent one
      const current = this.#current.get(goal);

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
    const current = this.#current.get("followers");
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
