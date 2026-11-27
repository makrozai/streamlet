/**
 * GoalProjector (T10, specs S3/S4): derives `goal_<g>_current` /
 * `goal_<g>_target` counters from the normalized event stream and emits
 * `milestone` events feeding the swc:on.milestone hook.
 *
 * Pinned semantics (parent-frozen):
 * - goal targets come from settings `goal.<g>.target`; a missing or invalid
 *   target means NO counters are emitted for that goal (never invented).
 * - current values derive from events: `followers` / `subs_active` from
 *   `counter_update`, Kicks from accumulating `donation` amounts (stream
 *   scoped), `stream_up` resets stream-scoped state.
 * - milestones: `goal_reached` once per (goal, target) and `every_n` follower
 *   thresholds (settings `goal.milestones.followers_every`, default 100),
 *   guarded by an in-memory seen-set.
 */

import { describe, expect, it } from "vitest";
import {
  GoalProjector,
  type GoalInstanceConfig,
  type ProjectableEvent,
} from "../../src/projection/goal-projector.js";
import type { AddEventInput } from "../../src/store/event-store.js";

const NOW = new Date("2026-11-26T12:00:00.000Z");
const NOW_ISO = NOW.toISOString();

interface Harness {
  projector: GoalProjector;
  /** Emitted counters as "name=value" strings, in emission order. */
  counters: string[];
  events: AddEventInput[];
  settings: Map<string, string>;
}

function harness(
  initialSettings: Record<string, string> = {},
  configs: Partial<Record<"followers" | "kicks" | "subs", GoalInstanceConfig>> = {},
): Harness {
  const counters: string[] = [];
  const events: AddEventInput[] = [];
  const settings = new Map(Object.entries(initialSettings));
  const projector = new GoalProjector({
    getSetting: (key) => settings.get(key),
    getGoalConfig: (goal) => configs[goal],
    emitCounter: (name, value) => {
      counters.push(`${name}=${value}`);
    },
    emitEvent: (input) => {
      events.push(input);
    },
    now: () => NOW,
  });
  return { projector, counters, events, settings };
}

function counterEvent(counter: string, value: number | string): ProjectableEvent {
  return {
    platform: "kick",
    channelId: "ch1",
    type: "counter_update",
    payload: { counter, value },
    at: "2026-11-26T11:59:00.000Z",
  };
}

function donationEvent(amount: number | string | undefined): ProjectableEvent {
  return {
    platform: "kick",
    channelId: "ch1",
    type: "donation",
    payload: amount === undefined ? {} : { amount },
    at: "2026-11-26T11:59:30.000Z",
  };
}

function streamUpEvent(): ProjectableEvent {
  return {
    platform: "kick",
    channelId: "ch1",
    type: "stream_up",
    payload: { created_at: "2026-11-26T10:00:00.000Z" },
    at: "2026-11-26T10:00:00.000Z",
  };
}

