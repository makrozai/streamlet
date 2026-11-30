/**
 * The six per-event alert packages must ship their `widget.js`: the bridge only
 * keeps tokens current and restarts `.swc-anim`; the package script is what
 * toggles `.alert.is-active` (the CSS hides every card otherwise), so a missing
 * script makes "Probar" silently do nothing.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { compileWidget } from "../../src/compiler/compile.js";
import { parseManifest } from "../../src/compiler/manifest.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const WIDGETS_DIR = path.join(ROOT, "widgets");

const ALERTS = [
  "alert-follow",
  "alert-sub",
  "alert-gift",
  "alert-donation",
  "alert-redeem",
  "alert-host",
] as const;

describe("alert packages ship their reveal script", () => {
  for (const pkg of ALERTS) {
    it(`${pkg} toggles the active card on its hook`, () => {
      const dir = path.join(WIDGETS_DIR, pkg);
      const jsPath = path.join(dir, "widget.js");
      expect(existsSync(jsPath)).toBe(true);

      const js = readFileSync(jsPath, "utf8");
      expect(js).toContain("is-active");
      expect(js).toContain("swc.on(");
      expect(js).toContain("durationSeconds");

      const html = readFileSync(path.join(dir, "index.html"), "utf8");
      expect(html).toContain('id="swc-alert"');
      expect(html).toContain("data-mode=");

      const out = compileWidget({
        design: { html, js, css: readFileSync(path.join(dir, "style.css"), "utf8") },
        manifest: parseManifest(readFileSync(path.join(dir, "widget.json"), "utf8")),
      });
      expect(out.html).toContain('data-swc-asset="widget.js"');
      expect(out.html).toContain("is-active");
    });
  }
});
