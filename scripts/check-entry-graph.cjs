/**
 * Regression probe: the emitted entry graph must load under the real runtime.
 *
 * The app boots from `dist/` (`npm run build` → `electron dist/electron/main.js`)
 * because Electron's bundled Node strips TypeScript but does not rewrite the
 * repo's `.js` specifiers to `.ts`. This probe imports every runtime module
 * the entry graph touches — through the EMITTED files, exactly as the boot
 * does — and exits non-zero on any failure.
 *
 * IMPORTING a module does not prove the database works: CONSTRUCTING does.
 * The probe therefore also opens a real EventStore against a temp file
 * (create → round-trip → close → delete), so a native/binding regression
 * like the better-sqlite3 ABI crash fails the entry check instead of the app.
 *
 * Runs under plain node and under Electron:
 *   node scripts/check-entry-graph.cjs
 *   electron scripts/check-entry-graph.cjs
 */
const { existsSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

const base = join(__dirname, "..");
const names = [
  "dist/src/auth/token-store.js",
  "dist/src/app/account-auth.js",
  "dist/src/app/compose.js",
  "dist/src/app/widget-store.js",
  "dist/src/ui/designer.js",
  "dist/src/store/event-store.js",
  "dist/electron/shell-ipc.js",
];

let failures = 0;
(async () => {
  const entry = join(base, "dist", "electron", "main.js");
  if (existsSync(entry)) {
    console.log("OK   dist/electron/main.js (entry present)");
  } else {
    failures++;
    console.log("FAIL dist/electron/main.js missing — run `npm run build` first");
  }

  for (const name of names) {
    try {
      await import("file:///" + join(base, name).replace(/\\/g, "/"));
      console.log("OK   " + name);
    } catch (e) {
      failures++;
      console.log("FAIL " + name + ": " + (e && e.message ? String(e.message).split("\n")[0] : String(e)));
    }
  }

  // Construct the store against a temp file: this is what actually loads the
  // database engine (an import alone would have hidden the ABI crash).
  try {
    const storeUrl = "file:///" + join(base, "dist", "src", "store", "event-store.js").replace(/\\/g, "/");
    const { EventStore } = await import(storeUrl);
    const dbPath = join(tmpdir(), "swc-entry-probe-" + process.pid + "-" + Date.now() + ".db");
    const store = new EventStore(dbPath);
    store.setSetting("probe", "ok");
    if (store.getSetting("probe") !== "ok") throw new Error("settings round-trip failed");
    store.close();
    for (const suffix of ["", "-wal", "-shm", "-journal"]) {
      rmSync(dbPath + suffix, { force: true });
    }
    console.log("OK   construct EventStore (temp db create + round-trip + close + delete)");
  } catch (e) {
    failures++;
    console.log("FAIL construct EventStore: " + (e && e.message ? String(e.message).split("\n")[0] : String(e)));
  }

  console.log("FAILURES=" + failures);
  process.exit(failures === 0 ? 0 : 1);
})();
