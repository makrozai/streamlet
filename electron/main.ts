/**
 * Electron shell (T14, specs S6/S8/S11): window + app composition + the IPC
 * the plain-HTML UI calls. All wizard/designer/settings rules live in the
 * tested pure functions under src/ui/; this file only owns I/O (dialogs,
 * files, persistence) and window lifecycle.
 *
 * Launch: `npm start` (package.json "main" points here). The file is erasable
 * TypeScript and imports repo modules with explicit `.ts` specifiers because
 * Electron's bundled Node strips types without rewriting `.js` specifiers
 * (verified against Electron 45.5.0). It is therefore NOT part of `npm run
 * typecheck`'s `src`/`tests` program; it is checked by the focused tsc run
 * reported in the T14 handoff.
 */

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, shell } from "electron";
import { createApp, DEFAULT_WIDGET_PORT, type App } from "../src/app/compose.ts";
import type { KickAccountOptions } from "../src/app/account-auth.ts";
import { loadKickCredentials } from "../src/app/credentials.ts";
import { DEFAULT_TOKENS_FILENAME } from "../src/auth/token-store.ts";
import {
  compileDesign,
  variableGuide,
  widgetTypeOptions,
  type DesignIssue,
  type DesignSource,
} from "../src/ui/designer.ts";
import { goalSettings, type GoalTargetsInput } from "../src/ui/settings.ts";
import {
  CHANNELS_SETTINGS_KEY,
  accountConnectionState,
  channelsSettingsValue,
  normalizeChannelSlug,
  parseChannelsSettings,
} from "../src/ui/wizard.ts";
import { KeywordMatcher } from "../src/projection/keyword-matcher.ts";

type DesignFilesPayload = DesignSource;

interface ImportOutcome {
  ok: boolean;
  canceled?: boolean;
  name?: string;
  files?: DesignFilesPayload;
  message?: string;
}

let runtime: App | undefined;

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

