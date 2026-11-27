import { describe, expect, it } from "vitest";
import {
  ManifestError,
  parseManifest,
  type ManifestErrorCode,
} from "../../src/compiler/manifest.js";

function expectManifestError(source: string, code: ManifestErrorCode): ManifestError {
  try {
    parseManifest(source);
  } catch (err) {
    expect(err).toBeInstanceOf(ManifestError);
    const e = err as ManifestError;
    expect(e.code).toBe(code);
    return e;
  }
  throw new Error(`expected parseManifest to fail with ${code}`);
}

describe("widget.json manifest", () => {
  it("parses a valid manifest with declared variables", () => {
    const manifest = parseManifest(
      JSON.stringify({
        type: "pill-last-follower",
        size: { width: 400, height: 120 },
        variables: ["swc:last_follow.name", "swc:count.followers"],
      }),
    );
    expect(manifest).toEqual({
      type: "pill-last-follower",
      size: { width: 400, height: 120 },
      variables: ["swc:last_follow.name", "swc:count.followers"],
    });
  });

  it("parses a manifest without optional variable declarations", () => {
    const manifest = parseManifest(
      JSON.stringify({ type: "custom", size: { width: 1920, height: 1080 } }),
    );
    expect(manifest.type).toBe("custom");
    expect(manifest.size).toEqual({ width: 1920, height: 1080 });
    expect(manifest.variables).toBeUndefined();
  });

  it("rejects malformed JSON", () => {
    const e = expectManifestError("{not json", "invalid_json");
    expect(e.message.length).toBeGreaterThan(0);
  });

  it("rejects non-object and incomplete manifests", () => {
    expectManifestError("[]", "invalid_shape");
    expectManifestError("null", "invalid_shape");
    expectManifestError('"pill-last-follower"', "invalid_shape");
    expectManifestError(JSON.stringify({ size: { width: 1, height: 1 } }), "invalid_shape");
    expectManifestError(
      JSON.stringify({ type: "", size: { width: 1, height: 1 } }),
      "invalid_shape",
    );
    expectManifestError(
      JSON.stringify({ type: 42, size: { width: 1, height: 1 } }),
      "invalid_shape",
    );
    expectManifestError(
      JSON.stringify({
        type: "pill-last-follower",
        size: { width: 1, height: 1 },
        variables: "swc:last_follow.name",
      }),
      "invalid_shape",
    );
    expectManifestError(
      JSON.stringify({
        type: "pill-last-follower",
        size: { width: 1, height: 1 },
        variables: [""],
      }),
      "invalid_shape",
    );
  });

  it("rejects unknown widget types naming the type", () => {
    const e = expectManifestError(
      JSON.stringify({ type: "pill-unknown", size: { width: 1, height: 1 } }),
      "unknown_type",
    );
    expect(e.message).toContain("pill-unknown");
  });

  it("rejects malformed sizes", () => {
    const bad: unknown[] = [
      { type: "custom" },
      { type: "custom", size: null },
      { type: "custom", size: "400x120" },
      { type: "custom", size: { width: 400 } },
      { type: "custom", size: { width: 400, height: "120" } },
      { type: "custom", size: { width: 0, height: 120 } },
      { type: "custom", size: { width: 400, height: -1 } },
      { type: "custom", size: { width: 400.5, height: 120 } },
    ];
    for (const size of bad) {
      expectManifestError(JSON.stringify(size), "invalid_size");
    }
  });

  it("rejects declared variables outside the catalog", () => {
    const e = expectManifestError(
      JSON.stringify({
        type: "custom",
        size: { width: 1, height: 1 },
        variables: ["swc:last_follow.name", "swc:nope"],
      }),
      "unknown_variable",
    );
    expect(e.message).toContain("swc:nope");
  });

  it("tolerates extra manifest keys (forward compatibility)", () => {
    const manifest = parseManifest(
      JSON.stringify({
        type: "custom",
        size: { width: 1, height: 1 },
        name: "My widget",
        swcInternal: { anything: true },
      }),
    );
    expect(manifest.type).toBe("custom");
    expect((manifest as unknown as Record<string, unknown>).name).toBeUndefined();
  });
});

