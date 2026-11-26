/**
 * Icon registry (T18): a vendored, offline icon set on one 24px grid. Every
 * registry entry resolves to a per-icon SVG and a sprite symbol, all sharing
 * the 24px viewBox, all painted with currentColor (no hardcoded hex), and
 * every `mk-i-*` reference anywhere in design/ or the manual must exist.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const DESIGN_DIR = fileURLToPath(new URL("../../design/", import.meta.url));
const ICONS_DIR = path.join(DESIGN_DIR, "icons");
const REGISTRY = path.join(ICONS_DIR, "registry.json");
const SPRITE = path.join(ICONS_DIR, "mk-icons.svg");
const MANUAL = fileURLToPath(new URL("../../docs/design-system.md", import.meta.url));

const HEX_RE = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})(?![0-9a-zA-Z_-])/g;

/** Icons the widget pack needs (deliverable list, minimum completeness). */
const REQUIRED_ICONS = [
  "paw",
  "moon",
  "star",
  "gift",
  "bolt",
  "shield",
  "clock",
  "chat",
  "poll",
  "pin",
  "medal",
  "flame",
  "eye",
];

interface IconEntry {
  file: string;
  label: string;
  aliases?: string[];
}

interface IconRegistry {
  grid: number;
  style: string;
  attribution: string;
  icons: Record<string, IconEntry>;
}

function loadRegistry(): IconRegistry {
  const parsed: unknown = JSON.parse(readFileSync(REGISTRY, "utf8"));
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("registry.json is not an object");
  }
  return parsed as IconRegistry;
}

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

describe("icon registry", () => {
  it("registers the icons the widget pack needs on a 24px grid", () => {
    const registry = loadRegistry();
    expect(registry.grid).toBe(24);
    for (const name of REQUIRED_ICONS) {
      expect(Object.keys(registry.icons), `missing icon ${name}`).toContain(name);
    }
  });

  it("gives every registered icon a 24px currentColor SVG without hex colors", () => {
    const registry = loadRegistry();
    for (const [name, entry] of Object.entries(registry.icons)) {
      const svg = readFileSync(path.join(ICONS_DIR, entry.file), "utf8");
      expect(svg, `${name}: viewBox must be 0 0 24 24`).toContain('viewBox="0 0 24 24"');
      expect(svg, `${name}: must paint with currentColor`).toContain("currentColor");
      expect(svg.match(HEX_RE), `${name}: hardcoded hex`).toBeNull();
    }
  });

  it("mirrors every registered icon in the sprite with matching 24px symbols", () => {
    const registry = loadRegistry();
    const sprite = readFileSync(SPRITE, "utf8");
    const symbolIds = [...sprite.matchAll(/<symbol[^>]+id="mk-i-([a-z][a-z0-9-]*)"/g)].map(
      (match) => match[1] ?? "",
    );
    for (const name of Object.keys(registry.icons)) {
      expect(symbolIds, `sprite missing symbol for ${name}`).toContain(name);
    }
    const extras = symbolIds.filter((name) => !(name in registry.icons));
    expect(extras, "sprite symbols without registry entries").toEqual([]);
    for (const match of sprite.matchAll(/<symbol[^>]*viewBox="([^"]+)"/g)) {
      expect(match[1], "sprite symbol with foreign viewBox").toBe("0 0 24 24");
    }
    expect(sprite.match(HEX_RE), "hardcoded hex in sprite").toBeNull();
  });

  it("resolves every mk-i-* reference in design/ and the manual", () => {
    const registry = loadRegistry();
    const sources = [MANUAL, ...walkFiles(DESIGN_DIR)];
    const unresolved = new Set<string>();
    for (const file of sources) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/mk-i-([a-z][a-z0-9-]*)/g)) {
        const name = match[1] ?? "";
        if (!(name in registry.icons)) {
          unresolved.add(`${path.basename(file)}: mk-i-${name}`);
        }
      }
    }
    expect([...unresolved], "referenced icons missing from the registry").toEqual([]);
  });
});
