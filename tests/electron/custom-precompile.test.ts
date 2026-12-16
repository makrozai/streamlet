import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { precompileCustomOverride } from "../../electron/custom-precompile.js";
import { precompileBuiltIns } from "../../src/app/precompile.js";
import { compileWidget } from "../../src/compiler/compile.js";
import { parseManifest } from "../../src/compiler/manifest.js";
import { DesignSourceStore } from "../../src/store/design-source-store.js";

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function putRecorder() {
  const puts = new Map<string, { html: string; channelId: string }>();
  return {
    puts,
    put: (id: string, widget: { html: string; channelId: string }) => {
      puts.set(id, widget);
    },
  };
}

describe("custom widget startup precompile (T14/S4)", () => {
  it("compiles and publishes a persisted custom override under the fixed custom id", () => {
    const store = new DesignSourceStore(tempDir("swc-designs-"));
    store.write("custom", {
      html: '<div><span data-mk-text="title">Hola</span><p>{{swc:last_follow.name}}</p></div>',
      css: ".custom { color: red; }",
      js: "window.__custom = 1;",
      manifest: JSON.stringify({
        type: "custom",
        size: { width: 300, height: 80 },
        config: { texts: { title: { label: "Título", default: "Hola" } } },
      }),
    });
    const { puts, put } = putRecorder();

    const result = precompileCustomOverride({
      store,
      getConfig: (id) => (id === "custom" ? { texts: { title: "Nuevo" } } : undefined),
      put,
      channelId: "42",
      compile: compileWidget,
      parseManifest,
    });

    expect(result.errors).toEqual([]);
    expect(result.compiled).toEqual(["custom"]);
    expect(puts.get("custom")?.channelId).toBe("42");
    const html = puts.get("custom")?.html ?? "";
    expect(html).toContain("Nuevo");
    expect(html).toContain("swc:last_follow.name");
    expect(html).toContain(".custom { color: red; }");
    expect(html).toContain("window.__custom = 1;");
  });

  it("skips custom with no override and leaves the built-in precompile intact", () => {
    const widgetsRoot = tempDir("swc-widgets-");
    const chatDir = join(widgetsRoot, "chat-overlay");
    mkdirSync(chatDir, { recursive: true });
    writeFileSync(
      join(chatDir, "widget.json"),
      JSON.stringify({ type: "chat-overlay", size: { width: 420, height: 720 } }),
      "utf8",
    );
    writeFileSync(join(chatDir, "index.html"), "<p>{{swc:last_chat.user}}</p>", "utf8");

    const store = new DesignSourceStore(tempDir("swc-designs-"));
    const { puts, put } = putRecorder();

    const builtIn = precompileBuiltIns({
      widgetsRoot,
      resolve: (id, builtInDir) => store.resolve(id, builtInDir),
      getConfig: () => undefined,
      put,
      channelId: "42",
      compile: compileWidget,
      parseManifest,
      types: ["chat-overlay"],
    });
    expect(builtIn.errors).toEqual([]);
    expect(builtIn.compiled).toEqual(["chat"]);

    const custom = precompileCustomOverride({
      store,
      getConfig: () => undefined,
      put,
      channelId: "42",
      compile: compileWidget,
      parseManifest,
    });
    expect(custom).toEqual({ compiled: [], errors: [] });
    expect(puts.get("chat")?.channelId).toBe("42");
    expect(puts.has("custom")).toBe(false);
  });

  it("isolates a broken custom override without throwing", () => {
    const store = new DesignSourceStore(tempDir("swc-designs-"));
    store.write("custom", {
      html: "<p>{{swc:nope.x}}</p>",
      manifest: JSON.stringify({ type: "custom", size: { width: 10, height: 10 } }),
    });
    const { puts, put } = putRecorder();

    const result = precompileCustomOverride({
      store,
      getConfig: () => undefined,
      put,
      channelId: "42",
      compile: compileWidget,
      parseManifest,
    });

    expect(result.compiled).toEqual([]);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]?.type).toBe("custom");
    expect(puts.has("custom")).toBe(false);
  });
});
