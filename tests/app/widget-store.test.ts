import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BRIDGE_SOURCE } from "../../src/runtime/bridge-source.js";
import {
  FileWidgetStore,
  bridgeInjector,
  widgetUrl,
} from "../../src/app/widget-store.js";

const dirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "swc-widget-store-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("bridge injector (frozen serve-time snippet)", () => {
  it("produces the exact runtime-conventions snippet at the placeholder", () => {
    const html = "<html><body><!--swc:bridge--></body></html>";
    const out = bridgeInjector(html, { busUrl: "/live", channelId: "42" });
    const expected =
      "<html><body><script>\n" +
      BRIDGE_SOURCE +
      "\n</script>\n" +
      "<script>window.swc.init(" +
      JSON.stringify({ busUrl: "/live", channelId: "42" }) +
      ");</script></body></html>";
    expect(out).toBe(expected);
    expect(out).toContain('window.swc.init({"busUrl":"/live","channelId":"42"})');
    expect(out).not.toContain("<!--swc:bridge-->");
  });

  it("builds the OBS Browser Source URL", () => {
    expect(widgetUrl("http://localhost:8710", "w1")).toBe("http://localhost:8710/w/w1");
    expect(widgetUrl("http://localhost:8710/", "w1")).toBe("http://localhost:8710/w/w1");
  });
});

describe("file widget store", () => {
  it("stores and returns compiled widgets, and reports unknown ids as undefined", () => {
    const store = new FileWidgetStore({ dir: tempDir() });
    store.put("w1", { html: "<html>one</html>", channelId: "42" });
    expect(store.get("w1")).toEqual({ html: "<html>one</html>", channelId: "42" });
    expect(store.get("nope")).toBeUndefined();
    expect(store.list()).toEqual([{ id: "w1", channelId: "42" }]);
  });

  it("persists widgets across instances (disk-backed registry)", () => {
    const dir = tempDir();
    const store = new FileWidgetStore({ dir });
    store.put("w1", { html: "<html>one</html>", channelId: "42" });
    store.put("w2", { html: "<html>two</html>", channelId: "7" });

    const reloaded = new FileWidgetStore({ dir });
    expect(reloaded.get("w1")).toEqual({ html: "<html>one</html>", channelId: "42" });
    expect(reloaded.get("w2")).toEqual({ html: "<html>two</html>", channelId: "7" });
    expect(reloaded.list()).toEqual([
      { id: "w1", channelId: "42" },
      { id: "w2", channelId: "7" },
    ]);
    expect(readFileSync(join(dir, "w1.html"), "utf8")).toBe("<html>one</html>");
  });

  it("rejects ids that are not route- and filename-safe", () => {
    const store = new FileWidgetStore({ dir: tempDir() });
    for (const id of ["", "evil/name", "..", "a b"]) {
      expect(() => store.put(id, { html: "", channelId: "42" })).toThrow(/invalid widget id/);
    }
  });

  it("skips registry entries whose document is missing instead of crashing", () => {
    const dir = tempDir();
    const store = new FileWidgetStore({ dir });
    store.put("w1", { html: "<html>one</html>", channelId: "42" });
    rmSync(join(dir, "w1.html"));
    const reloaded = new FileWidgetStore({ dir });
    expect(reloaded.get("w1")).toBeUndefined();
    expect(reloaded.list()).toEqual([]);
  });

  it("starts empty when the registry is unreadable", () => {
    const dir = tempDir();
    writeFileSync(join(dir, "widgets.json"), "not json", "utf8");
    const store = new FileWidgetStore({ dir });
    expect(store.list()).toEqual([]);
  });
});
