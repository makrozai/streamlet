import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createBeforeQuitHandler,
  registerIpc,
  type IpcHandler,
  type PreventableEvent,
  type ShellIpcDeps,
  type ShellRuntime,
} from "../../electron/shell-ipc.js";
import type { KickAuthorizationFlow } from "../../src/auth/kick-oauth.js";
import type { AccountProfile } from "../../src/app/account-profile.js";
import { CHANNELS_SETTINGS_KEY } from "../../src/ui/wizard.js";

/* LIFO teardown (Windows EPERM: release in reverse acquisition order). */
const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "swc-ipc-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const INTERNAL_AUTHORIZE_URL = "https://id.kick.com/oauth/authorize?state=test-state&client_id=app";

function fakeFlow(tokens?: Promise<never>): KickAuthorizationFlow {
  return {
    authorizeUrl: INTERNAL_AUTHORIZE_URL,
    redirectUri: "http://127.0.0.1:8712/callback",
    state: "test-state",
    codeVerifier: "verifier",
    tokens: tokens ?? new Promise<never>(() => {}),
    cancel: () => {},
  };
}

function fakeRuntime(
  profile?: AccountProfile,
  flowTokens?: Promise<never>,
): ShellRuntime & {
  settings: Map<string, string>;
  calls: { addChannel: string[]; stop: number; disconnect: number };
} {
  const settings = new Map<string, string>();
  const calls = { addChannel: [] as string[], stop: 0, disconnect: 0 };
  return {
    settings,
    calls,
    port: () => 8710,
    getSetting: (key) => settings.get(key),
    setSetting: (key, value) => {
      settings.set(key, value);
    },
    listChannels: () => [],
    async addChannel(slug) {
      calls.addChannel.push(slug);
    },
    accountState: () => ({ enabled: true, label: "Connect account", hint: "" }),
    accountProfile: () => profile ?? { connected: false, platform: "kick" },
    refreshAccountProfile: async () => profile ?? { connected: false, platform: "kick" },
    disconnectAccount: async () => {
      calls.disconnect += 1;
    },
    captureState: () => ({ channels: [], recent: [], errors: [] }),
    beginAccountFlow: () => fakeFlow(flowTokens),
    setKeywordRules: () => {},
    widgets: {
      get: () => undefined,
      put: () => {},
      list: () => [],
    },
    counterSnapshot: () => ({}),
    async stop() {
      calls.stop += 1;
    },
  };
}

interface Harness {
  handlers: Map<string, IpcHandler>;
  opened: string[];
  windows: string[];
  runtime: ReturnType<typeof fakeRuntime>;
  widgetsRoot: string;
}

function harness(profile?: AccountProfile, flowTokens?: Promise<never>): Harness {
  const handlers = new Map<string, IpcHandler>();
  const opened: string[] = [];
  const windows: string[] = [];
  const runtime = fakeRuntime(profile, flowTokens);
  const widgetsRoot = tempDir();
  const deps: ShellIpcDeps = {
    ipc: {
      handle(channel, listener) {
        handlers.set(channel, listener);
      },
    },
    shell: {
      openExternal(url) {
        opened.push(url);
        return Promise.resolve();
      },
    },
    dialog: {
      showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    },
    widgetsRoot,
    runtime,
    windowControls: {
      minimize: () => windows.push("minimize"),
      toggleMaximize: () => windows.push("maximize"),
      close: () => windows.push("close"),
      isMaximized: () => false,
    },
  };
  registerIpc(deps);
  return { handlers, opened, windows, runtime, widgetsRoot };
}

function call(handlers: Map<string, IpcHandler>, channel: string, ...args: unknown[]): unknown {
  const handler = handlers.get(channel);
  expect(handler, `handler ${channel} registered`).toBeTypeOf("function");
  return (handler as IpcHandler)({}, ...args);
}

