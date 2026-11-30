import { describe, expect, it } from "vitest";
import { seedDemoChannel } from "../../src/app/demo-seed.js";
import { DEMO_CHANNEL } from "../../src/domain/demo-channel.js";
import type { StreamEvent } from "../../src/domain/events.js";
import type { AddEventInput } from "../../src/store/event-store.js";

function fakeStore() {
  const events: AddEventInput[] = [];
  const cleared: string[] = [];
  return {
    events,
    cleared,
    store: {
      clearChannel(channelId: string) {
        cleared.push(channelId);
      },
      addEvent(input: AddEventInput): StreamEvent {
        events.push(input);
        return { ...input, id: `id-${events.length}` } as StreamEvent;
      },
    },
  };
}

describe("seedDemoChannel", () => {
  it("clears the reserved demo channel before seeding", () => {
    const { store, cleared } = fakeStore();
    seedDemoChannel({ store, channelId: DEMO_CHANNEL });
    expect(cleared).toEqual([DEMO_CHANNEL]);
  });

  it("seeds data for pills, goals, counters, lists and tops", () => {
    const { store, events } = fakeStore();
    seedDemoChannel({ store, channelId: DEMO_CHANNEL, targetFor: () => 250 });

    const types = new Set(events.map((e) => e.type));
    expect(types.has("follow")).toBe(true);
    expect(types.has("subscription")).toBe(true);
    expect(types.has("donation")).toBe(true);

    const counters = new Map(
      events
        .filter((e) => e.type === "counter_update")
        .map((e) => [String(e.payload?.counter), e.payload?.value]),
    );
    expect(counters.get("goal_followers_target")).toBe(250);
    expect(typeof counters.get("viewers")).toBe("number");
    expect(String(counters.get("top_donors_stream"))).toContain("LunaNeko");
    expect(String(counters.get("list_followers"))).toContain("LunaNeko");
  });

  it("writes each distinct sample once with monotonic timestamps", () => {
    const { store, events } = fakeStore();
    const count = seedDemoChannel({ store, channelId: DEMO_CHANNEL });

    expect(events).toHaveLength(count);
    const keys = events.map(
      (e) => `${e.type}|${JSON.stringify(e.payload)}|${JSON.stringify(e.actor ?? null)}`,
    );
    expect(new Set(keys).size).toBe(keys.length);

    const times = events.map((e) => Date.parse(String(e.at)));
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });
});
