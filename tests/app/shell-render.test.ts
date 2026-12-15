/**
 * Shell renderer (src/ui/app.js) behavior for S8: onboarding checklist and
 * capture panel patch in place (no innerHTML rebuilds that drop focus), and
 * the periodic polls pause while their screen is hidden.
 *
 * The shell has no browser harness, so this test loads the real app.js in a
 * node:vm sandbox against a minimal structural DOM built from src/ui/index.html,
 * with a hand-cranked timer scheduler and a scripted shellApi.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createContext, runInContext } from "node:vm";
import { afterEach, describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_PATH = resolve(HERE, "../../src/ui/app.js");
const HTML_PATH = resolve(HERE, "../../src/ui/index.html");

const FIXED_NOW = 1_700_000_000_000;
const iso = (offsetMs: number): string => new Date(FIXED_NOW - offsetMs).toISOString();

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

  createElement(tag: string): FakeElement {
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

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  addEventListener(type: string, fn: Listener): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }

  dispatch(type: string, event: Record<string, unknown>): void {
    for (const fn of this.listeners.get(type) ?? []) fn(event);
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

  /* instrumentation */
  textWrites = 0;
  innerHTMLWrites = 0;
  classWrites = 0;
  focusCalls = 0;
  innerHTMLText = "";
  #text = "";
  #classes = new Set<string>();

  /* form-ish state the shell reads and writes */
  value = "";
  type = "";
  disabled = false;
  checked = false;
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
    this.classWrites += 1;
  }

  readonly classList = {
    add: (name: string): void => {
      if (this.#classes.has(name)) return;
      this.#classes.add(name);
      this.classWrites += 1;
    },
    remove: (name: string): void => {
      if (!this.#classes.has(name)) return;
      this.#classes.delete(name);
      this.classWrites += 1;
    },
    contains: (name: string): boolean => this.#classes.has(name),
    toggle: (name: string, force?: boolean): boolean => {
      const on = force === undefined ? !this.#classes.has(name) : force;
      if (on === this.#classes.has(name)) return on;
      if (on) this.#classes.add(name);
      else this.#classes.delete(name);
      this.classWrites += 1;
      return on;
    },
  };

  get textContent(): string {
    return this.#text;
  }

  set textContent(value: string) {
    this.textWrites += 1;
    this.#text = String(value);
  }

  get innerHTML(): string {
    return this.innerHTMLText;
  }

  set innerHTML(value: string) {
    this.innerHTMLWrites += 1;
    this.innerHTMLText = String(value);
    if (this.innerHTMLText === "") {
      for (const child of this.children) child.parentElement = null;
      this.children = [];
    }
  }

  get childElementCount(): number {
    return this.children.length;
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

  contains(node: FakeElement | null): boolean {
    let current = node;
    while (current !== null) {
      if (current === this) return true;
      current = current.parentElement;
    }
    return false;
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
    this.focusCalls += 1;
    this.doc.activeElement = this;
  }

  select(): void {}
  scrollIntoView(): void {}
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number } {
    return { left: 0, top: 0, right: this.clientWidth, bottom: this.clientHeight };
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

/** Builds the shell's static DOM (ids, classes, data-*, hidden) from index.html. */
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

/* ── hand-cranked timers ──────────────────────────────────────── */

class Scheduler {
  now = 0;
  #nextId = 1;
  #timers = new Map<number, { fn: () => unknown; at: number; interval: number | null }>();

  setTimeout = (fn: () => unknown, ms = 0): number => {
    const id = this.#nextId++;
    this.#timers.set(id, { fn, at: this.now + ms, interval: null });
    return id;
  };

  setInterval = (fn: () => unknown, ms = 0): number => {
    const id = this.#nextId++;
    this.#timers.set(id, { fn, at: this.now + ms, interval: ms });
    return id;
  };

  clear = (id: number): void => {
    this.#timers.delete(id);
  };

  advance(ms: number): void {
    const target = this.now + ms;
    for (let guard = 0; guard < 1000; guard += 1) {
      let dueId: number | null = null;
      let dueAt = Infinity;
      for (const [id, timer] of this.#timers) {
        if (timer.at <= target && timer.at < dueAt) {
          dueAt = timer.at;
          dueId = id;
        }
      }
      if (dueId === null) break;
      const timer = this.#timers.get(dueId) as { fn: () => unknown; at: number; interval: number | null };
      this.now = timer.at;
      if (timer.interval !== null) timer.at = this.now + timer.interval;
      else this.#timers.delete(dueId);
      timer.fn();
    }
    this.now = target;
  }
}

/* ── shell harness ────────────────────────────────────────────── */

interface CaptureEvent {
  type: string;
  actor?: string;
  at: string;
}

interface CaptureData {
  channels: Array<{
    slug: string;
    channelId?: string;
    socket: string;
    lastCounterAt?: string;
    groups: Record<string, string | undefined>;
    lastError?: { at: string; message: string };
  }>;
  recent: CaptureEvent[];
  errors: Array<{ at: string; message: string }>;
}

interface ShellInfo {
  port: number;
  channels: Array<{ slug: string; channelId?: string; live?: boolean }>;
  account: Record<string, unknown>;
  onboarding: { dismissed: boolean; copied: boolean };
  settings: { keywordRules: string };
}

interface Harness {
  doc: FakeDocument;
  scheduler: Scheduler;
  calls: { getState: number; capture: number; refreshAccount: number; widgetList: number };
  info: ShellInfo;
  capture: CaptureData;
  run<T = unknown>(code: string): T;
  flush(): Promise<void>;
  tick(ms: number): Promise<void>;
  onboardingSteps(): FakeElement;
  stepButton(key: string): FakeElement;
  captureGroups(): FakeElement;
  captureEvents(): FakeElement;
}

const flush = async (rounds = 8): Promise<void> => {
  for (let i = 0; i < rounds; i += 1) await new Promise((done) => setImmediate(done));
};

function bootShell(overrides: { info?: Partial<ShellInfo>; capture?: CaptureData } = {}): Harness {
  const doc = new FakeDocument();
  seedShellDom(doc, readFileSync(HTML_PATH, "utf8"));
  const scheduler = new Scheduler();

  const info: ShellInfo = {
    port: 8710,
    channels: [{ slug: "ana", channelId: "12345", live: false }],
    account: {
      connected: true,
      enabled: true,
      user: { name: "Ana" },
      channel: { slug: "ana", live: false },
      tokenValid: true,
    },
    onboarding: { dismissed: false, copied: false },
    settings: { keywordRules: "" },
    ...overrides.info,
  };

  const capture: CaptureData = overrides.capture ?? {
    channels: [
      {
        slug: "ana",
        channelId: "12345",
        socket: "connected",
        lastCounterAt: iso(0),
        groups: { follow: iso(0), subscription: iso(240_000) },
      },
    ],
    recent: [{ type: "follow", actor: "ana", at: iso(0) }],
    errors: [],
  };

  const calls = { getState: 0, capture: 0, refreshAccount: 0, widgetList: 0 };

  const api = {
    getState: async (): Promise<ShellInfo> => {
      calls.getState += 1;
      return info;
    },
    capture: async (): Promise<CaptureData> => {
      calls.capture += 1;
      return capture;
    },
    refreshAccount: async (): Promise<unknown> => {
      calls.refreshAccount += 1;
      return { account: info.account };
    },
    widgetList: async (): Promise<unknown[]> => {
      calls.widgetList += 1;
      return [];
    },
    setOnboarding: async (): Promise<{ ok: boolean }> => ({ ok: true }),
    onStateChanged: (): void => {},
  };

  class FakeDate extends Date {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(FIXED_NOW);
      else super(...(args as [string]));
    }
    static override now(): number {
      return FIXED_NOW;
    }
  }

  const win: Record<string, unknown> = {
    shellApi: api,
    addEventListener: (): void => {},
    matchMedia: () => ({ matches: false }),
    isSecureContext: false,
    setTimeout: (fn: () => unknown, ms?: number) => scheduler.setTimeout(fn, ms),
    clearTimeout: (id: number) => scheduler.clear(id),
    setInterval: (fn: () => unknown, ms?: number) => scheduler.setInterval(fn, ms),
    clearInterval: (id: number) => scheduler.clear(id),
  };
  win.window = win;

  const context = createContext({
    window: win,
    document: doc,
    Element: FakeElement,
    navigator: {},
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    setTimeout: (fn: () => unknown, ms?: number) => scheduler.setTimeout(fn, ms),
    clearTimeout: (id: number) => scheduler.clear(id),
    setInterval: (fn: () => unknown, ms?: number) => scheduler.setInterval(fn, ms),
    clearInterval: (id: number) => scheduler.clear(id),
    requestAnimationFrame: (fn: () => unknown) => scheduler.setTimeout(fn, 16),
    Date: FakeDate,
    console,
  });

  runInContext(readFileSync(APP_PATH, "utf8"), context, { filename: "app.js" });

  const run = <T = unknown>(code: string): T => runInContext(code, context) as T;

  const harness: Harness = {
    doc,
    scheduler,
    calls,
    info,
    capture,
    run,
    flush,
    tick: async (ms: number): Promise<void> => {
      scheduler.advance(ms);
      await flush();
    },
    onboardingSteps: () => doc.getElementById("onboarding-steps") as FakeElement,
    stepButton: (key: string): FakeElement => {
      const button = harness
        .onboardingSteps()
        .querySelectorAll("button")
        .find((node) => node.dataset.step === key);
      if (!button) throw new Error(`onboarding step button ${key} not rendered`);
      return button;
    },
    captureGroups: () => doc.getElementById("capture-groups") as FakeElement,
    captureEvents: () => doc.getElementById("capture-events") as FakeElement,
  };
  return harness;
}

/** Sum of text writes inside a subtree (evidence for "nothing was rewritten"). */
function textWritesIn(node: FakeElement): number {
  let total = node.textWrites;
  for (const child of node.children) total += textWritesIn(child);
  return total;
}

function classWritesIn(node: FakeElement): number {
  let total = node.classWrites;
  for (const child of node.children) total += classWritesIn(child);
  return total;
}

/** Reference-equality check for node lists (deep equality would walk parent cycles). */
function sameNodes(a: FakeElement[], b: FakeElement[]): boolean {
  return a.length === b.length && a.every((node, index) => node === b[index]);
}

const shells: Harness[] = [];

async function bootedShell(
  overrides: { info?: Partial<ShellInfo>; capture?: CaptureData } = {},
): Promise<Harness> {
  const harness = bootShell(overrides);
  shells.push(harness);
  await harness.flush();
  // Settle the post-boot identity refresh (4 s) so later timer math starts clean.
  await harness.tick(4000);
  harness.calls.getState = 0;
  harness.calls.capture = 0;
  harness.calls.refreshAccount = 0;
  harness.calls.widgetList = 0;
  return harness;
}

afterEach(() => {
  shells.length = 0;
});

/* ── tests ────────────────────────────────────────────────────── */

describe("shell renderer — onboarding checklist", () => {
  it("renders the checklist markup and classes the styles depend on", async () => {
    const shell = await bootedShell();
    const list = shell.onboardingSteps();
    expect(list.children).toHaveLength(3);

    const items = list.children.map((li) => li.className);
    expect(items).toEqual(["onboarding-step done", "onboarding-step done", "onboarding-step"]);

    const first = list.children[0] as FakeElement;
    expect(first.children.map((child) => child.tagName)).toEqual(["span", "div", "button"]);
    expect(first.children[0]?.className).toBe("step-mark");
    expect(first.children[0]?.textContent).toBe("✓");
    expect(first.children[1]?.className).toBe("step-copy");
    expect(first.children[1]?.children.map((child) => child.className)).toEqual([
      "step-title",
      "step-hint",
    ]);
    const button = first.children[2] as FakeElement;
    expect(button.className).toBe("btn btn-sm");
    expect(button.dataset.step).toBe("channel");
    expect(button.type).toBe("button");
    expect(shell.doc.getElementById("onboarding-count")?.textContent).toBe("2/3");
  });

  it("keeps the step buttons and focus when the poll reports unchanged state", async () => {
    const shell = await bootedShell();
    const before = shell.onboardingSteps().children.map((li) => li.children[2] as FakeElement);
    const focused = shell.stepButton("capture");
    focused.focus();
    const onboardingWrites = textWritesIn(shell.doc.getElementById("onboarding") as FakeElement);
    const onboardingClassWrites = classWritesIn(shell.doc.getElementById("onboarding") as FakeElement);

    await shell.tick(5000);
    await shell.tick(5000);

    expect(shell.calls.capture).toBe(2);
    const after = shell.onboardingSteps().children.map((li) => li.children[2] as FakeElement);
    expect(sameNodes(after, before)).toBe(true);
    expect(shell.doc.activeElement).toBe(focused);
    expect(shell.onboardingSteps().innerHTMLWrites).toBe(0);
    // Nothing changed: the checklist is not re-rendered at all.
    expect(textWritesIn(shell.doc.getElementById("onboarding") as FakeElement)).toBe(onboardingWrites);
    expect(classWritesIn(shell.doc.getElementById("onboarding") as FakeElement)).toBe(
      onboardingClassWrites,
    );
  });

  it("patches a completed step in place without replacing nodes or losing focus", async () => {
    const shell = await bootedShell();
    const before = shell.onboardingSteps().children.map((li) => li.children[2] as FakeElement);
    const focused = shell.stepButton("capture");
    focused.focus();

    // Socket drops: the "Captura activa" step goes back to pending.
    const channel = shell.capture.channels[0];
    if (channel) channel.socket = "disconnected";
    await shell.tick(5000);

    const list = shell.onboardingSteps();
    const after = list.children.map((li) => li.children[2] as FakeElement);
    expect(sameNodes(after, before)).toBe(true);
    expect(list.innerHTMLWrites).toBe(0);
    expect(shell.doc.activeElement).toBe(focused);
    expect(shell.doc.getElementById("onboarding-count")?.textContent).toBe("1/3");
    expect(shell.doc.getElementById("onboarding-title")?.textContent).toBe(
      "Dejá tu primer widget listo",
    );
    const second = list.children[1] as FakeElement;
    expect(second.className).toBe("onboarding-step");
    expect(second.children[0]?.textContent).toBe("2");
    expect(second.children[1]?.children[1]?.textContent).toBe("Esperando la conexión del socket…");
  });
});

describe("shell renderer — capture panel", () => {
  it("renders the socket, grouped counters and event list the panel shows today", async () => {
    const shell = await bootedShell();
    expect(shell.doc.getElementById("capture-socket")?.textContent).toBe("Socket conectado");
    expect(shell.doc.getElementById("capture-lamp")?.dataset.state).toBe("live");
    expect(shell.doc.getElementById("capture-updated")?.textContent).toBe("Poller: ahora");

    const groups = shell.captureGroups();
    expect(groups.children).toHaveLength(9);
    expect(groups.children.map((row) => row.className)).toEqual([
      "capture-group",
      "capture-group",
      "capture-group is-empty",
      "capture-group is-empty",
      "capture-group is-empty",
      "capture-group is-empty",
      "capture-group is-empty",
      "capture-group is-empty",
      "capture-group is-empty",
    ]);
    expect(groups.children[0]?.children[0]?.textContent).toBe("Seguidores");
    expect(groups.children[0]?.children[1]?.textContent).toBe("ahora");
    expect(groups.children[1]?.children[1]?.textContent).toBe("hace 4 min");
    expect(groups.children[8]?.children[1]?.textContent).toBe("—");

    const events = shell.captureEvents();
    expect(events.children).toHaveLength(1);
    expect(events.children[0]?.children.map((child) => child.className)).toEqual([
      "type",
      "actor",
      "time",
    ]);
    expect(events.children[0]?.children[0]?.textContent).toBe("Seguidor");
    expect(shell.doc.getElementById("capture-empty")?.hidden).toBe(true);
    expect(shell.doc.getElementById("capture-error")?.hidden).toBe(true);
  });

  it("patches capture groups in place, touching only the row whose counter moved", async () => {
    const shell = await bootedShell();
    const rows = [...shell.captureGroups().children];
    const writesBefore = shell.captureGroups().children.map((row) =>
      textWritesIn(row),
    );

    const channel = shell.capture.channels[0];
    if (channel) channel.groups.subscription = iso(420_000);
    await shell.tick(5000);

    const groups = shell.captureGroups();
    expect(groups.innerHTMLWrites).toBe(0);
    expect(sameNodes(groups.children, rows)).toBe(true);
    expect(groups.children[1]?.children[1]?.textContent).toBe("hace 7 min");
    // Unrelated rows and labels were not rewritten.
    expect(groups.children[1] ? textWritesIn(groups.children[1]) : -1).toBe(
      (writesBefore[1] ?? 0) + 1,
    );
    expect(groups.children[0] ? textWritesIn(groups.children[0]) : -1).toBe(writesBefore[0] ?? 0);
  });

  it("reuses capture event rows across polls and only prepends new ones", async () => {
    const shell = await bootedShell();
    const firstRow = shell.captureEvents().children[0] as FakeElement;

    await shell.tick(5000);
    expect(shell.captureEvents().children[0]).toBe(firstRow);
    expect(shell.captureEvents().children).toHaveLength(1);

    shell.capture.recent = [
      { type: "subscription", actor: "bea", at: iso(0) },
      { type: "follow", actor: "ana", at: iso(0) },
    ];
    await shell.tick(5000);

    const events = shell.captureEvents();
    expect(events.innerHTMLWrites).toBe(0);
    expect(events.children).toHaveLength(2);
    expect(events.children[1]).toBe(firstRow);
    expect(events.children[0]?.children[0]?.textContent).toBe("Suscripción");
    expect(events.children[0]?.children[1]?.textContent).toBe("bea");
  });

  it("keeps the empty capture state when no channel is connected", async () => {
    const shell = await bootedShell({
      info: { channels: [], account: { connected: false, enabled: true } },
      capture: { channels: [], recent: [], errors: [] },
    });
    expect(shell.doc.getElementById("capture-socket")?.textContent).toBe("Sin canal");
    expect(shell.doc.getElementById("capture-lamp")?.dataset.state).toBe("idle");
    expect(shell.doc.getElementById("capture-empty")?.hidden).toBe(false);
    expect(shell.doc.getElementById("capture-empty")?.textContent).toBe(
      "Todavía no hay un canal conectado.",
    );
    expect(shell.captureGroups().children).toHaveLength(0);
    expect(shell.captureEvents().children).toHaveLength(0);
  });

  it("shows the capture error line when the last poll failed", async () => {
    const shell = await bootedShell();
    const channel = shell.capture.channels[0];
    if (channel) channel.lastError = { at: iso(0), message: "403 Forbidden" };
    await shell.tick(5000);
    const errorBox = shell.doc.getElementById("capture-error") as FakeElement;
    expect(errorBox.hidden).toBe(false);
    expect(errorBox.textContent).toBe("Último error: 403 Forbidden (ahora)");
  });
});

describe("shell renderer — polls on hidden screens", () => {
  it("does not poll capture or channels while the Canales screen is hidden", async () => {
    const shell = await bootedShell();
    shell.run('switchScreen("designer")');
    await shell.flush();
    shell.calls.getState = 0;
    shell.calls.capture = 0;
    shell.calls.refreshAccount = 0;

    await shell.tick(5000);
    await shell.tick(60_000);

    expect(shell.calls.capture).toBe(0);
    expect(shell.calls.getState).toBe(0);
    expect(shell.calls.refreshAccount).toBe(0);
  });

  it("resumes both polls immediately when Canales becomes visible again", async () => {
    const shell = await bootedShell();
    shell.run('switchScreen("designer")');
    await shell.flush();
    await shell.tick(5000);
    shell.calls.getState = 0;
    shell.calls.capture = 0;
    shell.calls.refreshAccount = 0;

    shell.run('switchScreen("channels")');
    await shell.flush();
    // Visible again: the panel refreshes without waiting for a tick.
    expect(shell.calls.capture).toBe(1);
    expect(shell.calls.getState).toBe(1);

    // And the intervals are live again.
    await shell.tick(5000);
    expect(shell.calls.capture).toBe(2);
    await shell.tick(55_000);
    expect(shell.calls.refreshAccount).toBe(1);
    expect(shell.calls.getState).toBe(2);
  });

  it("keeps the initial load intact (channel list, checklist, capture panel)", async () => {
    const shell = await bootedShell();
    expect(shell.doc.getElementById("channel-list")?.children).toHaveLength(1);
    expect(shell.doc.getElementById("channel-empty")?.hidden).toBe(true);
    expect(shell.onboardingSteps().children).toHaveLength(3);
    expect(shell.captureGroups().children).toHaveLength(9);
    expect(shell.doc.getElementById("widget-count")?.textContent).toBe("0");
  });
});
