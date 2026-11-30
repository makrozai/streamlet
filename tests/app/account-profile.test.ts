import { describe, expect, it } from "vitest";
import { parseAccountProfile } from "../../src/app/account-profile.js";

describe("parseAccountProfile", () => {
  it("marks the account connected even with malformed payloads", () => {
    expect(parseAccountProfile(undefined, null)).toEqual({ connected: true, platform: "kick" });
    expect(parseAccountProfile({ data: [] }, { data: "nope" })).toEqual({
      connected: true,
      platform: "kick",
    });
  });

  it("reads the linked user and channel", () => {
    const profile = parseAccountProfile(
      { data: [{ name: "MakroZai", profile_picture: "https://cdn.example/mz.png" }] },
      { data: [{ slug: "makrozai", broadcaster_user_id: 3473648, stream: { is_live: true } }] },
    );

    expect(profile).toEqual({
      connected: true,
      platform: "kick",
      user: { name: "MakroZai", avatarUrl: "https://cdn.example/mz.png" },
      channel: { slug: "makrozai", id: "3473648", live: true },
    });
  });

  it("omits fields the payload does not carry and defaults live to false", () => {
    const profile = parseAccountProfile(
      { data: [{ name: "MakroZai" }] },
      { data: [{ slug: "makrozai" }] },
    );

    expect(profile.user).toEqual({ name: "MakroZai" });
    expect(profile.channel).toEqual({ slug: "makrozai", live: false });
  });
});
