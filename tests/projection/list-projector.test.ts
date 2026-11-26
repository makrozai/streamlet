/**
 * ListProjector (T9) — behavior tests for the data feed behind the
 * last-n-lists / top-donors / session-counters widgets.
 *
 * Frozen contracts pinned here:
 * - `list_<x>` / `top_<x>` counters carry JSON.stringify of the entries array;
 *   session counters are plain numbers.
 * - Entry shapes mirror the bridge's list accumulation exactly (see
 *   bridge-core LIST_FEEDS): {name, at}, donors {name, at, amount},
 *   bans {user, reason, at}; top entries {name, amount}.
 * - Lists are newest-first, capped at 50, per channel. Session counters reset
 *   on `stream_up`, and so do the `top_donors_stream` session board and
 *   `viewers_peak`. Emissions happen only when a value actually changes.
 * - `top_donors_stream` aggregates donation amounts per session (design rule:
 *   `*_stream` lists use our stream sessions); the weekly/monthly boards ride
 *   `leaderboard_update` arrays in server rank order.
 * - `viewers_peak` tracks the session max of `viewers` values seen on
 *   `counter_update` inputs; non-numeric values never set a peak.
 */

import { describe, expect, it } from "vitest";
import { ListProjector } from "../../src/projection/list-projector.js";
import type { AddEventInput } from "../../src/store/event-store.js";

type Emission = [name: string, value: string | number];

interface Harness {
  projector: ListProjector;
  emitted: Emission[];
  at: (name: string) => string | number | undefined;
  json: (name: string) => unknown[];
}

function harness(options?: { now?: string }): Harness {
  const emitted: Emission[] = [];
  const projector = new ListProjector({
    emit: (name, value) => {
      emitted.push([name, value]);
    },
    clock: () => new Date(options?.now ?? "2026-11-26T12:00:00.000Z"),
  });
  return {
    projector,
    emitted,
    at: (name) => {
      for (let i = emitted.length - 1; i >= 0; i -= 1) {
        if (emitted[i]?.[0] === name) return emitted[i]?.[1];
      }
      return undefined;
    },
    json: (name) => {
      const value = emitted
        .slice()
        .reverse()
        .find(([n]) => n === name)?.[1];
      expect(typeof value, `counter ${name} emitted as a JSON string`).toBe("string");
      const parsed: unknown = JSON.parse(String(value));
      expect(Array.isArray(parsed), `counter ${name} carries a JSON array`).toBe(true);
      return parsed as unknown[];
    },
  };
}

function ev(input: Partial<AddEventInput> & { type: AddEventInput["type"] }): AddEventInput {
  return {
    platform: "kick",
    channelId: "chan-1",
    ...input,
  } as AddEventInput;
}

