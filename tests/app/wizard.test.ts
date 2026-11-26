import { describe, expect, it } from "vitest";
import {
  ACCOUNT_CONNECTION,
  CHANNELS_SETTINGS_KEY,
  channelsSettingsValue,
  normalizeChannelSlug,
  parseChannelsSettings,
} from "../../src/ui/wizard.js";

describe("connection wizard logic", () => {
  it("normalizes a channel slug: trimmed and lowercased", () => {
    expect(normalizeChannelSlug("  LunaNeko ")).toEqual({ ok: true, slug: "lunaneko" });
    expect(normalizeChannelSlug("my-channel_01")).toEqual({ ok: true, slug: "my-channel_01" });
  });

  it("rejects an empty slug with a human-readable message", () => {
    for (const input of ["", "   "]) {
      const result = normalizeChannelSlug(input);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message).toContain("channel name");
    }
  });

  it("rejects slugs outside 2–30 [a-z0-9_-] characters", () => {
    for (const input of ["a", "no spaces", "bad/slug", "x".repeat(31)]) {
      const result = normalizeChannelSlug(input);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message).toContain("2–30");
    }
  });

  it("keeps the Connect-account action present but disabled with the T13 hint", () => {
    expect(ACCOUNT_CONNECTION.enabled).toBe(false);
    expect(ACCOUNT_CONNECTION.label).toBe("Connect account");
    expect(ACCOUNT_CONNECTION.hint).toContain("Kick app credentials");
    expect(ACCOUNT_CONNECTION.hint).toContain("without logging in");
  });

  it("round-trips the channel list through the settings value", () => {
    expect(CHANNELS_SETTINGS_KEY).toBe("channels");
    const value = channelsSettingsValue(["lunaneko", "other"]);
    expect(value).toBe('["lunaneko","other"]');
    expect(parseChannelsSettings(value)).toEqual(["lunaneko", "other"]);
  });

  it("parses missing or malformed channel lists as empty, never a crash", () => {
    expect(parseChannelsSettings(undefined)).toEqual([]);
    expect(parseChannelsSettings("")).toEqual([]);
    expect(parseChannelsSettings("not json")).toEqual([]);
    expect(parseChannelsSettings('{"a":1}')).toEqual([]);
    expect(parseChannelsSettings('["x", 5, "", "y"]')).toEqual(["x", "y"]);
  });
});
