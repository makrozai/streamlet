/**
 * Canales & Designer polish (audit T5 / S24-S33): structural pins over the
 * exact artifacts Electron ships (src/ui/{styles.css,index.html,app.js}).
 *
 * The behavioral half (checklist collapse + re-expand, capture panel noise,
 * segmented preview sync, reset/live-test confirms, designer entry auto-select,
 * size chip removal) lives in tests/app/shell-render.test.ts, which runs app.js
 * in the vm harness. This file pins the CSS/layout/markup that makes those
 * behaviors visible, plus the S31 investigation evidence.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const readLocal = (rel: string): string => readFileSync(resolve(HERE, rel), "utf8");

const CSS = readLocal("../../src/ui/styles.css");
const HTML = readLocal("../../src/ui/index.html");
const APP = readLocal("../../src/ui/app.js");

/* ── tiny CSS reader ─────────────────────────────────────────── */

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

const CLEAN = stripComments(CSS);

function declsOf(selector: string): Map<string, string> {
  const merged = new Map<string, string>();
  for (const match of CLEAN.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = (match[1] ?? "")
      .split(",")
      .map((part) => part.replace(/\s+/g, " ").trim());
    if (!selectors.includes(selector)) continue;
    for (const chunk of (match[2] ?? "").split(";")) {
      const idx = chunk.indexOf(":");
      if (idx === -1) continue;
      const prop = chunk.slice(0, idx).replace(/\s+/g, " ").trim().toLowerCase();
      const value = chunk.slice(idx + 1).replace(/\s+/g, " ").trim();
      if (prop !== "") merged.set(prop, value);
    }
  }
  return merged;
}

interface MediaBlock {
  maxWidth: number;
  body: string;
}

function mediaBlocks(css: string): MediaBlock[] {
  const out: MediaBlock[] = [];
  const re = /@media\s*\(\s*max-width\s*:\s*(\d+)px\s*\)\s*\{/g;
  let match: RegExpExecArray | null = re.exec(css);
  while (match !== null) {
    let depth = 1;
    let i = re.lastIndex;
    while (i < css.length && depth > 0) {
      if (css[i] === "{") depth += 1;
      else if (css[i] === "}") depth -= 1;
      i += 1;
    }
    out.push({ maxWidth: Number(match[1]), body: css.slice(re.lastIndex, i - 1) });
    match = re.exec(css);
  }
  return out;
}

/* ── S24 finished checklist collapses ─────────────────────────── */

describe("S24 the finished checklist collapses to one line", () => {
  it("hides the progress bar and the steps only while the card is complete", () => {
    const steps = declsOf(".onboarding.is-complete .onboarding-steps");
    expect(steps.get("display")).toBe("none");
    const bar = declsOf(".onboarding.is-complete .onboarding-bar");
    expect(bar.get("display")).toBe("none");
    const kicker = declsOf(".onboarding.is-complete .onboarding-kicker");
    expect(kicker.get("display")).toBe("none");
    // The base checklist still renders its steps (the rule is scoped).
    expect(declsOf(".onboarding-steps").get("display")).not.toBe("none");
  });

  it("switches the card class from app.js state and names the success message", () => {
    expect(APP).toContain('setClass(section, `onboarding${complete ? " is-complete" : ""}`)');
    expect(APP).toContain('"Todo listo para OBS ✓"');
  });
});

/* ── S25 capture panel noise ──────────────────────────────────── */

describe("S25 the capture panel only shows meaningful data", () => {
  it("hides rows without data in code instead of printing the '—' placeholder", () => {
    expect(APP).not.toContain('valueEl.textContent = "—"');
    expect(APP).toContain("setHidden(row.item, !at)");
  });

  it("ships an empty-counters note for the all-hidden case", () => {
    const note = HTML.split("\n").find((line) => line.includes('id="capture-groups-empty"'));
    expect(note).toContain("Todavía no llegaron contadores en vivo.");
    expect(APP).toContain('$("capture-groups-empty")');
  });

  it("styles the chat snippet and the stale marker", () => {
    const snippet = declsOf(".capture-events .snippet");
    expect(snippet.get("text-overflow")).toBe("ellipsis");
    expect(Number.parseFloat(snippet.get("font-size") ?? "0")).toBeGreaterThanOrEqual(11);
    expect(declsOf(".capture-events li.is-stale .time").get("color")).toBeDefined();
  });

  it("marks an event stale after an hour with a readable suffix", () => {
    expect(APP).toContain("STALE_EVENT_MS");
    expect(APP).toContain("sin actividad reciente");
  });
});

/* ── S26 Canales / Ajustes width ──────────────────────────────── */

describe("S26 Canales uses the wide window instead of a 760px column", () => {
  it("lays the account/list column and the capture column side by side", () => {
    // The base rule (the media query later re-declares it) is the wide layout.
    const gridBody = /\.channels-grid\s*\{([^}]*)\}/.exec(CLEAN)?.[1] ?? "";
    expect(gridBody).toContain("display: grid;");
    expect(gridBody).toContain("grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);");
    // The panels fill their column instead of staying capped at 760px.
    expect(declsOf(".channels-grid .panel").get("max-width")).toBe("none");
    expect(declsOf(".channels-grid .list").get("max-width")).toBe("none");
  });

  it("wraps the Canales sections in the two-column grid", () => {
    expect(HTML).toContain('<div class="channels-grid">');
    expect(HTML.match(/<div class="channels-col">/g) ?? []).toHaveLength(2);
    const gridAt = HTML.indexOf('<div class="channels-grid">');
    for (const id of ["channel-list", "capture-card", "account-card"]) {
      expect(HTML.indexOf(`id="${id}"`), id).toBeGreaterThan(gridAt);
    }
  });

  it("collapses to one column at the reachable 1180px breakpoint", () => {
    const narrow = mediaBlocks(CLEAN).filter((block) => block.maxWidth === 1180);
    expect(narrow.length).toBeGreaterThan(0);
    const collapses = narrow.filter((block) =>
      /\.channels-grid\s*\{[^}]*grid-template-columns\s*:\s*1fr/.test(block.body),
    );
    expect(collapses).toHaveLength(1);
  });

  it("centers the single Ajustes editing column", () => {
    const page = declsOf(".settings-page");
    expect(Number.parseFloat(page.get("max-width") ?? "0")).toBeGreaterThan(0);
    expect(page.get("margin")).toBe("0 auto");
    expect(HTML).toContain('<div class="settings-page">');
  });
});

