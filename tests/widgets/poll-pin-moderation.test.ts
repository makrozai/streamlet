/**
 * Poll overlay / pin banner / redeem-moderation widget packages (T12) — one
 * contract file for the three packages (inline helpers, no shared test
 * utilities).
 *
 * Pinned per package: it compiles through `compileWidget`, its binding table
 * references every `swc:` id the widget type requires (full required sets,
 * list ids via their `[N].field` accessors, hooks via `data-swc-anim`
 * animations), and the compiled document is self-contained (no local
 * `src=`/`href=` refs; `data:`/`https:` allowed) while keeping the
 * `<!--swc:bridge-->` placeholder. Visual quality is reviewed by a human,
 * not asserted here.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { getWidgetType } from "../../src/catalog/widget-types.js";
import {
  BRIDGE_PLACEHOLDER,
  compileWidget,
  type CompileResult,
} from "../../src/compiler/compile.js";
import { parseManifest, type WidgetManifest } from "../../src/compiler/manifest.js";

const WIDGETS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "widgets");

interface DesignFiles {
  html: string;
  css: string;
  js: string;
}

function loadDesign(dir: string): DesignFiles {
  let js = "";
  try {
    js = readFileSync(join(WIDGETS_DIR, dir, "widget.js"), "utf8");
  } catch {
    // widget.js is optional per the widget contract.
  }
  return {
    html: readFileSync(join(WIDGETS_DIR, dir, "index.html"), "utf8"),
    css: readFileSync(join(WIDGETS_DIR, dir, "style.css"), "utf8"),
    js,
  };
}

function loadManifest(dir: string): WidgetManifest {
  return parseManifest(readFileSync(join(WIDGETS_DIR, dir, "widget.json"), "utf8"));
}

function compilePackage(dir: string): CompileResult {
  return compileWidget({ design: loadDesign(dir), manifest: loadManifest(dir) });
}

/** Base catalog ids referenced by the binding table (accessors stripped). */
function boundBaseIds(out: CompileResult): Set<string> {
  const bases = new Set<string>();
  for (const id of Object.keys(out.bindingTable.bindings)) {
    bases.add(id.replace(/\[\d+\](\.[a-z0-9_]+)?$/, ""));
  }
  return bases;
}

/** Distinct `[N]` indexes bound for one base id. */
function boundIndexes(out: CompileResult, base: string): Set<number> {
  const indexes = new Set<number>();
  for (const id of Object.keys(out.bindingTable.bindings)) {
    const match = /^\[(\d+)\]/.exec(id.slice(base.length));
    if (id.startsWith(base + "[") && match) indexes.add(Number(match[1]));
  }
  return indexes;
}