function registerIpc(runtimeApp: App, credentialsError: string | undefined): void {
  ipcMain.handle("swc:getState", () => ({
    port: runtimeApp.port() ?? DEFAULT_WIDGET_PORT,
    channels: runtimeApp.listChannels(),
    account:
      credentialsError !== undefined
        ? accountConnectionState({ hasCredentials: false, hint: credentialsError })
        : runtimeApp.accountState(),
    settings: {
      goals: {
        followers: runtimeApp.getSetting("goal.followers.target") ?? "",
        kicks: runtimeApp.getSetting("goal.kicks.target") ?? "",
        subs: runtimeApp.getSetting("goal.subs.target") ?? "",
        followersEvery: runtimeApp.getSetting("goal.milestones.followers_every") ?? "",
      },
      keywordRules: runtimeApp.getSetting("keyword.rules") ?? "",
    },
    widgets: runtimeApp.widgets.list(),
  }));

  ipcMain.handle("swc:addChannel", async (_event, rawSlug: unknown) => {
    const check = normalizeChannelSlug(String(rawSlug ?? ""));
    if (!check.ok) return { ok: false, message: check.message };
    const list = parseChannelsSettings(runtimeApp.getSetting(CHANNELS_SETTINGS_KEY));
    if (!list.includes(check.slug)) {
      list.push(check.slug);
      runtimeApp.setSetting(CHANNELS_SETTINGS_KEY, channelsSettingsValue(list));
    }
    try {
      await runtimeApp.addChannel(check.slug);
    } catch (error) {
      return { ok: false, message: messageOf(error) };
    }
    return { ok: true };
  });

  ipcMain.handle("swc:widgetTypes", () => widgetTypeOptions());

  ipcMain.handle("swc:beginConnect", () => {
    try {
      const flow = runtimeApp.beginAccountFlow();
      // The browser is opened here (main process); the URL is also returned
      // so the UI can show it as a copy fallback. It carries no secrets.
      void shell.openExternal(flow.authorizeUrl);
      return { ok: true, authorizeUrl: flow.authorizeUrl };
    } catch (error) {
      return { ok: false, message: messageOf(error) };
    }
  });

  ipcMain.handle("swc:guide", (_event, typeId: unknown) => {
    try {
      return { ok: true, entries: variableGuide(String(typeId ?? "")) };
    } catch (error) {
      return { ok: false, message: messageOf(error) };
    }
  });

  ipcMain.handle("swc:pickDesignFolder", async (): Promise<ImportOutcome> => {
    const result = await dialog.showOpenDialog({
      title: "Import a design folder",
      properties: ["openDirectory"],
    });
    if (result.canceled || result.filePaths.length === 0) return { canceled: true, ok: false };
    const dir = result.filePaths[0] ?? "";
    try {
      return { ok: true, name: basename(dir), files: readDesignFiles(dir) };
    } catch (error) {
      return { ok: false, message: messageOf(error) };
    }
  });

  ipcMain.handle("swc:listBuiltIns", (): string[] => {
    const root = join(app.getAppPath(), "widgets");
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, "widget.json")))
      .map((entry) => entry.name)
      .sort();
  });

  ipcMain.handle("swc:importBuiltIn", (_event, rawName: unknown): ImportOutcome => {
    const name = String(rawName ?? "");
    // Route-safe name only: never let IPC reach outside the widgets folder.
    if (!/^[A-Za-z0-9_-]+$/.test(name)) return { ok: false, message: "Unknown built-in design." };
    const dir = join(app.getAppPath(), "widgets", name);
    try {
      return { ok: true, name, files: readDesignFiles(dir) };
    } catch (error) {
      return { ok: false, message: messageOf(error) };
    }
  });

  ipcMain.handle("swc:compileDesign", (_event, payload: unknown) => {
    const input = (payload ?? {}) as {
      widgetId?: unknown;
      channelId?: unknown;
      files?: DesignSource;
    };
    const widgetId = String(input.widgetId ?? "").trim();
    const channelId = String(input.channelId ?? "");
    const issues: DesignIssue[] = [];
    if (!/^[A-Za-z0-9_-]+$/.test(widgetId)) {
      issues.push({
        code: "invalid_id",
        message: 'Widget id: use letters, digits, "_" or "-".',
      });
    }
    if (channelId === "") {
      issues.push({ code: "no_channel", message: "Add a channel before compiling a widget." });
    }
    if (input.files === undefined) {
      issues.push({ code: "missing_design", message: "Import a design first." });
    }
    if (issues.length > 0) return { ok: false, issues };

    const outcome = compileDesign(input.files as DesignSource, {
      widgetId,
      baseUrl: `http://localhost:${runtimeApp.port() ?? DEFAULT_WIDGET_PORT}`,
    });
    if (!outcome.ok) return outcome;
    runtimeApp.widgets.put(widgetId, { html: outcome.html, channelId });
    return outcome;
  });

  ipcMain.handle("swc:listWidgets", () => runtimeApp.widgets.list());

  ipcMain.handle(
    "swc:saveSettings",
    (_event, payload: unknown): { issues: { field: string; message: string }[] } => {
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
        runtimeApp.setSetting(key, value);
      }
      runtimeApp.setSetting("keyword.rules", rules);
      runtimeApp.setKeywordRules(rules);
      return { issues: [] };
    },
  );
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1180,
    height: 780,
    minWidth: 960,
    minHeight: 620,
    title: "Stream Widgets Connector",
    backgroundColor: "#171310",
    titleBarStyle: "hidden",
    titleBarOverlay: { color: "#171310", symbolColor: "#f0e9dc", height: 40 },
    webPreferences: {
      preload: fileURLToPath(new URL("./preload.cjs", import.meta.url)),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  void window.loadFile(fileURLToPath(new URL("../src/ui/index.html", import.meta.url)));
}

async function bootstrap(): Promise<void> {
  await app.whenReady();

  // Product-owned Kick app credentials (gitignored config; loaded at runtime,
  // never hardcoded). A load failure keeps everything else working and shows
  // the human message on the Connect-account action.
  let account: KickAccountOptions | undefined;
  let credentialsError: string | undefined;
  try {
    account = {
      credentials: loadKickCredentials({
        filePath: join(app.getAppPath(), "config", "kick-app.local.json"),
      }),
      tokenFile: join(app.getPath("userData"), DEFAULT_TOKENS_FILENAME),
    };
  } catch (error) {
    credentialsError = messageOf(error);
  }

  const runtimeApp = createApp({
    dbPath: join(app.getPath("userData"), "swc.db"),
    kick: { slug: "" }, // channels attach from stored settings below (wizard-added)
    ...(account !== undefined ? { account } : {}),
    onError: () => {
      // Surfaced through getState; the app never dies on source errors.
    },
  });
  runtime = runtimeApp;

  // Restore the wizard-added channels (public data, no login needed).
  for (const slug of parseChannelsSettings(runtimeApp.getSetting(CHANNELS_SETTINGS_KEY))) {
    try {
      await runtimeApp.addChannel(slug);
    } catch {
      // A bad stored slug skips that channel; the rest still run.
    }
  }

  registerIpc(runtimeApp, credentialsError);
  await runtimeApp.start();
  createWindow();
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

let quitting = false;
app.on("before-quit", (event) => {
  if (quitting || runtime === undefined) return;
  event.preventDefault();
  quitting = true;
  void runtime.stop().finally(() => app.quit());
});

void bootstrap();
