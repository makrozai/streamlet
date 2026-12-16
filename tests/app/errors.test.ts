/**
 * Central validation-error explanations (T15, spec S6).
 *
 * Every typed issue code the template upload / compile / save path can
 * produce must carry a plain-language Spanish why + how-to-fix, and unknown
 * codes must keep their raw message instead of inventing an explanation.
 * Asserted through the public surfaces: compileDesign outcomes and the
 * registered `swc:*` IPC handlers.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, basename } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  registerIpc,
  type IpcHandler,
  type ShellIpcDeps,
  type ShellRuntime,
} from "../../electron/shell-ipc.js";
import type { DesignFiles, DesignSourceStoreLike } from "../../src/store/design-source-store.js";
import type { StreamEvent } from "../../src/domain/events.js";
import { CompileError, compileWidget } from "../../src/compiler/compile.js";
import { parseManifest } from "../../src/compiler/manifest.js";
import { compileDesign, type DesignSource } from "../../src/ui/designer.js";
import { ERROR_EXPLANATIONS, explainIssue } from "../../src/ui/errors.js";

/* LIFO teardown so temp folders are released before assertions end. */
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "swc-errors-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const MANIFEST = JSON.stringify({
  type: "pill-last-follower",
  size: { width: 213, height: 74 },
});

function design(overrides: Partial<DesignSource> = {}): DesignSource {
  return {
    html: "<p>{{swc:last_follow.name}}</p>",
    manifest: MANIFEST,
    ...overrides,
  };
}

/** Every code the compiler, designer and shell IPC can put on an issue. */
const EXPECTED_CODES = [
  "invalid_json",
  "invalid_shape",
  "unknown_type",
  "invalid_size",
  "unknown_variable",
  "invalid_config",
  "unknown_token",
  "unknown_event",
  "missing_html",
  "compile",
  "invalid_id",
  "no_channel",
  "missing_design",
] as const;

