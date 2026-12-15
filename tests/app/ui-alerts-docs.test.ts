/**
 * Structural P2/P3 pass (audit T6 / S34-S35).
 *
 * S34: the pinned 'Alertas' sidebar panel is gone; the grouped alerts page is a
 * widget-list entry ("Todas las alertas (en cola)") with its own detail page
 * reusing the #wd-* structure, and the /alerts endpoint stays what it is.
 * S35: the docs modal leads with a streamer-facing "Cómo agregarlo en OBS" guide
 * (real size, fixed URL, the "Desactivar cuando no esté visible" recommendation)
 * and a per-widget-type index.html example; the developer section comes after.
 *
 * src/ui/{index.html,styles.css,app.js} are the exact artifacts Electron ships,
 * so these rules are pinned by reading those files.
 */

import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const CSS = readFileSync(resolve(HERE, "../../src/ui/styles.css"), "utf8");
const HTML = readFileSync(resolve(HERE, "../../src/ui/index.html"), "utf8");
const APP = readFileSync(resolve(HERE, "../../src/ui/app.js"), "utf8");

const WIDGETS_ROOT = resolve(HERE, "../../widgets");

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

function decls(selector: string): Map<string, string> {
  const merged = new Map<string, string>();
  for (const rule of RULES) {
    if (!rule.selectors.includes(selector)) continue;
    for (const [prop, value] of parseDecls(rule.body)) merged.set(prop, value);
  }
  return merged;
}

function pxNumber(value: string | undefined): number | null {
  if (value === undefined) return null;
  const match = /(-?\d+(?:\.\d+)?)px/.exec(value);
  return match ? Number(match[1]) : null;
}

function htmlLineWithId(id: string): string {
  const line = HTML.split("\n").find((entry) => entry.includes(`id="${id}"`));
  if (line === undefined) throw new Error(`no line with id="${id}" in index.html`);
  return line;
}

/* ── S34: alerts group entry instead of the pinned panel ─────── */

describe("S34 the alerts group is a list entry, not a pinned panel", () => {
  it("removes the pinned Alertas panel from the widget-list sidebar", () => {
    expect(HTML).not.toContain('id="alerts-group-section"');
    expect(HTML).not.toContain("wl-alerts");
    const aside = /<aside class="widget-list">([\s\S]*?)<\/aside>/.exec(HTML)?.[1] ?? "";
    expect(aside).toContain('id="widget-groups"');
    expect(aside).not.toContain("alerts-group");
    expect(aside).not.toContain("Alertas");
  });

  it("mounts the six test buttons and the group-only toggles in the detail page", () => {
    const tests = htmlLineWithId("wd-alert-tests");
    expect(tests).toContain("hidden");
    expect(tests).toContain("wd-alert-tests");
    expect(HTML).toContain('id="wd-split"');
    expect(HTML).toContain('id="wd-template"');
    expect(HTML).toContain('id="wd-preview-note"');
  });

  it("keeps the grouped URL exactly the /alerts endpoint it was showing", () => {
    const fn = /function alertsGroupUrl\(\) \{[\s\S]*?\n\}/.exec(APP)?.[0] ?? "";
    expect(fn).toContain('String(state.baseUrl || "").replace(/\\/$/, "") + "/alerts"');
  });

  it("models the group as a synthetic widget-list entry (no boot-time panel wiring)", () => {
    expect(APP).toContain('const ALERTS_GROUP_ID = "alerts-group"');
    expect(APP).toContain('"alerts-group": "Todas las alertas (en cola)"');
    expect(APP).toContain('"alerts-group": "Alertas"');
    expect(APP).not.toContain("initAlertsGroup");
    expect(APP).not.toContain("alerts-group-buttons");
  });

  it("drops the dead .wl-alerts styles and sizes the group test buttons at their new home", () => {
    expect(CSS).not.toContain(".wl-alerts");
    const btn = decls(".wd-alert-tests .btn");
    expect(pxNumber(btn.get("min-height"))).toBeGreaterThanOrEqual(24);
    expect(pxNumber(btn.get("font-size"))).toBeGreaterThanOrEqual(12);
    expect(decls(".wd-alert-tests[hidden]").get("display")).toBe("none");
  });
});

