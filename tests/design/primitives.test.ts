/**
 * Design-system primitives (T18): the composable CSS primitives must compile
 * cleanly into a sample HTML with no external references, no ad-hoc colors
 * (tokens only), and no reserved pseudo-elements (those belong to mk-motion).
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const DESIGN_DIR = fileURLToPath(new URL("../../design/", import.meta.url));
const CSS_FILES = ["mk-design-system.css", "mk-primitives.css", "mk-motion.css"];
const PRIMITIVES_CSS = path.join(DESIGN_DIR, "mk-primitives.css");
const MOTION_CSS = path.join(DESIGN_DIR, "mk-motion.css");
const PREVIEW_HTML = path.join(DESIGN_DIR, "preview.html");

const HEX_RE = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_-])/g;
const COLOR_FN_RE = /\b(?:rgba?|hsla?)\(/;
const PSEUDO_RE = /::?(?:before|after)\b/;

/** Every primitive class the manual promises widgets can build from. */
const PRIMITIVE_CLASSES = [
  "mk-glass",
  "mk-glass-1",
  "mk-glass-2",
  "mk-glass-3",
  "mk-badge",
  "mk-badge-cream",
  "mk-badge-purple",
  "mk-badge-overhang",
  "mk-stat",
  "mk-stat-value",
  "mk-stat-label",
  "mk-row",
  "mk-row-lead",
  "mk-row-label",
  "mk-row-value",
  "mk-progress",
  "mk-progress-h",
  "mk-progress-v",
  "mk-progress-fill",
  "mk-pill",
  "mk-pill-icon",
  "mk-pill-text",
  "mk-alert",
  "mk-alert-spine",
  "mk-alert-body",
  "mk-alert-title",
  "mk-alert-sub",
  "mk-avatar",
  "mk-monogram",
  "mk-icon",
];

function readCss(file: string): string {
  return readFileSync(path.join(DESIGN_DIR, file), "utf8");
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function bracesBalanced(css: string): boolean {
  let depth = 0;
  for (const char of css) {
    if (char === "{") depth += 1;
    if (char === "}") depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/** Union of every `.class` selector token across the design stylesheets. */
function definedClasses(): Set<string> {
  const classes = new Set<string>();
  for (const file of CSS_FILES) {
    for (const match of readCss(file).matchAll(/\.([a-z][\w-]*)/g)) {
      const name = match[1];
      if (name !== undefined) classes.add(name);
    }
  }
  return classes;
}

describe("design primitives", () => {
  it("ships every documented primitive class", () => {
    const css = readCss("mk-primitives.css");
    for (const name of PRIMITIVE_CLASSES) {
      expect(css, `missing primitive .${name}`).toMatch(
        new RegExp(`\\.${name}(?![\\w-])`),
      );
    }
  });

  it("keeps primitives color-free: tokens only, no hex/rgb/hsl literals", () => {
    for (const file of ["mk-primitives.css", "mk-motion.css"]) {
      const css = readCss(file);
      expect(css.match(HEX_RE), `hex in ${file}`).toBeNull();
      expect(COLOR_FN_RE.test(css), `color function in ${file}`).toBe(false);
    }
  });

  it("reserves pseudo-elements for motion (primitives use none)", () => {
    expect(PSEUDO_RE.test(stripComments(readCss("mk-primitives.css")))).toBe(false);
  });

  it("parses structurally: balanced braces, no @import, no url() refs", () => {
    for (const file of CSS_FILES) {
      const css = readCss(file);
      expect(bracesBalanced(css), `unbalanced braces in ${file}`).toBe(true);
      expect(css, `@import in ${file}`).not.toMatch(/@import/);
      expect(css, `url() in ${file}`).not.toMatch(/url\(/);
    }
  });

  it("compiles cleanly into the sample HTML with no external references", () => {
    const html = readFileSync(PREVIEW_HTML, "utf8");
    // SVG namespace declarations are metadata, not fetchable references.
    const withoutNs = html.replace(/xmlns="[^"]*"/g, "");
    expect(withoutNs, "external reference in preview.html").not.toMatch(/https?:/);

    // Every stylesheet the sample links must resolve inside design/.
    const hrefs = [...html.matchAll(/<link[^>]+href="([^"]+\.css)"/g)].map(
      (match) => match[1] ?? "",
    );
    expect(hrefs.length, "preview.html links no stylesheets").toBeGreaterThan(0);
    for (const href of hrefs) {
      expect(path.isAbsolute(href), `absolute stylesheet ref ${href}`).toBe(false);
      expect(
        CSS_FILES.includes(path.basename(href)),
        `unknown stylesheet ref ${href}`,
      ).toBe(true);
    }

    // Every mk-* class the sample uses must resolve to a defined selector.
    const defined = definedClasses();
    const used = new Set<string>();
    for (const match of html.matchAll(/class="([^"]*)"/g)) {
      for (const name of (match[1] ?? "").split(/\s+/)) {
        if (name.startsWith("mk-")) used.add(name);
      }
    }
    expect(used.size, "preview.html uses no mk-* classes").toBeGreaterThan(0);
    const unresolved = [...used].filter((name) => !defined.has(name));
    expect(unresolved, "classes used in preview.html but undefined").toEqual([]);
  });
});
