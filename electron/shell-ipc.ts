/**
 * Testable Electron IPC surface (T14 + T13b wiring): every `swc:*` handler
 * plus the before-quit shutdown chain. Electron modules are injected so the
 * guardrails run as ordinary unit tests (tests/app/shell-ipc-guardrails.test.ts);
 * `electron/main.ts` wires the real modules in at launch.
 *
 * Repo-convention `.js` specifiers: this module is compiled into `dist/` by
 * `npm run build` (tsconfig.electron.json), where the specifiers resolve to
 * the emitted JS — Electron's bundled Node strips TypeScript but does NOT
 * rewrite `.js` specifiers to `.ts`, so the app boots from the emitted graph
 * (`electron dist/electron/main.js`).
 *
 * Security posture: renderer input is hostile. Slugs go through
 * `normalizeChannelSlug`, built-in names through a route-safe pattern (never
 * a path from IPC), widget ids through the id pattern, and `shell.openExternal`
 * only ever receives the internally generated Kick authorize URL.
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import type { AccountProfile, App, CaptureState } from "../src/app/compose.js";
import { DEFAULT_WIDGET_PORT } from "../src/app/compose.js";
import type { KickAuthorizationFlow } from "../src/auth/kick-oauth.js";
import { builtInPackageFor, widgetIdForType, widgetTypeForId } from "../src/catalog/widget-ids.js";
import { parseManifest } from "../src/compiler/manifest.js";
import { sampleEventsForWidget } from "../src/app/simulate.js";
import { widgetUrl } from "../src/app/widget-store.js";
import { PREVIEW_CHANNEL } from "../src/app/precompile.js";
import { DEMO_CHANNEL } from "../src/domain/demo-channel.js";
import type { StreamEvent } from "../src/domain/events.js";
import type { DesignSourceStoreLike } from "../src/store/design-source-store.js";
import { buildEmptyWidgetDetail, buildWidgetDetail } from "../src/ui/widget-model.js";
import { normalizeWidgetOptions } from "../src/ui/widget-options.js";
import type { KeywordRulesInput } from "../src/projection/keyword-matcher.js";
import { KeywordMatcher } from "../src/projection/keyword-matcher.js";
import type { StoredWidget } from "../src/server/widget-server.js";
import {
  compileDesign,
  designSystemEnabled,
  variableGuide,
  widgetTypeOptions,
  type DesignIssue,
  type DesignSource,
} from "../src/ui/designer.js";
import { goalSettings, positiveNumber, type GoalTargetsInput } from "../src/ui/settings.js";
import { explainIssue } from "../src/ui/errors.js";
import { normalizeLegacyTextDefaults } from "../src/app/legacy-text-defaults.js";
import {
  goalKeyOfHtml,
  goalStatus,
  parseWidgetInstanceConfig,
  widgetConfigSettingKey,
  widgetConfigSettings,
  widgetConfigSettingsValue,
  type GoalKey,
  type WidgetConfigFormInput,
  type WidgetInstanceConfig,
} from "../src/ui/widget-config.js";
import {
  CHANNELS_SETTINGS_KEY,
  accountConnectionState,
  channelsSettingsValue,
  normalizeChannelSlug,
  parseChannelsSettings,
  type AccountConnectionState,
} from "../src/ui/wizard.js";

export type IpcHandler = (event: unknown, ...args: unknown[]) => unknown;

export interface IpcRegistrar {
  handle(channel: string, listener: IpcHandler): void;
}

export interface ShellLike {
  openExternal(url: string): unknown;
}

export interface DialogLike {
  showOpenDialog(options: {
    title: string;
    properties: ("openFile" | "openDirectory")[];
  }): Promise<{ canceled: boolean; filePaths: string[] }>;
}

export interface WidgetRegistry {
  get(id: string): StoredWidget | undefined;
  put(id: string, widget: StoredWidget): void;
  list(): { id: string; channelId: string }[];
}

/** The App surface the shell needs (structurally satisfied by `App`). */
export interface ShellRuntime {
  port(): number | undefined;
  getSetting(key: string): string | undefined;
  setSetting(key: string, value: string): void;
  /** Latest `counter_update` value per name for one channel (live readouts). */
  counterSnapshot(channelId: string): Record<string, string | number | boolean>;
  listChannels(): { slug: string; channelId?: string }[];
  addChannel(slug: string): Promise<void>;
  accountState(): AccountConnectionState;
  /** Cached linked-account identity (topbar/account card). */
  accountProfile(): AccountProfile;
  /** Refreshes the linked-account identity with its token. */
  refreshAccountProfile(): Promise<AccountProfile>;
  /** Revokes and clears the linked account. */
  disconnectAccount(): Promise<void>;
  /** Capture health (socket, last event per group, errors). */
  captureState(): CaptureState;
  beginAccountFlow(): KickAuthorizationFlow;
  setKeywordRules(rules: KeywordRulesInput): void;
  widgets: WidgetRegistry;
  /** The SSE bus (used by "Probar" to publish a sample event). */
  bus?: {
    publish(event: StreamEvent): void;
    clientCount?(channelId?: string): number;
  };
  stop(): Promise<void>;
}