describe("GoalProjector — goal counters", () => {
  it("emits no goal counters when the goal has no target in settings", () => {
    const h = harness();
    h.projector.handle(counterEvent("followers", 430));
    h.projector.handle(counterEvent("subs_active", 12));
    h.projector.handle(donationEvent(50));
    expect(h.counters).toEqual([]);
    expect(h.events).toEqual([]);
  });

  it("tracks derived inputs from the event stream and emits counters on change", () => {
    const h = harness({
      "goal.followers.target": "1000",
      "goal.kicks.target": "500",
      "goal.subs.target": "50",
    });

    // First event: every configured target is emitted once, plus the current
    // value the event derived (numeric strings are accepted).
    h.projector.handle(counterEvent("followers", "430"));
    expect(h.counters).toEqual([
      "goal_followers_current=430",
      "goal_followers_target=1000",
      "goal_kicks_target=500",
      "goal_subs_target=50",
    ]);

    // Donation amounts accumulate into the stream Kicks goal.
    h.projector.handle(donationEvent(50));
    h.projector.handle(donationEvent("25"));
    h.projector.handle(donationEvent(undefined)); // no amount: ignored
    expect(h.counters.slice(4)).toEqual(["goal_kicks_current=50", "goal_kicks_current=75"]);

    h.projector.handle(counterEvent("subs_active", 12));
    expect(h.counters.slice(6)).toEqual(["goal_subs_current=12"]);

    // Repeated and invalid inputs never re-emit.
    const before = h.counters.length;
    h.projector.handle(counterEvent("followers", 430));
    h.projector.handle(counterEvent("followers", "not-a-number"));
    h.projector.handle(counterEvent("viewers", 88));
    expect(h.counters.length).toBe(before);
    expect(h.events).toEqual([]);
  });

  it("picks up settings changes on the next handled event", () => {
    const h = harness({ "goal.followers.target": "500" });
    h.projector.handle(counterEvent("followers", 430));
    expect(h.counters).toEqual([
      "goal_followers_current=430",
      "goal_followers_target=500",
    ]);

    h.settings.set("goal.followers.target", "750");
    h.projector.handle(counterEvent("followers", 440));
    expect(h.counters.slice(2)).toEqual([
      "goal_followers_current=440",
      "goal_followers_target=750",
    ]);

    // Removed target: nothing is emitted for the goal anymore.
    h.settings.delete("goal.followers.target");
    h.projector.handle(counterEvent("followers", 460));
    expect(h.counters.length).toBe(4);

    // Invalid targets are missing targets (never invented).
    for (const bad of ["", "not-a-number", "0", "-5"]) {
      h.settings.set("goal.followers.target", bad);
      h.projector.handle(counterEvent("followers", 470));
    }
    expect(h.counters.length).toBe(4);
    expect(h.events).toEqual([]);
  });

  it("emits goal_kicks_current 0 when stream_up resets the stream-scoped goal", () => {
    const h = harness({ "goal.kicks.target": "1000" });
    h.projector.handle(donationEvent(300));
    expect(h.counters).toEqual(["goal_kicks_current=300", "goal_kicks_target=1000"]);

    h.projector.handle(streamUpEvent());
    expect(h.counters.slice(2)).toEqual(["goal_kicks_current=0"]);
  });
});