/* ── S27 segmented preview controls ───────────────────────────── */

describe("S27 preview toolbar shows the options instead of a cycling button", () => {
  it("offers the three background options as swatches with aria-pressed", () => {
    for (const bg of ["dark", "checker", "light"]) {
      expect(HTML).toContain(`data-bg="${bg}"`);
    }
    expect(HTML).not.toContain("Fondo: Oscuro");
    expect(HTML.match(/class="swatch swatch-/g) ?? []).toHaveLength(3);
    const group = HTML.split("\n").find((line) => line.includes('id="wd-preview-bg"'));
    expect(group).toContain('role="group"');
    expect(HTML).toContain('data-bg="dark" class="is-active" aria-pressed="true"');
  });

  it("offers Ajustar | 100% as two labelled options", () => {
    const line = HTML.split("\n").find((entry) => entry.includes('id="wd-preview-fit"'));
    expect(line).toContain('role="group"');
    expect(HTML).toContain('data-fit="fit" class="is-active" aria-pressed="true">Ajustar</button>');
    expect(HTML).toContain('data-fit="native" aria-pressed="false">100%</button>');
  });

  it("syncs is-active and aria-pressed for both segmented groups", () => {
    expect(APP).not.toContain("Fondo: ${");
    expect(APP).toContain('document.querySelectorAll("#wd-preview-bg button")');
    expect(APP).toContain('document.querySelectorAll("#wd-preview-fit button")');
    expect(APP).toMatch(
      /document\.querySelectorAll\("#wd-preview-bg button"\)[\s\S]{0,400}aria-pressed/,
    );
    expect(APP).toMatch(
      /document\.querySelectorAll\("#wd-preview-fit button"\)[\s\S]{0,400}aria-pressed/,
    );
  });
});

/* ── S28 rail labels ──────────────────────────────────────────── */

describe("S28 the rail shows its labels under the icons", () => {
  it("does not hide the rail labels", () => {
    expect(declsOf(".rail-label").get("display")).not.toBe("none");
    expect(Number.parseFloat(declsOf(".rail-label").get("font-size") ?? "0")).toBeGreaterThanOrEqual(
      11,
    );
  });

  it("stacks the icon over the label inside the 74px rail", () => {
    const item = declsOf(".rail-item");
    expect(item.get("flex-direction")).toBe("column");
    const width = Number.parseFloat(item.get("width") ?? "0");
    expect(width).toBeGreaterThan(0);
    expect(width).toBeLessThanOrEqual(74);
  });

  it("keeps the three labels in the markup with their tooltips", () => {
    expect(HTML.match(/class="rail-label"/g) ?? []).toHaveLength(3);
    for (const label of ["Canales", "Diseñador", "Ajustes"]) {
      expect(HTML).toContain(`title="${label}" aria-label="${label}"`);
      expect(HTML).toContain(`<span class="rail-label">${label}</span>`);
    }
  });
});

/* ── S29 / S30 confirms ───────────────────────────────────────── */

describe("S29 resetting a custom design asks first", () => {
  it("confirms with a dialog that names the custom design", () => {
    expect(APP).toMatch(
      /title: "Volver al diseño incluido"[\s\S]{0,300}diseño propio[\s\S]{0,200}danger: true/,
    );
  });
});

describe("S30 live channels warn before a test alert reaches OBS", () => {
  it("asks only when the channel is live and uses the non-danger dialog", () => {
    expect(APP).toContain('"Se verá en tu overlay de OBS — ¿lanzar la prueba?"');
    expect(APP).toMatch(
      /if \(!channelIsLive\(\)\) return true;[\s\S]{0,300}danger: false/,
    );
    expect(APP).toContain("confirmTestAlert");
  });
});

/* ── S31 stray vertical purple bar ────────────────────────────── */

describe("S31 the bar beside the goal pill is the widget's own progress capsule", () => {
  it("is a designed element of the goal-followers widget, not chrome overflow", () => {
    const widget = readLocal("../../widgets/goal-followers/index.html");
    const style = readLocal("../../widgets/goal-followers/style.css");
    const manifest = JSON.parse(readLocal("../../widgets/goal-followers/widget.json")) as {
      size: { width: number; height: number };
    };
    // The capsule sits right of the 189px pill (gap 6, capsule 8px) inside a
    // 232x74 frame: 12 + 189 + 6 = 207, i.e. x≈903 in the 1920px screenshot.
    expect(widget).toContain('class="mk-progress mk-progress-v"');
    expect(style).toContain("width: 8px;");
    expect(manifest.size).toEqual({ width: 232, height: 74 });
  });

  it("is not caused by the shell clipping or mis-measuring the preview", () => {
    // The stage and the wrapper both clip, so any overflow would be cut off
    // rather than drawn; the iframe is sized from the manifest, never guessed.
    expect(declsOf(".frame-wrap").get("overflow")).toBe("hidden");
    expect(declsOf(".stage").get("overflow")).toBe("hidden");
    expect(APP).toContain("frame.style.width = `${d.size.width}px`;");
    expect(APP).toContain("frame.style.height = `${d.size.height}px`;");
    expect(APP).toContain("const scale = Math.max(0.15, Math.min(1, availW / d.size.width");
  });
});

/* ── S32 / S33 designer list + entry ──────────────────────────── */

describe("S33 sizes live in the detail view, not the list tiles", () => {
  it("keeps the size chip out of the tile markup", () => {
    expect(APP).not.toContain('<span class="tchip">${size}</span>');
    expect(APP).toContain('$("wd-size").textContent = formatSize(d.size)');
  });
});

describe("S32 the designer opens on a widget instead of a blank pane", () => {
  it("auto-selects the last-used (or first) widget when the list is ready", () => {
    expect(APP).toContain("function autoSelectWidget()");
    expect(APP).toContain("state.lastSelected");
    expect(APP).toMatch(/state\.lastSelected = id/);
  });
});
