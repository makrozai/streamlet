import { describe, expect, it } from "vitest";
import { BRIDGE_PLACEHOLDER } from "../../src/compiler/compile.js";
import {
  compileDesign,
  designSystemEnabled,
  variableGuide,
  widgetTypeOptions,
  type DesignSource,
} from "../../src/ui/designer.js";
import type { WidgetInstanceConfig } from "../../src/ui/widget-config.js";

const MANIFEST = '{"type":"pill-last-follower","size":{"width":189,"height":50}}';

function design(overrides: Partial<DesignSource> = {}): DesignSource {
  return {
    html: "<html><body><span>{{swc:last_follow.name}}</span></body></html>",
    manifest: MANIFEST,
    ...overrides,
  };
}

describe("designer / variable inserter logic", () => {
  it("lists the 14 pack types plus custom", () => {
    const options = widgetTypeOptions();
    expect(options).toHaveLength(15);
    expect(options.map((t) => t.id)).toContain("pill-last-follower");
    expect(options.map((t) => t.id)).toContain("custom");
  });

  it("returns the ordered variable guide with insertion guidance", () => {
    const guide = variableGuide("pill-last-follower");
    expect(guide.map((entry) => entry.variableId)).toEqual([
      "swc:last_follow.name",
      "swc:last_follow.avatar",
      "swc:last_follow.at",
      "swc:count.followers",
    ]);
    expect(guide[0]?.guidance).toContain("{{swc:last_follow.name}}");
    expect(guide[0]?.label).not.toBe("");
  });

  it("throws on an unknown widget type", () => {
    expect(() => variableGuide("nope")).toThrow(/Unknown widget type/);
  });

  it("compiles an imported design into a live widget with its OBS URL", () => {
    const outcome = compileDesign(design(), { widgetId: "w1", baseUrl: "http://localhost:8710" });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.widgetId).toBe("w1");
    expect(outcome.url).toBe("http://localhost:8710/w/w1");
    expect(outcome.html).toContain('id="swc-binding-table"');
    expect(outcome.html).toContain(BRIDGE_PLACEHOLDER);
    expect(outcome.bindingTable.widgetType).toBe("pill-last-follower");
    expect(outcome.bindingTable.bindings["swc:last_follow.name"]).toBeDefined();
    expect(outcome.assets).toEqual([]);
  });

  it("surfaces unknown tokens inline and human-readable", () => {
    const outcome = compileDesign(
      design({ html: "<html><body>{{swc:not_a_thing}}</body></html>" }),
      { widgetId: "w1", baseUrl: "http://localhost:8710" },
    );
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.issues[0]?.code).toBe("unknown_token");
    expect(outcome.issues[0]?.message).toContain("swc:not_a_thing");
    expect(outcome.issues[0]?.token).toBe("swc:not_a_thing");
  });

  it("surfaces manifest errors inline", () => {
    const badJson = compileDesign(design({ manifest: "not json" }), {
      widgetId: "w1",
      baseUrl: "http://localhost:8710",
    });
    expect(badJson.ok).toBe(false);
    if (!badJson.ok) {
      expect(badJson.issues[0]?.code).toBe("invalid_json");
      expect(badJson.issues[0]?.message).toContain("not valid JSON");
    }

    const badSize = compileDesign(design({ manifest: '{"type":"pill-last-follower"}' }), {
      widgetId: "w1",
      baseUrl: "http://localhost:8710",
    });
    expect(badSize.ok).toBe(false);
    if (!badSize.ok) expect(badSize.issues[0]?.code).toBe("invalid_size");
  });

  it("surfaces unknown animation events inline", () => {
    const outcome = compileDesign(
      design({ html: '<html><body><div data-swc-anim="nope">x</div></body></html>' }),
      { widgetId: "w1", baseUrl: "http://localhost:8710" },
    );
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.issues[0]?.code).toBe("unknown_event");
    expect(outcome.issues[0]?.message).toContain("nope");
  });

  it("rejects a design without HTML", () => {
    const outcome = compileDesign(design({ html: "   " }), {
      widgetId: "w1",
      baseUrl: "http://localhost:8710",
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.issues[0]?.code).toBe("missing_html");
    expect(outcome.issues[0]?.message).toContain("index.html");
  });
});