/* ── L14: the group detail previews the live queue page ──────── */

describe("L14 the alerts group detail previews the /alerts queue page", () => {
  it("reuses the shared preview iframe and hides only the widget settings pane", () => {
    // One iframe for both detail kinds: the group reuses #wd-preview, never a
    // second frame with its own src plumbing.
    expect((HTML.match(/<iframe/g) ?? []).length).toBe(1);
    expect(HTML).toContain('class="settings" id="wd-settings-pane"');
    // With the settings pane gone the preview card takes the full row.
    expect(decls(".split.is-group").get("grid-template-columns")).toBe("minmax(0, 1fr)");
    // The detail always refreshes the preview now (the group skipped it before).
    expect(APP).not.toContain("if (!group) refreshPreview();");
    expect(APP).toContain('$("wd-split").classList.toggle("is-group", group)');
    expect(APP).toContain('show($("wd-settings-pane"), !group)');
  });

  it("previews in the queue page's own stage box (480x160), so fit scaling applies as-is", () => {
    const server = readFileSync(resolve(HERE, "../../src/server/widget-server.ts"), "utf8");
    // The served /alerts document declares a 480x160 stage, the exact box the
    // synthetic group detail carries; no taller preview size is needed.
    expect(server).toContain(".stage{position:relative;width:480px;height:160px}");
    expect(APP).toContain("const ALERTS_GROUP_SIZE = { width: 480, height: 160 };");
  });
});

/* ── S35: streamer-first docs modal ──────────────────────────── */

const PACKAGES = readdirSync(WIDGETS_ROOT, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => {
    const dir = resolve(WIDGETS_ROOT, entry.name);
    const manifest = JSON.parse(readFileSync(resolve(dir, "widget.json"), "utf8")) as {
      type: string;
    };
    return manifest.type;
  })
  .sort();

describe("S35 docs modal is streamer-first with per-type examples", () => {
  it("opens with a step-by-step OBS guide (Browser Source, size, checkbox, fixed URL)", () => {
    expect(APP).toContain("Cómo agregarlo en OBS");
    expect(APP).toContain("Fuentes → + → Navegador");
    expect(APP).toContain("Browser Source");
    expect(APP).toContain("Desactivar cuando no esté visible");
    expect(APP).toContain("<b>Ancho</b>");
    expect(APP).toContain("<b>Alto</b>");
    expect(APP).toContain("dirección fija");
    expect(APP).toContain("<ol class=\"docs-steps\">");
  });

  it("keeps the developer tokens / data-mk-text section after the OBS guide", () => {
    const guide = APP.indexOf("Cómo agregarlo en OBS");
    const files = APP.indexOf("<h3>Archivos a subir");
    const example = APP.indexOf("Ejemplo de index.html para este widget");
    const tokens = APP.indexOf("<h3>Tokens a colocar");
    const slotHelp = APP.indexOf("<h3>Textos editables");
    expect(guide).toBeGreaterThan(-1);
    expect(guide).toBeLessThan(files);
    expect(files).toBeLessThan(example);
    expect(example).toBeLessThan(tokens);
    expect(tokens).toBeLessThan(slotHelp);
    expect(slotHelp).toBeLessThan(APP.indexOf("<h3>Cómo funciona"));
  });

  it("escapes every docs token before inserting it (S38 groundwork)", () => {
    expect(APP).toContain("escapeHtml(`{{${t}}}`)");
    expect(APP).not.toMatch(/<code>\{\{\$\{t\}\}\}<\/code>/);
  });

  it("ships one example per built-in widget type", () => {
    const map = /const DOCS_EXAMPLES = \{([\s\S]*?)\n\};/.exec(APP)?.[1] ?? "";
    expect(map).not.toBe("");
    const missing = PACKAGES.filter((type) => !map.includes(`"${type}":`));
    expect(missing).toEqual([]);
  });

  it("styles the OBS step list inside the docs sheet", () => {
    const steps = decls(".sheet .docs-steps");
    expect(steps.get("padding-left")).toBeDefined();
    expect(pxNumber(steps.get("font-size"))).toBeGreaterThanOrEqual(12);
  });
});