export interface ShellIpcDeps {
  ipc: IpcRegistrar;
  shell: ShellLike;
  dialog: DialogLike;
  /** Absolute path of the built-in widgets folder. */
  widgetsRoot: string;
  /** Per-widget design source overrides (userData/designs). Optional in tests. */
  sourceStore?: DesignSourceStoreLike;
  runtime: ShellRuntime;
  /** Credential-load failure to surface on the account action, when any. */
  credentialsError?: string;
  /** Called after a widget instance config is saved (demo data refresh). */
  onWidgetConfigSaved?: () => void;
  /** Recompiles every built-in widget against a channel (hot channel attach). */
  rebindWidgets?: (channelId: string) => void;
  /** Frameless-window controls drawn by the renderer (S2). */
  windowControls?: {
    minimize(): void;
    toggleMaximize(): void;
    close(): void;
    isMaximized(): boolean;
  };
  /** Pushes a "state changed" nudge to the renderer (account attached). */
  onStateChanged?: () => void;
}

export interface PreventableEvent {
  preventDefault(): void;
}

export interface QuitDeps {
  getRuntime: () => Pick<App, "stop"> | undefined;
  quit: () => void;
}

type DesignFilesPayload = DesignSource;

/** Placeholder served at /w/custom after the uploaded design is discarded. */
const CUSTOM_EMPTY_HTML =
  '<!doctype html><html lang="es"><head><meta charset="utf-8" /></head><body>' +
  "<p>Personalizado necesita un template subido desde el Diseñador.</p>" +
  "</body></html>";

interface ImportOutcome {
  ok: boolean;
  canceled?: boolean;
  name?: string;
  files?: DesignFilesPayload;
  /** Whether the loaded design applies the MakroZai design system. */
  designSystem?: boolean;
  message?: string;
  /** Machine code + plain-language why/fix when the failure is typed. */
  code?: string;
  why?: string;
  fix?: string;
}