describe("shell IPC guardrails", () => {
  it("exposes the capture panel state", () => {
    const { handlers } = harness();
    expect(call(handlers, "swc:capture")).toEqual({ channels: [], recent: [], errors: [] });
  });

  it("disconnects the linked account", async () => {
    const { handlers, runtime } = harness();
    const result = (await call(handlers, "swc:disconnectAccount")) as { ok: boolean };
    expect(result.ok).toBe(true);
    expect(runtime.calls.disconnect).toBe(1);
  });

  it("persists the first-run checklist flags", () => {
    const { handlers, runtime } = harness();
    call(handlers, "swc:onboarding", { dismissed: true, copied: true });

    expect(runtime.settings.get("onboarding.dismissed")).toBe("1");
    expect(runtime.settings.get("onboarding.copied")).toBe("1");
    const state = call(handlers, "swc:getState") as {
      onboarding: { dismissed: boolean; copied: boolean };
    };
    expect(state.onboarding).toEqual({ dismissed: true, copied: true });
  });

  it("drives the frameless window controls", () => {
    const { handlers, windows } = harness();

    call(handlers, "swc:windowMinimize");
    call(handlers, "swc:windowToggleMaximize");
    call(handlers, "swc:windowClose");

    expect(windows).toEqual(["minimize", "maximize", "close"]);
    expect(call(handlers, "swc:windowState")).toEqual({ maximized: false });
  });

  it("returns the cached account identity on refresh", async () => {    const { handlers } = harness();
    const result = (await call(handlers, "swc:refreshAccount")) as {
      ok: boolean;
      account: { connected: boolean };
    };
    expect(result.ok).toBe(true);
    expect(result.account.connected).toBe(false);
  });

  it("attaches the linked account's channel once the flow completes", async () => {
    let finish: (value: never) => void = () => {};
    const tokens = new Promise<never>((resolve) => {
      finish = resolve;
    });
    const { handlers, runtime } = harness(
      {
        connected: true,
        platform: "kick",
        user: { name: "makrozai" },
        channel: { slug: "makrozai", live: false },
      },
      tokens,
    );

    await call(handlers, "swc:beginConnect");
    finish(undefined as never);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(runtime.calls.addChannel).toContain("makrozai");
  });

  it("swc:beginConnect ignores hostile args and opens only the internally generated Kick URL", async () => {
    const { handlers, opened } = harness();
    const result = (await call(
      handlers,
      "swc:beginConnect",
      { url: "https://evil.example/pwn" },
      "javascript:alert(1)",
    )) as { ok: boolean; authorizeUrl: string };

    expect(result.ok).toBe(true);
    expect(result.authorizeUrl).toBe(INTERNAL_AUTHORIZE_URL);
    expect(opened).toEqual([INTERNAL_AUTHORIZE_URL]);
    for (const url of opened) expect(url.startsWith("https://id.kick.com/")).toBe(true);
  });

  it("swc:importBuiltIn rejects traversal and malformed names", () => {
    const { handlers } = harness();
    for (const name of ["../secret", "x/y", "", ".local.json", "..", "a.b", "x\\y"]) {
      const result = call(handlers, "swc:importBuiltIn", name) as {
        ok: boolean;
        message: string;
      };
      expect(result.ok, `name ${JSON.stringify(name)} must be rejected`).toBe(false);
      expect(result.message).toBe("Unknown built-in design.");
    }
  });

  it("swc:importBuiltIn accepts a plain built-in name inside the widgets root", () => {
    const { handlers, widgetsRoot } = harness();
    mkdirSync(join(widgetsRoot, "my-widget"), { recursive: true });
    writeFileSync(
      join(widgetsRoot, "my-widget", "widget.json"),
      '{"type":"pill-last-follower","size":{"width":189,"height":50}}',
      "utf8",
    );
    writeFileSync(join(widgetsRoot, "my-widget", "index.html"), "<html>hi</html>", "utf8");

    const result = call(handlers, "swc:importBuiltIn", "my-widget") as {
      ok: boolean;
      name?: string;
      files?: { html: string; manifest: string };
    };
    expect(result.ok).toBe(true);
    expect(result.name).toBe("my-widget");
    expect(result.files?.html).toBe("<html>hi</html>");
    expect(result.files?.manifest).toContain("pill-last-follower");
  });

  it("swc:addChannel normalizes slugs and rejects hostile input without side effects", async () => {
    const { handlers, runtime } = harness();

    for (const slug of ["", "   ", "../evil", "a b", "x".repeat(40)]) {
      const result = (await call(handlers, "swc:addChannel", slug)) as {
        ok: boolean;
        message: string;
      };
      expect(result.ok, `slug ${JSON.stringify(slug)} must be rejected`).toBe(false);
      expect(result.message).not.toBe("");
    }
    expect(runtime.calls.addChannel).toEqual([]);
    expect(runtime.settings.get(CHANNELS_SETTINGS_KEY)).toBeUndefined();

    const ok = (await call(handlers, "swc:addChannel", "  LunaNeko ")) as { ok: boolean };
    expect(ok.ok).toBe(true);
    expect(runtime.calls.addChannel).toEqual(["lunaneko"]);
    expect(runtime.settings.get(CHANNELS_SETTINGS_KEY)).toBe('["lunaneko"]');
  });

  it("before-quit: preventDefault exactly once, then stop() → quit(); idempotent", async () => {
    const events: PreventableEvent[] = [];
    let releaseStop = (): void => {};
    let stopCalls = 0;
    let quitCalls = 0;
    const handler = createBeforeQuitHandler({
      getRuntime: () => ({
        stop() {
          stopCalls += 1;
          return new Promise<void>((resolve) => {
            releaseStop = resolve;
          });
        },
      }),
      quit: () => {
        quitCalls += 1;
      },
    });

    const makeEvent = (): PreventableEvent => {
      const event = { preventDefault: () => events.push(event) };
      return event;
    };

    const first = makeEvent();
    const second = makeEvent();
    handler(first);
    handler(second); // while stopping: must not preventDefault again

    expect(events).toHaveLength(1);
    expect(stopCalls).toBe(1);
    expect(quitCalls).toBe(0); // still stopping

    releaseStop();
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    expect(quitCalls).toBe(1);

    handler(makeEvent()); // after quit: fully idempotent
    expect(events).toHaveLength(1);
    expect(stopCalls).toBe(1);
    expect(quitCalls).toBe(1);
  });

  it("quitting survives a rejecting stop() with no unhandled rejection", async () => {
    const rejections: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      rejections.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    cleanups.push(() => {
      process.off("unhandledRejection", onUnhandled);
    });

    let quitCalls = 0;
    const handler = createBeforeQuitHandler({
      getRuntime: () => ({
        stop() {
          return Promise.reject(new Error("stop failed"));
        },
      }),
      quit: () => {
        quitCalls += 1;
      },
    });

    let prevented = 0;
    handler({ preventDefault: () => (prevented += 1) });
    await new Promise<void>((resolve) => setTimeout(resolve, 20));

    expect(prevented).toBe(1);
    expect(quitCalls).toBe(1);
    expect(rejections).toEqual([]);
  });
});