describe("designer panel — instance config compile (T17b)", () => {
  const CONFIGURED_MANIFEST = JSON.stringify({
    type: "custom",
    size: { width: 400, height: 120 },
    config: {
      goal: { target: 100, mode: "session" },
      texts: { badge: { label: "Badge text", default: "ÚLTIMO SEGUIDOR" } },
    },
  });

  function configuredDesign(overrides: Partial<DesignSource> = {}): DesignSource {
    return {
      html:
        '<p data-mk-text="badge">OLD</p><p>{{swc:goal.followers.current}}</p>',
      manifest: CONFIGURED_MANIFEST,
      ...overrides,
    };
  }

  it("applies the instance text overrides at compile time", () => {
    const config: WidgetInstanceConfig = {
      goal: { target: 50, mode: "session" },
      texts: { badge: "NUEVO" },
    };
    const outcome = compileDesign(configuredDesign(), {
      widgetId: "w1",
      baseUrl: "http://localhost:8710",
      instanceConfig: config,
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.html).toContain('<p data-mk-text="badge">NUEVO</p>');
    expect(outcome.html).toContain("{{swc:goal.followers.current}}");
  });

  it("reports the slot editor entries and the widget's goal for the panel", () => {
    const outcome = compileDesign(configuredDesign(), {
      widgetId: "w1",
      baseUrl: "http://localhost:8710",
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.textSlots).toEqual([
      { key: "badge", label: "Badge text", default: "ÚLTIMO SEGUIDOR" },
    ]);
    expect(outcome.goal).toBe("followers");

    const plain = compileDesign(design(), { widgetId: "w1", baseUrl: "http://localhost:8710" });
    expect(plain.ok).toBe(true);
    if (!plain.ok) return;
    expect(plain.textSlots).toEqual([]);
    expect(plain.goal).toBeUndefined();
  });

  it("surfaces manifest config errors inline", () => {
    const outcome = compileDesign(
      configuredDesign({
        manifest: JSON.stringify({
          type: "custom",
          size: { width: 10, height: 10 },
          config: { goal: { target: -5, mode: "total" } },
        }),
      }),
      { widgetId: "w1", baseUrl: "http://localhost:8710" },
    );
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.issues[0]?.code).toBe("invalid_config");
  });
});

describe("designer — MakroZai design system by default (T20)", () => {
  const OFF_MANIFEST = JSON.stringify({
    type: "custom",
    size: { width: 10, height: 10 },
    designSystem: false,
  });

  it("applies the design system when the manifest says nothing", () => {
    const outcome = compileDesign(design(), { widgetId: "w1", baseUrl: "http://localhost:8710" });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.designSystem).toBe(true);
    expect(outcome.html).toContain('data-swc-design-system="tokens"');
    expect(outcome.html).toContain('data-swc-design-system="sprite"');
  });

  it("honors the manifest opt-out and reports it to the panel", () => {
    const outcome = compileDesign(design({ manifest: OFF_MANIFEST }), {
      widgetId: "w1",
      baseUrl: "http://localhost:8710",
    });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.designSystem).toBe(false);
    expect(outcome.html).not.toContain("data-swc-design-system");
  });

  it("lets the panel toggle override the manifest both ways", () => {
    const forcedOff = compileDesign(design(), {
      widgetId: "w1",
      baseUrl: "http://localhost:8710",
      designSystem: false,
    });
    expect(forcedOff.ok).toBe(true);
    if (!forcedOff.ok) return;
    expect(forcedOff.designSystem).toBe(false);
    expect(forcedOff.html).not.toContain("data-swc-design-system");

    const forcedOn = compileDesign(design({ manifest: OFF_MANIFEST }), {
      widgetId: "w1",
      baseUrl: "http://localhost:8710",
      designSystem: true,
    });
    expect(forcedOn.ok).toBe(true);
    if (!forcedOn.ok) return;
    expect(forcedOn.designSystem).toBe(true);
    expect(forcedOn.html).toContain('data-swc-design-system="tokens"');
  });

  it("derives the default-on flag from a design manifest tolerantly", () => {
    expect(designSystemEnabled('{"type":"custom","size":{"width":1,"height":1}}')).toBe(true);
    expect(designSystemEnabled(OFF_MANIFEST)).toBe(false);
    expect(designSystemEnabled('{"designSystem":true}')).toBe(true);
    expect(designSystemEnabled("not json")).toBe(true);
    expect(designSystemEnabled("")).toBe(true);
    expect(designSystemEnabled("[]")).toBe(true);
  });
});