describe("ListProjector — list accumulation", () => {
  it("builds list_followers entries {name, at} newest first from follow events", () => {
    const h = harness();
    h.projector.addEvent(
      ev({ type: "follow", actor: { name: "LunaNeko" }, at: "2026-11-26T10:00:00Z" }),
    );
    expect(h.json("list_followers")).toEqual([{ name: "LunaNeko", at: "2026-11-26T10:00:00Z" }]);

    h.projector.addEvent(
      ev({ type: "follow", actor: { name: "FanOne" }, at: "2026-11-26T10:05:00Z" }),
    );
    expect(h.json("list_followers")).toEqual([
      { name: "FanOne", at: "2026-11-26T10:05:00Z" },
      { name: "LunaNeko", at: "2026-11-26T10:00:00Z" },
    ]);
  });

  it("builds list_subs and list_redeems entries {name, at}", () => {
    const h = harness();
    h.projector.addEvent(
      ev({ type: "subscription", actor: { name: "SubFan" }, at: "2026-11-26T11:00:00Z" }),
    );
    h.projector.addEvent(
      ev({
        type: "redeem",
        actor: { name: "Redeemer" },
        payload: { reward: "Hydrate", cost: 500 },
        at: "2026-11-26T11:01:00Z",
      }),
    );
    expect(h.json("list_subs")).toEqual([{ name: "SubFan", at: "2026-11-26T11:00:00Z" }]);
    expect(h.json("list_redeems")).toEqual([{ name: "Redeemer", at: "2026-11-26T11:01:00Z" }]);
  });

  it("builds list_donors entries {name, at, amount} carrying the donation amount", () => {
    const h = harness();
    h.projector.addEvent(
      ev({
        type: "donation",
        actor: { name: "BigTipper" },
        payload: { amount: 12000, gift_name: "Kicks" },
        at: "2026-11-26T10:06:00Z",
      }),
    );
    expect(h.json("list_donors")).toEqual([
      { name: "BigTipper", at: "2026-11-26T10:06:00Z", amount: 12000 },
    ]);
  });

  it("builds list_bans entries {user, reason, at} and skips unban events", () => {
    const h = harness();
    h.projector.addEvent(
      ev({
        type: "moderation",
        actor: { name: "Spammer" },
        payload: { action: "ban", user: "Spammer", reason: "spam" },
        at: "2026-11-26T10:10:00Z",
      }),
    );
    expect(h.json("list_bans")).toEqual([
      { user: "Spammer", reason: "spam", at: "2026-11-26T10:10:00Z" },
    ]);

    const before = h.emitted.length;
    h.projector.addEvent(
      ev({
        type: "moderation",
        actor: { name: "Spammer" },
        payload: { action: "unban", user: "Spammer" },
        at: "2026-11-26T10:20:00Z",
      }),
    );
    expect(h.emitted.length).toBe(before);
    expect(h.json("list_bans")).toEqual([
      { user: "Spammer", reason: "spam", at: "2026-11-26T10:10:00Z" },
    ]);
  });

  it("renders ban reason as an empty string until a source provides payload.reason", () => {
    const h = harness();
    h.projector.addEvent(
      ev({
        type: "moderation",
        actor: { name: "QuietOne" },
        payload: { action: "ban" },
        at: "2026-11-26T10:11:00Z",
      }),
    );
    expect(h.json("list_bans")).toEqual([
      { user: "QuietOne", reason: "", at: "2026-11-26T10:11:00Z" },
    ]);
  });

  it("caps every list at 50 entries, dropping the oldest", () => {
    const h = harness();
    for (let i = 0; i < 55; i += 1) {
      h.projector.addEvent(
        ev({
          type: "follow",
          actor: { name: `fan-${i}` },
          at: `2026-11-26T10:${String(i % 60).padStart(2, "0")}:00Z`,
        }),
      );
    }
    const entries = h.json("list_followers");
    expect(entries.length).toBe(50);
    expect(entries[0]).toEqual({ name: "fan-54", at: "2026-11-26T10:54:00Z" });
    expect(entries[49]).toEqual({ name: "fan-5", at: "2026-11-26T10:05:00Z" });
  });

  it("fills missing event timestamps from the injectable clock", () => {
    const h = harness({ now: "2026-11-26T09:30:00.000Z" });
    h.projector.addEvent(ev({ type: "follow", actor: { name: "ClockFan" } }));
    expect(h.json("list_followers")).toEqual([
      { name: "ClockFan", at: "2026-11-26T09:30:00.000Z" },
    ]);
  });
});

describe("ListProjector — session counters", () => {
  it("counts follows, subs, gifts and redeems per event and chat messages per message", () => {
    const h = harness();
    h.projector.addEvent(ev({ type: "follow", actor: { name: "a" } }));
    h.projector.addEvent(ev({ type: "follow", actor: { name: "b" } }));
    h.projector.addEvent(ev({ type: "subscription", actor: { name: "c" } }));
    h.projector.addEvent(ev({ type: "gift", actor: { name: "d" }, payload: { count: 10 } }));
    h.projector.addEvent(ev({ type: "redeem", actor: { name: "e" }, payload: {} }));
    h.projector.addEvent(ev({ type: "chat", actor: { name: "f" }, payload: {} }));
    h.projector.addEvent(ev({ type: "chat", actor: { name: "g" }, payload: {} }));

    expect(h.at("follows_stream")).toBe(2);
    expect(h.at("subs_stream")).toBe(1);
    expect(h.at("gifts_stream")).toBe(1);
    expect(h.at("redeems_stream")).toBe(1);
    expect(h.at("chat_messages_stream")).toBe(2);
  });

  it("sums kicks_stream from donation amounts", () => {
    const h = harness();
    h.projector.addEvent(
      ev({ type: "donation", actor: { name: "a" }, payload: { amount: 100 } }),
    );
    h.projector.addEvent(
      ev({ type: "donation", actor: { name: "b" }, payload: { amount: 250 } }),
    );
    expect(h.at("kicks_stream")).toBe(350);
  });

  it("resets every session counter to 0 on stream_up but keeps the lists", () => {
    const h = harness();
    h.projector.addEvent(ev({ type: "follow", actor: { name: "a" }, at: "2026-11-26T10:00:00Z" }));
    h.projector.addEvent(ev({ type: "subscription", actor: { name: "b" } }));
    h.projector.addEvent(ev({ type: "gift", actor: { name: "c" } }));
    h.projector.addEvent(ev({ type: "donation", actor: { name: "d" }, payload: { amount: 5 } }));
    h.projector.addEvent(ev({ type: "redeem", actor: { name: "e" } }));
    h.projector.addEvent(ev({ type: "chat", actor: { name: "f" } }));

    h.projector.addEvent(ev({ type: "stream_up", payload: {} }));

    for (const name of [
      "follows_stream",
      "subs_stream",
      "gifts_stream",
      "kicks_stream",
      "redeems_stream",
      "chat_messages_stream",
    ]) {
      expect(h.at(name), `${name} reset`).toBe(0);
    }
    expect(h.json("list_followers")).toEqual([
      { name: "a", at: "2026-11-26T10:00:00Z" },
    ]);
  });

  it("emits nothing on stream_up when all session counters are already zero", () => {
    const h = harness();
    h.projector.addEvent(ev({ type: "follow", actor: { name: "a" }, at: "2026-11-26T10:00:00Z" }));
    h.projector.addEvent(ev({ type: "stream_up", payload: {} }));
    const afterReset = h.emitted.length;

    h.projector.addEvent(ev({ type: "stream_up", payload: {} }));
    expect(h.emitted.length).toBe(afterReset);
  });
});

