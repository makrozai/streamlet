import { describe, expect, it } from "vitest";
import { precompileBuiltIns, type PrecompileDeps } from "../../src/app/precompile.js";
import { WIDGET_TYPES } from "../../src/catalog/widget-types.js";
import { widgetIdForType } from "../../src/catalog/widget-ids.js";

const MANIFEST = JSON.stringify({ type: "chat-overlay", size: { width: 1, height: 1 } });

function harness(overrides: Partial<PrecompileDeps> = {}) {
  const puts = new Map<string, { html: string; channelId: string }>();
  const inputs: Array<{ type: string; instanceConfig: unknown }> = [];
  const dirs: Array<{ id: string; dir: string }> = [];
  const deps: PrecompileDeps = {
    widgetsRoot: "/widgets",
    resolve: (id, builtInDir) => {
      dirs.push({ id, dir: builtInDir });
      return { html: `<p>${id}</p>`, manifest: MANIFEST };
    },
    getConfig: () => undefined,
    put: (id, widget) => puts.set(id, widget),
    channelId: "42",
    compile: (input) => {
      inputs.push({ type: input.manifest.type, instanceConfig: input.instanceConfig });
      return {
        html: `<compiled>${input.design.html}</compiled>`,
        bindingTable: { widgetType: input.manifest.type, size: input.manifest.size, bindings: {}, animations: [] },
        assets: [],
      };
    },
    parseManifest: (source) => JSON.parse(source),
    exists: () => true,
    ...overrides,
  };
  return { deps, puts, inputs, dirs };
}

describe("precompileBuiltIns (S3)", () => {
  it("compiles every built-in type under its fixed id", () => {
    const { deps, puts } = harness();
    const result = precompileBuiltIns(deps);
    const expected = WIDGET_TYPES.filter((t) => t.id !== "custom").map((t) => widgetIdForType(t.id));
    expect(result.errors).toEqual([]);
    expect([...puts.keys()].sort()).toEqual([...expected].sort());
    for (const id of expected) {
      expect(puts.get(id)?.channelId).toBe("42");
      expect(puts.get(id)?.html).toContain("<compiled>");
    }
  });

  it("skips custom (no built-in package)", () => {
    const { deps, puts } = harness();
    precompileBuiltIns(deps);
    expect(puts.has("custom")).toBe(false);
  });

  it("resolves each id against its built-in package directory", () => {
    const { deps, dirs } = harness({ types: ["pill-last-follower"] });
    precompileBuiltIns(deps);
    expect(dirs[0]?.id).toBe("last-follower");
    expect(dirs[0]?.dir.endsWith("stream-pill-follower")).toBe(true);
  });

  it("passes the saved instance config to the compile", () => {
    const { deps, inputs } = harness({
      types: ["chat-overlay"],
      getConfig: (id) => (id === "chat" ? { options: { maxMessages: 8 } } : undefined),
    });
    precompileBuiltIns(deps);
    expect(inputs[0]?.instanceConfig).toEqual({ options: { maxMessages: 8 } });
  });

  it("collects per-type errors without blocking the others", () => {
    const { deps, puts } = harness({
      types: ["pill-last-follower", "pill-last-donor"],
      resolve: (id) => {
        if (id === "last-donor") throw new Error("boom");
        return { html: "<p>x</p>", manifest: MANIFEST };
      },
    });
    const result = precompileBuiltIns(deps);
    expect(result.compiled).toEqual(["last-follower"]);
    expect(result.errors).toEqual([{ type: "pill-last-donor", message: "boom" }]);
    expect(puts.has("last-follower")).toBe(true);
  });

  it("reports a missing manifest", () => {
    const { deps } = harness({ types: ["chat-overlay"], resolve: () => ({ html: "<p>x</p>", manifest: "" }) });
    const result = precompileBuiltIns(deps);
    expect(result.errors[0]?.message).toContain("no widget.json");
  });

  it("is idempotent", () => {
    const { deps, puts } = harness();
    precompileBuiltIns(deps);
    const first = [...puts.keys()].sort();
    precompileBuiltIns(deps);
    expect([...puts.keys()].sort()).toEqual(first);
  });
});
