/**
 * MakroZai design-system conformance for the built-in widget packages (T19).
 *
 * Every package must compile into a self-contained document that speaks the
 * design system:
 *  - no raw colors outside CSS custom-property definitions (tokens only);
 *  - every color/shadow/type/radius/transition value in widget CSS comes from
 *    a `--mk-*` variable;
 *  - visuals compose `mk-` primitive/motion classes whose rules are copied
 *    verbatim (subset) from the canonical `design/*.css` sources — no drift,
 *    no bespoke keyframes;
 *  - icons come from the `design/icons/` registry sprite only (no ad-hoc
 *    inline `<svg>` path art outside the sprite);
 *  - `widget.json` declares the parent-frozen `config.texts` schema (and
 *    `config.goal` for goal widgets) with every slot marked in the markup as
 *    `data-mk-text="<slotKey>"`.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { compileWidget } from "../../src/compiler/compile.js";
import { parseManifest } from "../../src/compiler/manifest.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const WIDGETS_DIR = path.join(ROOT, "widgets");
const DESIGN_DIR = path.join(ROOT, "design");
const ICONS_DIR = path.join(DESIGN_DIR, "icons");

const PACKAGES = [
  "alert-follow",
  "alert-sub",
  "alert-gift",
  "alert-donation",
  "alert-redeem",
  "alert-host",
  "chat-overlay",
  "goal-followers",
  "goal-subs",
  "goal-stream-kicks",
  "last-n-lists",
  "pin-banner",
  "poll-overlay",
  "redeem-moderation",
  "session-counters",
  "stream-pill-donor",
  "stream-pill-follower",
  "stream-pill-subscriber",
  "top-donors",
  "viewers-uptime",
] as const;

const GOAL_PACKAGES = new Set(["goal-followers", "goal-subs", "goal-stream-kicks"]);

/** Component custom properties widgets may set per instance (mk-primitives header). */
const COMPONENT_PROPS = new Set(["--mk-progress-value", "--mk-avatar-size"]);