describe("ListProjector — leaderboard arrays", () => {
  it("ignores bare leaderboard arrays: top_donors_stream is session-aggregated, not fed by boards", () => {
    const h = harness();
    h.projector.addEvent(
      ev({
        type: "leaderboard_update",
        payload: {
          leaderboard: [
            { user_id: 555, username: "LunaNeko", quantity: 12000 },
            { user_id: 556, username: "FanOne", quantity: 500 },
          ],
        },
      }),
    );
    expect(h.emitted.some(([name]) => name === "top_donors_stream")).toBe(false);
  });

  it("maps kicks weekly/monthly boards to top_donors_weekly / top_donors_monthly", () => {
    const h = harness();
    h.projector.addEvent(
      ev({
        type: "leaderboard_update",
        payload: {
          weekly_leaderboard: [{ user_id: 1, username: "WeekTop", quantity: 900 }],
          monthly_leaderboard: [{ user_id: 2, username: "MonthTop", quantity: 9000 }],
        },
      }),
    );
    expect(h.json("top_donors_weekly")).toEqual([{ name: "WeekTop", amount: 900 }]);
    expect(h.json("top_donors_monthly")).toEqual([{ name: "MonthTop", amount: 9000 }]);
  });

  it("maps gifts boards (payload with gifter_id/gifted_quantity) to top_gifters_weekly / top_gifters_monthly", () => {
    const h = harness();
    h.projector.addEvent(
      ev({
        type: "leaderboard_update",
        payload: {
          leaderboard: [{ user_id: 555, username: "LunaNeko", quantity: 10 }],
          weekly_leaderboard: [{ user_id: 555, username: "LunaNeko", quantity: 10 }],
          monthly_leaderboard: [{ user_id: 556, username: "FanOne", quantity: 25 }],
          gifter_id: 555,
          gifted_quantity: 10,
        },
      }),
    );
    expect(h.json("top_gifters_weekly")).toEqual([{ name: "LunaNeko", amount: 10 }]);
    expect(h.json("top_gifters_monthly")).toEqual([{ name: "FanOne", amount: 25 }]);
    // The bare `leaderboard` array has no board counter (no `gifters_stream`,
    // and `donors_stream` is session-aggregated), so it must not leak anywhere.
    expect(h.emitted.some(([name]) => name === "top_donors_stream")).toBe(false);
    expect(h.emitted.some(([name]) => name === "top_gifters_weekly")).toBe(true);
  });

  it("ignores unknown leaderboard array keys and non-record entries", () => {
    const h = harness();
    h.projector.addEvent(
      ev({
        type: "leaderboard_update",
        payload: {
          all_time_leaderboard: [{ username: "Never", quantity: 1 }],
          weekly_leaderboard: [null, "junk", { username: "Kept", quantity: 7 }],
        },
      }),
    );
    expect(h.emitted.map(([name]) => name)).toEqual(["top_donors_weekly"]);
    expect(h.json("top_donors_weekly")).toEqual([{ name: "Kept", amount: 7 }]);
  });
});