/** Reads one design folder (widget.json + index.html + optional style.css/widget.js). */
function readDesignFiles(dir: string): DesignFilesPayload {
  const htmlPath = join(dir, "index.html");
  if (!existsSync(htmlPath)) throw new Error("no index.html in the design folder");
  const manifestPath = join(dir, "widget.json");
  const files: DesignFilesPayload = {
    html: readFileSync(htmlPath, "utf8"),
    manifest: existsSync(manifestPath) ? readFileSync(manifestPath, "utf8") : "",
  };
  const cssPath = join(dir, "style.css");
  if (existsSync(cssPath)) files.css = readFileSync(cssPath, "utf8");
  const jsPath = join(dir, "widget.js");
  if (existsSync(jsPath)) files.js = readFileSync(jsPath, "utf8");
  return files;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Folder-read failures: typed validation errors get the central why/fix. */
function importFailure(error: unknown): ImportOutcome {
  const message = messageOf(error);
  if (message === "no index.html in the design folder") {
    return { ok: false, ...explainIssue({ code: "missing_html", message }) };
  }
  return { ok: false, message };
}

export function registerIpc(deps: ShellIpcDeps): void {
  const { ipc, shell, dialog, widgetsRoot, runtime } = deps;

  /**
   * A non-empty channel for a widget: its real stored one, else the live
   * channel (a widget still pinned to the demo channel follows a newly
   * attached one), else preview.
   */
  const currentChannelId = (stored: { channelId?: string } | undefined): string => {
    const live = runtime.listChannels()[0]?.channelId;
    if (stored && typeof stored.channelId === "string" && stored.channelId !== "") {
      if (stored.channelId !== PREVIEW_CHANNEL) return stored.channelId;
      if (live !== undefined && live !== "") return live;
      return stored.channelId;
    }
    return live ?? PREVIEW_CHANNEL;
  };

  /**
   * Saved instance config for one widget, with the pre-Spanish alert text
   * defaults dropped (T3/S5 residue): an old config saved before the Spanish
   * defaults reads as "no override" on both the Designer detail and every
   * compile, so the package's Spanish default applies instead of frozen English.
   */
  const instanceConfigFor = (
    type: string | undefined,
    widgetId: string,
  ): WidgetInstanceConfig | undefined =>
    normalizeLegacyTextDefaults(
      parseWidgetInstanceConfig(runtime.getSetting(widgetConfigSettingKey(widgetId))),
      type ?? "",
    );

  ipc.handle("swc:getState", () => ({
    port: runtime.port() ?? DEFAULT_WIDGET_PORT,
    channels: runtime.listChannels(),
    account: {
      ...(deps.credentialsError !== undefined
        ? accountConnectionState({ hasCredentials: false, hint: deps.credentialsError })
        : runtime.accountState()),
      ...runtime.accountProfile(),
    },
    settings: {
      goals: {
        followers: runtime.getSetting("goal.followers.target") ?? "",
        kicks: runtime.getSetting("goal.kicks.target") ?? "",
        subs: runtime.getSetting("goal.subs.target") ?? "",
        followersEvery: runtime.getSetting("goal.milestones.followers_every") ?? "",
      },
      keywordRules: runtime.getSetting("keyword.rules") ?? "",
    },
    onboarding: {
      dismissed: runtime.getSetting("onboarding.dismissed") === "1",
      copied: runtime.getSetting("onboarding.copied") === "1",
    },
    widgets: runtime.widgets.list(),
  }));

  ipc.handle("swc:windowMinimize", () => {
    deps.windowControls?.minimize();
    return { ok: true };
  });

  ipc.handle("swc:windowToggleMaximize", () => {
    deps.windowControls?.toggleMaximize();
    return { ok: true, maximized: deps.windowControls?.isMaximized() ?? false };
  });

  ipc.handle("swc:windowClose", () => {
    deps.windowControls?.close();
    return { ok: true };
  });

  ipc.handle("swc:windowState", () => ({
    maximized: deps.windowControls?.isMaximized() ?? false,
  }));

  /** Opens a widget URL in the default browser (loopback URLs only). */
  ipc.handle("swc:openUrl", (_event, rawUrl) => {    const url = String(rawUrl ?? "");
    if (!/^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\//.test(url)) {
      return { ok: false, message: "Solo se abren URLs locales del widget." };
    }
    void shell.openExternal(url);
    return { ok: true };
  });

  ipc.handle("swc:addChannel", async (_event, rawSlug) => {
    const check = normalizeChannelSlug(String(rawSlug ?? ""));
    if (!check.ok) return { ok: false, message: check.message };
    const list = parseChannelsSettings(runtime.getSetting(CHANNELS_SETTINGS_KEY));
    if (!list.includes(check.slug)) {
      list.push(check.slug);
      runtime.setSetting(CHANNELS_SETTINGS_KEY, channelsSettingsValue(list));
    }
    try {
      await runtime.addChannel(check.slug);
    } catch (error) {
      return { ok: false, message: messageOf(error) };
    }
    // Bind the widgets to the channel that just resolved its numeric id; the
    // OBS URLs stay the same but start carrying real data immediately.
    const live = runtime.listChannels()[0]?.channelId;
    if (live !== undefined && live !== "") deps.rebindWidgets?.(live);
    return { ok: true };
  });

  ipc.handle("swc:widgetTypes", () => widgetTypeOptions());

  ipc.handle("swc:refreshAccount", async () => {
    const profile = await runtime.refreshAccountProfile();
    return { ok: true, account: { ...runtime.accountState(), ...profile } };
  });

  ipc.handle("swc:capture", () => runtime.captureState());

  ipc.handle("swc:onboarding", (_event, raw) => {
    const patch = (raw ?? {}) as { dismissed?: unknown; copied?: unknown };
    if (typeof patch.dismissed === "boolean") {
      runtime.setSetting("onboarding.dismissed", patch.dismissed ? "1" : "0");
    }
    if (typeof patch.copied === "boolean") {
      runtime.setSetting("onboarding.copied", patch.copied ? "1" : "0");
    }
    return { ok: true };
  });

  ipc.handle("swc:disconnectAccount", async () => {
    try {
      await runtime.disconnectAccount();
      deps.onStateChanged?.();
      return { ok: true };
    } catch (error) {
      return { ok: false, message: messageOf(error) };
    }
  });

  ipc.handle("swc:beginConnect", (_event, ..._hostile) => {
    try {
      // Renderer args are ignored by design: the authorize URL is generated
      // here (PKCE flow) and is the only URL the shell ever opens.
      const flow = runtime.beginAccountFlow();
      void shell.openExternal(flow.authorizeUrl);
      // On completion: read the account's channel, attach it (S4) and tell the
      // renderer to refresh the identity.
      void flow.tokens
        .then(async () => {
          const profile = await runtime.refreshAccountProfile();
          const slug = profile.channel?.slug;
          if (slug !== undefined) {
            try {
              await runtime.addChannel(slug);
            } catch {
              // A failed attach keeps the account linked; the wizard can retry.
            }
            const live = runtime.listChannels()[0]?.channelId;
            if (live !== undefined && live !== "") deps.rebindWidgets?.(live);
          }
          deps.onStateChanged?.();
        })
        .catch(() => {
          // The OAuth flow reports its own failure in the browser window.
        });
      return { ok: true, authorizeUrl: flow.authorizeUrl };
    } catch (error) {
      return { ok: false, message: messageOf(error) };
    }
  });

  ipc.handle("swc:guide", (_event, typeId) => {
    try {
      return { ok: true, entries: variableGuide(String(typeId ?? "")) };
    } catch (error) {
      return { ok: false, message: messageOf(error) };
    }
  });

  ipc.handle("swc:pickDesignFolder", async (): Promise<ImportOutcome> => {
    const result = await dialog.showOpenDialog({
      title: "Import a design folder",
      properties: ["openDirectory"],
    });
    if (result.canceled || result.filePaths.length === 0) return { canceled: true, ok: false };
    const dir = result.filePaths[0] ?? "";
    try {
      const files = readDesignFiles(dir);
      return {
        ok: true,
        name: basename(dir),
        files,
        designSystem: designSystemEnabled(files.manifest),
      };
    } catch (error) {
      return importFailure(error);
    }
  });

  ipc.handle("swc:listBuiltIns", (): string[] => {
    if (!existsSync(widgetsRoot)) return [];
    return readdirSync(widgetsRoot, { withFileTypes: true })
      .filter(
        (entry) => entry.isDirectory() && existsSync(join(widgetsRoot, entry.name, "widget.json")),
      )
      .map((entry) => entry.name)
      .sort();
  });

  ipc.handle("swc:importBuiltIn", (_event, rawName): ImportOutcome => {
    const name = String(rawName ?? "");
    // Route-safe name only: never let IPC reach outside the widgets folder.
    if (!/^[A-Za-z0-9_-]+$/.test(name)) return { ok: false, message: "Unknown built-in design." };
    const dir = join(widgetsRoot, name);
    try {
      const files = readDesignFiles(dir);
      return {
        ok: true,
        name,
        files,
        designSystem: designSystemEnabled(files.manifest),
      };
    } catch (error) {
      return importFailure(error);
    }
  });

  ipc.handle("swc:compileDesign", (_event, payload) => {
    const input = (payload ?? {}) as {
      widgetId?: unknown;
      channelId?: unknown;
      files?: DesignSource;
      designSystem?: unknown;
    };
    const widgetId = String(input.widgetId ?? "").trim();
    const channelId = String(input.channelId ?? "");
    const issues: DesignIssue[] = [];
    if (!/^[A-Za-z0-9_-]+$/.test(widgetId)) {
      issues.push(
        explainIssue({
          code: "invalid_id",
          message: 'Widget id: use letters, digits, "_" or "-".',
        }),
      );
    }
    if (channelId === "") {
      issues.push(
        explainIssue({
          code: "no_channel",
          message: "Add a channel before compiling a widget.",
        }),
      );
    }
    if (input.files === undefined) {
      issues.push(explainIssue({ code: "missing_design", message: "Import a design first." }));
    }
    if (issues.length > 0) return { ok: false, issues };

    const outcome = compileDesign(input.files as DesignSource, {
      widgetId,
      baseUrl: `http://localhost:${runtime.port() ?? DEFAULT_WIDGET_PORT}`,
      // Recompiles honor the instance's saved config (T17b): text slots and
      // defaults resolve exactly as when the configuration panel saved them.
      instanceConfig: instanceConfigFor(widgetTypeForId(widgetId), widgetId),
      // The designer panel's "Apply MakroZai design system" toggle; absent
      // keeps the design's manifest flag (default on).
      ...(typeof input.designSystem === "boolean"
        ? { designSystem: input.designSystem }
        : {}),
    });
    if (!outcome.ok) return outcome;
    runtime.widgets.put(widgetId, { html: outcome.html, channelId });
    return outcome;
  });

  ipc.handle("swc:listWidgets", () => runtime.widgets.list());

  ipc.handle("swc:widgetList", () => {
    const store = deps.sourceStore;
    return widgetTypeOptions().map((type) => {
      const id = widgetIdForType(type.id);
      const pkg = builtInPackageFor(type.id);
      let size: { width: number; height: number } | undefined;
      if (pkg !== undefined) {
        try {
          const dir = join(deps.widgetsRoot, pkg);
          const files = store ? store.resolve(id, dir) : readDesignFiles(dir);
          size = parseManifest(files.manifest).size;
        } catch {
          size = undefined;
        }
      } else if (store?.hasOverride(id)) {
        try {
          size = parseManifest(store.resolve(id, "").manifest).size;
        } catch {
          size = undefined;
        }
      }
      return {
        type: type.id,
        id,
        name: type.label,
        description: type.description,
        hasOverride: store ? store.hasOverride(id) : false,
        ...(size !== undefined ? { size } : {}),
      };
    });
  });

  ipc.handle("swc:widgetDetail", (_event, rawId) => {
    const id = String(rawId ?? "");
    const type = widgetTypeForId(id);
    if (!type) return { ok: false, message: "Unknown widget." };
    const meta = widgetTypeOptions().find((entry) => entry.id === type);
    if (!meta) return { ok: false, message: "Unknown widget." };
    const pkg = builtInPackageFor(type);
    const store = deps.sourceStore;
    const baseUrl = `http://localhost:${runtime.port() ?? DEFAULT_WIDGET_PORT}`;
    const config = instanceConfigFor(type, id);
    if (pkg === undefined) {
      // T14: `custom` has no built-in package. Until an override exists it is
      // still a valid Designer entry with its fixed URL and an empty state.
      if (store?.hasOverride(id)) {
        try {
          const files = store.resolve(id, "");
          const detail = buildWidgetDetail({
            type,
            id,
            name: meta.label,
            description: meta.description,
            files,
            ...(config !== undefined ? { config } : {}),
            baseUrl,
            hasOverride: true,
          });
          return { ok: true, detail };
        } catch (error) {
          return { ok: false, message: messageOf(error) };
        }
      }
      return {
        ok: true,
        detail: buildEmptyWidgetDetail({
          type,
          id,
          name: meta.label,
          description: meta.description,
          ...(config !== undefined ? { config } : {}),
          baseUrl,
        }),
      };
    }
    const builtInDir = join(deps.widgetsRoot, pkg);
    try {
      const files = store ? store.resolve(id, builtInDir) : readDesignFiles(builtInDir);
      const detail = buildWidgetDetail({
        type,
        id,
        name: meta.label,
        description: meta.description,
        files,
        ...(config !== undefined ? { config } : {}),
        baseUrl,
        hasOverride: store ? store.hasOverride(id) : false,
      });
      return { ok: true, detail };
    } catch (error) {
      return { ok: false, message: messageOf(error) };
    }
  });

  /** Publish sample events so the preview shows the widget ("Probar"). */
  ipc.handle("swc:simulateWidget", (_event, rawId, rawOptions) => {
    const id = String(rawId ?? "");
    const type = widgetTypeForId(id);
    if (!type) return { ok: false, message: "Unknown widget." };
    const stored = runtime.widgets.get(id);
    const channelId = currentChannelId(stored);
    const options = (rawOptions ?? {}) as { demoOnly?: unknown };
    const config = parseWidgetInstanceConfig(runtime.getSetting(widgetConfigSettingKey(id)));
    const events = sampleEventsForWidget(type, channelId, config?.goal?.target);
    if (events.length === 0) {
      return { ok: false, message: "Este widget no tiene una prueba simulada." };
    }
    const bus = runtime.bus;
    if (!bus) return { ok: false, message: "Vista previa no disponible." };
    // The Designer preview listens on the demo channel; the OBS URL listens on
    // the widget's channel. "Probar" reaches both; the automatic preview seed
    // stays demo-only so it never fires a phantom alert on a live overlay.
    const channels =
      options.demoOnly === true ? [DEMO_CHANNEL] : [...new Set([channelId, DEMO_CHANNEL])];
    const publishAll = () => {
      for (const channel of channels) {
        for (const event of events) bus.publish({ ...event, channelId: channel });
      }
    };
    // A surface may still be connecting; retry the same event objects (same
    // id/at, so chat dedupes) until at least one client is listening.
    const listening = () =>
      !bus.clientCount || channels.some((channel) => (bus.clientCount?.(channel) ?? 0) > 0);
    if (listening()) {
      publishAll();
    } else {
      setTimeout(() => {
        if (listening()) publishAll();
      }, 600);
      setTimeout(() => {
        if (listening()) publishAll();
      }, 1600);
      setTimeout(() => {
        if (listening()) publishAll();
      }, 3200);
    }
    return { ok: true };
  });

  /** Save one widget's config: the main reads the resolved source and recompiles. */
  ipc.handle("swc:widgetSaveConfig", (_event, payload) => {
    const input = (payload ?? {}) as { id?: unknown; config?: unknown };
    const id = String(input.id ?? "");
    const type = widgetTypeForId(id);
    if (!type) return { ok: false, message: "Unknown widget." };
    const pkg = builtInPackageFor(type);
    const store = deps.sourceStore;
    const stored = runtime.widgets.get(id);
    if (stored === undefined) {
      return {
        ok: false,
        message: type === "custom" ? "Subí un template antes de guardar." : "Precompile the widget first.",
      };
    }
    const config =
      normalizeLegacyTextDefaults(
        parseWidgetInstanceConfig(JSON.stringify(input.config ?? {})) ?? {},
        type,
      ) ?? {};
    const options = normalizeWidgetOptions(type, config.options);
    if (Object.keys(options).length > 0) config.options = options;
    else delete config.options;
    try {
      let files: DesignSource;
      if (pkg !== undefined) {
        const builtInDir = join(deps.widgetsRoot, pkg);
        files = store ? store.resolve(id, builtInDir) : readDesignFiles(builtInDir);
      } else {
        if (!store || !store.hasOverride(id)) {
          return { ok: false, message: "Subí un template antes de guardar." };
        }
        files = store.resolve(id, "");
      }
      const outcome = compileDesign(files, {
        widgetId: id,
        baseUrl: `http://localhost:${runtime.port() ?? DEFAULT_WIDGET_PORT}`,
        instanceConfig: config,
      });
      if (!outcome.ok) return { ok: false, issues: outcome.issues };
      runtime.setSetting(widgetConfigSettingKey(id), widgetConfigSettingsValue(config));
      runtime.widgets.put(id, { html: outcome.html, channelId: currentChannelId(stored) });
      return { ok: true, url: outcome.url, config };
    } catch (error) {
      return { ok: false, message: messageOf(error) };
    }
  });

  /** Replace a widget's template: validate, persist the override, recompile. */
  ipc.handle("swc:replaceWidgetDesign", (_event, payload) => {
    const input = (payload ?? {}) as {
      id?: unknown;
      files?: DesignSource;
      designSystem?: unknown;
      size?: unknown;
    };
    const id = String(input.id ?? "");
    const type = widgetTypeForId(id);
    if (!type) return { ok: false, message: "Unknown widget." };
    const pkg = builtInPackageFor(type);
    const files = input.files;
    if (files === undefined || String(files.html ?? "").trim() === "") {
      return {
        ok: false,
        issues: [
          explainIssue({
            code: "missing_html",
            message: "The folder has no index.html.",
          }),
        ],
      };
    }
    const store = deps.sourceStore;
    if (!store) return { ok: false, message: "Design storage is unavailable." };
    try {
      let manifestSource = String(files.manifest ?? "").trim();
      if (manifestSource === "") {
        const sizeObj = input.size as { width?: unknown; height?: unknown } | undefined;
        const isDim = (d: unknown): d is number =>
          typeof d === "number" && Number.isInteger(d) && d > 0;
        // Built-ins fall back to the shipped package size; `custom` has no
        // package, so a manifest-less upload uses a sensible default if the
        // renderer could not measure the design either.
        const fallbackSize =
          pkg !== undefined
            ? parseManifest(readDesignFiles(join(deps.widgetsRoot, pkg)).manifest).size
            : { width: 400, height: 120 };
        const size =
          sizeObj && isDim(sizeObj.width) && isDim(sizeObj.height)
            ? { width: sizeObj.width, height: sizeObj.height }
            : fallbackSize;
        manifestSource = JSON.stringify({
          type,
          size,
          ...(typeof input.designSystem === "boolean" ? { designSystem: input.designSystem } : {}),
        });
      } else {
        // The selected widget owns the type: validate, then force it.
        const parsed = parseManifest(manifestSource);
        manifestSource = JSON.stringify({ ...parsed, type });
      }
      const candidate: DesignSource = { ...files, manifest: manifestSource };
      const config = instanceConfigFor(type, id) ?? {};
      const outcome = compileDesign(candidate, {
        widgetId: id,
        baseUrl: `http://localhost:${runtime.port() ?? DEFAULT_WIDGET_PORT}`,
        instanceConfig: config,
        ...(typeof input.designSystem === "boolean"
          ? { designSystem: input.designSystem }
          : {}),
      });
      if (!outcome.ok) return { ok: false, issues: outcome.issues };
      store.write(id, {
        html: candidate.html,
        ...(candidate.css !== undefined ? { css: candidate.css } : {}),
        ...(candidate.js !== undefined ? { js: candidate.js } : {}),
        manifest: manifestSource,
      });
      runtime.widgets.put(id, {
        html: outcome.html,
        channelId: currentChannelId(runtime.widgets.get(id)),
      });
      return { ok: true, url: outcome.url, source: "override" as const };
    } catch (error) {
      return { ok: false, message: messageOf(error) };
    }
  });

  /** Discard a widget's uploaded template and recompile the built-in one. */
  ipc.handle("swc:resetWidgetDesign", (_event, rawId) => {
    const id = String(rawId ?? "");
    const type = widgetTypeForId(id);
    if (!type) return { ok: false, message: "Unknown widget." };
    const pkg = builtInPackageFor(type);
    const store = deps.sourceStore;
    if (store) store.reset(id);
    if (pkg === undefined) {
      // T14: `custom` has no built-in design to fall back to. Replace the
      // compiled widget with a clear placeholder so the discarded design is
      // no longer served at /w/custom, and return to the empty detail state.
      const baseUrl = `http://localhost:${runtime.port() ?? DEFAULT_WIDGET_PORT}`;
      runtime.widgets.put(id, {
        html: CUSTOM_EMPTY_HTML,
        channelId: currentChannelId(runtime.widgets.get(id)),
      });
      return { ok: true, url: widgetUrl(baseUrl, id), source: "empty" as const };
    }
    const builtInDir = join(deps.widgetsRoot, pkg);
    try {
      const builtInFiles = readDesignFiles(builtInDir);
      const config = instanceConfigFor(type, id) ?? {};
      const outcome = compileDesign(builtInFiles, {
        widgetId: id,
        baseUrl: `http://localhost:${runtime.port() ?? DEFAULT_WIDGET_PORT}`,
        instanceConfig: config,
      });
      if (!outcome.ok) return { ok: false, issues: outcome.issues };
      runtime.widgets.put(id, {
        html: outcome.html,
        channelId: currentChannelId(runtime.widgets.get(id)),
      });
      return { ok: true, url: outcome.url, source: "builtin" as const };
    } catch (error) {
      return { ok: false, message: messageOf(error) };
    }
  });

  /** Live readout inputs for one instance (goal + latest derived current). */
  function panelReadout(
    stored: { html: string; channelId: string },
    target: number | undefined,
  ): {
    goal?: GoalKey;
    current?: number;
    readout: ReturnType<typeof goalStatus>;
  } {
    const goal = goalKeyOfHtml(stored.html);
    const counters = runtime.counterSnapshot(currentChannelId(stored));
    const raw = goal !== undefined ? counters[`goal_${goal}_current`] : undefined;
    const current = typeof raw === "number" && Number.isFinite(raw) ? raw : undefined;
    return {
      ...(goal !== undefined ? { goal } : {}),
      ...(current !== undefined ? { current } : {}),
      readout: goalStatus(current, target),
    };
  }

  ipc.handle("swc:widgetConfig", (_event, rawWidgetId, rawTarget) => {
    const widgetId = String(rawWidgetId ?? "");
    if (!/^[A-Za-z0-9_-]+$/.test(widgetId)) {
      return {
        ok: false,
        issues: [{ field: "widgetId", message: 'Widget id: use letters, digits, "_" or "-".' }],
      };
    }
    const stored = runtime.widgets.get(widgetId);
    if (stored === undefined) {
      return {
        ok: false,
        issues: [
          { field: "widgetId", message: "Compile the widget before opening its configuration." },
        ],
      };
    }
    const config: WidgetInstanceConfig =
      instanceConfigFor(widgetTypeForId(widgetId), widgetId) ?? {};
    const formTarget = positiveNumber(rawTarget as string | number | undefined);
    return {
      ok: true,
      config,
      ...panelReadout(stored, formTarget ?? config.goal?.target),
    };
  });

  ipc.handle("swc:saveWidgetConfig", (_event, payload) => {
    const source = (
      typeof payload === "string" ? { widgetId: payload } : (payload ?? {})
    ) as {
      widgetId?: unknown;
      files?: DesignSource;
      config?: WidgetConfigFormInput;
      designSystem?: unknown;
    };
    const widgetId = String(source.widgetId ?? "");
    if (!/^[A-Za-z0-9_-]+$/.test(widgetId)) {
      return {
        ok: false,
        issues: [{ field: "widgetId", message: 'Widget id: use letters, digits, "_" or "-".' }],
      };
    }
    const stored = runtime.widgets.get(widgetId);
    if (stored === undefined) {
      return {
        ok: false,
        issues: [
          { field: "widgetId", message: "Compile the widget before saving its configuration." },
        ],
      };
    }
    const form = widgetConfigSettings(widgetId, source.config ?? {});
    if (form.issues.length > 0) return { ok: false, issues: form.issues };
    const files = source.files;
    if (files === undefined || String(files.html ?? "").trim() === "") {
      return {
        ok: false,
        issues: [
          {
            field: "design",
            message: "Import the design again before saving — the widget is recompiled from it.",
          },
        ],
      };
    }

    const savedConfig =
      normalizeLegacyTextDefaults(form.config ?? {}, widgetTypeForId(widgetId) ?? "") ?? {};
    const outcome = compileDesign(files, {
      widgetId,
      baseUrl: `http://localhost:${runtime.port() ?? DEFAULT_WIDGET_PORT}`,
      instanceConfig: savedConfig,
      ...(typeof source.designSystem === "boolean"
        ? { designSystem: source.designSystem }
        : {}),
    });
    if (!outcome.ok) {
      return {
        ok: false,
        issues: outcome.issues.map((issue) => ({ field: "design", ...issue })),
      };
    }

    // Persist first, then recompile the instance in place: the OBS URL is
    // stable and the served widget updates live.
    runtime.setSetting(widgetConfigSettingKey(widgetId), widgetConfigSettingsValue(savedConfig));
    runtime.widgets.put(widgetId, { html: outcome.html, channelId: currentChannelId(stored) });
    deps.onWidgetConfigSaved?.();
    return {
      ok: true,
      url: outcome.url,
      config: savedConfig,
      ...panelReadout(stored, savedConfig.goal?.target),
    };
  });

  ipc.handle(
    "swc:saveSettings",
    (_event, payload): { issues: { field: string; message: string }[] } => {
      const input = (payload ?? {}) as { goals?: GoalTargetsInput; keywordRules?: unknown };
      const goals = goalSettings(input.goals ?? {});
      if (goals.issues.length > 0) return { issues: goals.issues };

      const rules = String(input.keywordRules ?? "");
      let rulesError: string | undefined;
      // Reuse the matcher's parser as the single rules validation.
      new KeywordMatcher({
        rules,
        sink: () => {},
        onError: (error) => {
          rulesError = error.message;
        },
      });
      if (rulesError !== undefined) {
        return { issues: [{ field: "keywordRules", message: rulesError }] };
      }

      for (const [key, value] of Object.entries(goals.settings)) {
        runtime.setSetting(key, value);
      }
      runtime.setSetting("keyword.rules", rules);
      runtime.setKeywordRules(rules);
      return { issues: [] };
    },
  );
}

/**
 * The before-quit chain: preventDefault exactly once, stop the runtime, then
 * quit — and a rejecting `stop()` can never strand the quit (or leak an
 * unhandled rejection).
 */
export function createBeforeQuitHandler(
  deps: QuitDeps,
): (event: PreventableEvent) => void {
  let quitting = false;
  return (event) => {
    const runtime = deps.getRuntime();
    if (quitting || runtime === undefined) return;
    event.preventDefault();
    quitting = true;
    void runtime
      .stop()
      .catch(() => {})
      .finally(() => deps.quit());
  };
}