describe("GoalProjector — milestones", () => {
  it("fires goal_reached once when the goal is reached", () => {
    // A large every-N interval isolates goal_reached from every_n crossings.
    const h = harness({
      "goal.followers.target": "500",
      "goal.milestones.followers_every": "10000",
    });
    h.projector.handle(counterEvent("followers", 499));
    expect(h.events).toEqual([]);

    h.projector.handle(counterEvent("followers", 500));
    expect(h.events).toEqual([
      {
        platform: "kick",
        channelId: "ch1",
        type: "milestone",
        payload: { kind: "goal_reached", goal: "followers", value: 500, target: 500 },
        at: NOW_ISO,
      },
    ]);

    // The same milestone never re-fires (in-memory seen-set guard).
    h.projector.handle(counterEvent("followers", 510));
    h.projector.handle(counterEvent("followers", 490));
    h.projector.handle(counterEvent("followers", 520));
    expect(h.events.length).toBe(1);
  });

  it("fires goal_reached once when the goal is already reached at the first observation", () => {
    const h = harness({
      "goal.followers.target": "500",
      "goal.milestones.followers_every": "10000",
    });
    h.projector.handle(counterEvent("followers", 600));
    expect(h.events).toEqual([
      {
        platform: "kick",
        channelId: "ch1",
        type: "milestone",
        payload: { kind: "goal_reached", goal: "followers", value: 600, target: 500 },
        at: NOW_ISO,
      },
    ]);
    h.projector.handle(counterEvent("followers", 700));
    expect(h.events.length).toBe(1);
  });

  it("fires every-N follower milestones once per threshold (seen-set guard)", () => {
    const h = harness({ "goal.milestones.followers_every": "100" });

    // First observation is the baseline: historical thresholds never replay.
    h.projector.handle(counterEvent("followers", 50));
    expect(h.events).toEqual([]);

    // 50 -> 250 crosses the 100 and 200 thresholds.
    h.projector.handle(counterEvent("followers", 250));
    expect(h.events).toEqual([
      {
        platform: "kick",
        channelId: "ch1",
        type: "milestone",
        payload: { kind: "every_n", goal: "followers", value: 100 },
        at: NOW_ISO,
      },
      {
        platform: "kick",
        channelId: "ch1",
        type: "milestone",
        payload: { kind: "every_n", goal: "followers", value: 200 },
        at: NOW_ISO,
      },
    ]);

    // Dips and re-crossings never re-fire an already-seen threshold.
    h.projector.handle(counterEvent("followers", 250));
    h.projector.handle(counterEvent("followers", 180));
    h.projector.handle(counterEvent("followers", 250));
    expect(h.events.length).toBe(2);

    h.projector.handle(counterEvent("followers", 310));
    expect(h.events.length).toBe(3);
    expect(h.events[2]?.payload).toEqual({ kind: "every_n", goal: "followers", value: 300 });
  });

  it("defaults the followers milestone interval to 100", () => {
    const h = harness();
    h.projector.handle(counterEvent("followers", 50));
    h.projector.handle(counterEvent("followers", 150));
    expect(h.events.length).toBe(1);
    expect(h.events[0]?.payload).toEqual({ kind: "every_n", goal: "followers", value: 100 });

    // Invalid interval settings fall back to the default too.
    const h2 = harness({ "goal.milestones.followers_every": "not-a-number" });
    h2.projector.handle(counterEvent("followers", 50));
    h2.projector.handle(counterEvent("followers", 150));
    expect(h2.events.length).toBe(1);
    expect(h2.events[0]?.payload).toEqual({ kind: "every_n", goal: "followers", value: 100 });
  });

  it("re-arms goal_reached for the stream-scoped Kicks goal on stream_up", () => {
    const h = harness({ "goal.kicks.target": "1000" });
    h.projector.handle(donationEvent(600));
    h.projector.handle(donationEvent(500));
    expect(h.events).toEqual([
      {
        platform: "kick",
        channelId: "ch1",
        type: "milestone",
        payload: { kind: "goal_reached", goal: "kicks", value: 1100, target: 1000 },
        at: NOW_ISO,
      },
    ]);

    h.projector.handle(streamUpEvent());
    expect(h.events.length).toBe(1);

    // New session: the milestone is a new one and fires again.
    h.projector.handle(donationEvent(1000));
    expect(h.events.length).toBe(2);
    expect(h.events[1]?.payload).toEqual({
      kind: "goal_reached",
      goal: "kicks",
      value: 1000,
      target: 1000,
    });
  });

  it("keeps global follower milestones seen across stream_up", () => {
    const h = harness({ "goal.milestones.followers_every": "100" });
    h.projector.handle(counterEvent("followers", 50));
    h.projector.handle(counterEvent("followers", 150));
    expect(h.events.length).toBe(1);

    h.projector.handle(streamUpEvent());
    h.projector.handle(counterEvent("followers", 150));
    expect(h.events.length).toBe(1);
  });
});

