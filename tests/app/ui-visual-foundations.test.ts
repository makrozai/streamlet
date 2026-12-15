/**
 * Shell visual foundations (audit T1 / S1-S5): typography floor, contrast of the
 * done onboarding rows and the docs chips, focus indicators, >=24px hit targets,
 * and the dialog/designer heading outline.
 *
 * The suite has no browser harness, and src/ui/styles.css + index.html + app.js
 * are the exact artifacts Electron ships, so these rules are pinned by reading
 * those files and measuring the declared values: px font sizes, WCAG contrast
 * ratios over the lightest plausible glass surface, effective target heights
 * (font line box + padding, or min-height), and the heading level sequence.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const CSS = readFileSync(resolve(HERE, "../../src/ui/styles.css"), "utf8");
const HTML = readFileSync(resolve(HERE, "../../src/ui/index.html"), "utf8");
const APP = readFileSync(resolve(HERE, "../../src/ui/app.js"), "utf8");

/* ── tiny CSS reader ─────────────────────────────────────────── */

interface Rule {
  selectors: string[];
  body: string;
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function rules(css: string): Rule[] {
  const out: Rule[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of stripComments(css).matchAll(re)) {
    const selectors = (match[1] ?? "")
      .split(",")
      .map((part) => part.replace(/\s+/g, " ").trim())
      .filter((part) => part !== "");
    out.push({ selectors, body: match[2] ?? "" });
  }
  return out;
}

const RULES = rules(CSS);

function parseDecls(body: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const chunk of body.split(";")) {
    const idx = chunk.indexOf(":");
    if (idx === -1) continue;
    const prop = chunk.slice(0, idx).replace(/\s+/g, " ").trim().toLowerCase();
    const value = chunk.slice(idx + 1).replace(/\s+/g, " ").trim();
    if (prop !== "") out.set(prop, value);
  }
  return out;
}

/** Declarations of every rule whose selector list contains `selector`, merged in order. */
function decls(selector: string): Map<string, string> {
  const merged = new Map<string, string>();
  for (const rule of RULES) {
    if (!rule.selectors.includes(selector)) continue;
    for (const [prop, value] of parseDecls(rule.body)) merged.set(prop, value);
  }
  return merged;
}

function cssVars(): Map<string, string> {
  const out = new Map<string, string>();
  for (const rule of RULES) {
    if (!rule.selectors.includes(":root")) continue;
    for (const [prop, value] of parseDecls(rule.body)) {
      if (prop.startsWith("--")) out.set(prop, value);
    }
  }
  return out;
}

const VARS = cssVars();

function pxNumber(value: string | undefined): number | null {
  if (value === undefined) return null;
  const match = /(-?\d+(?:\.\d+)?)px/.exec(value);
  return match ? Number(match[1]) : null;
}

function fontSizeOf(selector: string): number {
  const d = decls(selector);
  const direct = pxNumber(d.get("font-size"));
  if (direct !== null) return direct;
  const shorthand = d.get("font");
  if (shorthand !== undefined) {
    const match = /(?:^|\s)(\d+(?:\.\d+)?)px(?:\/|\s)/.exec(shorthand);
    if (match) return Number(match[1]);
  }
  throw new Error(`no px font-size for ${selector}`);
}

/* ── colour + contrast ───────────────────────────────────────── */

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** Resolves a `var(--x)` chain (e.g. --accent → --mk-orchid → #eb99ff). */
function resolveVarChain(raw: string): string {
  let value = raw.trim();
  for (let depth = 0; depth < 8; depth += 1) {
    const varRef = /^var\((--[\w-]+)\)$/.exec(value);
    if (!varRef) return value;
    const resolved = VARS.get(varRef[1] ?? "");
    if (resolved === undefined) throw new Error(`unknown var ${value}`);
    value = resolved.trim();
  }
  throw new Error(`var chain too deep: ${raw}`);
}

function resolveColor(raw: string): Rgba {
  const value = resolveVarChain(raw);
  const hex = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(value);
  if (hex) {
    const digits = hex[1] ?? "";
    const full =
      digits.length === 3
        ? digits
            .split("")
            .map((c) => c + c)
            .join("")
        : digits;
    return {
      r: parseInt(full.slice(0, 2), 16),
      g: parseInt(full.slice(2, 4), 16),
      b: parseInt(full.slice(4, 6), 16),
      a: 1,
    };
  }
  const fn = /^rgba?\(([^)]+)\)$/.exec(value);
  if (fn) {
    const parts = (fn[1] ?? "").split(",").map((part) => Number(part.trim()));
    return { r: parts[0] ?? 0, g: parts[1] ?? 0, b: parts[2] ?? 0, a: parts[3] ?? 1 };
  }
  throw new Error(`unparsed colour: ${raw}`);
}