describe("widget config panel IPC (T17b)", () => {
  const FILES = {
    html: '<p data-mk-text="badge">OLD</p><p>{{swc:goal.followers.current}}</p>',
    manifest: JSON.stringify({
      type: "custom",
      size: { width: 400, height: 120 },
      config: { texts: { badge: { label: "Badge text", default: "ÚLTIMO SEGUIDOR" } } },
    }),
  };

  function harnessWithWidget(counters: Record<string, string | number | boolean> = {}) {
    const h = harness();
    const stored = new Map<string, { html: string; channelId: string }>([
      ["w1", { html: "<p>{{swc:goal.followers.current}}</p>", channelId: "42" }],
    ]);
    const puts: string[] = [];
    h.runtime.widgets = {
      get: (id) => stored.get(id),
      put: (id, widget) => {
        puts.push(id);
        stored.set(id, widget);
      },
      list: () => [...stored.keys()].map((id) => ({ id, channelId: "42" })),
    };
    h.runtime.counterSnapshot = () => counters;
    return { ...h, stored, puts };
  }

  it("swc:widgetConfig and swc:saveWidgetConfig reject hostile widget ids", async () => {
    const { handlers, runtime } = harnessWithWidget();
    for (const channel of ["swc:widgetConfig", "swc:saveWidgetConfig"]) {
      const result = (await call(handlers, channel, "../evil", {
        files: FILES,
        config: {},
      })) as { ok: boolean; issues: { field: string }[] };
      expect(result.ok).toBe(false);
      expect(result.issues[0]?.field).toBe("widgetId");
    }
    expect(runtime.settings.size).toBe(0);
  });

  it("swc:widgetConfig reports unknown widgets without inventing state", async () => {
    const { handlers, runtime } = harness();
    const result = (await call(handlers, "swc:widgetConfig", "w9")) as {
      ok: boolean;
      issues: { field: string; message: string }[];
    };
    expect(result.ok).toBe(false);
    expect(result.issues[0]?.field).toBe("widgetId");
    expect(result.issues[0]?.message).not.toBe("");
    expect(runtime.settings.size).toBe(0);
  });

  it("swc:widgetConfig returns the saved config and a live readout", async () => {
    const { handlers, runtime } = harnessWithWidget({ goal_followers_current: 120 });
    runtime.setSetting(
      "widget.w1.config",
      '{"goal":{"target":100,"mode":"session"},"texts":{"badge":"X"}}',
    );
    const result = (await call(handlers, "swc:widgetConfig", "w1", "200")) as {
      ok: boolean;
      config: unknown;
      goal: string;
      current: number;
      readout: { label: string; completed: boolean };
    };
    expect(result.ok).toBe(true);
    expect(result.goal).toBe("followers");
    expect(result.current).toBe(120);
    expect(result.config).toEqual({
      goal: { target: 100, mode: "session" },
      texts: { badge: "X" },
    });
    // The form's unsaved target drives the readout (120/200 = 60%).
    expect(result.readout.label).toBe("120/200 · 60% · in progress");
    expect(result.readout.completed).toBe(false);
  });

  it("swc:saveWidgetConfig rejects invalid form input and persists nothing", async () => {
    const { handlers, runtime, puts } = harnessWithWidget();
    const result = (await call(handlers, "swc:saveWidgetConfig", {
      widgetId: "w1",
      files: FILES,
      config: { goalTarget: "abc", goalMode: "total", texts: { badge: "NUEVO" } },
    })) as { ok: boolean; issues: { field: string; message: string }[] };
    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.field)).toEqual(["goalTarget"]);
    expect(result.issues[0]?.message).not.toBe("");
    // Rejected input leaves stored data untouched.
    expect(runtime.settings.size).toBe(0);
    expect(puts).toEqual([]);
  });

  it("swc:saveWidgetConfig requires the compiled instance and its design", async () => {
    const missingDesign = harnessWithWidget();
    const noFiles = (await call(missingDesign.handlers, "swc:saveWidgetConfig", {
      widgetId: "w1",
      config: { goalTarget: "100", goalMode: "total" },
    })) as { ok: boolean; issues: { field: string }[] };
    expect(noFiles.ok).toBe(false);
    expect(noFiles.issues[0]?.field).toBe("design");
    expect(missingDesign.runtime.settings.size).toBe(0);

    const missingWidget = harness();
    const noWidget = (await call(missingWidget.handlers, "swc:saveWidgetConfig", {
      widgetId: "w9",
      files: FILES,
      config: { goalTarget: "100", goalMode: "total" },
    })) as { ok: boolean; issues: { field: string }[] };
    expect(noWidget.ok).toBe(false);
    expect(noWidget.issues[0]?.field).toBe("widgetId");
    expect(missingWidget.runtime.settings.size).toBe(0);
  });

  it("swc:saveWidgetConfig persists the config and recompiles the instance live", async () => {
    const { handlers, runtime, stored, puts } = harnessWithWidget({ goal_followers_current: 37 });
    const result = (await call(handlers, "swc:saveWidgetConfig", {
      widgetId: "w1",
      files: FILES,
      config: {
        goalTarget: "100",
        goalMode: "session",
        texts: { badge: "NUEVO" },
      },
    })) as {
      ok: boolean;
      url: string;
      goal: string;
      config: unknown;
      readout: { label: string };
    };
    expect(result.ok).toBe(true);
    expect(result.goal).toBe("followers");
    expect(result.config).toEqual({
      goal: { target: 100, mode: "session" },
      texts: { badge: "NUEVO" },
    });
    expect(result.readout.label).toBe("37/100 · 37% · in progress");
    expect(result.url).toContain("/w/w1");

    // Settings hold the frozen per-instance JSON under widget.<id>.config.
    expect(runtime.settings.get("widget.w1.config")).toBe(
      '{"goal":{"target":100,"mode":"session"},"texts":{"badge":"NUEVO"}}',
    );
    // The instance was recompiled in place: same id, resolved text, live URL.
    expect(puts).toEqual(["w1"]);
    expect(stored.get("w1")?.html).toContain('<p data-mk-text="badge">NUEVO</p>');
    expect(stored.get("w1")?.html).not.toContain("OLD");
    expect(stored.get("w1")?.channelId).toBe("42");
  });
});

