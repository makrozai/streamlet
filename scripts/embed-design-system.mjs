#!/usr/bin/env node
/**
 * Regenerates `src/compiler/design-system-assets.ts` from the canonical
 * `design/` sources. The compiler is pure (no filesystem), so the default
 * design-system layer ships as embedded string constants; a drift test
 * (`tests/compiler/design-system-assets.test.ts`) pins them to the sources.
 *
 * Usage: npm run build:design-system
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const OUT = path.join(ROOT, "src", "compiler", "design-system-assets.ts");

const SOURCES = {
  DESIGN_SYSTEM_TOKENS_CSS: "design/mk-design-system.css",
  DESIGN_SYSTEM_PRIMITIVES_CSS: "design/mk-primitives.css",
  DESIGN_SYSTEM_MOTION_CSS: "design/mk-motion.css",
  DESIGN_SYSTEM_SPRITE: "design/icons/mk-icons.svg",
};

/** Reads one source normalized to LF (stable across Windows checkouts). */
function read(rel) {
  return readFileSync(path.join(ROOT, rel), "utf8").replace(/\r\n/g, "\n").trimEnd();
}

const entries = Object.entries(SOURCES).map(([name, rel]) => {
  const text = read(rel);
  // The compile-time scanner binds `{{...}}` tokens in CSS/JS text: the
  // injected layer must never introduce one.
  if (text.includes("{{")) {
    throw new Error(`${rel} contains a "{{" token — the design system must stay token-free`);
  }
  return { name, rel, text };
});

const body = entries
  .map(
    ({ name, rel, text }) =>
      `/** Source: ${rel} */\nexport const ${name} = ${JSON.stringify(text)};\n`,
  )
  .join("\n");

const header = `/**
 * GENERATED FILE - do not edit by hand.
 * Regenerate with: npm run build:design-system
 *
 * The MakroZai design-system layer the compiler injects by default into
 * compiled widgets (manifest \`"designSystem"\` defaults to true). Sources:
 * design/mk-design-system.css, design/mk-primitives.css, design/mk-motion.css
 * and design/icons/mk-icons.svg. Pinned by tests/compiler/design-system-assets.test.ts.
 */

`;

writeFileSync(OUT, header + body, "utf8");
console.log(`wrote ${path.relative(ROOT, OUT)} (${body.length} bytes)`);
