import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WIDGET_TYPES } from "../../src/catalog/widget-types.js";
import {
  WIDGET_ID_BY_TYPE,
  builtInPackageFor,
  fixedWidgets,
  widgetIdForType,
  widgetTypeForId,
} from "../../src/catalog/widget-ids.js";

const WIDGETS_DIR = fileURLToPath(new URL("../../widgets/", import.meta.url));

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

  it("round-trips type <-> id", () => {
    for (const type of WIDGET_TYPES) {
      expect(widgetTypeForId(widgetIdForType(type.id))).toBe(type.id);
    }
    expect(widgetTypeForId("nope")).toBeUndefined();
  });

  it("lists every fixed widget in registry order", () => {
    const list = fixedWidgets();
    expect(list).toHaveLength(WIDGET_TYPES.length);
    const first = WIDGET_TYPES[0];
    expect(first).toBeDefined();
    if (first) expect(list[0]?.id).toBe(widgetIdForType(first.id));
  });

  it("maps every non-custom type to an existing built-in package with the matching type", () => {
    for (const type of WIDGET_TYPES) {
      if (type.id === "custom") continue;
      const pkg = builtInPackageFor(type.id);
      expect(pkg, `missing package for ${type.id}`).toBeDefined();
      if (!pkg) continue;
      const dir = path.join(WIDGETS_DIR, pkg);
      expect(existsSync(dir), `${pkg} dir must exist`).toBe(true);
      const manifest = JSON.parse(readFileSync(path.join(dir, "widget.json"), "utf8")) as {
        type?: string;
      };
      expect(manifest.type).toBe(type.id);
    }
    expect(builtInPackageFor("custom")).toBeUndefined();
  });
});
