/**
 * Alert box built-in design (T8) — structure and contract tests.
 *
 * These tests pin the compile contract of `widgets/alert-box/`: the package
 * compiles cleanly, its binding table references every `swc:` id the
 * `alert-box` type requires (the six hooks via `data-swc-anim` animations,
 * the identity data via token bindings), and the compiled document is a
 * self-contained widget that keeps the bridge placeholder. Visual quality is
 * reviewed by a human, not asserted here.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { getWidgetType } from "../../src/catalog/widget-types.js";
import {
  BRIDGE_PLACEHOLDER,
  compileWidget,
  type CompileResult,
} from "../../src/compiler/compile.js";
import { parseManifest, type WidgetManifest } from "../../src/compiler/manifest.js";

const WIDGET_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "widgets",
  "alert-box",
);

const HOOKS = ["follow", "sub", "gift", "donation", "redeem", "host"];

interface DesignFiles {
  html: string;
  css: string;
  js: string;
}

function loadDesign(): DesignFiles {
  return {
    html: readFileSync(join(WIDGET_DIR, "index.html"), "utf8"),
    css: readFileSync(join(WIDGET_DIR, "style.css"), "utf8"),
    js: readFileSync(join(WIDGET_DIR, "widget.js"), "utf8"),
  };
}

function loadManifest(): WidgetManifest {
  return parseManifest(readFileSync(join(WIDGET_DIR, "widget.json"), "utf8"));
}

function compilePackage(): CompileResult {
  return compileWidget({ design: loadDesign(), manifest: loadManifest() });
}

describe("alert-box widget package", () => {
  it("compiles via compileWidget without errors as a 480x160 alert-box", () => {
    const manifest = loadManifest();
    expect(manifest.type).toBe("alert-box");
    expect(manifest.size).toEqual({ width: 480, height: 160 });

    const type = getWidgetType("alert-box");
    expect(type).toBeDefined();
    expect(manifest.variables).toEqual([...(type?.requiredVariables ?? [])]);

    const out = compilePackage(); // a CompileError fails this test
    expect(out.bindingTable.widgetType).toBe("alert-box");
    expect(out.bindingTable.size).toEqual({ width: 480, height: 160 });
    expect(out.assets).toEqual(["style.css", "widget.js"]);
  });

  it("binding table references every required swc: id, hooks included", () => {
    const out = compilePackage();
    const type = getWidgetType("alert-box");
    const required = type?.requiredVariables ?? [];
    expect(required.length).toBeGreaterThan(0);

    const bound = new Set(Object.keys(out.bindingTable.bindings));
    const hooked = new Set(
      out.bindingTable.animations.map((a) => `swc:on.${a.event}`),
    );
    for (const id of required) {
      if (id.startsWith("swc:on.")) {
        expect(hooked.has(id), `hook ${id} referenced`).toBe(true);
      } else {
        expect(bound.has(id), `binding ${id} referenced`).toBe(true);
      }
    }
    for (const hook of HOOKS) {
      expect(hooked.has(`swc:on.${hook}`), `hook swc:on.${hook}`).toBe(true);
    }
    // Every declared binding target points at a real element identity.
    for (const targets of Object.values(out.bindingTable.bindings)) {
      for (const target of targets) {
        if (target.kind === "asset") {
          expect(["style.css", "widget.js"]).toContain(target.file);
        } else {
          expect(target.key).toBeTruthy();
          expect(out.html).toContain(`data-swc-key="${target.key}"`);
        }
      }
    }
  });

  it("collects every data-swc-anim attribute for the six hooks", () => {
    const design = loadDesign();
    const out = compilePackage();

    const declared = [...design.html.matchAll(/data-swc-anim="([^"]*)"/g)].map(
      (m) => m[1] ?? "",
    );
    expect(declared.sort()).toEqual([...HOOKS].sort());

    const animated = out.bindingTable.animations.map((a) => a.event);
    expect(animated.sort()).toEqual([...HOOKS].sort());
    for (const anim of out.bindingTable.animations) {
      expect(anim.key).toBeTruthy();
      expect(out.html).toContain(`data-swc-key="${anim.key}"`);
      expect(out.html).toContain(`data-swc-anim="${anim.event}"`);
    }
  });

  it("emits a self-contained document that keeps the bridge placeholder", () => {
    const out = compilePackage();
    expect(out.html).toContain(BRIDGE_PLACEHOLDER);
    expect(out.html).toContain('<style data-swc-asset="style.css">');
    expect(out.html).toContain('<script data-swc-asset="widget.js">');
    expect(out.html).toContain('id="swc-binding-table"');
    // Self-contained: no external stylesheets, scripts or URLs beyond the
    // documented Poppins font link (manual §1) and the sprite's xmlns
    // namespace identifier (never fetched).
    expect(out.html).not.toMatch(/<script[^>]*\bsrc\s*=/i);
    const links = [...out.html.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0] ?? "");
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link, `unexpected link: ${link}`).toContain("https://fonts.googleapis.com/");
    }
    const urls = [...out.html.matchAll(/https?:\/\/[^"'\s<>]+/g)].map((m) => m[0] ?? "");
    for (const url of urls) {
      const allowed =
        url.startsWith("https://fonts.googleapis.com/") ||
        url.startsWith("https://fonts.gstatic.com/") ||
        url === "http://www.w3.org/2000/svg";
      expect(allowed, `unexpected external URL: ${url}`).toBe(true);
    }
  });

  it("design logic registers all six hooks through window.swc.on", () => {
    const design = loadDesign();
    for (const hook of HOOKS) {
      expect(design.js, `swc.on("${hook}") registered`).toMatch(
        new RegExp(`swc\\.on\\(\\s*["']${hook}["']`),
      );
    }
    expect(design.js).not.toMatch(/https?:\/\//);
  });
});