function over(top: Rgba, bottom: Rgba): Rgba {
  return {
    r: top.r * top.a + bottom.r * (1 - top.a),
    g: top.g * top.a + bottom.g * (1 - top.a),
    b: top.b * top.a + bottom.b * (1 - top.a),
    a: 1,
  };
}

function channel(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance(color: Rgba): number {
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
}

function contrast(a: Rgba, b: Rgba): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const PAGE: Rgba = resolveColor((decls("body").get("background") ?? "#0c0416").split(" ")[0] ?? "#0c0416");
/** Lightest stop of `--glass`, the brightest surface a card can paint over the page. */
const GLASS_LIGHT: Rgba = resolveColor(
  /rgba?\([^)]+\)/.exec(VARS.get("--glass") ?? "")?.[0] ?? "#140922",
);
const CARD_SURFACE: Rgba = over(GLASS_LIGHT, PAGE);

/** Sheet card surface: glass light stop over the modal backdrop over the page. */
const MODAL_BACKDROP: Rgba = over(resolveColor(decls(".modal").get("background") ?? "rgba(6, 1, 12, 0.66)"), PAGE);
const SHEET_SURFACE: Rgba = over(GLASS_LIGHT, MODAL_BACKDROP);

function surfaceOf(selector: string): Rgba {
  const raw = decls(selector).get("background");
  if (raw === undefined) throw new Error(`no background for ${selector}`);
  return over(resolveColor(raw), CARD_SURFACE);
}

/* ── S1 typography floor ─────────────────────────────────────── */

const CHIP_FLOOR = 11;
const BODY_FLOOR = 12;

const CHIPS_AND_KICKERS = [
  ".live-pill",
  ".onboarding-kicker",
  ".capture-sub",
  ".capture-group .label",
  ".capture-events .type",
  ".tchip",
  ".sheet .req",
  ".sheet .opt",
];
const BODY_TEXT = [
  ".brand-sub",
  ".login-foot",
  ".step-hint",
  ".capture-events .time",
  ".seg button",
  ".wd-alert-tests .btn",
];

describe("S1 typography floor", () => {
  it.each(CHIPS_AND_KICKERS)("%s is at least 11px", (selector) => {
    expect(fontSizeOf(selector)).toBeGreaterThanOrEqual(CHIP_FLOOR);
  });

  it.each(BODY_TEXT)("%s is at least 12px", (selector) => {
    expect(fontSizeOf(selector)).toBeGreaterThanOrEqual(BODY_FLOOR);
  });

  it("declares no functional text below 11px anywhere in the shell", () => {
    const offenders: string[] = [];
    for (const rule of RULES) {
      const d = parseDecls(rule.body);
      for (const prop of ["font-size", "font"]) {
        const value = d.get(prop);
        if (value === undefined) continue;
        for (const match of value.matchAll(/(\d+(?:\.\d+)?)px/g)) {
          if (Number(match[1]) < CHIP_FLOOR) {
            offenders.push(`${rule.selectors.join(", ")} → ${prop}: ${value}`);
          }
        }
      }
      const shorthandLine = d.get("font");
      if (shorthandLine !== undefined) {
        for (const match of shorthandLine.matchAll(/(\d+(?:\.\d+)?)px/g)) {
          if (Number(match[1]) < CHIP_FLOOR) {
            offenders.push(`${rule.selectors.join(", ")} → font: ${shorthandLine}`);
          }
        }
      }
    }
    expect([...new Set(offenders)]).toEqual([]);
  });
});

/* ── S2 contrast ─────────────────────────────────────────────── */

describe("S2 contrast", () => {
  it("does not dim the whole done onboarding row", () => {
    const done = decls(".onboarding-step.done");
    expect(done.get("opacity")).toBeUndefined();
  });

  it("dims only the done step title so the hint keeps >=4.5:1", () => {
    const doneTitle = decls(".onboarding-step.done .step-title");
    expect(doneTitle.get("color")).toBeDefined();

    const stepSurface = surfaceOf(".onboarding-step");
    const hint = resolveColor(decls(".step-hint").get("color") ?? "");
    expect(contrast(over(hint, stepSurface), stepSurface)).toBeGreaterThanOrEqual(4.5);
  });

  it("keeps the done step check mark at >=3:1", () => {
    const mark = decls(".onboarding-step.done .step-mark");
    const fg = resolveColor(mark.get("color") ?? "");
    const bg = resolveColor(mark.get("background") ?? "");
    expect(contrast(over(fg, bg), bg)).toBeGreaterThanOrEqual(3);
  });

  it("keeps the docs 'requerido' chip at >=4.5:1 on its tint (>=6:1 on the modelled surface)", () => {
    // The modelled surface (glass stop over the modal backdrop over the page) is
    // darker than the live rendering the audit measured at 4.18:1, so the chip
    // must clear 6:1 here to guarantee 4.5:1 in the shell.
    const req = decls(".sheet .req");
    const tint = resolveColor(req.get("background") ?? "");
    const surface = over(tint, SHEET_SURFACE);
    const fg = resolveColor(req.get("color") ?? "");
    expect(contrast(over(fg, surface), surface)).toBeGreaterThanOrEqual(6);
  });
});

