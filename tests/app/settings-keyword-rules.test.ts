/**
 * Settings → keyword rules editor (S6): row editor (Palabra + Etiqueta) with a
 * collapsible "avanzado" JSON view, pure rows <-> persisted-JSON conversion and
 * save validation, driven against the real src/ui/app.js in a node:vm sandbox
 * with a minimal structural DOM seeded from src/ui/index.html.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_PATH = resolve(HERE, "../../src/ui/app.js");
const HTML_PATH = resolve(HERE, "../../src/ui/index.html");

/* ── minimal structural DOM ───────────────────────────────────── */

type Listener = (event: Record<string, unknown>) => void;

interface ParsedPart {
  tag: string | null;
  id: string | null;
  classes: string[];
  attrs: Array<{ name: string; value?: string }>;
}

function parsePart(part: string): ParsedPart {
  const tag = /^([a-zA-Z][\w-]*)/.exec(part)?.[1]?.toLowerCase() ?? null;
  const id = /#([\w-]+)/.exec(part)?.[1] ?? null;
  const classes = [...part.matchAll(/\.([\w-]+)/g)].map((m) => m[1] as string);
  const attrs = [...part.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].map((m) => ({
    name: m[1] as string,
    ...(m[2] !== undefined ? { value: m[2] } : {}),
  }));
  return { tag, id, classes, attrs };
}

class FakeDocument {
  readonly body: FakeElement;
  activeElement: FakeElement;
  readonly listeners = new Map<string, Listener[]>();
  readonly #byId = new Map<string, FakeElement>();

  constructor() {
    this.body = new FakeElement("body", this);
    this.activeElement = this.body;
  }

  createElement(tag: string) {
    return new FakeElement(tag, this);
  }

  register(node: FakeElement): void {
    if (node.id !== "") this.#byId.set(node.id, node);
  }

  getElementById(id: string): FakeElement | null {
    return this.#byId.get(id) ?? null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    const walk = (node: FakeElement): void => {
      for (const child of node.children) {
        if (matchesSelector(child, selector)) out.push(child);
        walk(child);
      }
    };
    walk(this.body);
    return out;
  }

  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
}

class FakeElement {
  readonly tagName: string;
  readonly doc: FakeDocument;
  id = "";
  hidden = false;
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  listeners = new Map<string, Listener[]>();
  attrs = new Map<string, string>();
  #text = "";
  #classes = new Set<string>();
  innerHTMLText = "";

  /* form-ish state the shell reads and writes */
  value = "";
  type = "";
  placeholder = "";
  disabled = false;
  src = "";
  title = "";
  clientWidth = 900;
  clientHeight = 700;

  constructor(tagName: string, doc: FakeDocument) {
    this.tagName = tagName.toLowerCase();
    this.doc = doc;
  }

  get className(): string {
    return [...this.#classes].join(" ");
  }

  set className(value: string) {
    this.#classes = new Set(String(value).split(/\s+/).filter(Boolean));
  }

  readonly classList = {
    add: (name: string): void => {
      this.#classes.add(name);
    },
    remove: (name: string): void => {
      this.#classes.delete(name);
    },
    contains: (name: string): boolean => this.#classes.has(name),
    toggle: (name: string, force?: boolean): boolean => {
      const on = force === undefined ? !this.#classes.has(name) : force;
      if (on) this.#classes.add(name);
      else this.#classes.delete(name);
      return on;
    },
  };

  get textContent(): string {
    return this.#text;
  }

  set textContent(value: string) {
    this.#text = String(value);
  }

  get innerHTML(): string {
    return this.innerHTMLText;
  }

  set innerHTML(value: string) {
    this.innerHTMLText = String(value);
    if (this.innerHTMLText === "") {
      for (const child of this.children) child.parentElement = null;
      this.children = [];
    }
  }

  get isConnected(): boolean {
    let node: FakeElement | null = this;
    while (node !== null) {
      if (node === this.doc.body) return true;
      node = node.parentElement;
    }
    return false;
  }

  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attrs.set(name, String(value));
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }

  append(...nodes: FakeElement[]): this {
    for (const node of nodes) this.appendChild(node);
    return this;
  }

  appendChild(node: FakeElement): FakeElement {
    if (node.parentElement) {
      node.parentElement.children = node.parentElement.children.filter((c) => c !== node);
    }
    node.parentElement = this;
    this.children.push(node);
    return node;
  }

  replaceChildren(...nodes: FakeElement[]): void {
    for (const child of this.children) child.parentElement = null;
    this.children = [];
    for (const node of nodes) this.appendChild(node);
  }