describe("widget.json optional config block (T17b)", () => {
  const base = { type: "custom", size: { width: 10, height: 10 } };

  function withConfig(config: unknown): string {
    return JSON.stringify({ ...base, config });
  }

  it("parses a valid goal + texts config block", () => {
    const manifest = parseManifest(
      withConfig({
        goal: { target: 100, mode: "total" },
        texts: { badge: { label: "Badge text", default: "ÚLTIMO SEGUIDOR" } },
      }),
    );
    expect(manifest.config).toEqual({
      goal: { target: 100, mode: "total" },
      texts: { badge: { label: "Badge text", default: "ÚLTIMO SEGUIDOR" } },
    });
    // Partial blocks are allowed: goal-only or texts-only designs.
    expect(parseManifest(withConfig({ goal: { target: 50, mode: "session" } })).config).toEqual({
      goal: { target: 50, mode: "session" },
    });
    expect(
      parseManifest(withConfig({ texts: { cta: { label: "CTA", default: "" } } })).config,
    ).toEqual({ texts: { cta: { label: "CTA", default: "" } } });
  });

  it("omits config entirely when the block is absent", () => {
    const manifest = parseManifest(JSON.stringify(base));
    expect(manifest.config).toBeUndefined();
  });

  it("rejects a config block that is not an object", () => {
    for (const config of ["goal", 42, [], null, true]) {
      const e = expectManifestError(withConfig(config), "invalid_config");
      expect(e.message).toContain('"config"');
    }
  });

  it("rejects bad goal targets and modes with typed config errors", () => {
    for (const goal of ["goal", 42, null, []]) {
      const e = expectManifestError(withConfig({ goal }), "invalid_config");
      expect(e.message).toContain('"config.goal"');
    }
    for (const goal of [
      { target: 0, mode: "total" },
      { target: -5, mode: "total" },
      { target: "100", mode: "total" },
      { target: null, mode: "total" },
      { mode: "total" },
    ]) {
      const e = expectManifestError(withConfig({ goal }), "invalid_config");
      expect(e.message).toContain('"config.goal.target"');
    }
    for (const goal of [
      { target: 100, mode: "weekly" },
      { target: 100, mode: "" },
      { target: 100, mode: 2 },
      { target: 100, mode: null },
      { target: 100 },
    ]) {
      const e = expectManifestError(withConfig({ goal }), "invalid_config");
      expect(e.message).toContain('"config.goal.mode"');
    }
  });

  it("rejects malformed texts entries with typed config errors", () => {
    const badTexts: Array<{ texts: unknown; needle: string }> = [
      { texts: "badge", needle: '"config.texts"' },
      { texts: [], needle: '"config.texts"' },
      { texts: { badge: "ÚLTIMO SEGUIDOR" }, needle: '"config.texts.badge"' },
      { texts: { badge: null }, needle: '"config.texts.badge"' },
      { texts: { badge: { default: "X" } }, needle: '"config.texts.badge.label"' },
      { texts: { badge: { label: "", default: "X" } }, needle: '"config.texts.badge.label"' },
      { texts: { badge: { label: 42, default: "X" } }, needle: '"config.texts.badge.label"' },
      { texts: { badge: { label: "Badge" } }, needle: '"config.texts.badge.default"' },
      { texts: { badge: { label: "Badge", default: 42 } }, needle: '"config.texts.badge.default"' },
    ];
    for (const { texts, needle } of badTexts) {
      const e = expectManifestError(withConfig({ texts }), "invalid_config");
      expect(e.message).toContain(needle);
    }
  });

  it("reads the optional designSystem flag (absent means on)", () => {
    const base = { type: "custom", size: { width: 10, height: 10 } };
    expect(parseManifest(JSON.stringify(base)).designSystem).toBeUndefined();
    expect(parseManifest(JSON.stringify({ ...base, designSystem: true })).designSystem).toBe(true);
    expect(parseManifest(JSON.stringify({ ...base, designSystem: false })).designSystem).toBe(false);
  });

  it("rejects a non-boolean designSystem flag", () => {
    for (const designSystem of ["false", 0, null, {}, []]) {
      const e = expectManifestError(
        JSON.stringify({ type: "custom", size: { width: 10, height: 10 }, designSystem }),
        "invalid_shape",
      );
      expect(e.message).toContain('"designSystem"');
    }
  });
});
