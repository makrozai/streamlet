/**
 * S5 residue: instance configs saved before T3 still hold the OLD English alert
 * text defaults and override the packages' Spanish ones. A saved text slot that
 * EXACTLY equals its pre-Spanish default must read as "no override" on both
 * paths that feed the streamer: the Designer detail (swc:widgetDetail) and the
 * compile/precompile path (precompileBuiltIns + swc:widgetSaveConfig).
 */

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  LEGACY_ALERT_TEXT_DEFAULTS,
  normalizeLegacyTextDefaults,
} from "../../src/app/legacy-text-defaults.js";
import { precompileBuiltIns } from "../../src/app/precompile.js";
import { compileWidget } from "../../src/compiler/compile.js";
import { parseManifest } from "../../src/compiler/manifest.js";
import { DesignSourceStore } from "../../src/store/design-source-store.js";
import type { WidgetInstanceConfig } from "../../src/ui/widget-config.js";
import {
  registerIpc,
  type IpcHandler,
  type ShellIpcDeps,
  type ShellRuntime,
} from "../../electron/shell-ipc.js";
import type { StreamEvent } from "../../src/domain/events.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const WIDGETS_ROOT = resolve(HERE, "../../widgets");

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "swc-legacy-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/**
 * The exact pre-T3 English defaults, read from git history
 * (`git show HEAD:widgets/alert-<pkg>/widget.json`) before T3 translated them.
 * Slots whose default did NOT change ("subs", "Kicks", "viewers") are absent:
 * their legacy default is also the current one, so there is nothing to drop.
 */
const LEGACY: Record<string, Record<string, string>> = {
  "alert-follow": {
    followHeadline: "New follower",
    followDetail: "joined the community",
  },
  "alert-sub": {
    subHeadline: "New subscriber",
    subMonthsSuffix: "-month subscriber",
    subGiftedPrefix: "gifted by",
  },
  "alert-gift": {
    giftHeadline: "Gifted subs",
    giftCountPrefix: "gifted",
    giftGifteesPrefix: "to",
  },
  "alert-donation": { donationHeadline: "New donation" },
  "alert-redeem": { redeemHeadline: "Reward redeemed" },
  "alert-host": { hostHeadline: "Incoming host", hostViewersPrefix: "brought" },
};

interface TextCase {
  type: string;
  slot: string;
  legacy: string;
  current: string;
}

function currentDefault(type: string, slot: string): string {
  const manifest = JSON.parse(
    readFileSync(join(WIDGETS_ROOT, type, "widget.json"), "utf8"),
  ) as { config?: { texts?: Record<string, { default?: string }> } };
  return manifest.config?.texts?.[slot]?.default ?? "";
}

const CASES: TextCase[] = Object.entries(LEGACY).flatMap(([type, slots]) =>
  Object.entries(slots).map(([slot, legacy]) => ({
    type,
    slot,
    legacy,
    current: currentDefault(type, slot),
  })),
);

/** `[type, slot, legacy, current]` rows for the table-driven assertions. */
const ROWS: string[][] = CASES.map((c) => [c.type, c.slot, c.legacy, c.current]);

/* ── pure normalization ───────────────────────────────────────── */