describe("widget list + detail IPC (T5)", () => {
  it("lists every widget type including custom with its fixed id", () => {
    const { handlers } = harness();
    const list = call(handlers, "swc:widgetList") as Array<{
      id: string;
      type: string;
      name: string;
      description: string;
      hasOverride: boolean;
    }>;
    expect(list).toHaveLength(21);
    expect(list.every((w) => w.hasOverride === false)).toBe(true);
    expect(list.find((w) => w.type === "pill-last-follower")?.id).toBe("last-follower");
    expect(list.find((w) => w.type === "chat-overlay")?.id).toBe("chat");
    const custom = list.find((w) => w.type === "custom");
    expect(custom?.id).toBe("custom");
    expect(custom?.name).toBe("Personalizado");
    expect(custom?.description).toContain("catálogo");
  });

  it("returns an empty custom detail at its fixed /w/custom URL instead of an English error", () => {
    const { handlers } = harness();
    const res = call(handlers, "swc:widgetDetail", "custom") as {
      ok: boolean;
      message?: string;
      detail?: {
        id: string;
        name: string;
        description: string;
        url: string;
        source: string;
        textSlots: unknown[];
        options: unknown[];
      };
    };
    expect(res.ok).toBe(true);
    expect(res.message).toBeUndefined();
    expect(res.detail?.id).toBe("custom");
    expect(res.detail?.name).toBe("Personalizado");
    expect(res.detail?.description).toContain("catálogo");
    expect(res.detail?.url).toBe("http://localhost:8710/w/custom");
    expect(res.detail?.source).toBe("empty");
    expect(res.detail?.textSlots).toEqual([]);
    expect(res.detail?.options).toEqual([]);
  });

  it("returns the detail (url/size/slots/options) for a built-in widget", () => {
    const { handlers, widgetsRoot } = harness();
    const dir = join(widgetsRoot, "chat-overlay");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "widget.json"),
      JSON.stringify({
        type: "chat-overlay",
        size: { width: 420, height: 720 },
        config: { texts: { hint: { label: "Empty hint", default: "Chat messages will appear here" } } },
      }),
      "utf8",
    );
    writeFileSync(
      join(dir, "index.html"),
      `<html><body><li data-mk-text="hint">Chat messages will appear here</li></body></html>`,
      "utf8",
    );
    const res = call(handlers, "swc:widgetDetail", "chat") as {
      ok: boolean;
      detail?: {
        url: string;
        size: { width: number; height: number };
        options: Array<{ key: string }>;
        textSlots: Array<{ key: string }>;
      };
    };
    expect(res.ok).toBe(true);
    expect(res.detail?.url).toBe("http://localhost:8710/w/chat");
    expect(res.detail?.size).toEqual({ width: 420, height: 720 });
    expect(res.detail?.options.map((o) => o.key)).toContain("excludedUsers");
    expect(res.detail?.textSlots[0]?.key).toBe("hint");
  });

  it("rejects an unknown widget id", () => {
    const { handlers } = harness();
    const res = call(handlers, "swc:widgetDetail", "nope") as { ok: boolean };
    expect(res.ok).toBe(false);
  });
});
