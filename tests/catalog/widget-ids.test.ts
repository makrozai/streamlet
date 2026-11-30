import { describe, expect, it } from "vitest";
import { WIDGET_TYPES } from "../../src/catalog/widget-types.js";
import {
  WIDGET_ID_BY_TYPE,
  fixedWidgets,
  widgetIdForType,
} from "../../src/catalog/widget-ids.js";

describe("fixed widget ids (S2)", () => {
  it("maps every registered type and nothing extra", () => {
    const types = WIDGET_TYPES.map((t) => t.id).sort();
    expect(Object.keys(WIDGET_ID_BY_TYPE).sort()).toEqual(types);
  });

  it("uses unique, url-safe slugs", () => {
    const ids = Object.values(WIDGET_ID_BY_TYPE);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9-]+$/);
  });

  it("is stable and uses the agreed clean slugs", () => {
    expect(widgetIdForType("pill-last-follower")).toBe("last-follower");
    expect(widgetIdForType("pill-last-subscriber")).toBe("last-subscriber");
    expect(widgetIdForType("pill-last-donor")).toBe("last-donor");
    expect(widgetIdForType("goal-stream-kicks")).toBe("goal-kicks");
    expect(widgetIdForType("viewers-uptime")).toBe("viewers");
    expect(widgetIdForType("chat-overlay")).toBe("chat");
    expect(widgetIdForType("poll-overlay")).toBe("poll");
    expect(widgetIdForType("custom")).toBe("custom");
  });

  it("throws for an unknown type", () => {
    expect(() => widgetIdForType("pill-unknown")).toThrow(/No fixed widget id/);
  });

  it("lists every fixed widget in registry order", () => {
    const list = fixedWidgets();
    expect(list).toHaveLength(WIDGET_TYPES.length);
    const first = WIDGET_TYPES[0];
    expect(first).toBeDefined();
    if (first) expect(list[0]?.id).toBe(widgetIdForType(first.id));
  });
});
