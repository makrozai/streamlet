/**
 * Per-widget instance config panel logic (T17b, spec S14): the frozen
 * `widget.<instanceId>.config` settings shape (goal target/mode + text slot
 * overrides), the config form → settings roundtrip, the completed-state
 * readout computation and the goal/slot derivation the designer panel and
 * the projector wiring consume.
 *
 * Pinned semantics (parent-frozen):
 * - settings key is `widget.<instanceId>.config` holding JSON
 *   `{ goal?: { target: number, mode: "total"|"session" }, texts?: { slotKey: string } }`;
 * - form → settings is all-or-nothing: invalid fields produce inline issues
 *   and NOTHING is persisted (mirrors `goalSettings`);
 * - the readout is `current/target · percent% · in progress|completed`
 *   with "completed" exactly when percent >= 100;
 * - text slots come from `data-mk-text="<slotKey>"` marks in the design HTML;
 *   a declared `config.texts` entry supplies label + default, otherwise the
 *   slot key and the element's current text stand in.
 */

import { describe, expect, it } from "vitest";
import { parseManifest } from "../../src/compiler/manifest.js";
import {
  createGoalConfigResolver,
  goalKeyOfHtml,
  goalStatus,
  parseWidgetInstanceConfig,
  textSlotEntries,
  widgetConfigSettingKey,
  widgetConfigSettings,
  widgetConfigSettingsValue,
} from "../../src/ui/widget-config.js";

describe("widget instance config — settings model", () => {
  it("keys per-instance config as widget.<instanceId>.config", () => {
    expect(widgetConfigSettingKey("goal-a")).toBe("widget.goal-a.config");
  });

  it("round-trips the frozen config shape through its settings JSON", () => {
    const result = widgetConfigSettings("goal-a", {
      goalTarget: "100",
      goalMode: "session",
      texts: { badge: "NUEVO", cta: "" },
    });
    expect(result.issues).toEqual([]);
    expect(result.settings).toEqual({
      "widget.goal-a.config": '{"goal":{"target":100,"mode":"session"},"texts":{"badge":"NUEVO"}}',
    });
    const parsed = parseWidgetInstanceConfig(result.settings["widget.goal-a.config"]);
    expect(parsed).toEqual({
      goal: { target: 100, mode: "session" },
      texts: { badge: "NUEVO" },
    });
    expect(parseWidgetInstanceConfig(widgetConfigSettingsValue(parsed ?? {}))).toEqual(parsed);
  });

  it("stores an empty config when the form is blank (clears overrides)", () => {
    const result = widgetConfigSettings("goal-a", {});
    expect(result.issues).toEqual([]);
    expect(result.settings).toEqual({ "widget.goal-a.config": "{}" });
  });

  it("drops malformed stored JSON to undefined, never throws", () => {
    expect(parseWidgetInstanceConfig(undefined)).toBeUndefined();
    expect(parseWidgetInstanceConfig("not json")).toBeUndefined();
    expect(parseWidgetInstanceConfig("[]")).toBeUndefined();
    expect(parseWidgetInstanceConfig('"config"')).toBeUndefined();
  });

  it("normalizes stored configs, dropping malformed goal/texts parts", () => {
    const parsed = parseWidgetInstanceConfig(
      JSON.stringify({
        goal: { target: "250", mode: "total" },
        texts: { badge: "HI", bad: 42, also: null },
      }),
    );
    expect(parsed).toEqual({
      goal: { target: 250, mode: "total" },
      texts: { badge: "HI" },
    });
    expect(parseWidgetInstanceConfig(JSON.stringify({ goal: { target: -5, mode: "total" } }))).toEqual(
      {},
    );
    expect(parseWidgetInstanceConfig(JSON.stringify({ goal: { target: 10, mode: "weekly" } }))).toEqual(
      {},
    );
    expect(parseWidgetInstanceConfig(JSON.stringify({ texts: "nope" }))).toEqual({});
  });
});

describe("widget instance config — form validation", () => {
  it("rejects invalid goal targets inline and persists nothing", () => {
    for (const target of ["abc", "0", "-5", ""]) {
      const result = widgetConfigSettings("goal-a", { goalTarget: target, goalMode: "total" });
      if (target === "") continue; // empty target = no goal, handled below
      expect(result.settings).toEqual({});
      expect(result.config).toBeUndefined();
      expect(result.issues).toEqual([
        { field: "goalTarget", message: "Enter a number greater than zero, or leave it empty." },
      ]);
    }
  });

  it("rejects a target without a valid counting mode", () => {
    for (const mode of ["", "weekly", "0"]) {
      const result = widgetConfigSettings("goal-a", { goalTarget: "100", goalMode: mode });
      expect(result.settings).toEqual({});
      expect(result.issues.map((issue) => issue.field)).toEqual(["goalMode"]);
      expect(result.issues[0]?.message).not.toBe("");
    }
  });

  it("treats an empty target as no goal even when a mode is set", () => {
    const result = widgetConfigSettings("goal-a", { goalTarget: "", goalMode: "session" });
    expect(result.issues).toEqual([]);
    expect(result.config).toEqual({});
    expect(JSON.parse(result.settings["widget.goal-a.config"] ?? "{}")).toEqual({});
  });

  it("coerces numeric text values and omits empty ones", () => {
    const result = widgetConfigSettings("goal-a", {
      goalTarget: 100,
      goalMode: "total",
      texts: { badge: 42, blank: "   " },
    });
    expect(result.issues).toEqual([]);
    expect(result.config).toEqual({
      goal: { target: 100, mode: "total" },
      texts: { badge: "42" },
    });
  });
});

