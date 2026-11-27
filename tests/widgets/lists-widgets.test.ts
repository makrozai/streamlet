/**
 * Lists / top-donors / session-counters widget packages (T9) — one contract
 * file for the three packages (inline helpers, no shared test utilities).
 *
 * Pinned per package: it compiles through `compileWidget`, its binding table
 * references every `swc:` id the widget type requires (full required sets,
 * list/top ids via their `[N].field` accessors), and the compiled document is
 * self-contained (no local `src=`/`href=` refs; `data:`/`https:` allowed)
 * while keeping the `<!--swc:bridge-->` placeholder. Visual quality is
 * reviewed by a human, not asserted here.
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

for (const dir of ["last-n-lists", "top-donors", "session-counters"] as const) {
  describe(`${dir} widget package`, () => {
    it("compiles via compileWidget and declares the type's required variables", () => {
      const manifest = loadManifest(dir);
      expect(manifest.type).toBe(dir);

      const type = getWidgetType(dir);
      expect(type).toBeDefined();
      expect(manifest.variables).toEqual([...(type?.requiredVariables ?? [])]);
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
      for (const id of required) {
        expect(bound.has(id), `binding ${id} referenced`).toBe(true);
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

describe("last-n-lists row bindings", () => {
  it("binds rows [0..4] of all five lists with their entry fields", () => {
    const out = compilePackage("last-n-lists");
    const lists: Record<string, string[]> = {
      "swc:list.followers": ["name", "at"],
      "swc:list.subs": ["name", "at"],
      "swc:list.donors": ["name", "at", "amount"],
      "swc:list.redeems": ["name", "at"],
      "swc:list.bans": ["user", "reason", "at"],
    };
    for (const [base, fields] of Object.entries(lists)) {
      const indexes = boundIndexes(out, base);
      for (let i = 0; i < 5; i += 1) {
        expect(indexes.has(i), `${base}[${i}] row bound`).toBe(true);
      }
      for (const field of fields) {
        const bound = new Set(Object.keys(out.bindingTable.bindings));
        for (let i = 0; i < 5; i += 1) {
          expect(bound.has(`${base}[${i}].${field}`), `${base}[${i}].${field} bound`).toBe(true);
        }
      }
    }
  });

  it("ships widget.js that formats timestamps for display", () => {
    const out = compilePackage("last-n-lists");
    expect(out.assets).toContain("widget.js");
    const design = loadDesign("last-n-lists");
    expect(design.js).toMatch(/MutationObserver/);
  });
});

describe("top-donors board bindings", () => {
  it("binds ranked rows of all five boards with name and amount", () => {
    const out = compilePackage("top-donors");
    const boards = [
      "swc:top.donors_stream",
      "swc:top.donors_weekly",
      "swc:top.donors_monthly",
      "swc:top.gifters_weekly",
      "swc:top.gifters_monthly",
    ];
    const bound = new Set(Object.keys(out.bindingTable.bindings));
    for (const base of boards) {
      const indexes = boundIndexes(out, base);
      for (let i = 0; i < 4; i += 1) {
        expect(indexes.has(i), `${base}[${i}] row bound`).toBe(true);
      }
      for (const field of ["name", "amount"]) {
        for (let i = 0; i < 4; i += 1) {
          expect(bound.has(`${base}[${i}].${field}`), `${base}[${i}].${field} bound`).toBe(true);
        }
      }
    }
    // The featured live board carries a fifth row.
    expect(boundIndexes(out, "swc:top.donors_stream").has(4)).toBe(true);
    expect(bound.has("swc:top.donors_stream[4].name")).toBe(true);
    expect(bound.has("swc:top.donors_stream[4].amount")).toBe(true);
  });
});

describe("session-counters stat bindings", () => {
  it("binds all six session counters and pops on the five hookable events", () => {
    const out = compilePackage("session-counters");
    const bound = new Set(Object.keys(out.bindingTable.bindings));
    for (const id of [
      "swc:count.follows_stream",
      "swc:count.subs_stream",
      "swc:count.kicks_stream",
      "swc:count.gifts_stream",
      "swc:count.redeems_stream",
      "swc:count.chat_messages_stream",
    ]) {
      expect(bound.has(id), `binding ${id} referenced`).toBe(true);
    }
    const animated = out.bindingTable.animations.map((a) => a.event).sort();
    expect(animated).toEqual(["donation", "follow", "gift", "redeem", "sub"]);
    for (const anim of out.bindingTable.animations) {
      expect(out.html).toContain(`data-swc-key="${anim.key}"`);
      expect(out.html).toContain(`data-swc-anim="${anim.event}"`);
    }
  });
});
