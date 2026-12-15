/**
 * Shell copy & feedback (audit T4 / S12-S23, S36): plain Spanish wording (no
 * jargon), unified sample-data vocabulary, contradiction removal, the double
 * period on the token line, user-facing errors with a way forward, shortcut
 * hints, the save label, the demo button, duplicate group keys and the two CSS
 * classes the docs body relies on.
 *
 * These are structural/copy pins over the exact artifacts Electron ships
 * (src/ui/index.html, src/ui/app.js, src/ui/styles.css); the behavioral half
 * (goal validation, settings error accumulation, shortcut scoping, chip state,
 * retry paths, search debounce) lives in tests/app/shell-render.test.ts, which
 * runs app.js in the vm harness.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const HTML = readFileSync(resolve(HERE, "../../src/ui/index.html"), "utf8");
const APP = readFileSync(resolve(HERE, "../../src/ui/app.js"), "utf8");
const CSS = readFileSync(resolve(HERE, "../../src/ui/styles.css"), "utf8");

/* ── tiny CSS reader ─────────────────────────────────────────── */

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function declsOf(selector: string): Map<string, string> {
  const merged = new Map<string, string>();
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of stripComments(CSS).matchAll(re)) {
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

/** The static attributes of one element line in index.html, by id. */
function htmlLineWithId(id: string): string {
  const line = HTML.split("\n").find((entry) => entry.includes(`id="${id}"`));
  if (line === undefined) throw new Error(`no element with id=${id} in index.html`);
  return line;
}

/* ── S12 jargon ──────────────────────────────────────────────── */

describe("S12 plain wording (no jargon)", () => {
  it("labels the connected capture as live events instead of a socket", () => {
    expect(APP).toContain('connected: "Recibiendo eventos en vivo"');
    expect(APP).not.toContain("Socket conectado");
    expect(APP).not.toContain("conexión del socket");
  });

  it("says when the counters were last updated instead of naming the poller", () => {
    expect(APP).toContain("`Actualizado ${relativeTime(channel.lastCounterAt)}`");
    expect(APP).not.toContain("Poller:");
  });

  it("hides the local port behind a tooltip instead of 'sirviendo :8710'", () => {
    expect(APP).not.toContain("sirviendo :");
    expect(APP).toContain("Servidor local activo");
    // The port stays available as details on hover.
    expect(APP).toMatch(/title\s*=\s*`[^`]*\$\{info\.port\}/);
  });

  it("hides the raw channel id from the channel list", () => {
    expect(APP).not.toContain("bits.push(`id ${channel.channelId}`)");
    expect(APP).toContain("channel.channelId");
  });

  it("calls a custom design 'Diseño propio' instead of 'Template propio (override)'", () => {
    expect(APP).toContain('"Diseño propio"');
    expect(APP).not.toContain("Template propio (override)");
  });

  it("never tells the user the widget is being 'recompilado'", () => {
    expect(APP).not.toMatch(/recompil/i);
  });

  it("shows the fixed widget id slug instead of the raw /w/ path chip", () => {
    expect(APP).toContain('$("wd-id").textContent = d.id;');
    expect(APP).not.toContain("`/w/${d.id}`");
  });

  it("names the pill group in Spanish", () => {
    expect(APP).toContain('"Píldoras"');
    expect(APP).not.toContain('"Pills"');
  });
});

/* ── S13 sample-data vocabulary ──────────────────────────────── */

describe("S13 sample-data wording", () => {
  it("labels the preview switch 'Datos de ejemplo'", () => {
    expect(HTML).toContain(">Datos de ejemplo</button>");
    expect(HTML).not.toMatch(/data-mode="demo"[^>]*>Ejemplo</);
  });

  it("opens the demo with 'Abrir con datos de ejemplo'", () => {
    expect(htmlLineWithId("wd-demo")).toContain("Abrir con datos de ejemplo");
    expect(HTML).not.toContain("Abrir en prueba");
  });

  it("renames the widget test button and the per-alert test buttons", () => {
    expect(htmlLineWithId("wd-test")).toContain("Lanzar alerta de prueba");
    expect(HTML).not.toContain("Probar widget");
    expect(APP).toContain('"Lanzar prueba: "');
    expect(APP).not.toContain('"Probar "');
  });

  it("keeps ?demo=1 as the URL parameter", () => {
    expect(APP).toContain("params.set(\"demo\", \"1\")");
    expect(APP).toContain("?demo=1");
  });
});

/* ── S14 contradictions ──────────────────────────────────────── */

describe("S14 wording contradictions removed", () => {
  it("describes the Canales topbar subtitle without the optional-account contradiction", () => {
    expect(APP).toContain('"Tu cuenta de Kick y la captura en vivo."');
    expect(APP).not.toContain("Conectá tu canal de Kick y, si querés, tu cuenta.");
  });

  it("never claims the public channel data works without login", () => {
    expect(HTML).not.toContain("Los datos públicos del canal ya funcionan sin login");
    expect(APP).not.toContain("Los datos públicos del canal ya funcionan sin login");
  });
});