describe("ListProjector — top_donors_stream session board", () => {
  it("sums donation amounts per donor and ranks them by total, descending", () => {
    const h = harness();
    h.projector.addEvent(
      ev({ type: "donation", actor: { name: "A" }, payload: { amount: 100 }, at: "2026-11-26T10:00:00Z" }),
    );
    h.projector.addEvent(
      ev({ type: "donation", actor: { name: "B" }, payload: { amount: 250 }, at: "2026-11-26T10:05:00Z" }),
    );
    h.projector.addEvent(
      ev({ type: "donation", actor: { name: "A" }, payload: { amount: 50 }, at: "2026-11-26T10:10:00Z" }),
    );
    expect(h.json("top_donors_stream")).toEqual([
      { name: "B", amount: 250 },
      { name: "A", amount: 150 },
    ]);
  });

  it("breaks ties by the most recent donation, not by arrival order", () => {
    const h = harness();
    h.projector.addEvent(
      ev({ type: "donation", actor: { name: "Early" }, payload: { amount: 100 }, at: "2026-11-26T10:00:00Z" }),
    );
    h.projector.addEvent(
      ev({ type: "donation", actor: { name: "Newest" }, payload: { amount: 100 }, at: "2026-11-26T10:05:00Z" }),
    );
    // Arrives last but its donation happened first: it ranks below both.
    h.projector.addEvent(
      ev({ type: "donation", actor: { name: "Stale" }, payload: { amount: 100 }, at: "2026-11-26T09:00:00Z" }),
    );
    expect(h.json("top_donors_stream")).toEqual([
      { name: "Newest", amount: 100 },
      { name: "Early", amount: 100 },
      { name: "Stale", amount: 100 },
    ]);
  });

  it("resets the board on stream_up and starts the next session fresh", () => {
    const h = harness();
    h.projector.addEvent(
      ev({ type: "donation", actor: { name: "A" }, payload: { amount: 100 }, at: "2026-11-26T10:00:00Z" }),
    );
    h.projector.addEvent(ev({ type: "stream_up", payload: {} }));
    expect(h.json("top_donors_stream")).toEqual([]);

    h.projector.addEvent(
      ev({ type: "donation", actor: { name: "B" }, payload: { amount: 40 }, at: "2026-11-26T11:00:00Z" }),
    );
    expect(h.json("top_donors_stream")).toEqual([{ name: "B", amount: 40 }]);
  });

  it("ignores donations without a numeric amount", () => {
    const h = harness();
    h.projector.addEvent(ev({ type: "donation", actor: { name: "Ghost" }, payload: {} }));
    h.projector.addEvent(
      ev({ type: "donation", actor: { name: "Ghost" }, payload: { amount: "abc" } }),
    );
    expect(h.emitted.some(([name]) => name === "top_donors_stream")).toBe(false);
    // The donors LIST still records them (amount renders empty), unchanged.
    expect(h.json("list_donors")).toEqual([
      { name: "Ghost", at: "2026-11-26T12:00:00.000Z", amount: "abc" },
      { name: "Ghost", at: "2026-11-26T12:00:00.000Z", amount: "" },
    ]);
  });
});

describe("ListProjector — viewers_peak feed", () => {
  function viewer(h: Harness, value: unknown): void {
    h.projector.addEvent(ev({ type: "counter_update", payload: { counter: "viewers", value } }));
  }

  it("rises with higher viewer counts", () => {
    const h = harness();
    viewer(h, 100);
    expect(h.at("viewers_peak")).toBe(100);
    viewer(h, 250);
    expect(h.at("viewers_peak")).toBe(250);
  });

  it("holds the peak across lower viewer counts", () => {
    const h = harness();
    viewer(h, 250);
    const after = h.emitted.length;
    viewer(h, 50);
    viewer(h, 0);
    expect(h.emitted.length).toBe(after);
    expect(h.at("viewers_peak")).toBe(250);
  });

  it("resets with the session on stream_up", () => {
    const h = harness();
    viewer(h, 250);
    h.projector.addEvent(ev({ type: "stream_up", payload: {} }));
    expect(h.at("viewers_peak")).toBe(0);
    viewer(h, 10);
    expect(h.at("viewers_peak")).toBe(10);
  });

  it("ignores non-numeric values and other counter names", () => {
    const h = harness();
    viewer(h, "abc");
    viewer(h, "");
    viewer(h, null);
    viewer(h, undefined);
    viewer(h, true);
    viewer(h, Number.NaN);
    h.projector.addEvent(
      ev({ type: "counter_update", payload: { counter: "followers", value: 3 } }),
    );
    h.projector.addEvent(ev({ type: "counter_update", payload: { counter: "viewers" } }));
    expect(h.emitted.some(([name]) => name === "viewers_peak")).toBe(false);
  });

  it("accepts numeric strings as viewer counts", () => {
    const h = harness();
    viewer(h, "150");
    expect(h.at("viewers_peak")).toBe(150);
  });
});

