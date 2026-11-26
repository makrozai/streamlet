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

function fakeFlow(): KickAuthorizationFlow {
  return {
    authorizeUrl: INTERNAL_AUTHORIZE_URL,
    redirectUri: "http://127.0.0.1:8712/callback",
    state: "test-state",
    codeVerifier: "verifier",
    tokens: new Promise<never>(() => {}),
    cancel: () => {},
  };
}

function fakeRuntime(): ShellRuntime & {
  settings: Map<string, string>;
  calls: { addChannel: string[]; stop: number };
} {
  const settings = new Map<string, string>();
  const calls = { addChannel: [] as string[], stop: 0 };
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
    beginAccountFlow: () => fakeFlow(),
    setKeywordRules: () => {},
    widgets: {
      get: () => undefined,
      put: () => {},
      list: () => [],
    },
    async stop() {
      calls.stop += 1;
    },
  };
}

interface Harness {
  handlers: Map<string, IpcHandler>;
  opened: string[];
  runtime: ReturnType<typeof fakeRuntime>;
  widgetsRoot: string;
}

function harness(): Harness {
  const handlers = new Map<string, IpcHandler>();
  const opened: string[] = [];
  const runtime = fakeRuntime();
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
  };
  registerIpc(deps);
  return { handlers, opened, runtime, widgetsRoot };
}

function call(handlers: Map<string, IpcHandler>, channel: string, ...args: unknown[]): unknown {
  const handler = handlers.get(channel);
  expect(handler, `handler ${channel} registered`).toBeTypeOf("function");
  return (handler as IpcHandler)({}, ...args);
}

describe("shell IPC guardrails", () => {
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
