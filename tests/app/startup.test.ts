import { describe, expect, it } from "vitest";
import {
  isSmokeMode,
  runSmokeExit,
  runStartup,
  type SmokeExitDeps,
  type StartupDeps,
} from "../../electron/startup.js";

/** Lets the startup promise chain settle (boot → catch). */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

interface Calls {
  boot: number;
  showError: [string, string][];
  exit: number[];
}

function collector(boot: StartupDeps["boot"]): { calls: Calls; deps: StartupDeps } {
  const calls: Calls = { boot: 0, showError: [], exit: [] };
  const deps: StartupDeps = {
    boot: () => {
      calls.boot += 1;
      return boot();
    },
    showError: (title, content) => {
      calls.showError.push([title, content]);
    },
    exit: (code) => {
      calls.exit.push(code);
    },
  };
  return { calls, deps };
}

describe("shell startup policy", () => {
  it("detects smoke mode from the --smoke flag or SWC_SMOKE=1", () => {
    expect(isSmokeMode(["electron", "main.js", "--smoke"], {})).toBe(true);
    expect(isSmokeMode(["electron", "main.js"], { SWC_SMOKE: "1" })).toBe(true);
    expect(isSmokeMode(["electron", "main.js"], { SWC_SMOKE: "0" })).toBe(false);
    expect(isSmokeMode(["electron", "main.js"], {})).toBe(false);
  });

  it("runs a successful boot with no error surface and no exit", async () => {
    const { calls, deps } = collector(() => {});
    runStartup(deps);
    await settle();
    expect(calls.boot).toBe(1);
    expect(calls.showError).toEqual([]);
    expect(calls.exit).toEqual([]);
  });

  it("surfaces a rejecting boot and exits non-zero (never hangs headless)", async () => {
    const { calls, deps } = collector(() =>
      Promise.reject(
        new Error(
          "The module 'better_sqlite3.node' was compiled against a different Node.js version",
        ),
      ),
    );
    runStartup(deps);
    await settle();
    expect(calls.showError).toHaveLength(1);
    const [title, content] = calls.showError[0] ?? ["", ""];
    expect(title).toContain("failed to start");
    expect(content).toContain("compiled against a different Node.js version");
    expect(calls.exit).toEqual([1]);
  });

  it("surfaces a construction that throws synchronously the same way", async () => {
    const { calls, deps } = collector(() => {
      throw new Error("construction failed");
    });
    runStartup(deps);
    await settle();
    expect(calls.showError).toHaveLength(1);
    expect(calls.showError[0]?.[1]).toContain("construction failed");
    expect(calls.exit).toEqual([1]);
  });

  it("smoke mode logs SMOKE_OK and quits after the delay", () => {
    const scheduled: { fn: () => void; ms: number }[] = [];
    const logs: string[] = [];
    let quits = 0;
    const deps: SmokeExitDeps = {
      log: (line) => {
        logs.push(line);
      },
      quit: () => {
        quits += 1;
      },
      schedule: (fn, ms) => {
        scheduled.push({ fn, ms });
        return 0;
      },
    };

    runSmokeExit(deps);
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]?.ms).toBe(2000);
    expect(logs).toEqual([]); // nothing printed before the timer fires

    scheduled[0]?.fn();
    expect(logs).toEqual(["SMOKE_OK"]);
    expect(quits).toBe(1);
  });

  it("smoke mode honors a custom delay", () => {
    const scheduled: number[] = [];
    runSmokeExit(
      {
        log: () => {},
        quit: () => {},
        schedule: (_fn, ms) => {
          scheduled.push(ms);
          return 0;
        },
      },
      500,
    );
    expect(scheduled).toEqual([500]);
  });
});
