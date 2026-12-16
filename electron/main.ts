/**
 * Electron shell (T14 + T13b wiring, specs S6/S8/S11): window + app
 * composition + IPC wiring. The IPC rules live in `./shell-ipc.ts` (unit-
 * tested with injected Electron modules); this file owns real I/O and
 * lifecycle only.
 *
 * Launch: `npm start` → `npm run build` → `electron dist/electron/main.js`.
 * The app boots from the EMITTED graph in `dist/` (tsconfig.electron.json):
 * Electron's bundled Node strips TypeScript but does NOT rewrite the repo's
 * `.js` specifiers to `.ts`, so the source graph cannot load one level deep
 * (regression probe: scripts/check-entry-graph.cjs).
 *
 * Resource base: `app.getAppPath()` is the ENTRY FILE's directory when
 * Electron is launched with a file path (verified: Electron 45.5.0), so the
 * app root is resolved by walking up to the nearest package.json — correct
 * for both `dist/electron/main.js` and a future packaged layout.
 */

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, screen, shell } from "electron";
import { createApp, type App } from "../src/app/compose.js";
import type { KickAccountOptions } from "../src/app/account-auth.js";
import { loadKickCredentials, resolveCredentialConfigPath } from "../src/app/credentials.js";
import { precompileBuiltIns, PREVIEW_CHANNEL } from "../src/app/precompile.js";
import { DEFAULT_TOKENS_FILENAME } from "../src/auth/token-store.js";
import { compileWidget } from "../src/compiler/compile.js";
import { parseManifest } from "../src/compiler/manifest.js";
import { DesignSourceStore } from "../src/store/design-source-store.js";
import { CHANNELS_SETTINGS_KEY, parseChannelsSettings } from "../src/ui/wizard.js";
import {
  parseWidgetInstanceConfig,
  widgetConfigSettingKey,
} from "../src/ui/widget-config.js";
import { precompileCustomOverride } from "./custom-precompile.js";
import { createBeforeQuitHandler, registerIpc } from "./shell-ipc.js";
import { isSmokeMode, runSmokeExit, runStartup } from "./startup.js";
import { migrateUserData } from "./user-data.js";

// Browser sources (OBS) play audio without a gesture; match that here so the
// preview and the copied links behave the same.
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");


