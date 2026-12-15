/**
 * Shell theming (audit T2 / S8-S10): Poppins @font-face wiring, shell values
 * mapped to the canonical MakroZai `--mk-*` tokens (with the one documented
 * deviation), and a responsive breakpoint the Electron window can reach.
 *
 * The canonical source of truth is `design/mk-design-system.css` — the file
 * `scripts/embed-design-system.mjs` embeds into compiled widgets. The shell is
 * a self-contained `file://` document, so `src/ui/styles.css` embeds the subset
 * of `--mk-*` tokens it uses; these tests pin that embed to the canonical
 * source and pin the contrast of every value that moved.
 *
 * S11 (px → rem) is a documented won't-fix in the feature Log (L5), so there is
 * no test for it here.
 */

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const readLocal = (rel: string): string => readFileSync(resolve(HERE, rel), "utf8");

const CSS = readLocal("../../src/ui/styles.css");
const CANON_CSS = readLocal("../../design/mk-design-system.css");
const MAIN_TS = readLocal("../../electron/main.ts");
const SHELL_DIR = resolve(HERE, "../../src/ui");

/* ── tiny CSS reader ─────────────────────────────────────────── */

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

const CLEAN_CSS = stripComments(CSS);

function rootVars(css: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const match of stripComments(css).matchAll(/:root\s*\{([^}]*)\}/g)) {
    for (const chunk of (match[1] ?? "").split(";")) {
      const idx = chunk.indexOf(":");
      if (idx === -1) continue;
      const prop = chunk.slice(0, idx).replace(/\s+/g, " ").trim();
      if (!prop.startsWith("--")) continue;
      out.set(prop, chunk.slice(idx + 1).replace(/\s+/g, " ").trim());
    }
  }
  return out;
}

const SHELL_VARS = rootVars(CSS);
const CANON_VARS = rootVars(CANON_CSS);

/** Resolves a `var(--x)` chain inside `vars` down to a literal value. */
function resolveVar(name: string, vars: Map<string, string>, depth = 0): string {
  if (depth > 8) throw new Error(`var chain too deep at ${name}`);
  const raw = vars.get(name);
  if (raw === undefined) throw new Error(`unknown var ${name}`);
  const ref = /^var\((--[\w-]+)\)$/.exec(raw);
  if (ref) return resolveVar(ref[1] ?? "", vars, depth + 1);
  return raw;
}

interface Rule {
  selectors: string[];
  body: string;
}

function rules(css: string): Rule[] {
  const out: Rule[] = [];
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = (match[1] ?? "")
      .split(",")
      .map((part) => part.replace(/\s+/g, " ").trim())
      .filter((part) => part !== "");
    out.push({ selectors, body: match[2] ?? "" });
  }
  return out;
}

const RULES = rules(CLEAN_CSS);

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

function declsOf(selector: string): Map<string, string> {
  const merged = new Map<string, string>();
  for (const rule of RULES) {
    if (!rule.selectors.includes(selector)) continue;
    for (const [prop, value] of parseDecls(rule.body)) merged.set(prop, value);
  }
  return merged;
}

/* ── colour + contrast ───────────────────────────────────────── */

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseColor(value: string): Rgba {
  const v = value.trim();
  const hex = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(v);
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
  const fn = /^rgba?\(([^)]+)\)$/.exec(v);
  if (fn) {
    const parts = (fn[1] ?? "").split(",").map((part) => Number(part.trim()));
    return { r: parts[0] ?? 0, g: parts[1] ?? 0, b: parts[2] ?? 0, a: parts[3] ?? 1 };
  }
  throw new Error(`unparsed colour: ${value}`);
}

function shellColor(name: string): Rgba {
  return parseColor(resolveVar(name, SHELL_VARS));
}

