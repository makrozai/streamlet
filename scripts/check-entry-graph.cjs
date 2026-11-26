/**
 * Regression probe: the emitted entry graph must load under the real runtime.
 *
 * The app boots from `dist/` (`npm run build` → `electron dist/electron/main.js`)
 * because Electron's bundled Node strips TypeScript but does not rewrite the
 * repo's `.js` specifiers to `.ts`. This probe imports every runtime module
 * the entry graph touches — through the EMITTED files, exactly as the boot
 * does — and exits non-zero on any failure.
 *
 * Runs under plain node and under Electron:
 *   node scripts/check-entry-graph.cjs
 *   electron scripts/check-entry-graph.cjs
 */
const { existsSync } = require("node:fs");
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
  console.log("FAILURES=" + failures);
  process.exit(failures === 0 ? 0 : 1);
})();