describe("widget instance config — completed-state readout", () => {
  it("formats current/percent/status while in progress", () => {
    expect(goalStatus(37, 100)).toEqual({
      current: 37,
      target: 100,
      percent: 37,
      completed: false,
      label: "37/100 · 37% · in progress",
    });
  });

  it("marks the goal completed exactly when percent >= 100", () => {
    expect(goalStatus(100, 100)).toEqual({
      current: 100,
      target: 100,
      percent: 100,
      completed: true,
      label: "100/100 · 100% · completed",
    });
    expect(goalStatus(120, 100)).toEqual({
      current: 120,
      target: 100,
      percent: 120,
      completed: true,
      label: "120/100 · 120% · completed",
    });
  });

  it("floors the displayed percent so it never overstates progress", () => {
    const status = goalStatus(1, 3);
    expect(status.completed).toBe(false);
    expect(status.percent).toBeCloseTo(33.33, 1);
    expect(status.label).toBe("1/3 · 33% · in progress");
  });

  it("reports the missing side when current or target is absent", () => {
    expect(goalStatus(undefined, 100)).toEqual({
      completed: false,
      label: "no data yet",
    });
    expect(goalStatus(50, undefined)).toEqual({
      completed: false,
      label: "no target set",
    });
    expect(goalStatus(50, 0)).toEqual({
      completed: false,
      label: "no target set",
    });
  });
});

describe("widget instance config — design derivation", () => {
  const GOAL_HTML = '<div>{{swc:goal.followers.current}}</div>';

  it("derives the goal key from the goal tokens a design binds", () => {
    expect(goalKeyOfHtml(GOAL_HTML)).toBe("followers");
    expect(goalKeyOfHtml('<i>{{swc:goal.kicks.percent}}</i>')).toBe("kicks");
    expect(goalKeyOfHtml("<i>plain</i>")).toBeUndefined();
    // Document order decides when a design binds several goals.
    expect(goalKeyOfHtml('{{swc:goal.kicks.current}}{{swc:goal.followers.target}}')).toBe("kicks");
  });

  it("lists data-mk-text slots with declared labels/defaults or the element text", () => {
    const manifest = parseManifest(
      JSON.stringify({
        type: "custom",
        size: { width: 10, height: 10 },
        config: { texts: { badge: { label: "Badge text", default: "ÚLTIMO SEGUIDOR" } } },
      }),
    );
    const html =
      '<p data-mk-text="badge">DEFAULT</p><span data-mk-text="cta">WATCH NOW</span>';
    expect(textSlotEntries(html, manifest)).toEqual([
      { key: "badge", label: "Badge text", default: "ÚLTIMO SEGUIDOR" },
      { key: "cta", label: "cta", default: "WATCH NOW" },
    ]);
    expect(textSlotEntries("<p>none</p>", manifest)).toEqual([]);
  });

  it("resolves the effective goal config per instance (first widget id wins)", () => {
    const settings = new Map<string, string>([
      [
        "widget.a-goal.config",
        JSON.stringify({ goal: { target: 50, mode: "session" } }),
      ],
      [
        "widget.b-goal.config",
        JSON.stringify({ goal: { target: 99, mode: "total" } }),
      ],
      ["widget.c-texts.config", JSON.stringify({ texts: { badge: "HI" } })],
      [
        "widget.z-goal.config",
        JSON.stringify({ goal: { target: 7, mode: "total" } }),
      ],
    ]);
    const widgets = new Map<string, { html: string }>([
      ["z-goal", { html: GOAL_HTML }],
      ["b-goal", { html: GOAL_HTML }],
      ["a-goal", { html: GOAL_HTML }],
      ["c-texts", { html: "<p>{{swc:goal.subs.current}}</p>" }],
    ]);
    const resolve = createGoalConfigResolver({
      listWidgets: () => [...widgets.keys()].map((id) => ({ id })),
      getWidget: (id) => widgets.get(id),
      getSetting: (key) => settings.get(key),
    });

    // Sorted widget id order decides conflicts; texts-only configs never count.
    expect(resolve("followers")).toEqual({ target: 50, mode: "session" });
    expect(resolve("kicks")).toBeUndefined();
    expect(resolve("subs")).toBeUndefined();
  });

  it("returns undefined when no instance configures the goal", () => {
    const settings = new Map<string, string>();
    const resolve = createGoalConfigResolver({
      listWidgets: () => [{ id: "a-goal" }],
      getWidget: () => ({ html: GOAL_HTML }),
      getSetting: (key) => settings.get(key),
    });
    expect(resolve("followers")).toBeUndefined();

    settings.set("widget.a-goal.config", "broken json");
    expect(resolve("followers")).toBeUndefined();
  });
});