describe("central error-explanation map (S6/T15)", () => {
  it("enumerates exactly the codes the upload/compile/save path produces", () => {
    expect(Object.keys(ERROR_EXPLANATIONS).sort()).toEqual([...EXPECTED_CODES].sort());
  });

  it("gives every mapped code a plain-language Spanish why and fix", () => {
    for (const code of EXPECTED_CODES) {
      const explanation = explainIssue({
        code,
        message: `raw technical detail for ${code}`,
      });
      expect(explanation.why, `${code} why`).toBeTypeOf("string");
      expect(explanation.fix, `${code} fix`).toBeTypeOf("string");
      expect((explanation.why ?? "").length, `${code} why length`).toBeGreaterThan(12);
      expect((explanation.fix ?? "").length, `${code} fix length`).toBeGreaterThan(12);
      expect(explanation.why, `${code} why is not the raw message`).not.toBe(
        `raw technical detail for ${code}`,
      );
      expect(explanation.fix, `${code} fix is not the raw message`).not.toBe(
        `raw technical detail for ${code}`,
      );
    }
  });

  it("keeps compileDesign issues mapped for every compiler/manifest failure", () => {
    const cases: Array<{ label: string; source: DesignSource; code: string }> = [
      {
        label: "unknown token",
        source: design({ html: "<p>{{swc:nope}}</p>" }),
        code: "unknown_token",
      },
      {
        label: "unknown anim event",
        source: design({ html: '<div data-swc-anim="nope">x</div>' }),
        code: "unknown_event",
      },
      {
        label: "invalid json",
        source: design({ manifest: "not json" }),
        code: "invalid_json",
      },
      {
        label: "invalid shape",
        source: design({ manifest: "[]" }),
        code: "invalid_shape",
      },
      {
        label: "unknown type",
        source: design({
          manifest: JSON.stringify({ type: "nope", size: { width: 10, height: 10 } }),
        }),
        code: "unknown_type",
      },
      {
        label: "invalid size",
        source: design({ manifest: JSON.stringify({ type: "pill-last-follower" }) }),
        code: "invalid_size",
      },
      {
        label: "unknown manifest variable",
        source: design({
          manifest: JSON.stringify({
            type: "pill-last-follower",
            size: { width: 10, height: 10 },
            variables: ["swc:nope"],
          }),
        }),
        code: "unknown_variable",
      },
      {
        label: "invalid config",
        source: design({
          manifest: JSON.stringify({
            type: "pill-last-follower",
            size: { width: 10, height: 10 },
            config: { goal: { target: -1, mode: "total" } },
          }),
        }),
        code: "invalid_config",
      },
      {
        label: "missing html",
        source: design({ html: "   " }),
        code: "missing_html",
      },
    ];

    for (const entry of cases) {
      const outcome = compileDesign(entry.source, {
        widgetId: "last-follower",
        baseUrl: "http://localhost:8710",
      });
      expect(outcome.ok, entry.label).toBe(false);
      if (outcome.ok) continue;
      const issue = outcome.issues[0];
      expect(issue?.code, entry.label).toBe(entry.code);
      expect(issue?.why, `${entry.label} why`).toBeTypeOf("string");
      expect(issue?.fix, `${entry.label} fix`).toBeTypeOf("string");
      expect((issue?.why ?? "").length, `${entry.label} why length`).toBeGreaterThan(12);
      expect((issue?.fix ?? "").length, `${entry.label} fix length`).toBeGreaterThan(12);
      expect(issue?.why, `${entry.label} why is not raw`).not.toBe(issue?.message);
    }
  });

  it("maps the generic compile fallback when compileWidget throws a plain Error", () => {
    // A non-string style asset makes compileWidget throw a plain TypeError at
    // its CSS token scan — a real producer outside ManifestError/CompileError.
    const malformed = {
      html: "<p>x</p>",
      manifest: MANIFEST,
      css: 42 as unknown as string,
    };
    const outcome = compileDesign(malformed, {
      widgetId: "last-follower",
      baseUrl: "http://localhost:8710",
    });
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    const issue = outcome.issues[0];
    expect(issue?.code).toBe("compile");
    expect(issue?.message).not.toBe("");
    expect(issue?.why).toBeTypeOf("string");
    expect(issue?.fix).toBeTypeOf("string");
    expect((issue?.why ?? "").length).toBeGreaterThan(12);
    expect((issue?.fix ?? "").length).toBeGreaterThan(12);
    expect(issue?.why).toBe(ERROR_EXPLANATIONS.compile?.why);
    expect(issue?.fix).toBe(ERROR_EXPLANATIONS.compile?.fix);
  });

  it("maps the compiler's resolution-config unknown_variable error too", () => {
    let thrown: unknown;
    try {
      compileWidget({
        design: { html: "<p>x</p>" },
        manifest: parseManifest(MANIFEST),
        resolution: { initialValues: { "swc:nope": 1 } },
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(CompileError);
    const error = thrown as CompileError;
    expect(error.code).toBe("unknown_variable");
    const explained = explainIssue({ code: error.code, message: error.message });
    expect(explained.why).toBeTypeOf("string");
    expect(explained.fix).toBeTypeOf("string");
    expect(explained.why).not.toBe(error.message);
  });

  it("falls back to the raw message for an unmapped code with no invented why/fix", () => {
    const explained = explainIssue({
      code: "totally_unknown_code",
      message: "Falla técnica cruda: xyz",
    });
    expect(explained.message).toBe("Falla técnica cruda: xyz");
    expect(explained.why).toBeUndefined();
    expect(explained.fix).toBeUndefined();
  });

  it("keeps the docs modal tied to ERROR_EXPLANATIONS instead of duplicating its strings (T16)", () => {
    const readUi = (file: string): string =>
      readFileSync(new URL(`../../src/ui/${file}`, import.meta.url), "utf8");
    const app = readUi("app.js");
    const html = readUi("index.html");
    const errors = readUi("errors.ts");
    // The modal reads the map published by the errors.ts module at runtime.
    expect(app).toContain("window.__SWC_ERROR_EXPLANATIONS");
    expect(html).toContain('<script type="module" src="errors.js"></script>');
    expect(errors).toContain("__SWC_ERROR_EXPLANATIONS");
    // No explanation string is duplicated in the modal code.
    for (const [code, entry] of Object.entries(ERROR_EXPLANATIONS)) {
      expect(app, `${code} why duplicated`).not.toContain(entry.why);
      expect(app, `${code} fix duplicated`).not.toContain(entry.fix);
    }
  });
});

/* ── IPC public surface ─────────────────────────────────────── */

interface IpcHarness {
  handlers: Map<string, IpcHandler>;
  writes: Array<{ id: string; files: DesignFiles }>;
  widgets: Map<string, { html: string; channelId: string }>;
  settings: Map<string, string>;
  setFolder(folder: string): void;
  setResolveFiles(files: DesignFiles): void;
}

function ipcHarness(): IpcHarness {
  const handlers = new Map<string, IpcHandler>();
  const widgetsRoot = tempDir();
  const pkg = join(widgetsRoot, "stream-pill-follower");
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, "widget.json"), MANIFEST, "utf8");
  writeFileSync(join(pkg, "index.html"), "<p>{{swc:last_follow.name}}</p>", "utf8");

  const widgets = new Map<string, { html: string; channelId: string }>([
    ["last-follower", { html: "<old>", channelId: "42" }],
    ["alert-follow", { html: "<old>", channelId: "42" }],
  ]);
  const settings = new Map<string, string>();
  const writes: Array<{ id: string; files: DesignFiles }> = [];
  let folder = "";
  let resolveFiles: DesignFiles = {
    html: "<p>{{swc:last_follow.name}}</p>",
    manifest: MANIFEST,
  };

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
    bus: { publish: (_event: StreamEvent) => {} },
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
    hasOverride: () => false,
    resolve: () => resolveFiles,
    write: (id, files) => {
      writes.push({ id, files });
    },
    reset: () => {},
  };

  const deps: ShellIpcDeps = {
    ipc: {
      handle(channel, listener) {
        handlers.set(channel, listener);
      },
    },
    shell: { openExternal: async () => {} },
    dialog: {
      showOpenDialog: async () =>
        folder === "" ? { canceled: true, filePaths: [] } : { canceled: false, filePaths: [folder] },
    },
    widgetsRoot,
    sourceStore: store,
    runtime,
  };
  registerIpc(deps);

  return {
    handlers,
    writes,
    widgets,
    settings,
    setFolder: (next) => {
      folder = next;
    },
    setResolveFiles: (files) => {
      resolveFiles = files;
    },
  };
}