describe("normalizeLegacyTextDefaults — pre-Spanish alert defaults", () => {
  it("covers exactly the pre-T3 English defaults of the six alert packages", () => {
    expect(LEGACY_ALERT_TEXT_DEFAULTS).toEqual(LEGACY);
  });

  it("names slots that exist in every real package and differ from the current default", () => {
    expect(CASES).toHaveLength(12);
    for (const { type, slot, legacy, current } of CASES) {
      expect(current, `${type}.${slot} default`).not.toBe("");
      expect(current, `${type}.${slot} kept its Spanish default`).not.toBe(legacy);
    }
  });

  it.each(ROWS)(
    "%s.%s: an exact legacy default is dropped (no override)",
    (type, slot, legacy) => {
      expect(normalizeLegacyTextDefaults({ texts: { [slot as string]: legacy } }, type as string)).toEqual({});
    },
  );

  it.each(ROWS)("%s.%s: a user-modified value is kept", (type, slot) => {
    const texts = { [slot as string]: "Texto propio del streamer" };
    expect(normalizeLegacyTextDefaults({ texts }, type as string)).toEqual({ texts });
  });

  it.each(ROWS)("%s.%s: a value equal to the NEW Spanish default is kept", (type, slot, _legacy, current) => {
    const texts = { [slot as string]: current };
    expect(normalizeLegacyTextDefaults({ texts }, type as string)).toEqual({ texts });
  });

  it("drops only the legacy slot and keeps the user's own overrides", () => {
    const config = {
      texts: { followHeadline: "New follower", followDetail: "mi línea" },
    };
    expect(normalizeLegacyTextDefaults(config, "alert-follow")).toEqual({
      texts: { followDetail: "mi línea" },
    });
  });

  it("keeps a legacy-looking value typed into a different slot", () => {
    const config = { texts: { followDetail: "New follower" } };
    expect(normalizeLegacyTextDefaults(config, "alert-follow")).toEqual(config);
  });

  it("leaves other widget types untouched", () => {
    const config = { texts: { hint: "New follower", badgeText: "to" } };
    expect(normalizeLegacyTextDefaults(config, "chat-overlay")).toEqual(config);
  });

  it("preserves goal and options when the legacy text is dropped", () => {
    const config = {
      goal: { target: 10, mode: "total" as const },
      texts: { hostHeadline: "Incoming host" },
      options: { durationSeconds: 5 },
    };
    expect(normalizeLegacyTextDefaults(config, "alert-host")).toEqual({
      goal: { target: 10, mode: "total" },
      options: { durationSeconds: 5 },
    });
  });

  it("passes through configs without texts (and undefined)", () => {
    expect(normalizeLegacyTextDefaults(undefined, "alert-follow")).toBeUndefined();
    const config = { goal: { target: 5, mode: "session" as const } };
    expect(normalizeLegacyTextDefaults(config, "alert-follow")).toEqual(config);
  });

  it("returns the identical object for every non-legacy input", () => {
    const otherType = { texts: { hint: "New follower", badgeText: "to" } };
    expect(normalizeLegacyTextDefaults(otherType, "chat-overlay")).toBe(otherType);

    const noTexts = { goal: { target: 5, mode: "session" as const } };
    expect(normalizeLegacyTextDefaults(noTexts, "alert-follow")).toBe(noTexts);

    const empty = {};
    expect(normalizeLegacyTextDefaults(empty, "alert-follow")).toBe(empty);

    const nonLegacy = {
      goal: { target: 10, mode: "total" as const },
      texts: { followHeadline: "Nuevo seguidor", followDetail: "mi línea" },
    };
    expect(normalizeLegacyTextDefaults(nonLegacy, "alert-follow")).toBe(nonLegacy);

    const wrongSlot = { texts: { followDetail: "New follower" } };
    expect(normalizeLegacyTextDefaults(wrongSlot, "alert-follow")).toBe(wrongSlot);

    expect(normalizeLegacyTextDefaults(undefined, "alert-follow")).toBeUndefined();
    expect(normalizeLegacyTextDefaults(undefined, "chat-overlay")).toBeUndefined();
  });

  it("does not mutate the stored config it normalizes", () => {
    const config = { texts: { followHeadline: "New follower" } };
    normalizeLegacyTextDefaults(config, "alert-follow");
    expect(config).toEqual({ texts: { followHeadline: "New follower" } });
  });
});

/* ── compile/precompile path ──────────────────────────────────── */

describe("precompileBuiltIns — legacy English defaults compile Spanish", () => {
  it("recompiles a stored legacy alert config with the Spanish defaults", () => {
    const store = new DesignSourceStore(tempDir());
    const puts = new Map<string, { html: string; channelId: string }>();
    const saved: Record<string, WidgetInstanceConfig> = {
      "alert-follow": {
        texts: { followHeadline: "New follower", followDetail: "joined the community" },
      },
      "alert-sub": { texts: { subMonthsSuffix: "-month subscriber" } },
    };
    const result = precompileBuiltIns({
      widgetsRoot: WIDGETS_ROOT,
      resolve: (id, builtInDir) => store.resolve(id, builtInDir),
      getConfig: (id) => saved[id],
      put: (id, widget) => puts.set(id, widget),
      channelId: "42",
      compile: compileWidget,
      parseManifest,
      types: ["alert-follow", "alert-sub"],
    });
    expect(result.errors).toEqual([]);
    const follow = puts.get("alert-follow")?.html ?? "";
    expect(follow).toContain("Nuevo seguidor");
    expect(follow).toContain("se unió a la comunidad");
    expect(follow).not.toContain("New follower");
    expect(follow).not.toContain("joined the community");
    const sub = puts.get("alert-sub")?.html ?? "";
    expect(sub).toContain("meses");
    expect(sub).not.toContain("-month subscriber");
  });
});

/* ── Designer detail + save paths (shell IPC) ─────────────────── */

interface IpcHarness {
  handlers: Map<string, IpcHandler>;
  widgets: Map<string, { html: string; channelId: string }>;
  settings: Map<string, string>;
}

function ipcHarness(): IpcHarness {
  const handlers = new Map<string, IpcHandler>();
  const widgets = new Map<string, { html: string; channelId: string }>([
    ["alert-follow", { html: "<old>", channelId: "42" }],
    ["alert-sub", { html: "<old>", channelId: "42" }],
  ]);
  const settings = new Map<string, string>();
  const published: StreamEvent[] = [];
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
  const deps: ShellIpcDeps = {
    ipc: {
      handle(channel, listener) {
        handlers.set(channel, listener);
      },
    },
    shell: { openExternal: async () => {} },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    widgetsRoot: WIDGETS_ROOT,
    sourceStore: new DesignSourceStore(tempDir()),
    runtime,
    rebindWidgets: () => {},
  };
  registerIpc(deps);
  return { handlers, widgets, settings };
}