  remove(): void {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
    this.parentElement = null;
  }

  closest(selector: string): FakeElement | null {
    let current: FakeElement | null = this;
    while (current !== null) {
      if (matchesSelector(current, selector)) return current;
      current = current.parentElement;
    }
    return null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    const walk = (node: FakeElement): void => {
      for (const child of node.children) {
        if (matchesSelector(child, selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  dispatch(type: string, event: Record<string, unknown> = {}): void {
    const payload = { target: this, preventDefault: () => {}, ...event };
    for (const fn of this.listeners.get(type) ?? []) fn(payload);
  }

  focus(): void {
    this.doc.activeElement = this;
  }
}

function matchesPart(node: FakeElement, part: string): boolean {
  const { tag, id, classes, attrs } = parsePart(part);
  if (tag !== null && node.tagName !== tag) return false;
  if (id !== null && node.id !== id) return false;
  for (const name of classes) if (!node.classList.contains(name)) return false;
  for (const attr of attrs) {
    if (attr.name === "hidden") {
      if (!node.hidden && node.getAttribute("hidden") === null) return false;
      continue;
    }
    const value = node.getAttribute(attr.name);
    if (value === null) return false;
    if (attr.value !== undefined && value !== attr.value) return false;
  }
  return true;
}

function matchesSelector(node: FakeElement, selector: string): boolean {
  const parts = selector.trim().split(/\s+/);
  const last = parts[parts.length - 1] as string;
  if (!matchesPart(node, last)) return false;
  let current = node.parentElement;
  for (let i = parts.length - 2; i >= 0; i -= 1) {
    const part = parts[i] as string;
    while (current !== null && !matchesPart(current, part)) current = current.parentElement;
    if (current === null) return false;
    current = current.parentElement;
  }
  return true;
}

function seedShellDom(doc: FakeDocument, html: string): void {
  const tagRe = /<([a-zA-Z][\w-]*)([^>]*)>/g;
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(html)) !== null) {
    const tag = (match[1] as string).toLowerCase();
    const rawAttrs = match[2] ?? "";
    const attrs = new Map<string, string | null>();
    const attrRe = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*"([^"]*)")?/g;
    let attr: RegExpExecArray | null;
    while ((attr = attrRe.exec(rawAttrs)) !== null) {
      attrs.set((attr[1] as string).toLowerCase(), attr[2] ?? null);
    }
    const id = attrs.get("id") ?? null;
    const className = attrs.get("class") ?? null;
    if (id === null && className === null) continue;
    const node = doc.createElement(tag);
    if (id !== null) {
      node.id = id;
      doc.register(node);
    }
    if (className !== null) node.className = className;
    for (const [name, value] of attrs) {
      if (name === "id" || name === "class") continue;
      if (name.startsWith("data-")) {
        const key = name
          .slice("data-".length)
          .replace(/-([a-z])/g, (_whole, letter: string) => letter.toUpperCase());
        node.dataset[key] = value ?? "";
      }
      if (name === "hidden") node.hidden = true;
      if (name === "value" && value !== null) node.value = value;
      node.setAttribute(name, value ?? "");
    }
    doc.body.append(node);
  }
}

/* ── shell harness ────────────────────────────────────────────── */

interface SaveIssue {
  field: string;
  message: string;
}

interface Harness {
  doc: FakeDocument;
  saveCalls: Array<{ keywordRules?: unknown }>;
  setSaveIssues(issues: SaveIssue[]): void;
  run<T = unknown>(code: string): T;
  flush(): Promise<void>;
  rows(): FakeElement[];
  rowInputs(index: number): { pattern: FakeElement; label: FakeElement };
  json(): FakeElement;
  error(): FakeElement;
  jsonError(): FakeElement;
  ok(): FakeElement;
}

const flush = async (rounds = 8): Promise<void> => {
  for (let i = 0; i < rounds; i += 1) await new Promise((done) => setImmediate(done));
};

function bootShell(settings: { keywordRules: string } = { keywordRules: "" }): Harness {
  const doc = new FakeDocument();
  seedShellDom(doc, readFileSync(HTML_PATH, "utf8"));

  const info = {
    port: 8710,
    channels: [],
    account: { connected: false, enabled: true },
    onboarding: { dismissed: false, copied: false },
    settings,
  };

  const saveCalls: Array<{ keywordRules?: unknown }> = [];
  let issues: SaveIssue[] = [];

  const api = {
    getState: async () => info,
    capture: async () => ({ channels: [], recent: [], errors: [] }),
    refreshAccount: async () => ({ account: info.account }),
    widgetList: async () => [],
    setOnboarding: async () => ({ ok: true }),
    saveSettings: async (payload: { keywordRules?: unknown }) => {
      saveCalls.push(payload);
      return { issues };
    },
    onStateChanged: (): void => {},
  };

  const win: Record<string, unknown> = {
    shellApi: api,
    addEventListener: (): void => {},
    matchMedia: () => ({ matches: false }),
    isSecureContext: false,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: () => 0,
  };
  win.window = win;

  const context = createContext({
    window: win,
    document: doc,
    navigator: {},
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    requestAnimationFrame: () => 0,
    console,
  });

  runInContext(readFileSync(APP_PATH, "utf8"), context, { filename: "app.js" });

  const byId = (id: string): FakeElement => {
    const node = doc.getElementById(id);
    if (!node) throw new Error(`#${id} missing from index.html`);
    return node;
  };

  return {
    doc,
    saveCalls,
    setSaveIssues: (next: SaveIssue[]): void => {
      issues = next;
    },
    run: <T = unknown>(code: string): T => runInContext(code, context) as T,
    flush,
    rows: () => byId("keyword-rows").querySelectorAll(".rule-row"),
    rowInputs: (index: number) => {
      const row = byId("keyword-rows").querySelectorAll(".rule-row")[index];
      if (!row) throw new Error(`rule row ${index} not rendered`);
      const inputs = row.querySelectorAll("input");
      return { pattern: inputs[0] as FakeElement, label: inputs[1] as FakeElement };
    },
    json: () => byId("keyword-rules"),
    error: () => byId("keyword-rules-error"),
    jsonError: () => byId("keyword-rules-json-error"),
    ok: () => byId("settings-ok"),
  };
}

async function bootedShell(
  settings: { keywordRules: string } = { keywordRules: "" },
): Promise<Harness> {
  const shell = bootShell(settings);
  await shell.flush();
  return shell;
}

/** Adds a row through the real "Agregar regla" button and fills both fields. */
function addRule(shell: Harness, pattern: string, label: string): void {
  const add = shell.doc.getElementById("keyword-add") as FakeElement;
  add.dispatch("click");
  const inputs = shell.rowInputs(shell.rows().length - 1);
  inputs.pattern.value = pattern;
  inputs.pattern.dispatch("input");
  inputs.label.value = label;
  inputs.label.dispatch("input");
}

async function save(shell: Harness): Promise<void> {
  (shell.doc.getElementById("save-settings-btn") as FakeElement).dispatch("click");
  await shell.flush();
}

function applyJson(shell: Harness, text: string): void {
  shell.json().value = text;
  (shell.doc.getElementById("keyword-apply-json") as FakeElement).dispatch("click");
}

/* ── pure conversion + validation ─────────────────────────────── */

describe("keyword rules — pure rows <-> persisted JSON logic", () => {
  it("serializes rows into the [{ pattern, label }] JSON string the backend stores", async () => {
    const shell = await bootedShell();
    const out = shell.run<string>(
      'keywordRowsToValue([{ pattern: "!comprar", label: "Compra" }, { pattern: "hola", label: "" }])',
    );
    expect(out).toBe('[{"pattern":"!comprar","label":"Compra"},{"pattern":"hola","label":""}]');
  });

  it("serializes zero rows as the empty string (absence of rules, not an error)", async () => {
    const shell = await bootedShell();
    expect(shell.run<string>("keywordRowsToValue([])")).toBe("");
  });

  it("parses the persisted value into rows in order", async () => {
    const shell = await bootedShell();
    const parsed = shell.run<{ rows: Array<{ pattern: string; label: string }>; error: string }>(
      'keywordRowsFromValue(\'[{"pattern":"!comprar","label":"Compra"},{"pattern":"subs","label":"Subs"}]\')',
    );
    expect(parsed.error).toBe("");
    expect(parsed.rows.map((r) => ({ ...r }))).toEqual([
      { pattern: "!comprar", label: "Compra" },
      { pattern: "subs", label: "Subs" },
    ]);
  });

  it("treats an empty value as zero rows without an error", async () => {
    const shell = await bootedShell();
    const parsed = shell.run<{ rows: unknown[]; error: string }>("keywordRowsFromValue('')");
    expect(parsed.error).toBe("");
    expect(parsed.rows).toHaveLength(0);
  });

  it("reports malformed JSON and schema violations instead of throwing", async () => {
    const shell = await bootedShell();
    const badJson = shell.run<{ rows: unknown[]; error: string }>('keywordRowsFromValue("[{")');
    expect(badJson.rows).toHaveLength(0);
    expect(badJson.error).toBe("El JSON de reglas no es válido.");

    const notArray = shell.run<{ rows: unknown[]; error: string }>(
      'keywordRowsFromValue(\'{"pattern":"a"}\')',
    );
    expect(notArray.rows).toHaveLength(0);
    expect(notArray.error).toBe('Las reglas deben ser una lista de { "pattern": "…", "label": "…" }.');

    const badEntry = shell.run<{ rows: unknown[]; error: string }>(
      'keywordRowsFromValue(\'[{"pattern":1,"label":"x"}]\')',
    );
    expect(badEntry.rows).toHaveLength(0);
    expect(badEntry.error).toBe('Cada regla debe tener "pattern" y "label" de texto.');
  });

  it("validates rows: an empty or whitespace-only keyword is rejected naming the row", async () => {
    const shell = await bootedShell();
    expect(
      shell.run<string>('keywordRowsError([{ pattern: "!comprar", label: "Compra" }])'),
    ).toBe("");
    // Label is optional per the KeywordMatcher schema (any string, even empty).
    expect(shell.run<string>('keywordRowsError([{ pattern: "subs", label: "" }])')).toBe("");
    expect(
      shell.run<string>(
        'keywordRowsError([{ pattern: "ok", label: "A" }, { pattern: "", label: "B" }])',
      ),
    ).toBe("La regla 2 necesita una palabra clave.");
    expect(shell.run<string>('keywordRowsError([{ pattern: "   ", label: "A" }])')).toBe(
      "La regla 1 necesita una palabra clave.",
    );
  });
});

/* ── editor behavior ──────────────────────────────────────────── */

describe("settings — keyword rules row editor", () => {
  it("loads the saved rules into rows and keeps the JSON view in sync on open", async () => {
    const saved = '[{"pattern":"!comprar","label":"Compra"}]';
    const shell = await bootedShell({ keywordRules: saved });

    expect(shell.rows()).toHaveLength(1);
    const inputs = shell.rowInputs(0);
    expect(inputs.pattern.value).toBe("!comprar");
    expect(inputs.label.value).toBe("Compra");
    expect(shell.json().value).toBe(saved);
    expect(shell.error().textContent).toBe("");
  });

  it("shows the empty-rows hint when there are no rules and hides it once a row exists", async () => {
    const shell = await bootedShell();
    const empty = shell.doc.getElementById("keyword-rows-empty") as FakeElement;
    expect(shell.rows()).toHaveLength(0);
    expect(empty.hidden).toBe(false);

    (shell.doc.getElementById("keyword-add") as FakeElement).dispatch("click");
    expect(shell.rows()).toHaveLength(1);
    expect(empty.hidden).toBe(true);
  });

  it("focuses the new row's Palabra input after Agregar regla", async () => {
    const shell = await bootedShell();
    const add = shell.doc.getElementById("keyword-add") as FakeElement;

    add.dispatch("click");
    expect(shell.rows()).toHaveLength(1);
    expect(shell.doc.activeElement).toBe(shell.rowInputs(0).pattern);

    // With rows already present the new last row's Palabra input gets focus.
    add.dispatch("click");
    expect(shell.rows()).toHaveLength(2);
    expect(shell.doc.activeElement).toBe(shell.rowInputs(1).pattern);
  });

  it("adds and removes rows, updating the advanced JSON view immediately", async () => {
    const shell = await bootedShell();

    addRule(shell, "!comprar", "Compra");
    expect(shell.json().value).toBe('[{"pattern":"!comprar","label":"Compra"}]');

    addRule(shell, "subs", "Suscripción");
    expect(shell.rows()).toHaveLength(2);
    expect(shell.json().value).toBe(
      '[{"pattern":"!comprar","label":"Compra"},{"pattern":"subs","label":"Suscripción"}]',
    );

    // Typing in an existing row also updates the JSON immediately.
    const first = shell.rowInputs(0);
    first.label.value = "Tienda";
    first.label.dispatch("input");
    expect(shell.json().value).toBe(
      '[{"pattern":"!comprar","label":"Tienda"},{"pattern":"subs","label":"Suscripción"}]',
    );

    // Remove the first row through its own button.
    const removeFirst = shell.rows()[0]?.querySelectorAll("button")[0] as FakeElement;
    removeFirst.dispatch("click");
    expect(shell.rows()).toHaveLength(1);
    expect(shell.rowInputs(0).pattern.value).toBe("subs");
    expect(shell.json().value).toBe('[{"pattern":"subs","label":"Suscripción"}]');

    // Removing the last row goes back to the empty-rule state.
    const removeLast = shell.rows()[0]?.querySelectorAll("button")[0] as FakeElement;
    removeLast.dispatch("click");
    expect(shell.rows()).toHaveLength(0);
    expect(shell.json().value).toBe("");
  });

  it("saves the rows as the exact JSON string the backend expects", async () => {
    const shell = await bootedShell();
    addRule(shell, "!comprar", "Compra");

    await save(shell);

    expect(shell.saveCalls).toHaveLength(1);
    expect(shell.saveCalls[0]?.keywordRules).toBe('[{"pattern":"!comprar","label":"Compra"}]');
    expect(shell.ok().hidden).toBe(false);
    expect(shell.error().textContent).toBe("");
  });

  it("rejects an empty keyword row with visible feedback and never calls save", async () => {
    const shell = await bootedShell();
    addRule(shell, "!comprar", "Compra");
    addRule(shell, "", "Alerta");

    await save(shell);

    expect(shell.saveCalls).toHaveLength(0);
    expect(shell.error().textContent).toBe("La regla 2 necesita una palabra clave.");
    expect(shell.ok().hidden).toBe(true);
  });

  it("applies edited JSON into the rows when the user clicks Aplicar JSON", async () => {
    const shell = await bootedShell();
    addRule(shell, "viejo", "Vieja");

    applyJson(shell, '[{"pattern":"nuevo","label":"Nueva"},{"pattern":"otro","label":"Otra"}]');

    expect(shell.rows()).toHaveLength(2);
    expect(shell.rowInputs(0).pattern.value).toBe("nuevo");
    expect(shell.rowInputs(1).label.value).toBe("Otra");
    expect(shell.jsonError().textContent).toBe("");

    // An applied JSON edit is what gets saved.
    await save(shell);
    expect(shell.saveCalls[0]?.keywordRules).toBe(
      '[{"pattern":"nuevo","label":"Nueva"},{"pattern":"otro","label":"Otra"}]',
    );
  });

  it("rejects invalid JSON with visible feedback and leaves the rows untouched", async () => {
    const shell = await bootedShell();
    addRule(shell, "!comprar", "Compra");

    applyJson(shell, "[{");

    expect(shell.jsonError().textContent).toBe("El JSON de reglas no es válido.");
    expect(shell.rows()).toHaveLength(1);
    expect(shell.rowInputs(0).pattern.value).toBe("!comprar");

    // Saving with the still-broken JSON is blocked, never silently saved.
    await save(shell);
    expect(shell.saveCalls).toHaveLength(0);
  });

  it("applies a pending, valid JSON edit on save, and blocks a pending invalid one", async () => {
    const shell = await bootedShell();
    addRule(shell, "viejo", "Vieja");

    // Edited JSON, no apply click: save uses the JSON the user sees.
    shell.json().value = '[{"pattern":"pendiente","label":"Pendiente"}]';
    await save(shell);
    expect(shell.saveCalls).toHaveLength(1);
    expect(shell.saveCalls[0]?.keywordRules).toBe(
      '[{"pattern":"pendiente","label":"Pendiente"}]',
    );
    expect(shell.rows()).toHaveLength(1);
    expect(shell.rowInputs(0).pattern.value).toBe("pendiente");

    shell.ok().hidden = true;
    shell.json().value = "[{";
    await save(shell);
    expect(shell.saveCalls).toHaveLength(1);
    expect(shell.jsonError().textContent).toBe("El JSON de reglas no es válido.");
    expect(shell.ok().hidden).toBe(true);
  });

  it("preserves the untouched save path: no rules saves an empty value and server issues are shown", async () => {
    const shell = await bootedShell();
    await save(shell);
    expect(shell.saveCalls).toHaveLength(1);
    expect(shell.saveCalls[0]?.keywordRules).toBe("");
    expect(shell.ok().hidden).toBe(false);

    shell.ok().hidden = true;
    shell.setSaveIssues([{ field: "keywordRules", message: "boom" }]);
    addRule(shell, "!comprar", "Compra");
    await save(shell);
    expect(shell.saveCalls).toHaveLength(2);
    expect(shell.error().textContent).toBe("boom");
    expect(shell.ok().hidden).toBe(true);
  });
});
