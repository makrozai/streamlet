import { describe, expect, it } from "vitest";
import {
  HOOK_EVENTS,
  VARIABLE_CATALOG,
  VARIABLE_TYPES,
  getVariable,
} from "../../src/catalog/variables.js";

/**
 * Every variable id of the design doc's catalog table
 * (docs/superpowers/specs/2026-11-26-kick-widget-engine-design.md,
 * section "Variable system (the API)"). Ids are a FROZEN contract.
 */
const DESIGN_CATALOG_IDS = [
  // Last events
  "swc:last_follow.name",
  "swc:last_follow.avatar",
  "swc:last_follow.at",
  "swc:last_sub.name",
  "swc:last_sub.months",
  "swc:last_sub.at",
  "swc:last_sub.is_gift",
  "swc:last_sub.gifter",
  "swc:last_gift.gifter",
  "swc:last_gift.count",
  "swc:last_gift.giftees",
  "swc:last_gift.at",
  "swc:last_donor.name",
  "swc:last_donor.amount",
  "swc:last_donor.gift_name",
  "swc:last_donor.tier",
  "swc:last_donor.message",
  "swc:last_donor.at",
  "swc:last_redeem.user",
  "swc:last_redeem.reward",
  "swc:last_redeem.cost",
  "swc:last_redeem.user_input",
  "swc:last_redeem.status",
  "swc:last_redeem.at",
  "swc:last_host.host",
  "swc:last_host.viewers",
  "swc:last_host.message",
  "swc:last_host.at",
  "swc:last_pin.user",
  "swc:last_pin.content",
  "swc:last_pin.duration",
  "swc:last_pin.at",
  "swc:last_chat.user",
  "swc:last_chat.content",
  "swc:last_chat.color",
  "swc:last_chat.badges",
  "swc:last_chat.at",
  "swc:last_ban.user",
  "swc:last_ban.moderator",
  "swc:last_ban.reason",
  "swc:last_ban.expires_at",
  "swc:last_ban.permanent",
  "swc:last_ban.duration",
  "swc:last_ban.at",
  "swc:list.bans",
  // Counters
  "swc:count.followers",
  "swc:count.subs_active",
  "swc:count.subs_gifted",
  "swc:count.subs_canceled",
  "swc:count.viewers",
  "swc:count.viewers_peak",
  "swc:count.kicks_stream",
  "swc:count.follows_stream",
  "swc:count.subs_stream",
  "swc:count.gifts_stream",
  "swc:count.redeems_stream",
  "swc:count.chat_messages_stream",
  // Stream state
  "swc:stream.is_live",
  "swc:stream.title",
  "swc:stream.category",
  "swc:stream.language",
  "swc:stream.started_at",
  "swc:stream.uptime",
  // Goals
  "swc:goal.followers.current",
  "swc:goal.followers.target",
  "swc:goal.followers.percent",
  "swc:goal.followers.remaining",
  "swc:goal.kicks.current",
  "swc:goal.kicks.target",
  "swc:goal.kicks.percent",
  "swc:goal.kicks.remaining",
  "swc:goal.subs.current",
  "swc:goal.subs.target",
  "swc:goal.subs.percent",
  "swc:goal.subs.remaining",
  // Lists
  "swc:list.followers",
  "swc:list.subs",
  "swc:list.donors",
  "swc:list.redeems",
  "swc:top.donors_stream",
  "swc:top.donors_weekly",
  "swc:top.donors_monthly",
  "swc:top.gifters_weekly",
  "swc:top.gifters_monthly",
  // Live overlays
  "swc:poll.title",
  "swc:poll.options",
  "swc:poll.remaining",
  // Event hooks
  "swc:on.follow",
  "swc:on.sub",
  "swc:on.gift",
  "swc:on.donation",
  "swc:on.redeem",
  "swc:on.host",
  "swc:on.pin",
  "swc:on.poll",
  "swc:on.chat",
  "swc:on.stream_live",
  "swc:on.stream_offline",
  "swc:on.milestone",
  "swc:on.keyword",
];

