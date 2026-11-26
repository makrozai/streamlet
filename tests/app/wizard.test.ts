import { describe, expect, it } from "vitest";
import {
  ACCOUNT_CONNECTION,
  CHANNELS_SETTINGS_KEY,
  accountConnectionState,
  channelsSettingsValue,
  normalizeChannelSlug,
  parseChannelsSettings,
} from "../../src/ui/wizard.js";

describe("connection wizard logic", () => {
  it("normalizes a channel slug: trimmed and lowercased", () => {
    expect(normalizeChannelSlug("  LunaNeko ")).toEqual({ ok: true, slug: "lunaneko" });
    expect(normalizeChannelSlug("my-channel_01")).toEqual({ ok: true, slug: "my-channel_01" });
  });

  it("accepts pasted Kick URLs and @handles, extracting the slug", () => {
    expect(normalizeChannelSlug("kick.com/makrozai")).toEqual({ ok: true, slug: "makrozai" });
    expect(normalizeChannelSlug("https://kick.com/makrozai")).toEqual({ ok: true, slug: "makrozai" });
    expect(normalizeChannelSlug("http://www.kick.com/MakroZai/")).toEqual({ ok: true, slug: "makrozai" });
    expect(normalizeChannelSlug("https://kick.com/makrozai?ref=chat")).toEqual({ ok: true, slug: "makrozai" });
    expect(normalizeChannelSlug("https://kick.com/makrozai/videos")).toEqual({ ok: true, slug: "makrozai" });
    expect(normalizeChannelSlug("@makrozai")).toEqual({ ok: true, slug: "makrozai" });
  });

  it("still rejects non-Kick URLs and malformed input", () => {
    for (const input of ["https://evil.com/makrozai", "https://kick.com/", "kick.com", "https://kick.com/this-slug-is-way-too-long-for-kick", "https://kick.com/@bad!slug"]) {
      const result = normalizeChannelSlug(input);
      expect(result.ok).toBe(false);
    }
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

  it("keeps the action disabled without credentials, with a hint override for the UI", () => {
    expect(accountConnectionState({ hasCredentials: false })).toEqual(ACCOUNT_CONNECTION);
    expect(
      accountConnectionState({ hasCredentials: false, hint: "Kick app not registered." }),
    ).toEqual({ enabled: false, label: "Connect account", hint: "Kick app not registered." });
  });

  it("enables the action when credentials load and the account is not connected", () => {
    const state = accountConnectionState({ hasCredentials: true });
    expect(state.enabled).toBe(true);
    expect(state.label).toBe("Connect account");
    expect(state.hint.length).toBeGreaterThan(0);
  });

  it("reports the connected state once tokens exist", () => {
    const state = accountConnectionState({ hasCredentials: true, connected: true });
    expect(state.enabled).toBe(false);
    expect(state.label).toBe("Account connected");
    expect(state.hint.length).toBeGreaterThan(0);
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