/** Raw color literals (3/4/6/8 digit hex), the tests/design definition. */
const HEX_RE = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_-])/g;
const FN_COLOR_RE = /\b(?:rgba?|hsla?)\s*\(/gi;
/** CSS custom-property definitions: `--mk-foo: value;` (semicolon-terminated). */
const CUSTOM_PROP_RE = /(--mk-[a-z0-9-]+)\s*:\s*[^;"]+;/g;

// ── Canonical sources ────────────────────────────────────────────────────────

const TOKEN_CSS = readFileSync(path.join(DESIGN_DIR, "mk-design-system.css"), "utf8");
const PRIMITIVES_CSS = readFileSync(path.join(DESIGN_DIR, "mk-primitives.css"), "utf8");
const MOTION_CSS = readFileSync(path.join(DESIGN_DIR, "mk-motion.css"), "utf8");
const SPRITE = readFileSync(path.join(ICONS_DIR, "mk-icons.svg"), "utf8");
const REGISTRY = JSON.parse(readFileSync(path.join(ICONS_DIR, "registry.json"), "utf8")) as {
  icons: Record<string, { file: string; label: string; aliases: string[] }>;
};

function normalize(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Canonical token layer: name -> normalized value. */
function tokenDefs(css: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of css.matchAll(CUSTOM_PROP_RE)) {
    const name = m[1] ?? "";
    const value = (m[0] ?? "").slice(name.length + 1, -1); // drop "name:" and ";"
    out.set(name, normalize(value));
  }
  return out;
}

const CANONICAL_TOKENS = tokenDefs(TOKEN_CSS);

/** The `:root { ... }` token block of a stylesheet (brace-matched). */
function rootBlock(css: string): string {
  const at = css.search(/:root\s*\{/);
  if (at < 0) return "";
  const open = css.indexOf("{", at);
  let depth = 1;
  let j = open + 1;
  while (j < css.length && depth > 0) {
    if (css[j] === "{") depth += 1;
    else if (css[j] === "}") depth -= 1;
    j += 1;
  }
  return css.slice(open + 1, j - 1);
}

interface CssRule {
  selector: string;
  body: string;
  media: string | null;
}

interface ParsedCss {
  rules: CssRule[];
  keyframes: Map<string, string>;
}

/** Tiny brace-matching CSS parser: plain rules, @media, @keyframes. */
function parseCss(css: string): ParsedCss {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: CssRule[] = [];
  const keyframes = new Map<string, string>();
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf("{", i);
    if (open < 0) break;
    const head = text.slice(i, open).trim();
    let depth = 1;
    let j = open + 1;
    while (j < text.length && depth > 0) {
      if (text[j] === "{") depth += 1;
      else if (text[j] === "}") depth -= 1;
      j += 1;
    }
    const body = text.slice(open + 1, j - 1);
    if (head.startsWith("@media")) {
      const inner = parseCss(body);
      for (const r of inner.rules) rules.push({ ...r, media: normalize(head) });
      for (const [name, b] of inner.keyframes) keyframes.set(name, b);
    } else if (head.startsWith("@keyframes")) {
      keyframes.set(normalize(head.replace("@keyframes", "")), normalize(body));
    } else if (!head.startsWith("@")) {
      rules.push({ selector: normalize(head), body: normalize(body), media: null });
    }
    i = j;
  }
  return { rules, keyframes };
}

const CANONICAL = parseCss(PRIMITIVES_CSS + "\n" + MOTION_CSS);

function selectorsOf(rule: CssRule): string[] {
  return rule.selector.split(",").map((s) => normalize(s));
}

/** True when any selector of `rule` references mk- or swc-anim classes. */
function usesCanonicalClasses(rule: CssRule): boolean {
  return selectorsOf(rule).some((s) => /\.mk-|\.swc-anim\b/.test(s));
}

// ── Package loading ──────────────────────────────────────────────────────────

interface Package {
  dir: string;
  html: string;
  css: string;
  rawManifest: Record<string, unknown>;
}

function loadPackage(dir: string): Package {
  const base = path.join(WIDGETS_DIR, dir);
  return {
    dir,
    html: readFileSync(path.join(base, "index.html"), "utf8"),
    css: readFileSync(path.join(base, "style.css"), "utf8"),
    rawManifest: JSON.parse(readFileSync(path.join(base, "widget.json"), "utf8")),
  };
}

function compilePackage(dir: string): string {
  const base = path.join(WIDGETS_DIR, dir);
  return compileWidget({
    design: {
      html: readFileSync(path.join(base, "index.html"), "utf8"),
      css: readFileSync(path.join(base, "style.css"), "utf8"),
    },
    manifest: parseManifest(readFileSync(path.join(base, "widget.json"), "utf8")),
  }).html;
}

function classTokens(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/\sclass\s*=\s*"([^"]*)"/g)) {
    out.push(...(m[1] ?? "").split(/\s+/).filter(Boolean));
  }
  return out;
}

/** The inlined sprite block of a widget document (or null when absent). */
function spriteBlock(html: string): string | null {
  const m = /<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" style="display:none">[\s\S]*?<\/svg>/.exec(html);
  return m ? m[0] : null;
}

