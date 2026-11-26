/**
 * Built-in widget packages (T7): the four designs ported from
 * LastComponentStream (stream-pill pills + meta-seguidores goal bar) must
 * compile through the public pipeline into self-contained widgets bound to
 * the frozen `swc:` catalog (specs S1, S12).
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BRIDGE_PLACEHOLDER,
  compileWidget,
  type CompileResult,
} from "../../src/compiler/compile.js";
import { parseManifest, type WidgetManifest } from "../../src/compiler/manifest.js";

const WIDGETS_DIR = fileURLToPath(new URL("../../widgets/", import.meta.url));

interface PackageExpectation {
  dir: string;
  type: string;
  size: { width: number; height: number };
  /** Exactly the swc: ids the binding table must reference. */
  ids: string[];
  /** Design badge text (hardcoded copy, part of the design). */
  badge: string;
}

const PACKAGES: readonly PackageExpectation[] = [
  {
    dir: "stream-pill-follower",
    type: "pill-last-follower",
    size: { width: 189, height: 50 },
    ids: ["swc:last_follow.name"],
    badge: "ÚLTIMO SEGUIDOR",
  },
  {
    dir: "stream-pill-subscriber",
    type: "pill-last-subscriber",
    size: { width: 189, height: 50 },
    ids: ["swc:last_sub.name"],
    badge: "ÚLTIMO SUSCRIPTOR",
  },
  {
    dir: "stream-pill-donor",
    type: "pill-last-donor",
    size: { width: 189, height: 50 },
    ids: ["swc:last_donor.name"],
    badge: "ÚLTIMO DONADOR",
  },
  {
    dir: "goal-followers",
    type: "goal-followers",
    size: { width: 208, height: 50 },
    ids: [
      "swc:goal.followers.current",
      "swc:goal.followers.percent",
      "swc:goal.followers.target",
    ],
    badge: "META DE SEGUIDORES",
  },
];

/** Demo values from the source designs that must be replaced by tokens. */
const DEMO_VALUES = ["LunaNeko", "AstralMochi", "StarlyMoon", "25 / 50"];

interface LoadedPackage {
  manifest: WidgetManifest;
  design: { html: string; css: string };
}

function loadPackage(dir: string): LoadedPackage {
  const base = path.join(WIDGETS_DIR, dir);
  return {
    manifest: parseManifest(readFileSync(path.join(base, "widget.json"), "utf8")),
    design: {
      html: readFileSync(path.join(base, "index.html"), "utf8"),
      css: readFileSync(path.join(base, "style.css"), "utf8"),
    },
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

describe("built-in widget packages (ported designs)", () => {
  for (const pkg of PACKAGES) {
    describe(pkg.dir, () => {
      it("compiles through compileWidget without errors", () => {
        const { manifest } = loadPackage(pkg.dir);
        expect(manifest.type).toBe(pkg.type);
        expect(manifest.size).toEqual(pkg.size);
        expect([...(manifest.variables ?? [])].sort()).toEqual([...pkg.ids].sort());

        const out = compilePackage(pkg.dir);
        expect(out.bindingTable.widgetType).toBe(pkg.type);
        expect(out.bindingTable.size).toEqual(pkg.size);
      });

      it("binds exactly the expected swc: ids", () => {
        const out = compilePackage(pkg.dir);
        expect(Object.keys(out.bindingTable.bindings).sort()).toEqual(
          [...pkg.ids].sort(),
        );
        // Tokens survive into the document: the bridge resolves them live.
        for (const id of pkg.ids) {
          expect(out.html).toContain(`{{${id}}}`);
        }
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

      it("keeps the design badge copy and drops the source demo values", () => {
        const out = compilePackage(pkg.dir);
        expect(out.html).toContain(pkg.badge);
        for (const demo of DEMO_VALUES) {
          expect(out.html).not.toContain(demo);
        }
      });

      it("hardcodes the reference palette (not data)", () => {
        const out = compilePackage(pkg.dir);
        // primary / badge background / badge text — per-package reference palette
        const badgePalette: Record<string, [string, string]> = {
          "stream-pill-follower": ["#fef2da", "#16121c"],
          "stream-pill-subscriber": ["#fef2da", "#16121c"],
          "stream-pill-donor": ["#fef2da", "#16121c"],
          "goal-followers": ["#e99aff", "#190a28"],
        };
        const [badgeBg, badgeText] = badgePalette[pkg.dir] ?? ["#fef2da", "#16121c"];
        expect(out.html).toContain("#c88ae2");
        expect(out.html).toContain(badgeBg);
        expect(out.html).toContain(badgeText);
      });
    });
  }

  it("goal-followers binds the percent to the progress fill inline style with a percent unit", () => {
    const out = compilePackage("goal-followers");
    const fillTag = /<div[^>]*class="goal-progress-fill"[^>]*>/.exec(out.html)?.[0] ?? "";
    expect(fillTag).not.toBe("");
    expect(fillTag).toMatch(/style="[^"]*\{\{swc:goal\.followers\.percent\}\}\s*%"/);

    const targets = out.bindingTable.bindings["swc:goal.followers.percent"] ?? [];
    expect(targets).toHaveLength(1);
    expect(targets[0]?.kind).toBe("attribute");
    expect(targets[0]?.attribute).toBe("style");
    expect(targets[0]?.key).toBeTruthy();
  });

  it("pill name tokens are text bindings", () => {
    for (const dir of ["stream-pill-follower", "stream-pill-subscriber", "stream-pill-donor"]) {
      const out = compilePackage(dir);
      for (const [id, targets] of Object.entries(out.bindingTable.bindings)) {
        expect(id).toMatch(/^swc:last_(follow|sub|donor)\.name$/);
        for (const target of targets) {
          expect(target.kind).toBe("text");
          expect(target.key).toBeTruthy();
        }
      }
    }
  });
});