describe("ListProjector — emit-on-change and isolation", () => {
  it("does not re-emit an identical leaderboard array", () => {
    const h = harness();
    const payload = {
      weekly_leaderboard: [{ user_id: 1, username: "Same", quantity: 10 }],
    };
    h.projector.addEvent(ev({ type: "leaderboard_update", payload }));
    const after = h.emitted.length;
    expect(after).toBe(1);
    h.projector.addEvent(ev({ type: "leaderboard_update", payload }));
    expect(h.emitted.length).toBe(after);
  });

  it("emits nothing for events that change no list or counter", () => {
    const h = harness();
    for (const type of ["raw", "pin", "host", "poll", "counter_update", "milestone", "stream_down"] as const) {
      h.projector.addEvent(ev({ type, payload: { counter: "followers", value: 3 } }));
    }
    expect(h.emitted).toEqual([]);
  });

  it("emits nothing when a list value would not change after a cap-full of identical entries", () => {
    const h = harness();
    for (let i = 0; i < 50; i += 1) {
      h.projector.addEvent(
        ev({ type: "follow", actor: { name: "twin" }, at: "2026-11-26T10:00:00Z" }),
      );
    }
    const listEmits = () => h.emitted.filter(([name]) => name === "list_followers").length;
    const after = listEmits();
    expect(after).toBe(50);
    // 51st identical entry: newest-first prepend + cap trim yields the same
    // list value (the session counter still changes — that emission is fine).
    h.projector.addEvent(
      ev({ type: "follow", actor: { name: "twin" }, at: "2026-11-26T10:00:00Z" }),
    );
    expect(listEmits()).toBe(after);
  });

  it("keeps separate channels fully isolated", () => {
    const h = harness();
    h.projector.addEvent(
      ev({
        type: "follow",
        channelId: "chan-a",
        actor: { name: "A-Fan" },
        at: "2026-11-26T10:00:00Z",
      }),
    );
    expect(h.json("list_followers")).toEqual([{ name: "A-Fan", at: "2026-11-26T10:00:00Z" }]);
    expect(h.at("follows_stream")).toBe(1);

    h.projector.addEvent(
      ev({
        type: "follow",
        channelId: "chan-b",
        actor: { name: "B-Fan" },
        at: "2026-11-26T10:01:00Z",
      }),
    );
    // chan-b starts its own list from scratch: chan-a's entry never leaks in.
    expect(h.json("list_followers")).toEqual([{ name: "B-Fan", at: "2026-11-26T10:01:00Z" }]);
    expect(h.at("follows_stream")).toBe(1);

    // Resetting chan-b zeroes only chan-b's session counter.
    h.projector.addEvent(ev({ type: "stream_up", channelId: "chan-b", payload: {} }));
    expect(h.at("follows_stream")).toBe(0);

    // chan-a's counter kept its own history and continues from 1.
    h.projector.addEvent(
      ev({
        type: "follow",
        channelId: "chan-a",
        actor: { name: "A-Fan-2" },
        at: "2026-11-26T10:02:00Z",
      }),
    );
    expect(h.at("follows_stream")).toBe(2);
    expect(h.json("list_followers")).toEqual([
      { name: "A-Fan-2", at: "2026-11-26T10:02:00Z" },
      { name: "A-Fan", at: "2026-11-26T10:00:00Z" },
    ]);
  });

  it("composes as a sink with the (input: AddEventInput) => void shape", () => {
    const h = harness();
    const sink: (input: AddEventInput) => void = (input) => h.projector.addEvent(input);
    sink({
      platform: "kick",
      channelId: "chan-1",
      type: "follow",
      actor: { name: "Composed" },
      at: "2026-11-26T10:00:00Z",
    });
    expect(h.json("list_followers")).toEqual([{ name: "Composed", at: "2026-11-26T10:00:00Z" }]);
  });
});