describe("GoalProjector — instance goal config (mode total vs session)", () => {
  it("session mode counts the session counter and ignores the absolute one", () => {
    const h = harness({ "goal.followers.target": "1000" }, {
      followers: { target: 100, mode: "session" },
    });
    h.projector.handle(counterEvent("followers", 999)); // absolute counter: not the source
    expect(h.counters).toEqual(["goal_followers_target=100"]);

    h.projector.handle(counterEvent("follows_stream", 37));
    expect(h.counters.slice(1)).toEqual(["goal_followers_current=37"]);
  });

  it("total mode keeps counting across stream_up and fires goal_reached once", () => {
    const h = harness({}, { kicks: { target: 500, mode: "total" } });
    h.projector.handle(donationEvent(300));
    expect(h.counters).toEqual(["goal_kicks_current=300", "goal_kicks_target=500"]);

    // A stream restart never resets a total goal.
    h.projector.handle(streamUpEvent());
    expect(h.counters.length).toBe(2);

    h.projector.handle(donationEvent(250));
    expect(h.counters.slice(2)).toEqual(["goal_kicks_current=550"]);
    expect(h.events).toEqual([
      {
        platform: "kick",
        channelId: "ch1",
        type: "milestone",
        payload: { kind: "goal_reached", goal: "kicks", value: 550, target: 500 },
        at: NOW_ISO,
      },
    ]);

    h.projector.handle(donationEvent(10));
    expect(h.events.length).toBe(1);
  });

  it("session goals reset to zero and re-arm goal_reached on stream_up", () => {
    const h = harness({}, { followers: { target: 100, mode: "session" } });
    h.projector.handle(counterEvent("follows_stream", 100));
    expect(h.counters).toEqual(["goal_followers_current=100", "goal_followers_target=100"]);
    expect(h.events.length).toBe(1);
    expect(h.events[0]?.payload).toEqual({
      kind: "goal_reached",
      goal: "followers",
      value: 100,
      target: 100,
    });

    h.projector.handle(streamUpEvent());
    expect(h.counters.slice(2)).toEqual(["goal_followers_current=0"]);

    // The new session earns the milestone again (session goal: counter >= target).
    h.projector.handle(counterEvent("follows_stream", 100));
    expect(h.counters.slice(3)).toEqual(["goal_followers_current=100"]);
    expect(h.events.length).toBe(2);
    expect(h.events[1]?.payload).toEqual({
      kind: "goal_reached",
      goal: "followers",
      value: 100,
      target: 100,
    });
  });

  it("session mode for subs uses subs_stream, not subs_active", () => {
    const h = harness({}, { subs: { target: 50, mode: "session" } });
    h.projector.handle(counterEvent("subs_active", 400));
    expect(h.counters).toEqual(["goal_subs_target=50"]);

    h.projector.handle(counterEvent("subs_stream", 12));
    expect(h.counters.slice(1)).toEqual(["goal_subs_current=12"]);

    h.projector.handle(streamUpEvent());
    expect(h.counters.slice(2)).toEqual(["goal_subs_current=0"]);
  });

  it("session mode for kicks reads the kicks_stream counter", () => {
    const h = harness({}, { kicks: { target: 100, mode: "session" } });
    h.projector.handle(counterEvent("kicks_stream", 80));
    expect(h.counters).toEqual(["goal_kicks_current=80", "goal_kicks_target=100"]);

    // The local donation accumulator backs the default/total sources only.
    h.projector.handle(donationEvent(50));
    expect(h.counters.length).toBe(2);

    h.projector.handle(counterEvent("kicks_stream", 130));
    expect(h.counters.slice(2)).toEqual(["goal_kicks_current=130"]);
    expect(h.events.length).toBe(1);
  });

  it("instance targets override the settings target; invalid ones fall back", () => {
    const override = harness({ "goal.followers.target": "1000" }, {
      followers: { target: 100 },
    });
    override.projector.handle(counterEvent("followers", 10));
    expect(override.counters).toEqual(["goal_followers_current=10", "goal_followers_target=100"]);

    const fallback = harness({ "goal.followers.target": "1000" }, {
      followers: { target: -5, mode: "total" },
    });
    fallback.projector.handle(counterEvent("followers", 10));
    expect(fallback.counters).toEqual(["goal_followers_current=10", "goal_followers_target=1000"]);

    // No settings target and an invalid instance target: never invented.
    const bare = harness({}, { followers: { target: 0 } });
    bare.projector.handle(counterEvent("followers", 10));
    expect(bare.counters).toEqual([]);
  });

  it("keeps every-N follower milestones global in session mode", () => {
    const h = harness({ "goal.milestones.followers_every": "100" }, {
      followers: { target: 10000, mode: "session" },
    });
    h.projector.handle(counterEvent("followers", 50)); // absolute baseline
    h.projector.handle(counterEvent("follows_stream", 150));
    expect(h.events).toEqual([]);

    h.projector.handle(counterEvent("followers", 250));
    expect(h.events.map((e) => e.payload)).toEqual([
      { kind: "every_n", goal: "followers", value: 100 },
      { kind: "every_n", goal: "followers", value: 200 },
    ]);
  });
});
