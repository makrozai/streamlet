/**
 * Design-system token layer (T18): every documented token is defined, every
 * defined token is documented, and raw hex colors live only in
 * `design/mk-design-system.css` (tokens only — no ad-hoc colors anywhere else).
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const DESIGN_DIR = fileURLToPath(new URL("../../design/", import.meta.url));
const TOKEN_CSS = path.join(DESIGN_DIR, "mk-design-system.css");
const MANUAL = fileURLToPath(new URL("../../docs/design-system.md", import.meta.url));

/** CSS custom property definitions: `--mk-foo:`. */
const TOKEN_DEF_RE = /(--mk-[a-z0-9-]+)\s*:/g;
/** Backticked token references inside markdown table rows. */
const TABLE_LINE_RE = /^\|/;
const TOKEN_REF_RE = /`(--mk-[a-z0-9-]+)`/g;
/** Raw hex color literals (3/4/6/8 digit forms). */
const HEX_RE = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_-])/g;

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...walkFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
}

function matches(text: string, re: RegExp): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(re)) {
    const value = match[1] ?? match[0];
    found.push(value.trim());
  }
  return found;
}

function definedTokens(): Set<string> {
  return new Set(matches(readFileSync(TOKEN_CSS, "utf8"), TOKEN_DEF_RE));
}

function documentedTokens(): Set<string> {
  const manual = readFileSync(MANUAL, "utf8");
  const found = new Set<string>();
  for (const line of manual.split(/\r?\n/)) {
    if (!TABLE_LINE_RE.test(line)) continue;
    for (const name of matches(line, TOKEN_REF_RE)) {
      found.add(name);
    }
  }
  return found;
}

describe("design tokens", () => {
  it("defines the brand ladder and semantic tokens named by the spec", () => {
    const defined = definedTokens();
    const required = [
      // Official swatches (canonical).
      "--mk-cream",
      "--mk-orchid",
      "--mk-purple",
      "--mk-deep",
      "--mk-abyss",
      // Semantic layer.
      "--mk-accent",
      "--mk-text",
      "--mk-surface-1",
      "--mk-surface-2",
      "--mk-surface-3",
    ];
    for (const token of required) {
      expect(defined, `missing token ${token}`).toContain(token);
    }
  });

  it("defines every token documented in the manual's tables", () => {
    const defined = definedTokens();
    const missing = [...documentedTokens()].filter((token) => !defined.has(token));
    expect(missing, "documented but not defined in mk-design-system.css").toEqual([]);
  });

  it("documents every token defined in mk-design-system.css", () => {
    const documented = documentedTokens();
    const missing = [...definedTokens()].filter((token) => !documented.has(token));
    expect(missing, "defined in mk-design-system.css but not documented").toEqual([]);
  });

  it("allows raw hex colors only in mk-design-system.css", () => {
    const offenders: string[] = [];
    for (const file of walkFiles(DESIGN_DIR)) {
      if (path.basename(file) === "mk-design-system.css") continue;
      const text = readFileSync(file, "utf8");
      const found = text.match(HEX_RE);
      if (found) {
        offenders.push(`${path.relative(DESIGN_DIR, file)}: ${found.join(", ")}`);
      }
    }
    expect(offenders, "raw hex outside the token file").toEqual([]);
  });
});
