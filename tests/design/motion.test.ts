/**
 * Motion language (T18): the reusable animation set is restartable through the
 * existing `.swc-anim` class-toggle mechanic, animates transform/opacity only,
 * tokenizes durations/easings, and neutralizes under prefers-reduced-motion.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const DESIGN_DIR = fileURLToPath(new URL("../../design/", import.meta.url));
const MOTION_CSS = path.join(DESIGN_DIR, "mk-motion.css");

/** One-shot motions restart via the bridge's `.swc-anim` toggle. */
const ONE_SHOT = ["mk-pop", "mk-sweep", "mk-glow", "mk-fade", "mk-rise", "mk-flash"];
/** Ambient loops run continuously and are not bridge-gated. */
const AMBIENT = ["mk-twinkle"];
const ALL_MOTION = [...ONE_SHOT, ...AMBIENT];

/** Only these properties may be animated (OBS low-CPU rule). */
const ANIMATABLE = new Set(["transform", "opacity"]);

function motionCss(): string {
  return readFileSync(MOTION_CSS, "utf8");
}

function extractBraceBlock(css: string, start: number): string {
  const open = css.indexOf("{", start);
  if (open < 0) return "";
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    if (css[i] === "}") depth -= 1;
    if (depth === 0) return css.slice(open + 1, i);
  }
  return css.slice(open + 1);
}

describe("motion classes", () => {
  it("ships every motion class as a selector", () => {
    const css = motionCss();
    for (const name of ALL_MOTION) {
      expect(css, `missing motion class .${name}`).toMatch(
        new RegExp(`\\.${name}(?![\\w-])`),
      );
    }
  });

  it("gates one-shot motions behind the .swc-anim restart class", () => {
    const css = motionCss();
    for (const name of ONE_SHOT) {
      expect(css, `.${name} not restartable via .swc-anim`).toMatch(
        new RegExp(`\\.swc-anim\\.${name}(?![\\w-])`),
      );
    }
  });

  it("animates transform/opacity only", () => {
    const css = motionCss();
    const keyframes = [...css.matchAll(/@keyframes\s+[\w-]+\s*\{/g)];
    expect(keyframes.length, "no keyframes defined").toBeGreaterThan(0);
    for (const match of keyframes) {
      const body = extractBraceBlock(css, match.index ?? 0);
      // Inside @keyframes the only colons are property separators.
      for (const property of body.matchAll(/([a-z][a-z-]*)\s*:/g)) {
        const name = property[1] ?? "";
        expect(
          ANIMATABLE.has(name),
          `keyframe animates disallowed property "${name}"`,
        ).toBe(true);
      }
    }
  });

  it("tokenizes durations and easings", () => {
    const css = motionCss();
    for (const match of css.matchAll(/animation-duration\s*:\s*([^;]+);/g)) {
      expect(match[1], "animation-duration must use var(--mk-dur-*)").toContain(
        "var(--mk-dur-",
      );
    }
    for (const match of css.matchAll(/animation-timing-function\s*:\s*([^;]+);/g)) {
      expect(match[1], "animation-timing-function must use var(--mk-ease-*)").toContain(
        "var(--mk-ease-",
      );
    }
  });

  it("neutralizes every motion class under prefers-reduced-motion", () => {
    const css = motionCss();
    const marker = "@media (prefers-reduced-motion: reduce)";
    expect(css, "missing prefers-reduced-motion guard").toContain(marker);
    const body = extractBraceBlock(css, css.indexOf(marker));
    for (const name of ALL_MOTION) {
      expect(body, `reduced-motion guard misses .${name}`).toContain(name);
    }
  });
});
