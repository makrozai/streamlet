import { describe, expect, it } from "vitest";
import { sampleEventForWidget } from "../../src/app/simulate.js";

describe("sampleEventForWidget (Probar)", () => {
  it("builds a follow event for the follow alert/pill", () => {
    const e = sampleEventForWidget("alert-follow", "42");
    expect(e?.type).toBe("follow");
    expect(e?.channelId).toBe("42");
    expect(e?.actor?.name).toBeTruthy();
  });

  it("maps the six alert types to their event types", () => {
    expect(sampleEventForWidget("alert-sub", "42")?.type).toBe("subscription");
    expect(sampleEventForWidget("alert-gift", "42")?.type).toBe("gift");
    expect(sampleEventForWidget("alert-donation", "42")?.type).toBe("donation");
    expect(sampleEventForWidget("alert-redeem", "42")?.type).toBe("redeem");
    expect(sampleEventForWidget("alert-host", "42")?.type).toBe("host");
  });

  it("carries sample data the bridge derives from", () => {
    const donation = sampleEventForWidget("alert-donation", "42");
    expect(donation?.payload.amount).toBe(250);
    expect(donation?.payload.tier).toBe("Tier 2");
    const host = sampleEventForWidget("alert-host", "42");
    expect(host?.payload.viewers).toBe(128);
  });

  it("covers chat, poll and pin", () => {
    expect(sampleEventForWidget("chat-overlay", "42")?.type).toBe("chat");
    expect(sampleEventForWidget("poll-overlay", "42")?.type).toBe("poll");
    expect(sampleEventForWidget("pin-banner", "42")?.type).toBe("pin");
  });

  it("returns undefined for types without a sample", () => {
    expect(sampleEventForWidget("goal-followers", "42")).toBeUndefined();
    expect(sampleEventForWidget("session-counters", "42")).toBeUndefined();
    expect(sampleEventForWidget("custom", "42")).toBeUndefined();
  });
});