/** The directory holding package.json / widgets / config (see the header). */
function findAppRoot(startDir: string): string {
  let dir = startDir;
  for (let depth = 0; depth < 6; depth += 1) {
    if (existsSync(join(dir, "package.json"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return startDir;
}

const APP_ROOT = findAppRoot(dirname(fileURLToPath(import.meta.url)));

// One data root (S1): a script launch (`npm start`) defaults to the "Electron"
// userData folder while a packaged build uses the app name. Point every launch
// at the same folder and migrate the legacy dev data once (with a backup).
const dataRoot = migrateUserData({ appDataRoot: app.getPath("appData") });
app.setPath("userData", dataRoot.targetDir);

// Windows taskbar/notification identity (must be set before ready).
app.setAppUserModelId("com.makrozai.streamlet");

// Single writer: the app owns one database; a second instance focuses the
// first instead of opening a concurrent writer. Smoke runs are exempt so the
// packaged verification can boot while a dev instance is open.
const hasSingleInstance = isSmokeMode(process.argv, process.env) || app.requestSingleInstanceLock();
if (!hasSingleInstance) {
  app.quit();
} else {
  app.on("second-instance", () => {
    mainWindow?.show();
    mainWindow?.focus();
  });
}

let runtime: App | undefined;
let mainWindow: BrowserWindow | undefined;

/** Persisted window geometry (`window.bounds` setting). */
interface SavedWindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized?: boolean;
}

function readWindowBounds(current: App | undefined): SavedWindowBounds | undefined {
  try {
    const raw = current?.getSetting("window.bounds");
    if (raw === undefined) return undefined;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const record = parsed as Record<string, unknown>;
    const width = record["width"];
    const height = record["height"];
    if (typeof width !== "number" || typeof height !== "number") return undefined;
    return {
      width: Math.max(1040, Math.round(width)),
      height: Math.max(680, Math.round(height)),
      ...(typeof record["x"] === "number" ? { x: Math.round(record["x"]) } : {}),
      ...(typeof record["y"] === "number" ? { y: Math.round(record["y"]) } : {}),
      ...(record["maximized"] === true ? { maximized: true } : {}),
    };
  } catch {
    return undefined;
  }
}

/** Drops saved coordinates that no longer touch any display. */
function boundsAreVisible(bounds: SavedWindowBounds): boolean {
  if (bounds.x === undefined || bounds.y === undefined) return true;
  return screen.getAllDisplays().some((display) => {
    const area = display.workArea;
    return (
      bounds.x! < area.x + area.width &&
      bounds.x! + bounds.width > area.x &&
      bounds.y! < area.y + area.height &&
      bounds.y! + bounds.height > area.y
    );
  });
}

function saveWindowBounds(window: BrowserWindow): void {
  try {
    const normal = window.isMaximized() ? window.getNormalBounds() : window.getBounds();
    runtime?.setSetting(
      "window.bounds",
      JSON.stringify({ ...normal, maximized: window.isMaximized() }),
    );
  } catch {
    // Geometry is cosmetic; never block shutdown.
  }
}

function createWindow(): void {
  const saved = readWindowBounds(runtime);
  const geometry =
    saved !== undefined
      ? {
          width: saved.width,
          height: saved.height,
          ...(saved.x !== undefined &&
          saved.y !== undefined &&
          boundsAreVisible(saved)
            ? { x: saved.x, y: saved.y }
            : {}),
        }
      : { width: 1320, height: 860 };
  const window = new BrowserWindow({
    ...geometry,
    minWidth: 1040,
    minHeight: 680,
    title: "Streamlet",
    icon: join(APP_ROOT, "dist", "src", "ui", "assets", "icon.ico"),
    backgroundColor: "#0c0416",
    show: false,
    // The renderer draws the window controls so the topbar gradient runs
    // edge to edge (S2). Frameless windows keep native resize/snap on Windows.
    frame: false,
    webPreferences: {
      preload: fileURLToPath(new URL("./preload.cjs", import.meta.url)),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow = window;
  window.on("closed", () => {
    mainWindow = undefined;
  });
  const sendState = (): void => {
    if (!window.isDestroyed()) window.webContents.send("swc:window-state", window.isMaximized());
  };
  window.on("maximize", sendState);
  window.on("unmaximize", sendState);
  window.on("close", () => saveWindowBounds(window));
  if (saved?.maximized === true) window.maximize();
  // Paint the boot overlay before the window appears (no white flash, no
  // "account not linked" moment while the first state resolves).
  window.once("ready-to-show", () => {
    window.show();
  });
  void window.loadFile(fileURLToPath(new URL("../src/ui/index.html", import.meta.url)));
}

async function bootstrap(): Promise<void> {
  if (!hasSingleInstance) return;
  await app.whenReady();

  // Product-owned Kick app credentials (gitignored config; loaded at runtime,
  // never hardcoded). A load failure keeps everything else working and shows
  // the human message on the Connect-account action.
  let account: KickAccountOptions | undefined;
  let credentialsError: string | undefined;
  try {
    account = {
      credentials: loadKickCredentials({
        // Packaged: the per-user data dir (the asar is read-only); dev: the
        // repo's config/. Env overrides still win in loadKickCredentials.
        filePath: resolveCredentialConfigPath({
          userDataDir: app.getPath("userData"),
          appRoot: APP_ROOT,
          packaged: app.isPackaged,
        }),
      }),
      tokenFile: join(app.getPath("userData"), DEFAULT_TOKENS_FILENAME),
    };
  } catch (error) {
    credentialsError = error instanceof Error ? error.message : String(error);
  }

  const runtimeApp = createApp({
    dbPath: join(app.getPath("userData"), "swc.db"),
    kick: { slug: "" }, // channels attach from stored settings below (wizard-added)
    // Widget-owned fonts (local woff2), independent from the app shell font.
    fontsDir: join(APP_ROOT, "dist", "src", "ui", "fonts"),
    // Test/dev only: a second instance (or a smoke run) can bind another port
    // while the normal app keeps 8710. OAuth redirects still assume 8710.
    ...(Number.isInteger(Number(process.env.SWC_PORT)) && Number(process.env.SWC_PORT) > 0
      ? { port: Number(process.env.SWC_PORT) }
      : {}),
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

  const sourceStore = new DesignSourceStore(join(app.getPath("userData"), "designs"));

  /** Compiles every built-in widget against one channel id. */
  const precompile = (channelId: string): void => {
    precompileBuiltIns({
      widgetsRoot: join(APP_ROOT, "widgets"),
      resolve: (id, builtInDir) => sourceStore.resolve(id, builtInDir),
      getConfig: (id) =>
        parseWidgetInstanceConfig(runtimeApp.getSetting(widgetConfigSettingKey(id))),
      put: (id, widget) => runtimeApp.widgets.put(id, widget),
      channelId,
      compile: compileWidget,
      parseManifest,
    });
    // T14: `custom` has no built-in package, but an uploaded override must
    // still be live at /w/custom right after a restart.
    precompileCustomOverride({
      store: sourceStore,
      getConfig: (id) =>
        parseWidgetInstanceConfig(runtimeApp.getSetting(widgetConfigSettingKey(id))),
      put: (id, widget) => runtimeApp.widgets.put(id, widget),
      channelId,
      compile: compileWidget,
      parseManifest,
    });
  };

  registerIpc({
    ipc: ipcMain,
    shell,
    // Single-signature adapter: electron's showOpenDialog is overloaded with
    // a window-first variant the narrow seam does not need.
    dialog: {
      showOpenDialog: (options) => dialog.showOpenDialog(options),
    },
    widgetsRoot: join(APP_ROOT, "widgets"),
    sourceStore,
    runtime: runtimeApp,
    credentialsError,
    onWidgetConfigSaved: () => {
      runtimeApp.reseedDemo();
    },
    rebindWidgets: (channelId) => {
      precompile(channelId);
    },
    windowControls: {
      minimize: () => mainWindow?.minimize(),
      toggleMaximize: () => {
        if (mainWindow === undefined) return;
        if (mainWindow.isMaximized()) mainWindow.unmaximize();
        else mainWindow.maximize();
      },
      close: () => mainWindow?.close(),
      isMaximized: () => mainWindow?.isMaximized() ?? false,
    },
    onStateChanged: () => {
      mainWindow?.webContents.send("swc:state-changed");
    },
  });
  await runtimeApp.start();

  // Linked account (S4): its own channel is the source of truth, so the wizard
  // does not ask for the slug twice. A persisted channel boots immediately;
  // the identity still refreshes in the background for the topbar.
  if (runtimeApp.listChannels().length === 0) {
    const profile = await runtimeApp.refreshAccountProfile();
    if (profile.channel !== undefined) {
      try {
        await runtimeApp.addChannel(profile.channel.slug);
      } catch {
        // The manual slug path stays available when the account attach fails.
      }
    }
  } else {
    void runtimeApp.refreshAccountProfile().then(() => {
      // The renderer may already be up: replace the account skeleton as soon
      // as the profile lands instead of waiting for the periodic refresh.
      mainWindow?.webContents.send("swc:state-changed");
    });
  }

  // Precompile AFTER start: the connectors have resolved each channel's numeric
  // id by now, so widgets get a real channelId (the SSE /live route rejects an
  // empty one). With no channel attached, a preview channel keeps sample events
  // flowing to the Designer preview.
  precompile(runtimeApp.listChannels()[0]?.channelId ?? PREVIEW_CHANNEL);

  // Persist the Designer demo data under the reserved channel: the preview and
  // its `?demo=1` URL then render real content from the SSE snapshot, with no
  // publish-before-connect race.
  runtimeApp.reseedDemo();

  createWindow();

  // Display-attached boot verification: `--smoke` or SWC_SMOKE=1 → print
  // SMOKE_OK and quit through the normal chain after ~2 s.
  if (isSmokeMode(process.argv, process.env)) {
    runSmokeExit({
      log: (line) => console.log(line),
      quit: () => app.quit(),
      schedule: (fn, ms) => {
        setTimeout(fn, ms);
      },
    });
  }
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on(
  "before-quit",
  createBeforeQuitHandler({
    getRuntime: () => runtime,
    quit: () => app.quit(),
  }),
);

// Loud startup: any boot failure (store construction included) shows a
// visible error and exits non-zero — the app never hangs headless again.
runStartup({
  boot: bootstrap,
  showError: (title, content) => {
    console.error(`[startup] ${title}: ${content}`);
    dialog.showErrorBox(title, content);
  },
  exit: (code) => {
    app.exit(code);
  },
});
