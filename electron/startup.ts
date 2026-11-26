/**
 * Testable startup policy for the Electron shell (T14 correction batch):
 *
 * - {@link runStartup} makes startup failures LOUD: a boot failure (including
 *   a synchronous construction throw) surfaces through a visible error and a
 *   non-zero exit — the app must never hang headless again.
 * - {@link isSmokeMode} + {@link runSmokeExit} implement the display-attached
 *   boot verification: `electron dist/electron/main.js --smoke` (or
 *   `SWC_SMOKE=1`) boots, creates the window, prints `SMOKE_OK` and quits
 *   after ~2 s with exit 0.
 *
 * Electron modules are injected so both policies run as unit tests;
 * `electron/main.ts` wires the real ones.
 */

/** Visible title of the fatal startup error surface. */
export const STARTUP_ERROR_TITLE = "Stream Widgets Connector failed to start";

/** The line the smoke verification greps for. */
export const SMOKE_OK_LINE = "SMOKE_OK";

export interface StartupDeps {
  /** Boots the app (store + composition + window). May throw or reject. */
  boot: () => void | Promise<void>;
  /** Shows a visible fatal-error surface (Electron `dialog.showErrorBox`). */
  showError: (title: string, content: string) => void;
  /** Terminates the process with the given exit code. */
  exit: (code: number) => void;
}

export interface SmokeExitDeps {
  log: (line: string) => void;
  /** Quits gracefully (the before-quit chain stops the runtime first). */
  quit: () => void;
  schedule: (fn: () => void, ms: number) => unknown;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Runs the boot and turns ANY failure into a visible error + exit 1. */
export function runStartup(deps: StartupDeps): void {
  void Promise.resolve()
    .then(() => deps.boot())
    .catch((error: unknown) => {
      deps.showError(STARTUP_ERROR_TITLE, messageOf(error));
      deps.exit(1);
    });
}

/** Smoke mode: `--smoke` on the command line or `SWC_SMOKE=1` in the env. */
export function isSmokeMode(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  return argv.includes("--smoke") || env["SWC_SMOKE"] === "1";
}

/** After `delayMs`: print the smoke line and quit through the normal chain. */
export function runSmokeExit(deps: SmokeExitDeps, delayMs = 2000): void {
  deps.schedule(() => {
    deps.log(SMOKE_OK_LINE);
    deps.quit();
  }, delayMs);
}