describe("swc: variable catalog", () => {
  it("exposes every design-doc catalog variable exactly once", () => {
    const ids = VARIABLE_CATALOG.map((v) => v.id);
    expect(ids.length).toBe(DESIGN_CATALOG_IDS.length);
    expect(new Set(ids).size).toBe(ids.length);
    for (const expected of DESIGN_CATALOG_IDS) {
      expect(
        ids.filter((id) => id === expected),
        `missing or duplicated: ${expected}`,
      ).toHaveLength(1);
    }
    for (const id of ids) {
      expect(DESIGN_CATALOG_IDS, `extra catalog id: ${id}`).toContain(id);
    }
  });

  it("ids match the swc:<group>.<name...> contract", () => {
    for (const v of VARIABLE_CATALOG) {
      expect(v.id, `bad id shape: ${v.id}`).toMatch(/^swc:[a-z0-9_]+(\.[a-z0-9_]+)+$/);
    }
  });

  it("declares a label, type, group and description for every variable", () => {
    for (const v of VARIABLE_CATALOG) {
      expect(VARIABLE_TYPES).toContain(v.type);
      expect(v.label.length).toBeGreaterThan(0);
      expect(v.group.length).toBeGreaterThan(0);
      expect(v.description.length).toBeGreaterThan(0);
    }
  });

  it("writes every variable label in Spanish for the Designer guide list (audit L14)", () => {
    for (const v of VARIABLE_CATALOG) {
      expect(v.label, v.id).not.toMatch(
        /\b(follower|followers|subscriber|subscribers|donor|donors|gifter|gifters|banned|gifted|weekly|monthly|current|target|percent|remaining|recent|goal|stream|title|category|language|started|uptime|options?|messages?|content|author|name|duration|reason|expiry|permanent|moderator|redeem|redeems|amount|count|recipients|tier|cost)\b/i,
      );
    }
    // Spot pins: the exact Spanish labels the guide list shows.
    expect(getVariable("swc:last_follow.name")?.label).toBe("Nombre del seguidor");
    expect(getVariable("swc:goal.followers.current")?.label).toBe("Meta de seguidores: actual");
    expect(getVariable("swc:on.follow")?.label).toBe("Al seguir");
  });

  it("declares list entry fields per the design and the frozen payload shapes", () => {
    // Design: lists entries are "name, at, plus amount for donors".
    expect(getVariable("swc:list.followers")?.entryFields).toEqual(["name", "at"]);
    expect(getVariable("swc:list.subs")?.entryFields).toEqual(["name", "at"]);
    expect(getVariable("swc:list.redeems")?.entryFields).toEqual(["name", "at"]);
    expect(getVariable("swc:list.donors")?.entryFields).toEqual(["name", "at", "amount"]);
    // Design: poll options are {label, votes}.
    expect(getVariable("swc:poll.options")?.entryFields).toEqual(["label", "votes"]);
    // Frozen chat payload: badges bind to identity.badges_v2 entries.
    expect(getVariable("swc:last_chat.badges")?.entryFields).toEqual([
      "name",
      "badge_type",
      "image_url",
    ]);
  });

  it("types plural/derived variables conservatively", () => {
    // giftees is a scalar string list (normalized gifted_usernames[]).
    expect(getVariable("swc:last_gift.giftees")?.type).toBe("list");
    expect(getVariable("swc:last_gift.giftees")?.entryFields).toBeUndefined();
    // Durations and uptimes are numbers (seconds), per the frozen pin payload.
    expect(getVariable("swc:last_pin.duration")?.type).toBe("number");
    expect(getVariable("swc:stream.uptime")?.type).toBe("number");
  });

  it("derives hook events from the swc:on.* catalog entries", () => {
    expect([...HOOK_EVENTS]).toEqual([
      "follow",
      "sub",
      "gift",
      "donation",
      "redeem",
      "host",
      "pin",
      "poll",
      "chat",
      "stream_live",
      "stream_offline",
      "milestone",
      "keyword",
    ]);
    for (const event of HOOK_EVENTS) {
      expect(getVariable(`swc:on.${event}`)?.type).toBe("event");
    }
  });
});