function canonicalColor(name: string): Rgba {
  return parseColor(resolveVar(name, CANON_VARS));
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

/* ── S8 Poppins @font-face ───────────────────────────────────── */

interface FontFace {
  family: string;
  weight: number;
  display: string | undefined;
  src: string;
}

function fontFaces(css: string): FontFace[] {
  const out: FontFace[] = [];
  for (const match of stripComments(css).matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const body = match[1] ?? "";
    const decl = (prop: string): string | undefined => {
      const found = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, "i").exec(body);
      return found ? found[1]?.trim() : undefined;
    };
    out.push({
      family: (decl("font-family") ?? "").replace(/["']/g, ""),
      weight: Number(decl("font-weight") ?? "0"),
      display: decl("font-display"),
      src: decl("src") ?? "",
    });
  }
  return out;
}

const FACES = fontFaces(CSS);

/** Weights the shell actually asks for (400 is the inherited body default). */
function usedWeights(css: string): Set<number> {
  const out = new Set<number>([400]);
  const withoutFaces = stripComments(css).replace(/@font-face\s*\{[^}]*\}/g, "");
  for (const match of withoutFaces.matchAll(/font-weight\s*:\s*(\d{3})/g)) {
    out.add(Number(match[1]));
  }
  for (const match of withoutFaces.matchAll(/font\s*:\s*(\d{3})\s/g)) {
    out.add(Number(match[1]));
  }
  return out;
}

const USED_WEIGHTS = usedWeights(CSS);

describe("S8 Poppins @font-face", () => {
  it("keeps Poppins as the first family in --sans", () => {
    expect(SHELL_VARS.get("--sans") ?? "").toMatch(/^["']?Poppins["']?,/);
  });

  it("declares one @font-face per weight the shell uses, and no more", () => {
    const declared = FACES.map((face) => face.weight).sort((a, b) => a - b);
    const used = [...USED_WEIGHTS].sort((a, b) => a - b);
    // Pins both directions: every used weight is loaded (no silent fallback to
    // Segoe UI) and unused weights (e.g. 800) are not shipped blindly.
    expect(declared).toEqual(used);
  });

  it("uses font-display: swap so first paint never blocks on the webfont", () => {
    expect(FACES.length).toBeGreaterThanOrEqual(1);
    for (const face of FACES) {
      expect(face.family).toBe("Poppins");
      expect(face.display).toBe("swap");
    }
  });

  it("points every @font-face at a bundled woff2 that exists on disk", () => {
    for (const face of FACES) {
      const url = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(face.src)?.[1];
      expect(url, `src for Poppins ${face.weight}`).toBeDefined();
      expect(face.src).toMatch(/format\(\s*["']?woff2["']?\s*\)/);
      expect(url).toBe(`fonts/poppins-${face.weight}.woff2`);
      expect(existsSync(resolve(SHELL_DIR, url ?? ""))).toBe(true);
    }
  });
});

/* ── S9 canonical --mk-* tokens ──────────────────────────────── */

/** Canonical tokens the shell embeds (verify: every value matches design/). */
const EMBEDDED_CANONICAL = [
  "--mk-cream",
  "--mk-orchid",
  "--mk-purple",
  "--mk-deep",
  "--mk-abyss",
  "--mk-cream-72",
  "--mk-orchid-55",
];

/** Shell role variables must reference the canonical token, not copy a value. */
const ROLE_MAPPING: Array<[string, string]> = [
  ["--accent", "--mk-orchid"],
  ["--accent-2", "--mk-purple"],
  ["--deep", "--mk-deep"],
  ["--text", "--mk-cream"],
  ["--text-muted", "--mk-cream-72"],
];

/** Literals that must never reappear outside the :root token block. */
const FORBIDDEN_LITERALS: Array<[string, string]> = [
  ["#d98bf0", "old shell accent (now --mk-orchid)"],
  ["#9a34cf", "old shell accent-2 (now --mk-purple)"],
  ["#3f1561", "old shell deep (now --mk-deep)"],
  ["#250d3a", "--mk-abyss"],
  ["#12041f", "--on-accent"],
  ["#e5484d", "--danger"],
  ["#0c0416", "--abyss"],
  ["rgba(255, 250, 202, 0.72)", "--mk-cream-72"],
  ["rgba(255, 250, 202, 0.58)", "old --text-muted alpha"],
  ["rgba(217, 139, 240, 0.55)", "--mk-orchid-55"],
];

describe("S9 canonical --mk-* tokens", () => {
  it.each(EMBEDDED_CANONICAL)("%s equals the value in design/mk-design-system.css", (name) => {
    expect(SHELL_VARS.has(name), `${name} missing from styles.css :root`).toBe(true);
    expect(parseColor(resolveVar(name, SHELL_VARS))).toEqual(parseColor(resolveVar(name, CANON_VARS)));
  });

  it.each(ROLE_MAPPING)("%s references %s", (role, token) => {
    expect(SHELL_VARS.get(role)).toBe(`var(${token})`);
  });

  it("maps the old shell values onto the canonical ladder", () => {
    expect(shellColor("--accent")).toEqual({ r: 235, g: 153, b: 255, a: 1 });
    expect(shellColor("--accent-2")).toEqual({ r: 179, g: 66, b: 232, a: 1 });
    expect(shellColor("--deep")).toEqual({ r: 94, g: 29, b: 137, a: 1 });
    expect(shellColor("--text-muted")).toEqual({ r: 255, g: 250, b: 202, a: 0.72 });
  });

  it("documents the on-accent deviation: canonical --mk-on-accent misses AA on --accent-2", () => {
    // Guardrail evidence for the one kept shell value: the canonical on-accent
    // (--mk-abyss) measures 4.06:1 against the --accent-2 stop of the button and
    // toast gradient, so the approved near-black stays as --on-accent (4.57:1).
    const accent2 = shellColor("--accent-2");
    expect(contrast(canonicalColor("--mk-on-accent"), accent2)).toBeLessThan(4.5);
    expect(contrast(shellColor("--on-accent"), accent2)).toBeGreaterThanOrEqual(4.5);
    expect(SHELL_VARS.has("--on-accent")).toBe(true);
  });

  it("keeps every token literal inside :root and uses tokens everywhere else", () => {
    const outside = CLEAN_CSS.replace(/:root\s*\{[^}]*\}/g, "").replace(/\s+/g, " ");
    const offenders: string[] = [];
    for (const [literal, why] of FORBIDDEN_LITERALS) {
      if (outside.toLowerCase().includes(literal.toLowerCase())) {
        offenders.push(`${literal} (${why})`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("wires the remaining shell literals to the token that already exists", () => {
    expect(declsOf("body").get("background")).toBe("var(--abyss)");
    expect(declsOf(".brand-mark").get("background")).toContain("var(--mk-abyss)");
    expect(declsOf(".login-logo").get("background")).toContain("var(--mk-abyss)");
    expect(declsOf(".boot-logo").get("background")).toContain("var(--mk-abyss)");
    expect(declsOf(".win-btn").get("color")).toBe("var(--mk-cream-72)");
    expect(declsOf(".win-btn.win-close:hover").get("background")).toBe("var(--danger)");
  });

  it("keeps accent-derived tints on the canonical swatches", () => {
    // The accent tints must follow the mapped orchid/purple/deep values instead
    // of the retired #d98bf0 / #9a34cf / #3f1561 triples.
    const retired = ["217, 139, 240", "154, 52, 207", "63, 21, 97"];
    const hits = retired.filter((rgb) => CLEAN_CSS.includes(rgb));
    expect(hits).toEqual([]);
  });

  it("keeps muted text and accent text above WCAG AA after the token swap", () => {
    const page = shellColor("--abyss");
    const muted = shellColor("--text-muted");
    expect(contrast(over(muted, page), page)).toBeGreaterThanOrEqual(4.5);

    const glassLight = parseColor(/rgba?\([^)]+\)/.exec(SHELL_VARS.get("--glass") ?? "")?.[0] ?? "#140922");
    const card = over(glassLight, page);
    expect(contrast(over(muted, card), card)).toBeGreaterThanOrEqual(4.5);

    // Button / selected-rail / toast label on both stops of the accent gradient.
    const onAccent = shellColor("--on-accent");
    expect(contrast(onAccent, shellColor("--accent"))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(onAccent, shellColor("--accent-2"))).toBeGreaterThanOrEqual(4.5);
    // Completed step mark + own-template chip: on-accent over --signal / --accent.
    expect(contrast(onAccent, shellColor("--signal"))).toBeGreaterThanOrEqual(3);
    // Accent ring used by :focus-visible.
    expect(contrast(shellColor("--accent"), page)).toBeGreaterThanOrEqual(3);
  });
});

/* ── S10 reachable responsive breakpoint ─────────────────────── */

interface MediaBlock {
  maxWidth: number;
  body: string;
}

function mediaBlocks(css: string): MediaBlock[] {
  const clean = stripComments(css);
  const out: MediaBlock[] = [];
  const re = /@media\s*\(\s*max-width\s*:\s*(\d+)px\s*\)\s*\{/g;
  let match: RegExpExecArray | null = re.exec(clean);
  while (match !== null) {
    let depth = 1;
    let i = re.lastIndex;
    while (i < clean.length && depth > 0) {
      if (clean[i] === "{") depth += 1;
      else if (clean[i] === "}") depth -= 1;
      i += 1;
    }
    out.push({ maxWidth: Number(match[1]), body: clean.slice(re.lastIndex, i - 1) });
    match = re.exec(clean);
  }
  return out;
}

const MIN_WIDTH = Number(/minWidth\s*:\s*(\d+)/.exec(MAIN_TS)?.[1] ?? "0");

describe("S10 reachable responsive breakpoint", () => {
  it("reads the Electron minimum window width", () => {
    expect(MIN_WIDTH).toBeGreaterThan(0);
  });

  it("declares every max-width breakpoint above the enforced minimum width", () => {
    const blocks = mediaBlocks(CSS);
    expect(blocks.length).toBeGreaterThan(0);
    const dead = blocks.filter((block) => block.maxWidth <= MIN_WIDTH).map((block) => block.maxWidth);
    expect(dead).toEqual([]);
  });

  it("keeps the collapsed designer/split layout at a reachable breakpoint", () => {
    const designer = mediaBlocks(CSS).filter(
      (block) =>
        /\.designer\s*\{[^}]*grid-template-columns\s*:\s*260px\s+1fr/.test(block.body) &&
        /\.split\s*\{[^}]*grid-template-columns\s*:\s*1fr/.test(block.body),
    );
    expect(designer).toHaveLength(1);
    expect(designer[0]?.maxWidth ?? 0).toBeGreaterThan(MIN_WIDTH);
  });
});
