import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DesignSourceStore } from "../../src/store/design-source-store.js";

describe("DesignSourceStore (S4)", () => {
  let root: string;
  let builtIn: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "swc-designs-"));
    builtIn = join(root, "builtin");
    mkdirSync(builtIn, { recursive: true });
    writeFileSync(join(builtIn, "index.html"), "<p>builtin</p>", "utf8");
    writeFileSync(join(builtIn, "widget.json"), '{"type":"custom"}', "utf8");
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it("resolves the built-in when there is no override", () => {
    const store = new DesignSourceStore(join(root, "designs"));
    const files = store.resolve("last-follower", builtIn);
    expect(files.html).toBe("<p>builtin</p>");
    expect(files.manifest).toContain("custom");
    expect(store.hasOverride("last-follower")).toBe(false);
  });

  it("writes an override that wins and survives a new store instance", () => {
    const store = new DesignSourceStore(join(root, "designs"));
    store.write("last-follower", {
      html: "<p>mine</p>",
      manifest: '{"type":"custom","size":{"width":1,"height":1}}',
      css: "body{}",
    });
    expect(store.hasOverride("last-follower")).toBe(true);

    const reopened = new DesignSourceStore(join(root, "designs"));
    const files = reopened.resolve("last-follower", builtIn);
    expect(files.html).toBe("<p>mine</p>");
    expect(files.css).toBe("body{}");
    expect(files.js).toBeUndefined();
  });

  it("reset removes the override and falls back to the built-in", () => {
    const store = new DesignSourceStore(join(root, "designs"));
    store.write("last-follower", { html: "<p>mine</p>", manifest: "{}" });
    store.reset("last-follower");
    expect(store.hasOverride("last-follower")).toBe(false);
    expect(store.resolve("last-follower", builtIn).html).toBe("<p>builtin</p>");
  });

  it("rejects path-traversal ids", () => {
    const store = new DesignSourceStore(join(root, "designs"));
    expect(() => store.write("../evil", { html: "", manifest: "{}" })).toThrow(
      /Invalid widget id/,
    );
  });

  it("throws when a design has no index.html", () => {
    const store = new DesignSourceStore(join(root, "designs"));
    const empty = join(root, "empty");
    mkdirSync(empty);
    expect(() => store.resolve("x", empty)).toThrow(/no index.html/);
  });
});