/** Every `src=`/`href=` value in the compiled document. */
function urlRefs(html: string): string[] {
  const refs: string[] = [];
  for (const match of html.matchAll(/(?:src|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    refs.push(match[1] ?? match[2] ?? "");
  }
  return refs;
}

function expectSelfContained(dir: string, out: CompileResult): void {
  expect(out.html).toContain(BRIDGE_PLACEHOLDER);
  expect(out.html).toContain('id="swc-binding-table"');
  for (const ref of urlRefs(out.html)) {
    // data:/https: URLs and in-document fragments (the icon sprite's
    // <use href="#mk-i-...">) are self-contained; local files are not.
    expect(
      /^(data:|https:|#)/i.test(ref),
      `local reference in ${dir} output: "${ref}"`,
    ).toBe(true);
  }
}

function expectTargetsResolve(dir: string, out: CompileResult): void {
  for (const targets of Object.values(out.bindingTable.bindings)) {
    for (const target of targets) {
      if (target.kind === "asset") {
        expect(out.assets, `${dir} asset target ${target.file}`).toContain(target.file);
      } else {
        expect(target.key, `${dir} binding target key`).toBeTruthy();
        expect(out.html).toContain(`data-swc-key="${target.key}"`);
      }
    }
  }
}

for (const dir of ["poll-overlay", "pin-banner", "redeem-moderation"] as const) {
  describe(`${dir} widget package`, () => {
    it("compiles via compileWidget and declares the type's required variables", () => {
      const manifest = loadManifest(dir);
      expect(manifest.type).toBe(dir);

      const type = getWidgetType(dir);
      expect(type).toBeDefined();
      expect(manifest.variables).toBeDefined();
      const declared = new Set(manifest.variables ?? []);
      for (const id of type?.requiredVariables ?? []) {
        expect(declared.has(id), `manifest declares ${id}`).toBe(true);
      }
      const allowed = new Set([
        ...(type?.requiredVariables ?? []),
        ...(type?.optionalVariables ?? []),
      ]);
      for (const id of declared) {
        expect(allowed.has(id), `manifest declaration ${id} belongs to the type`).toBe(true);
      }
      expect(manifest.size.width).toBeGreaterThan(0);
      expect(manifest.size.height).toBeGreaterThan(0);

      const out = compilePackage(dir); // a CompileError fails this test
      expect(out.bindingTable.widgetType).toBe(dir);
      expect(out.bindingTable.size).toEqual(manifest.size);
    });

    it("binding table references every required swc: id of the type", () => {
      const out = compilePackage(dir);
      const type = getWidgetType(dir);
      const required = type?.requiredVariables ?? [];
      expect(required.length).toBeGreaterThan(0);

      const bound = boundBaseIds(out);
      const hooked = new Set(out.bindingTable.animations.map((a) => `swc:on.${a.event}`));
      for (const id of required) {
        if (id.startsWith("swc:on.")) {
          expect(hooked.has(id), `hook ${id} referenced`).toBe(true);
        } else {
          expect(bound.has(id), `binding ${id} referenced`).toBe(true);
        }
      }
      expectTargetsResolve(dir, out);
    });

    it("emits a self-contained document that keeps the bridge placeholder", () => {
      expectSelfContained(dir, compilePackage(dir));
    });

    it("design CSS and JS never spell a swc: token placeholder", () => {
      // The compiler scans style.css/widget.js text for tokens: a literal
      // placeholder in a comment would compile as an unknown_token failure.
      const design = loadDesign(dir);
      expect(design.css).not.toMatch(/\{\{/);
      if (design.js !== "") expect(design.js).not.toMatch(/\{\{/);
    });
  });
}

describe("poll-overlay poll bindings", () => {
  it("binds the poll title, the countdown source and option rows [0..4]", () => {
    const out = compilePackage("poll-overlay");
    const bound = new Set(Object.keys(out.bindingTable.bindings));
    for (const id of ["swc:poll.title", "swc:poll.remaining"]) {
      expect(bound.has(id), `binding ${id} referenced`).toBe(true);
    }
    const indexes = boundIndexes(out, "swc:poll.options");
    for (let i = 0; i < 5; i += 1) {
      expect(indexes.has(i), `swc:poll.options[${i}] row bound`).toBe(true);
      for (const field of ["label", "votes"]) {
        expect(bound.has(`swc:poll.options[${i}].${field}`), `option ${i}.${field} bound`).toBe(
          true,
        );
      }
    }
  });

  it("ships design JS that drives the progress bars and the countdown", () => {
    const out = compilePackage("poll-overlay");
    expect(out.assets).toContain("widget.js");
    const design = loadDesign("poll-overlay");
    expect(design.js).toMatch(/MutationObserver/);
    // Bar shares feed the mk-progress primitive through its unitless
    // --mk-progress-value custom property (the fill scales with transform);
    // the countdown text is likewise rendered by the design.
    expect(design.js).toMatch(/--mk-progress-value/);
  });
});

describe("pin-banner pin bindings", () => {
  it("binds the four pin fields and animates the entrance on the pin hook", () => {
    const out = compilePackage("pin-banner");
    const bound = new Set(Object.keys(out.bindingTable.bindings));
    for (const id of [
      "swc:last_pin.user",
      "swc:last_pin.content",
      "swc:last_pin.duration",
      "swc:last_pin.at",
    ]) {
      expect(bound.has(id), `binding ${id} referenced`).toBe(true);
    }
    const animated = out.bindingTable.animations.map((a) => a.event);
    expect(animated).toContain("pin");
    for (const anim of out.bindingTable.animations) {
      expect(out.html).toContain(`data-swc-key="${anim.key}"`);
      expect(out.html).toContain(`data-swc-anim="${anim.event}"`);
    }
  });

  it("ships design JS that formats the pin duration and fades on replacement", () => {
    const design = loadDesign("pin-banner");
    expect(design.js).toMatch(/MutationObserver/);
    expect(design.js).toMatch(/swc\.on\(\s*["']pin["']/);
  });
});

describe("redeem-moderation bindings", () => {
  it("binds the six redeem fields and pops the alert on the redeem hook", () => {
    const out = compilePackage("redeem-moderation");
    const bound = new Set(Object.keys(out.bindingTable.bindings));
    for (const id of [
      "swc:last_redeem.user",
      "swc:last_redeem.reward",
      "swc:last_redeem.cost",
      "swc:last_redeem.user_input",
      "swc:last_redeem.status",
      "swc:last_redeem.at",
    ]) {
      expect(bound.has(id), `binding ${id} referenced`).toBe(true);
    }
    const animated = out.bindingTable.animations.map((a) => a.event);
    expect(animated).toContain("redeem");
    for (const anim of out.bindingTable.animations) {
      expect(out.html).toContain(`data-swc-key="${anim.key}"`);
      expect(out.html).toContain(`data-swc-anim="${anim.event}"`);
    }
  });

  it("binds ban log rows [0..4] and the full latest-action header set", () => {
    const out = compilePackage("redeem-moderation");
    const bound = new Set(Object.keys(out.bindingTable.bindings));
    const indexes = boundIndexes(out, "swc:list.bans");
    for (let i = 0; i < 5; i += 1) {
      expect(indexes.has(i), `swc:list.bans[${i}] row bound`).toBe(true);
      for (const field of ["user", "reason", "at"]) {
        expect(bound.has(`swc:list.bans[${i}].${field}`), `ban ${i}.${field} bound`).toBe(true);
      }
    }
    // The optional swc:last_ban.* set is optional for the type but used by
    // this design: every field shows in the latest-action header.
    for (const id of [
      "swc:last_ban.user",
      "swc:last_ban.moderator",
      "swc:last_ban.reason",
      "swc:last_ban.expires_at",
      "swc:last_ban.permanent",
      "swc:last_ban.duration",
      "swc:last_ban.at",
    ]) {
      expect(bound.has(id), `binding ${id} referenced`).toBe(true);
    }
  });

  it("design JS interprets ban permanence and formats durations", () => {
    const design = loadDesign("redeem-moderation");
    expect(design.js).toMatch(/MutationObserver/);
    expect(design.js).toMatch(/permanent/);
    expect(design.js).toMatch(/swc\.on\(\s*["']redeem["']/);
    expect(design.js).not.toMatch(/https?:\/\//);
  });
});