interface FailureLike {
  ok?: boolean;
  code?: string;
  message?: string;
  why?: string;
  fix?: string;
  issues?: Array<{
    code?: string;
    message?: string;
    why?: string;
    fix?: string;
    field?: string;
  }>;
}

function call(
  handlers: Map<string, IpcHandler>,
  channel: string,
  ...args: unknown[]
): FailureLike {
  const handler = handlers.get(channel);
  expect(handler, `handler ${channel} registered`).toBeTypeOf("function");
  return (handler as IpcHandler)({}, ...args) as FailureLike;
}

function primaryIssue(result: FailureLike): {
  code?: string;
  message?: string;
  why?: string;
  fix?: string;
  field?: string;
} {
  return result.issues?.[0] ?? result;
}

describe("IPC validation failures carry plain-language why + fix (S6/T15)", () => {
  it("swc:compileDesign maps invalid id, missing channel and missing design", () => {
    const { handlers } = ipcHarness();
    const result = call(handlers, "swc:compileDesign", {
      widgetId: "../evil",
      channelId: "",
      files: undefined,
    });
    expect(result.ok).toBe(false);
    expect(result.issues?.map((issue) => issue.code).sort()).toEqual([
      "invalid_id",
      "missing_design",
      "no_channel",
    ]);
    for (const issue of result.issues ?? []) {
      expect(issue.why, `${issue.code} why`).toBeTypeOf("string");
      expect(issue.fix, `${issue.code} fix`).toBeTypeOf("string");
      expect((issue.why ?? "").length, `${issue.code} why length`).toBeGreaterThan(12);
      expect((issue.fix ?? "").length, `${issue.code} fix length`).toBeGreaterThan(12);
      expect(issue.why, `${issue.code} why is not raw`).not.toBe(issue.message);
    }
  });

  it("swc:replaceWidgetDesign rejects a bad template with why + fix and persists nothing", () => {
    const { handlers, writes } = ipcHarness();
    const result = call(handlers, "swc:replaceWidgetDesign", {
      id: "last-follower",
      files: { html: "<p>{{swc:nope.x}}</p>", manifest: "" },
      size: { width: 213, height: 74 },
    });
    expect(result.ok).toBe(false);
    expect(writes).toEqual([]);
    const issue = primaryIssue(result);
    expect(issue.code).toBe("unknown_token");
    expect(issue.message).toContain("swc:nope.x");
    expect(issue.why).toBeTypeOf("string");
    expect(issue.fix).toBeTypeOf("string");
    expect((issue.why ?? "").length).toBeGreaterThan(12);
    expect((issue.fix ?? "").length).toBeGreaterThan(12);
    expect(issue.why).not.toBe(issue.message);
  });

  it("swc:replaceWidgetDesign reports a missing index.html as mapped missing_html", () => {
    const { handlers, writes } = ipcHarness();
    const result = call(handlers, "swc:replaceWidgetDesign", {
      id: "last-follower",
      files: { html: "   ", manifest: "" },
    });
    expect(result.ok).toBe(false);
    expect(writes).toEqual([]);
    const issue = primaryIssue(result);
    expect(issue.code).toBe("missing_html");
    expect(issue.message).toContain("index.html");
    expect(issue.why).toBeTypeOf("string");
    expect(issue.fix).toBeTypeOf("string");
    expect(issue.why).not.toBe(issue.message);
  });

  it("swc:pickDesignFolder maps a folder without index.html to missing_html", async () => {
    const { handlers, setFolder } = ipcHarness();
    setFolder(tempDir());
    const result = (await (handlers.get("swc:pickDesignFolder") as IpcHandler)(
      {},
    )) as FailureLike;
    expect(result.ok).toBe(false);
    expect(result.message).toContain("index.html");
    expect(result.code).toBe("missing_html");
    expect(result.why).toBeTypeOf("string");
    expect(result.fix).toBeTypeOf("string");
    expect((result.why ?? "").length).toBeGreaterThan(12);
    expect((result.fix ?? "").length).toBeGreaterThan(12);
  });

  it("PRESERVE: swc:pickDesignFolder still returns the files and designSystem flag", async () => {
    const { handlers, setFolder } = ipcHarness();
    const folder = tempDir();
    writeFileSync(join(folder, "index.html"), "<p>{{swc:last_follow.name}}</p>", "utf8");
    writeFileSync(
      join(folder, "widget.json"),
      JSON.stringify({ ...JSON.parse(MANIFEST), designSystem: false }),
      "utf8",
    );
    setFolder(folder);
    const result = (await (handlers.get("swc:pickDesignFolder") as IpcHandler)(
      {},
    )) as {
      ok: boolean;
      name?: string;
      files?: DesignFiles;
      designSystem?: boolean;
    };
    expect(result.ok).toBe(true);
    expect(result.name).toBe(basename(folder));
    expect(result.files?.html).toContain("last_follow.name");
    expect(result.designSystem).toBe(false);
  });

  it("swc:saveWidgetConfig preserves the typed code + why + fix on a compile failure", () => {
    const { handlers, settings } = ipcHarness();
    const result = call(handlers, "swc:saveWidgetConfig", {
      widgetId: "alert-follow",
      files: { html: "<p>{{swc:nope.x}}</p>", manifest: MANIFEST },
      config: { goalTarget: "", goalMode: "total" },
    });
    expect(result.ok).toBe(false);
    const issue = primaryIssue(result);
    expect(issue.field).toBe("design");
    expect(issue.code).toBe("unknown_token");
    expect(issue.message).toContain("swc:nope.x");
    expect(issue.why).toBeTypeOf("string");
    expect(issue.fix).toBeTypeOf("string");
    expect((issue.why ?? "").length).toBeGreaterThan(12);
    expect(settings.has("widget.alert-follow.config")).toBe(false);
  });

  it("swc:widgetSaveConfig carries why + fix when the resolved source fails to compile", () => {
    const { handlers, settings, widgets, setResolveFiles } = ipcHarness();
    setResolveFiles({ html: "<p>{{swc:nope.x}}</p>", manifest: MANIFEST });
    const result = call(handlers, "swc:widgetSaveConfig", {
      id: "last-follower",
      config: {},
    });
    expect(result.ok).toBe(false);
    const issue = primaryIssue(result);
    expect(issue.code).toBe("unknown_token");
    expect(issue.message).toContain("swc:nope.x");
    expect(issue.why).toBeTypeOf("string");
    expect(issue.fix).toBeTypeOf("string");
    expect((issue.why ?? "").length).toBeGreaterThan(12);
    expect(settings.has("widget.last-follower.config")).toBe(false);
    expect(widgets.get("last-follower")?.html).toBe("<old>");
  });
});
