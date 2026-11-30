import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  registerIpc,
  type IpcHandler,
  type ShellIpcDeps,
  type ShellRuntime,
} from "../../electron/shell-ipc.js";
import type { DesignFiles, DesignSourceStoreLike } from "../../src/store/design-source-store.js";
import type { StreamEvent } from "../../src/domain/events.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "swc-wipc-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const MANIFEST = JSON.stringify({
  type: "goal-followers",
  size: { width: 208, height: 50 },
  config: {
    texts: { badgeText: { label: "Badge", default: "META" } },
    goal: { target: 100, mode: "total" },
  },
});
const HTML = `<div><span data-mk-text="badgeText">META</span> {{swc:goal.followers.current}}</div>`;

interface Harness {
  handlers: Map<string, IpcHandler>;
  widgets: Map<string, { html: string; channelId: string }>;
  settings: Map<string, string>;
  writes: Array<{ id: string; files: DesignFiles }>;
  resets: string[];
  published: StreamEvent[];
  rebounds: string[];
}

function harness(): Harness {
  const handlers = new Map<string, IpcHandler>();
  const widgetsRoot = tempDir();
  const pkg = join(widgetsRoot, "goal-followers");
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, "widget.json"), MANIFEST, "utf8");
  writeFileSync(join(pkg, "index.html"), HTML, "utf8");

  const widgets = new Map<string, { html: string; channelId: string }>([
    ["goal-followers", { html: "<old>", channelId: "42" }],
    ["alert-follow", { html: "<old>", channelId: "42" }],
    ["last-follower", { html: "<old>", channelId: "preview" }],
  ]);
  const settings = new Map<string, string>();
  const writes: Array<{ id: string; files: DesignFiles }> = [];
  const resets: string[] = [];
  const published: StreamEvent[] = [];
  const rebounds: string[] = [];

  const runtime: ShellRuntime = {
    port: () => 8710,
    getSetting: (key) => settings.get(key),
    setSetting: (key, value) => {
      settings.set(key, value);
    },
    listChannels: () => [{ slug: "makrozai", channelId: "42" }],
    addChannel: async () => {},
    accountState: () => ({ enabled: false, label: "", hint: "" }),
    accountProfile: () => ({ connected: false, platform: "kick" }),
    refreshAccountProfile: async () => ({ connected: false, platform: "kick" }),
    disconnectAccount: async () => {},
    captureState: () => ({ channels: [], recent: [], errors: [] }),
    beginAccountFlow: () => {
      throw new Error("unused");
    },
    setKeywordRules: () => {},
    bus: { publish: (event: StreamEvent) => published.push(event) },
    widgets: {
      get: (id) => widgets.get(id),
      put: (id, widget) => {
        widgets.set(id, widget);
      },
      list: () => [...widgets.entries()].map(([id, w]) => ({ id, channelId: w.channelId })),
    },
    counterSnapshot: () => ({}),
    stop: async () => {},
  };

  const store: DesignSourceStoreLike = {
    hasOverride: () => true,
    resolve: () => ({ html: HTML, manifest: MANIFEST }),
    write: (id, files) => {
      writes.push({ id, files });
    },
    reset: (id) => {
      resets.push(id);
    },
  };

  const deps: ShellIpcDeps = {
    ipc: {
      handle(channel, listener) {
        handlers.set(channel, listener);
      },
    },
    shell: { openExternal: async () => {} },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    widgetsRoot,
    sourceStore: store,
    runtime,
    rebindWidgets: (channelId) => rebounds.push(channelId),
  };
  registerIpc(deps);
  return { handlers, widgets, settings, writes, resets, published, rebounds };
}

interface CallResult {
  ok?: boolean;
  url?: string;
  issues?: unknown[];
  message?: string;
}

function call(
  handlers: Map<string, IpcHandler>,
  channel: string,
  ...args: unknown[]
): CallResult {
  const handler = handlers.get(channel);
  expect(handler, `handler ${channel} registered`).toBeTypeOf("function");
  return (handler as IpcHandler)({}, ...args) as CallResult;
}

