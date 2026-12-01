import { describe, expect, it } from "vitest";
import {
  defaultWidgetOptions,
  normalizeWidgetOptions,
  resolveWidgetOptions,
  widgetOptionDefs,
} from "../../src/ui/widget-options.js";
import {
  parseWidgetInstanceConfig,
  widgetConfigSettings,
  widgetConfigSettingsValue,
} from "../../src/ui/widget-config.js";

describe("widget options schema (config.options)", () => {
  it("declares the chat defaults", () => {
    const d = defaultWidgetOptions("chat-overlay");
    expect(d.excludedUsers).toBe("streamelements, botrix, nightbot, streamlabs");
    expect(d.maxMessages).toBe(30);
    expect(d.showBadges).toBe(true);
    expect(d.hideCommands).toBe(true);
  });

  it("declares the alert duration", () => {
    expect(defaultWidgetOptions("alert-follow")).toEqual({ durationSeconds: 5, soundUrl: "" });
    expect(defaultWidgetOptions("alert-host")).toEqual({ durationSeconds: 5, soundUrl: "" });
  });

  it("declares the pill empty-text option", () => {
    expect(widgetOptionDefs("pill-last-follower")).toEqual([
      { key: "emptyText", label: "Texto sin datos", type: "text", default: "Sin datos" },
    ]);
    expect(defaultWidgetOptions("pill-last-follower")).toEqual({ emptyText: "Sin datos" });
  });

  it("has no options for plain widgets", () => {
    expect(widgetOptionDefs("goal-followers")).toEqual([]);
    expect(defaultWidgetOptions("goal-followers")).toEqual({});
  });

  it("normalizes, clamps and drops invalid values", () => {
    const n = normalizeWidgetOptions("chat-overlay", {
      excludedUsers: " a, b ",
      maxMessages: "500",
      showBadges: false,
      bogus: 1,
      showColors: "yes",
    });
    expect(n).toEqual({ excludedUsers: "a, b", maxMessages: 100, showBadges: false });
  });

  it("clamps below the minimum and above the maximum", () => {
    expect(normalizeWidgetOptions("chat-overlay", { maxMessages: 0 }).maxMessages).toBe(1);
    expect(normalizeWidgetOptions("alert-host", { durationSeconds: 99 }).durationSeconds).toBe(30);
    expect(normalizeWidgetOptions("alert-host", { durationSeconds: -3 }).durationSeconds).toBe(1);
  });

  it("resolves defaults merged with stored values", () => {
    const r = resolveWidgetOptions("chat-overlay", { maxMessages: 8 });
    expect(r.maxMessages).toBe(8);
    expect(r.excludedUsers).toBe("streamelements, botrix, nightbot, streamlabs");
    expect(r.showBadges).toBe(true);
  });

  it("roundtrips options through the instance config JSON", () => {
    const value = widgetConfigSettingsValue({ options: { maxMessages: 8, showBadges: false } });
    const parsed = parseWidgetInstanceConfig(value);
    expect(parsed?.options).toEqual({ maxMessages: 8, showBadges: false });
  });

  it("keeps options through the config form", () => {
    const result = widgetConfigSettings("w1", {
      options: { maxMessages: 8, showBadges: false },
    });
    expect(result.issues).toEqual([]);
    expect(result.config?.options).toEqual({ maxMessages: 8, showBadges: false });
  });
});