/* ── S3 focus ring ───────────────────────────────────────────── */

interface Outline {
  width: number;
  color: Rgba;
}

function outlineOf(d: Map<string, string>, selector: string): Outline {
  const raw = d.get("outline");
  if (raw === undefined) throw new Error(`${selector} has no outline`);
  const match = /^(\d+(?:\.\d+)?)px\s+solid\s+(.+)$/.exec(raw);
  if (!match) throw new Error(`${selector} outline is not a solid ring: ${raw}`);
  return { width: Number(match[1]), color: resolveColor(match[2] ?? "") };
}

describe("S3 focus ring", () => {
  const FIELDS = [".field input", ".field select", ".field textarea"];

  it.each(FIELDS)("%s keeps a >=3:1 solid outline on :focus-visible", (selector) => {
    const base = decls(selector);
    expect(base.get("outline")).not.toBe("none");

    const focusRing = decls(`${selector}:focus-visible`);
    const ring = outlineOf(focusRing, `${selector}:focus-visible`);
    expect(ring.width).toBeGreaterThanOrEqual(2);
    const fieldSurface = resolveColor(base.get("background") ?? "#06010c");
    expect(contrast(over(ring.color, fieldSurface), fieldSurface)).toBeGreaterThanOrEqual(3);
  });

  it("gives the widget search input a >=3:1 solid outline on :focus-visible", () => {
    const focus = decls(".wl-search input:focus");
    expect(focus.get("outline")).not.toBe("none");

    const ring = outlineOf(decls(".wl-search input:focus-visible"), ".wl-search input:focus-visible");
    expect(ring.width).toBeGreaterThanOrEqual(2);
    const surface = resolveColor(decls(".wl-search input").get("background") ?? "#06010c");
    expect(contrast(over(ring.color, surface), surface)).toBeGreaterThanOrEqual(3);
  });
});

/* ── S4 hit targets ──────────────────────────────────────────── */

describe("S4 hit targets", () => {
  it.each([".seg button", ".wd-alert-tests .btn"])("%s guarantees a >=24px tall target", (selector) => {
    // Declared min-height, not a line-box estimate: Chromium rendered these at
    // 23px before, so the floor has to be explicit.
    const minHeight = pxNumber(decls(selector).get("min-height"));
    expect(minHeight).not.toBeNull();
    expect(minHeight ?? 0).toBeGreaterThanOrEqual(24);
  });
});

/* ── S5 headings ─────────────────────────────────────────────── */

function headingLevels(fragment: string): number[] {
  return [...fragment.matchAll(/<h([1-6])\b/g)].map((match) => Number(match[1]));
}

describe("S5 headings", () => {
  it("uses h2 for the docs and confirm dialog titles", () => {
    expect(HTML).toMatch(/<h2 id="docs-title">/);
    expect(HTML).toMatch(/<h2 id="confirm-title">/);
    expect(HTML).not.toMatch(/<h3 id="docs-title">/);
    expect(HTML).not.toMatch(/<h3 id="confirm-title">/);
  });

  it("keeps the docs body one level under its dialog title (h3, not h4)", () => {
    expect(APP).not.toMatch(/<h4>/);
    expect(APP).toMatch(/<h3>Archivos a subir/);
    expect(APP).toMatch(/<h3>Cómo funciona/);
  });

  it("ships h2 dialog-title styles instead of h3", () => {
    expect(decls(".sheet-top h2").get("font-size")).toBeDefined();
    expect(decls(".modal-card h2").get("font-size")).toBeDefined();
    expect(decls(".sheet h3").get("font-size")).toBeDefined();
  });

  it("renders the designer screen as h1 → h2 → h3 with no skipped levels", () => {
    const start = HTML.indexOf('<section class="screen" id="screen-designer"');
    const end = HTML.indexOf("<!-- Ajustes -->");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);

    const levels = headingLevels(HTML.slice(start, end));
    expect(levels[0]).toBe(1);
    expect(levels[1]).toBe(2);
    // S34 removed the pinned 'Alertas' panel (the audited h3 heading sat in it),
    // so the static designer outline is now h1 → h2 …: still no skipped levels.
    expect(levels.every((level) => level <= 2)).toBe(true);
    for (let i = 1; i < levels.length; i += 1) {
      expect((levels[i] ?? 0) - (levels[i - 1] ?? 0)).toBeLessThanOrEqual(1);
    }
    expect(levels).toContain(1);
    expect(levels.filter((level) => level === 1)).toHaveLength(1);
  });

  it("keeps the widget detail title at h2 under the screen h1", () => {
    expect(HTML).toMatch(/<h2 id="wd-title">/);
    expect(decls(".wd-head h2").get("font-size")).toBeDefined();
  });
});
