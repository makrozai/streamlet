/**
 * Goal/milestone/viewers widget packages (T10, specs S1/S3/S4):
 * `goal-stream-kicks` (pack row 5) and `viewers-uptime` (pack row 10) must
 * compile through the public pipeline into self-contained documents bound to
 * the frozen `swc:` catalog.
 *
 * Helpers are inline on purpose: shared widget test utilities live in the
 * sibling's file (tests/widgets/lists-widgets.test.ts), never here.
 */

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BRIDGE_PLACEHOLDER,
  compileWidget,
  type CompileResult,
  type DesignFiles,
} from "../../src/compiler/compile.js";
import { parseManifest, type WidgetManifest } from "../../src/compiler/manifest.js";
import { getWidgetType } from "../../src/catalog/widget-types.js";

const WIDGETS_DIR = fileURLToPath(new URL("../../widgets/", import.meta.url));

interface PackageExpectation {
  dir: string;
  type: string;
  size: { width: number; height: number };
  /** Every swc: id the binding table must reference (and nothing else). */
  ids: string[];
}

const PACKAGES: readonly PackageExpectation[] = [
  {
    dir: "goal-stream-kicks",
    type: "goal-stream-kicks",
    size: { width: 232, height: 88 },
    ids: [
      "swc:goal.kicks.current",
      "swc:goal.kicks.target",
      "swc:goal.kicks.percent",
      "swc:goal.kicks.remaining",
    ],
  },
  {
    dir: "viewers-uptime",
    type: "viewers-uptime",
    size: { width: 230, height: 333 },
    ids: [
      "swc:count.viewers",
      "swc:count.viewers_peak",
      "swc:stream.uptime",
      "swc:stream.title",
      "swc:stream.category",
    ],
  },
];

function loadPackage(dir: string): { manifest: WidgetManifest; design: DesignFiles } {
  const base = path.join(WIDGETS_DIR, dir);
  const design: DesignFiles = {
    html: readFileSync(path.join(base, "index.html"), "utf8"),
    css: readFileSync(path.join(base, "style.css"), "utf8"),
  };
  const jsPath = path.join(base, "widget.js");
  if (existsSync(jsPath)) design.js = readFileSync(jsPath, "utf8");
  return {
    manifest: parseManifest(readFileSync(path.join(base, "widget.json"), "utf8")),
    design,
  };
}

function compilePackage(dir: string): CompileResult {
  const { manifest, design } = loadPackage(dir);
  return compileWidget({ design, manifest });
}

/** Values of every `attribute="..."` occurrence (double or single quoted). */
function attributeValues(html: string, attribute: string): string[] {
  const re = new RegExp(`\\s${attribute}\\s*=\\s*("([^"]*)"|'([^']*)')`, "gi");
  const values: string[] = [];
  for (const m of html.matchAll(re)) {
    values.push(m[2] ?? m[3] ?? "");
  }
  return values;
}

describe("goal and viewers widget packages", () => {
  for (const pkg of PACKAGES) {
    describe(pkg.dir, () => {
      it("compiles through compileWidget without errors", () => {
        const { manifest } = loadPackage(pkg.dir);
        expect(manifest.type).toBe(pkg.type);
        expect(manifest.size).toEqual(pkg.size);

        const out = compilePackage(pkg.dir);
        expect(out.bindingTable.widgetType).toBe(pkg.type);
        expect(out.bindingTable.size).toEqual(pkg.size);
      });

      it("binds the type's required swc: ids exactly", () => {
        const type = getWidgetType(pkg.type);
        expect(type).toBeDefined();
        for (const required of type?.requiredVariables ?? []) {
          expect(pkg.ids).toContain(required);
        }

        const out = compilePackage(pkg.dir);
        expect(Object.keys(out.bindingTable.bindings).sort()).toEqual(
          [...pkg.ids].sort(),
        );
        // Tokens survive into the document: the bridge resolves them live.
        for (const id of pkg.ids) {
          expect(out.html).toContain(`{{${id}}}`);
        }
      });

      it("declares its bound variables in widget.json", () => {
        const { manifest } = loadPackage(pkg.dir);
        expect([...(manifest.variables ?? [])].sort()).toEqual([...pkg.ids].sort());
      });

      it("emits a self-contained document that keeps the bridge placeholder", () => {
        const out = compilePackage(pkg.dir);
        expect(out.html).toContain(BRIDGE_PLACEHOLDER);
        // Self-contained: no src=/href= pointing at local or relative files
        // (inline SVG markup and data:/http(s) references are fine).
        const localRefs = [
          ...attributeValues(out.html, "src"),
          ...attributeValues(out.html, "href"),
        ].filter((value) => !/^(?:data:|https?:|#)/i.test(value));
        expect(localRefs).toEqual([]);
      });

      it("hardcodes the pack accent palette (not data)", () => {
        const out = compilePackage(pkg.dir);
        expect(out.html).toContain("#c88ae2");
      });
    });
  }

  describe("goal-stream-kicks", () => {
    it("binds the percent token to --mk-progress-value on the progress track", () => {
      const out = compilePackage("goal-stream-kicks");
      const trackTag = /<div[^>]*class="mk-progress mk-progress-v"[^>]*>/.exec(out.html)?.[0] ?? "";
      expect(trackTag).not.toBe("");
      expect(trackTag).toMatch(
        /style="[^"]*--mk-progress-value:\s*\{\{swc:goal\.kicks\.percent\}\}\s*"/,
      );
      expect(out.html).toContain('<div class="mk-progress-fill">');

      const targets = out.bindingTable.bindings["swc:goal.kicks.percent"] ?? [];
      expect(targets).toHaveLength(1);
      expect(targets[0]?.kind).toBe("attribute");
      expect(targets[0]?.attribute).toBe("style");
      expect(targets[0]?.key).toBeTruthy();
    });

    it("keeps the English design copy and the badge primitive", () => {
      const out = compilePackage("goal-stream-kicks");
      expect(out.html).toContain("STREAM KICKS GOAL");
      expect(out.html).toContain("to go");
      // Legacy badge #c88ae2 on #190a28 maps to the purple badge variant
      // (manual §2.12) — no raw palette in the markup.
      expect(out.html).toContain("mk-badge-purple");
    });

    it("celebrates milestones through the frozen .swc-anim mechanic", () => {
      const out = compilePackage("goal-stream-kicks");
      expect(out.html).toContain('data-swc-anim="milestone"');
      expect(out.bindingTable.animations).toContainEqual({
        key: expect.any(String),
        event: "milestone",
      });
    });
  });

  describe("viewers-uptime", () => {
    it("formats the uptime through widget.js fed by the bound token", () => {
      const out = compilePackage("viewers-uptime");
      expect(out.assets).toContain("widget.js");

      // The token binds into a data attribute the tiny formatter observes.
      const targets = out.bindingTable.bindings["swc:stream.uptime"] ?? [];
      expect(targets).toHaveLength(1);
      expect(targets[0]?.kind).toBe("attribute");
      expect(targets[0]?.attribute).toBe("data-swc-uptime");
      expect(targets[0]?.key).toBeTruthy();
    });

    it("keeps the English design copy", () => {
      const out = compilePackage("viewers-uptime");
      for (const copy of ["watching now", "peak", "uptime"]) {
        expect(out.html).toContain(copy);
      }
    });

    it("pulses the viewers number through the frozen .swc-anim mechanic", () => {
      const out = compilePackage("viewers-uptime");
      expect(out.html).toContain('data-swc-anim="stream_live"');
      expect(out.bindingTable.animations).toContainEqual({
        key: expect.any(String),
        event: "stream_live",
      });
    });
  });
});
