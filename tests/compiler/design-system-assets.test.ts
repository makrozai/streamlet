/**
 * Drift pin (T20): the embedded design-system layer the compiler injects must
 * equal the canonical `design/` sources byte-for-byte. Editing a source
 * without running `npm run build:design-system` fails here.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DESIGN_SYSTEM_MOTION_CSS,
  DESIGN_SYSTEM_PRIMITIVES_CSS,
  DESIGN_SYSTEM_SPRITE,
  DESIGN_SYSTEM_TOKENS_CSS,
} from "../../src/compiler/design-system-assets.js";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

function read(rel: string): string {
  return readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n").trimEnd();
}

const SOURCES = [
  ["DESIGN_SYSTEM_TOKENS_CSS", "design/mk-design-system.css", DESIGN_SYSTEM_TOKENS_CSS],
  ["DESIGN_SYSTEM_PRIMITIVES_CSS", "design/mk-primitives.css", DESIGN_SYSTEM_PRIMITIVES_CSS],
  ["DESIGN_SYSTEM_MOTION_CSS", "design/mk-motion.css", DESIGN_SYSTEM_MOTION_CSS],
  ["DESIGN_SYSTEM_SPRITE", "design/icons/mk-icons.svg", DESIGN_SYSTEM_SPRITE],
] as const;

describe("embedded design-system assets", () => {
  for (const [name, rel, embedded] of SOURCES) {
    it(`${name} matches ${rel}`, () => {
      expect(embedded, `run: npm run build:design-system`).toBe(read(rel));
    });
  }

  it("carries no {{ token the compile scanner would bind", () => {
    for (const [name, , embedded] of SOURCES) {
      expect(embedded, `${name} contains a token`).not.toContain("{{");
    }
  });

  it("embeds the sprite as a hidden svg root", () => {
    expect(DESIGN_SYSTEM_SPRITE.startsWith("<svg")).toBe(true);
    expect(DESIGN_SYSTEM_SPRITE).toContain('style="display:none"');
  });
});