describe("widget write IPC (T5)", () => {
  it("saves a config by id, recompiling from the resolved source", () => {
    const { handlers, widgets, settings } = harness();
    const res = call(handlers, "swc:widgetSaveConfig", {
      id: "goal-followers",
      config: { texts: { badgeText: "NUEVO" }, goal: { target: 250, mode: "session" } },
    });
    expect(res.ok).toBe(true);
    expect(res.url).toBe("http://localhost:8710/w/goal-followers");
    expect(widgets.get("goal-followers")?.html).toContain("NUEVO");
    expect(widgets.get("goal-followers")?.channelId).toBe("42");
    expect(settings.get("widget.goal-followers.config")).toContain('"badgeText":"NUEVO"');
    expect(settings.get("widget.goal-followers.config")).toContain('"target":250');
  });

  it("requires the widget to be precompiled", () => {
    const { handlers, widgets } = harness();
    widgets.delete("goal-followers");
    const res = call(handlers, "swc:widgetSaveConfig", { id: "goal-followers", config: {} });
    expect(res.ok).toBe(false);
  });

  it("replaces a template: validates, persists the override and recompiles", () => {
    const { handlers, writes, widgets } = harness();
    const res = call(handlers, "swc:replaceWidgetDesign", {
      id: "goal-followers",
      files: { html: `<div>{{swc:goal.followers.current}}</div>`, manifest: "" },
      size: { width: 300, height: 80 },
    });
    expect(res.ok).toBe(true);
    expect(writes).toHaveLength(1);
    expect(writes[0]?.id).toBe("goal-followers");
    expect(writes[0]?.files.manifest).toContain('"type":"goal-followers"');
    expect(writes[0]?.files.manifest).toContain('"width":300');
    expect(widgets.get("goal-followers")?.html).toContain("swc:goal.followers.current");
  });

  it("rejects an invalid template without persisting", () => {
    const { handlers, writes } = harness();
    const res = call(handlers, "swc:replaceWidgetDesign", {
      id: "goal-followers",
      files: { html: `<div>{{swc:nope.x}}</div>`, manifest: "" },
    });
    expect(res.ok).toBe(false);
    expect(writes).toHaveLength(0);
  });

  it("resets to the built-in design", () => {
    const { handlers, resets } = harness();
    const res = call(handlers, "swc:resetWidgetDesign", "goal-followers");
    expect(res.ok).toBe(true);
    expect(resets).toEqual(["goal-followers"]);
  });

  it("publishes a sample event for an alert (Probar)", () => {
    const { handlers, published } = harness();
    const res = call(handlers, "swc:simulateWidget", "alert-follow");
    expect(res.ok).toBe(true);
    // One copy per listening surface: the widget's channel and the demo one.
    expect(published.map((e) => e.channelId).sort()).toEqual(["42", "preview"]);
    expect(published.every((e) => e.type === "follow")).toBe(true);
  });

  it("keeps the automatic seed demo-only", () => {
    const { handlers, published } = harness();
    const res = call(handlers, "swc:simulateWidget", "alert-follow", { demoOnly: true });
    expect(res.ok).toBe(true);
    expect(published.map((e) => e.channelId)).toEqual(["preview"]);
  });

  it("opens only loopback widget URLs in the browser", () => {
    const { handlers } = harness();
    expect(call(handlers, "swc:openUrl", "http://127.0.0.1:8710/w/alert-follow").ok).toBe(true);
    expect(call(handlers, "swc:openUrl", "https://example.com/evil").ok).toBe(false);
  });

  it("re-binds the widgets when a channel attaches", async () => {
    const { handlers, rebounds } = harness();
    const handler = handlers.get("swc:addChannel");
    expect(handler).toBeTypeOf("function");
    const res = (await (handler as IpcHandler)({}, "makrozai")) as { ok: boolean };
    expect(res.ok).toBe(true);
    expect(rebounds).toEqual(["42"]);
  });

  it("moves a demo-pinned widget to the live channel on save", () => {
    const { handlers, published } = harness();
    const res = call(handlers, "swc:simulateWidget", "last-follower");
    expect(res.ok).toBe(true);
    expect(published.map((e) => e.channelId).sort()).toEqual(["42", "preview"]);
  });

  it("publishes counter seeds for a goal widget", () => {
    const { handlers, published } = harness();
    const res = call(handlers, "swc:simulateWidget", "goal-followers");
    expect(res.ok).toBe(true);
    expect(published.length).toBeGreaterThanOrEqual(2);
    expect(published.every((e) => e.type === "counter_update")).toBe(true);
  });

  it("reports when a widget has no sample event", () => {
    const { handlers, published } = harness();
    const res = call(handlers, "swc:simulateWidget", "custom");
    expect(res.ok).toBe(false);
    expect(published).toHaveLength(0);
  });
});
