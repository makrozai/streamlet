import { describe, expect, it } from "vitest";
import { sampleEventsForWidget } from "../../src/app/simulate.js";

describe("sampleEventsForWidget (Probar / auto-seed)", () => {
  it("builds a follow event for the follow alert/pill", () => {
    const events = sampleEventsForWidget("alert-follow", "42");
    expect(events[0]?.type).toBe("follow");
    expect(events[0]?.channelId).toBe("42");
    expect(events[0]?.actor?.name).toBeTruthy();
  });

  it("maps the six alert types to their event types", () => {
    expect(sampleEventsForWidget("alert-sub", "42")[0]?.type).toBe("subscription");
    expect(sampleEventsForWidget("alert-gift", "42")[0]?.type).toBe("gift");
    expect(sampleEventsForWidget("alert-donation", "42")[0]?.type).toBe("donation");
    expect(sampleEventsForWidget("alert-redeem", "42")[0]?.type).toBe("redeem");
    expect(sampleEventsForWidget("alert-host", "42")[0]?.type).toBe("host");
  });

  it("seeds goal current/target counters with the configured target", () => {
    const events = sampleEventsForWidget("goal-followers", "42", 1000);
    const byName = new Map(events.map((e) => [String(e.payload.counter), e.payload.value]));
    expect(byName.get("goal_followers_target")).toBe(1000);
    expect(Number(byName.get("goal_followers_current"))).toBeGreaterThan(0);
    expect(Number(byName.get("goal_followers_current"))).toBeLessThanOrEqual(1000);
  });

  it("falls back to a sample target when none is configured", () => {
    const events = sampleEventsForWidget("goal-subs", "42");
    expect(events.some((e) => e.payload.counter === "goal_subs_target")).toBe(true);
  });

  it("seeds counters, viewers and lists", () => {
    expect(sampleEventsForWidget("session-counters", "42").length).toBeGreaterThan(3);
    expect(sampleEventsForWidget("viewers-uptime", "42").length).toBeGreaterThan(1);
    const donors = sampleEventsForWidget("top-donors", "42").find(
      (e) => e.payload.counter === "top_donors_stream",
    );
    expect(typeof donors?.payload.value).toBe("string");
    expect(String(donors?.payload.value)).toContain("LunaNeko");
  });

  it("seeds a live stream so uptime, title and category derive", () => {
    const byName = new Map(
      sampleEventsForWidget("viewers-uptime", "42").map((e) => [
        String(e.payload.counter),
        e.payload.value,
      ]),
    );
    expect(byName.get("stream_is_live")).toBe(true);
    expect(typeof byName.get("stream_started_at")).toBe("string");
    expect(byName.get("stream_title")).toBeTruthy();
    expect(byName.get("stream_category")).toBeTruthy();
  });

  it("covers chat, poll and pin", () => {
    expect(sampleEventsForWidget("chat-overlay", "42")[0]?.type).toBe("chat");
    expect(sampleEventsForWidget("poll-overlay", "42")[0]?.type).toBe("poll");
    expect(sampleEventsForWidget("pin-banner", "42")[0]?.type).toBe("pin");
  });

  it("returns an empty list for types without a sample", () => {
    expect(sampleEventsForWidget("custom", "42")).toEqual([]);
  });
});