function call(
  handlers: Map<string, IpcHandler>,
  channel: string,
  ...args: unknown[]
): Record<string, unknown> {
  const handler = handlers.get(channel);
  expect(handler, `handler ${channel} registered`).toBeTypeOf("function");
  return (handler as IpcHandler)({}, ...args) as Record<string, unknown>;
}

interface DetailResult {
  ok: boolean;
  detail?: {
    textSlots: Array<{ key: string; default: string; label: string }>;
    config?: { texts?: Record<string, string>; goal?: unknown; options?: unknown };
  };
}

describe("swc:widgetDetail — the Designer shows the Spanish default for legacy saves", () => {
  it("drops a stored pre-Spanish default so the field falls back to the Spanish default", () => {
    const { handlers, settings } = ipcHarness();
    settings.set(
      "widget.alert-follow.config",
      JSON.stringify({
        texts: { followHeadline: "New follower", followDetail: "joined the community" },
      }),
    );
    const res = call(handlers, "swc:widgetDetail", "alert-follow") as unknown as DetailResult;
    expect(res.ok).toBe(true);
    expect(res.detail?.config?.texts).toBeUndefined();
    const slots = res.detail?.textSlots ?? [];
    expect(slots.find((s) => s.key === "followHeadline")?.default).toBe("Nuevo seguidor");
    expect(slots.find((s) => s.key === "followDetail")?.default).toBe("se unió a la comunidad");
  });

  it("keeps the streamer's own override next to a dropped legacy default", () => {
    const { handlers, settings } = ipcHarness();
    settings.set(
      "widget.alert-follow.config",
      JSON.stringify({ texts: { followHeadline: "New follower", followDetail: "mi línea" } }),
    );
    const res = call(handlers, "swc:widgetDetail", "alert-follow") as unknown as DetailResult;
    expect(res.detail?.config?.texts).toEqual({ followDetail: "mi línea" });
  });

  it("keeps a saved value that happens to equal the new Spanish default", () => {
    const { handlers, settings } = ipcHarness();
    settings.set("widget.alert-follow.config", JSON.stringify({ texts: { followHeadline: "Nuevo seguidor" } }));
    const res = call(handlers, "swc:widgetDetail", "alert-follow") as unknown as DetailResult;
    expect(res.detail?.config?.texts).toEqual({ followHeadline: "Nuevo seguidor" });
  });
});

describe("swc:widgetSaveConfig — saving recompiles Spanish and stops re-storing the legacy text", () => {
  it("drops legacy values from the payload before compiling and persisting", () => {
    const { handlers, widgets, settings } = ipcHarness();
    const res = call(handlers, "swc:widgetSaveConfig", {
      id: "alert-follow",
      config: { texts: { followHeadline: "New follower", followDetail: "joined the community" } },
    });
    expect(res.ok).toBe(true);
    const html = widgets.get("alert-follow")?.html ?? "";
    expect(html).toContain("Nuevo seguidor");
    expect(html).not.toContain("New follower");
    const stored = settings.get("widget.alert-follow.config") ?? "";
    expect(stored).not.toContain("New follower");
    expect(stored).not.toContain("joined the community");
  });

  it("persists a non-legacy alert config verbatim", () => {
    const { handlers, widgets, settings } = ipcHarness();
    const config = {
      goal: { target: 25, mode: "total" as const },
      texts: { followHeadline: "Nuevo seguidor", followDetail: "mi línea" },
    };
    const res = call(handlers, "swc:widgetSaveConfig", { id: "alert-follow", config });
    expect(res.ok).toBe(true);
    expect(res.config).toEqual({
      goal: { target: 25, mode: "total" },
      texts: { followHeadline: "Nuevo seguidor", followDetail: "mi línea" },
    });
    const stored = settings.get("widget.alert-follow.config") ?? "";
    expect(JSON.parse(stored)).toEqual({
      goal: { target: 25, mode: "total" },
      texts: { followHeadline: "Nuevo seguidor", followDetail: "mi línea" },
    });
    const html = widgets.get("alert-follow")?.html ?? "";
    expect(html).toContain("Nuevo seguidor");
    expect(html).toContain("mi línea");
  });

  it("keeps a real override and compiles it into the widget", () => {
    const { handlers, widgets, settings } = ipcHarness();
    const res = call(handlers, "swc:widgetSaveConfig", {
      id: "alert-follow",
      config: { texts: { followHeadline: "New follower", followDetail: "¡gracias!" } },
    });
    expect(res.ok).toBe(true);
    const html = widgets.get("alert-follow")?.html ?? "";
    expect(html).toContain("¡gracias!");
    expect(html).toContain("Nuevo seguidor");
    expect(settings.get("widget.alert-follow.config")).toContain("¡gracias!");
  });
});
