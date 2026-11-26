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