/* ── S15 token double period ─────────────────────────────────── */

describe("S15 token expiry line", () => {
  it("does not append a second period after the formatted date", () => {
    expect(APP).not.toMatch(/Token vence el \$\{[^}]*\}\./);
    expect(APP).toContain("`Token vence el ${");
  });
});

/* ── S16 errors ──────────────────────────────────────────────── */

describe("S16 plain errors with a way forward", () => {
  it("never squeezes a raw error.message into the UI", () => {
    expect(APP).not.toContain("No se pudo cargar la lista: ${");
    expect(APP).not.toContain("error al cargar: ${");
    expect(APP).not.toContain("Último error:");
  });

  it("offers Reintentar on the list load and the capture load", () => {
    expect(APP).toContain('"Reintentar"');
    expect(APP).toMatch(/widget-list-error|widgetListError/);
    expect(APP).toContain('"capture-retry"');
  });

  it("selects the URL as the fallback when copying fails", () => {
    expect(APP).toContain("No se pudo copiar — seleccioná la URL");
    expect(APP).not.toMatch(/toast\("No se pudo copiar"\)/);
    expect(APP).toContain("selectNodeText(");
    expect(APP).toMatch(/failCopy\(\$\("wd-url"\)\)/);
  });
});

/* ── S17 shortcuts documented ────────────────────────────────── */

describe("S17 shortcut hints", () => {
  it("mentions Ctrl+S in the Guardar button title", () => {
    expect(htmlLineWithId("wd-save")).toMatch(/title="[^"]*Ctrl\+S[^"]*"/);
  });

  it("mentions Ctrl+Shift+C in the Copiar button title", () => {
    expect(htmlLineWithId("wd-copy")).toMatch(/title="[^"]*Ctrl\+Shift\+C[^"]*"/);
  });

  it("scopes Ctrl+Shift+C to the Designer screen and marks onboarding copied", () => {
    const branch = APP.slice(APP.indexOf('event.key.toLowerCase() === "c"'));
    expect(APP).toMatch(
      /key\.toLowerCase\(\) === "c"[\s\S]{0,400}state\.screen !== "designer"[\s\S]{0,600}markOnboardingCopied\(\)/,
    );
    expect(branch.length).toBeGreaterThan(0);
  });
});

/* ── S18 save label ──────────────────────────────────────────── */

describe("S18 save label says it updates OBS", () => {
  it("labels the save button with the OBS update", () => {
    expect(htmlLineWithId("wd-save")).toContain("Guardar · se actualiza en OBS");
    expect(HTML).not.toContain("Guardar y recompilar");
  });

  it("ships a live note element next to the save action", () => {
    expect(HTML).toContain('id="wd-save-hint"');
    expect(APP).toContain('"wd-save-hint"');
  });
});

/* ── S20 listo chip ──────────────────────────────────────────── */

describe("S20 the ready chip is tied to real state", () => {
  it("no longer hard-codes the word 'listo' in the markup", () => {
    const chip = htmlLineWithId("wd-ready");
    expect(chip).toContain('aria-hidden="true"');
    expect(chip).not.toContain("listo");
    expect(HTML).toContain('id="wd-ready"');
  });

  it("drives the chip from app.js state", () => {
    expect(APP).toContain("syncReadyChip");
  });
});

/* ── S21 demo button for the grouped alerts page ─────────────── */

describe("S21 alerts demo button", () => {
  it("replaces the manual ?demo=1 hint with a button", () => {
    expect(HTML).not.toContain("agregá <code>?demo=1</code>");
    expect(htmlLineWithId("wd-demo")).toContain("Abrir con datos de ejemplo");
  });

  it("opens the loopback URL (the grouped alerts page included) through the same open path", () => {
    // S34 moved the alarms demo button into the shared detail page; the group
    // detail's url is the /alerts endpoint, so one open path serves both.
    expect(APP).toContain("api.openUrl(`${d.url}?demo=1&v=${Date.now()}`)");
  });
});

/* ── S23 duplicate keys + dead CSS ───────────────────────────── */

describe("S23 dead CSS and duplicate group keys", () => {
  it("declares each TYPE_GROUP key exactly once", () => {
    const body = /const TYPE_GROUP = \{([\s\S]*?)\n\};/.exec(APP)?.[1] ?? "";
    const keys = [...body.matchAll(/"([^"]+)":/g)].map((match) => match[1] as string);
    expect(keys.length).toBeGreaterThan(10);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("styles the docs body .muted and .token classes", () => {
    const muted = declsOf(".muted");
    expect(muted.get("color")).toBeDefined();

    const token = declsOf(".token");
    expect(token.get("color")).toBeDefined();
    expect(token.get("font-family")).toBeDefined();
  });
});
