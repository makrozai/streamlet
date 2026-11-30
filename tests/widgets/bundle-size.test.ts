/**
 * S9 bundle-size guard: the compiled built-in widgets must stay small enough
 * to load instantly in OBS and never carry accidental bloat (base64 fonts,
 * embedded images, duplicated assets). The design system is inlined once per
 * package (~20 KB) and the icon sprite is shared, so a healthy widget lands
 * around 30 KB; the 64 KB ceiling leaves room to grow without hiding a
 * regression.
 *
 * The real resource budget (< 50 MB RAM, ~0% idle CPU per source) is measured
 * in OBS - see docs/performance.md. This test is the CI proxy for the part we
 * can measure deterministically: document size.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { compileWidget } from "../../src/compiler/compile.js";
import { parseManifest } from "../../src/compiler/manifest.js";

const WIDGETS_DIR = fileURLToPath(new URL("../../widgets/", import.meta.url));

/** Per-widget ceiling for the compiled, self-contained document. */
const MAX_WIDGET_BYTES = 64 * 1024;

function widgetDirs(): string[] {
  return readdirSync(WIDGETS_DIR)
    .filter((name) => statSync(path.join(WIDGETS_DIR, name)).isDirectory())
    .sort();
}

describe("compiled widget bundle budget (S9)", () => {
  const dirs = widgetDirs();

  it("covers the full built-in pack", () => {
    expect(dirs.length).toBeGreaterThanOrEqual(14);
  });

  for (const dir of dirs) {
    it(`${dir} compiles under ${MAX_WIDGET_BYTES / 1024} KB`, () => {
      const base = path.join(WIDGETS_DIR, dir);
      const htmlPath = path.join(base, "index.html");
      const cssPath = path.join(base, "style.css");
      if (!existsSync(htmlPath)) return; // not a widget package
      const manifest = parseManifest(readFileSync(path.join(base, "widget.json"), "utf8"));
      const html = readFileSync(htmlPath, "utf8");
      const css = existsSync(cssPath) ? readFileSync(cssPath, "utf8") : "";
      const out = compileWidget({ design: { html, ...(css ? { css } : {}) }, manifest });
      const bytes = Buffer.byteLength(out.html, "utf8");
      expect(bytes, `${dir}: ${bytes} bytes exceeds ${MAX_WIDGET_BYTES}`).toBeLessThanOrEqual(
        MAX_WIDGET_BYTES,
      );
    });
  }
});