describe("widget design conformance (MakroZai design system)", () => {
  describe("compiled output colors: tokens only", () => {
    for (const dir of PACKAGES) {
      it(`${dir} carries no raw color outside --mk-* definitions`, () => {
        const masked = compilePackage(dir).replace(CUSTOM_PROP_RE, "");
        expect([...masked.matchAll(HEX_RE)].map((m) => m[0])).toEqual([]);
        expect([...masked.matchAll(FN_COLOR_RE)].map((m) => m[0])).toEqual([]);
      });
    }

    for (const dir of PACKAGES) {
      it(`${dir} styles through --mk-* variables`, () => {
        const out = compilePackage(dir);
        expect(out).toMatch(/var\(--mk-[a-z0-9-]+\)/);
      });
    }

    for (const dir of PACKAGES) {
      it(`${dir} composes mk- primitive/motion classes (no ad-hoc components)`, () => {
        const { html, css } = loadPackage(dir);
        const used = classTokens(html).filter((c) => c.startsWith("mk-"));
        expect(used.length, `${dir}: no mk- classes used`).toBeGreaterThan(0);
        const defined = new Set<string>();
        for (const rule of parseCss(css).rules) {
          for (const selector of selectorsOf(rule)) {
            for (const m of selector.matchAll(/\.([a-z0-9_-]+)/g)) {
              defined.add(`.${m[1] ?? ""}`);
            }
          }
        }
        for (const cls of new Set(used)) {
          expect(
            defined.has(`.${cls}`),
            `${dir}: mk- class "${cls}" is not a canonical primitive/motion class`,
          ).toBe(true);
        }
      });
    }
  });

  describe("stylesheet token layer and primitives (no drift)", () => {
    for (const dir of PACKAGES) {
      it(`${dir} defines the full token layer once, with canonical values`, () => {
        // Only the :root layer is pinned to canonical values: widget shells
        // may theme by overriding --mk-* in their own scope (manual §3).
        const defs = tokenDefs(rootBlock(loadPackage(dir).css));
        for (const [name, value] of CANONICAL_TOKENS) {
          expect(defs.get(name), `${dir}: ${name} missing or drifted`).toBe(value);
        }
        const seen = new Set<string>();
        for (const m of rootBlock(loadPackage(dir).css).matchAll(CUSTOM_PROP_RE)) {
          const name = m[1] ?? "";
          expect(seen.has(name), `${dir}: ${name} defined more than once`).toBe(false);
          seen.add(name);
        }
      });
    }

    for (const dir of PACKAGES) {
      it(`${dir} copies mk- rules verbatim from the canonical files`, () => {
        const pkg = parseCss(loadPackage(dir).css);
        for (const rule of pkg.rules) {
          if (!usesCanonicalClasses(rule)) continue;
          const match = CANONICAL.rules.find(
            (c) =>
              (c.media ?? "") === (rule.media ?? "") &&
              c.body === rule.body &&
              (rule.media === null
                ? normalize(c.selector) === normalize(rule.selector)
                : selectorsOf(rule).every((s) => selectorsOf(c).includes(s))),
          );
          expect(
            match,
            `${dir}: rule "${rule.selector}" is not a verbatim canonical rule`,
          ).toBeDefined();
        }
        for (const [name, body] of pkg.keyframes) {
          expect(
            CANONICAL.keyframes.get(name),
            `${dir}: @keyframes ${name} is not canonical`,
          ).toBe(body);
        }
      });
    }

    for (const dir of PACKAGES) {
      it(`${dir} keeps every color/radius/shadow/type value on tokens in its layout rules`, () => {
        const pkg = parseCss(loadPackage(dir).css);
        for (const rule of pkg.rules) {
          if (usesCanonicalClasses(rule)) continue;
          for (const decl of rule.body.split(";")) {
            const at = decl.indexOf(":");
            if (at < 0) continue;
            const prop = decl.slice(0, at).trim().toLowerCase();
            const value = decl.slice(at + 1).trim();
            if (value === "") continue;
            // (a) No raw color anywhere: hex and color functions fail the
            //     compiled-output check; named colors fail here.
            const bare = value
              .replace(/var\(--mk-[a-z0-9-]+\)/g, "")
              .replace(/\b(?:transparent|currentcolor|none|inherit|initial|unset|normal|auto)\b/gi, "");
            expect(
              bare,
              `${dir}: "${prop}: ${value}" in "${rule.selector}" carries a raw color`,
            ).not.toMatch(/\b(?:white|black|red|green|blue|gray|grey|purple|pink|orange|yellow|cyan|magenta|brown|silver|gold|teal|navy|lime|olive|maroon|aqua|fuchsia|ivory|snow|beige|khaki|violet|coral|salmon|crimson|azure|lavender|plum|orchid|tan|wheat|crimson)\b/i);
            // (b) Type, radius, shadow and transition values come from tokens.
            if (
              /^(?:font-family|font-size|font-weight|font-style|line-height|letter-spacing|border-radius|box-shadow|text-shadow|transition|animation)/.test(prop)
            ) {
              if (prop.startsWith("font-variant")) continue;
              expect(
                /var\(--mk-[a-z0-9-]+\)/.test(value) ||
                  /^(?:none|normal|inherit)$/i.test(value),
                `${dir}: "${prop}: ${value}" in "${rule.selector}" must come from a --mk-* token`,
              ).toBe(true);
            }
          }
        }
      });
    }
  });

  describe("icons: registry sprite only", () => {
    for (const dir of PACKAGES) {
      it(`${dir} inlines the registry sprite and no ad-hoc svg art`, () => {
        const { html } = loadPackage(dir);
        expect(normalize(spriteBlock(html) ?? ""), `${dir}: sprite missing or drifted`).toBe(
          normalize(SPRITE),
        );

        const registryIds = new Set(Object.keys(REGISTRY.icons).map((n) => `mk-i-${n}`));
        for (const m of html.matchAll(/href="#(mk-i-[a-z0-9-]+)"/g)) {
          expect(registryIds.has(m[1] ?? ""), `${dir}: unknown icon ${m[1]}`).toBe(true);
        }

        // Outside the sprite the only svg content allowed is registry <use>.
        const body = html.replace(/<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" style="display:none">[\s\S]*?<\/svg>/, "");
        expect(body).not.toMatch(/<\s*(?:path|circle|rect|ellipse|polygon|polyline|line)\b/);
        for (const m of body.matchAll(/<svg\b[^>]*>([\s\S]*?)<\/svg>/g)) {
          expect(m[1] ?? "", `${dir}: hand-rolled inline svg`).toMatch(
            /^\s*<use href="#mk-i-[a-z0-9-]+"\/>\s*$/,
          );
        }
      });
    }
  });

  describe("widget.json config schema (parent-frozen)", () => {
    for (const dir of PACKAGES) {
      it(`${dir} declares config.texts slots marked as data-mk-text`, () => {
        const { html, rawManifest } = loadPackage(dir);
        const config = rawManifest["config"] as Record<string, unknown> | undefined;
        expect(config, `${dir}: missing config`).toBeTypeOf("object");

        const texts = (config?.["texts"] ?? {}) as Record<string, { label: string; default: string }>;
        const keys = Object.keys(texts);
        expect(keys.length, `${dir}: config.texts is empty`).toBeGreaterThan(0);
        for (const key of keys) {
          const slot = texts[key];
          expect(slot?.label, `${dir}: texts.${key}.label`).toBeTypeOf("string");
          expect((slot?.label ?? "").length, `${dir}: texts.${key}.label`).toBeGreaterThan(0);
          expect(slot?.default, `${dir}: texts.${key}.default`).toBeTypeOf("string");
          expect((slot?.default ?? "").length, `${dir}: texts.${key}.default`).toBeGreaterThan(0);
        }

        // Bijection with the markup slots; each element holds exactly the
        // default text and nothing else (token-free, child-free).
        const marked = new Map<string, string>();
        for (const m of html.matchAll(/data-mk-text="([^"]+)"[^>]*>([^<]*)<\/[a-z0-9]+>/g)) {
          marked.set(m[1] ?? "", m[2] ?? "");
        }
        expect([...marked.keys()].sort()).toEqual([...keys].sort());
        for (const [key, content] of marked) {
          expect(content, `${dir}: data-mk-text="${key}" content must be the schema default`).toBe(
            texts[key]?.default,
          );
        }
      });
    }

    for (const dir of PACKAGES) {
      it(`${dir} ${GOAL_PACKAGES.has(dir) ? "declares" : "omits"} config.goal`, () => {
        const config = loadPackage(dir).rawManifest["config"] as Record<string, unknown> | undefined;
        if (!GOAL_PACKAGES.has(dir)) {
          expect(config?.["goal"]).toBeUndefined();
          return;
        }
        const goal = config?.["goal"] as { target?: unknown; mode?: unknown } | undefined;
        expect(typeof goal?.["target"], `${dir}: config.goal.target must be a number`).toBe("number");
        expect((goal?.["target"] as number) > 0).toBe(true);
        expect(goal?.["mode"]).toBe("total");
      });
    }
  });
});
