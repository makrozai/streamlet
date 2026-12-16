/**
 * Shell renderer (src/ui/app.js) behavior for S8: onboarding checklist and
 * capture panel patch in place (no innerHTML rebuilds that drop focus), and
 * the periodic polls pause while their screen is hidden.
 *
 * The shell has no browser harness, so this test loads the real app.js in a
 * node:vm sandbox against a minimal structural DOM built from src/ui/index.html,
 * with a hand-cranked timer scheduler and a scripted shellApi.
 */

import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createContext, runInContext } from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import { ERROR_EXPLANATIONS } from "../../src/ui/errors.js";
import { parseManifest } from "../../src/compiler/manifest.js";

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
  min = "";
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
  /** Chat text when the capture payload carries it (S25). */
  message?: string;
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
  /** Widget ids the detail IPC was asked for (the synthetic group never asks). */
  detailIds: string[];
  /** Payloads forwarded to the widget save IPC. */
  savedConfigs: Array<Record<string, unknown>>;
  /** URLs handed to the OS browser (openUrl). */
  openedUrls: string[];
  /** Widget ids sent to the sample-event IPC (simulateWidget). */
  simulatedIds: string[];
  /** Widget ids sent to the reset-design IPC (resetWidgetDesign). */
  resetIds: string[];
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

interface BootOverrides {
  info?: Partial<ShellInfo>;
  capture?: CaptureData;
  widgets?: Array<Record<string, unknown>>;
  widgetDetail?: (id: string) => unknown;
  /** Variable guide IPC row list the docs modal reads (tokens). */
  guide?: () => unknown;
  /** When set, the widget list IPC rejects with this message. */
  widgetListError?: string;
  /** Issues the settings save IPC returns. */
  saveSettingsIssues?: Array<{ message: string }>;
  /** When set, the widget save IPC rejects with these issues. */
  widgetSaveIssues?: Array<Record<string, unknown>>;
  /** Overrides the folder-picker outcome for the template upload flow. */
  pickDesignFolderResult?: Record<string, unknown>;
  /** When set, the template upload validation rejects with these issues. */
  replaceDesignIssues?: Array<Record<string, unknown>>;
}

function bootShell(overrides: BootOverrides = {}): Harness {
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
  const detailIds: string[] = [];
  const savedConfigs: Array<Record<string, unknown>> = [];
  const openedUrls: string[] = [];
  const simulatedIds: string[] = [];
  const resetIds: string[] = [];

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
      if (overrides.widgetListError !== undefined) throw new Error(overrides.widgetListError);
      return overrides.widgets ?? [];
    },
    widgetDetail: async (id: string): Promise<unknown> => {
      detailIds.push(id);
      return overrides.widgetDetail ? overrides.widgetDetail(id) : { ok: false };
    },
    guide: async (): Promise<unknown> =>
      overrides.guide ? overrides.guide() : { ok: true, entries: [] },
    simulateWidget: async (id: string): Promise<{ ok: boolean }> => {
      simulatedIds.push(id);
      return { ok: true };
    },
    widgetSaveConfig: async (
      payload: Record<string, unknown>,
    ): Promise<{ ok: boolean; issues?: Array<Record<string, unknown>> }> => {
      savedConfigs.push(payload);
      if (overrides.widgetSaveIssues !== undefined) {
        return { ok: false, issues: overrides.widgetSaveIssues };
      }
      return { ok: true };
    },
    pickDesignFolder: async (): Promise<Record<string, unknown>> =>
      overrides.pickDesignFolderResult ?? { canceled: true },
    replaceWidgetDesign: async (): Promise<Record<string, unknown>> => {
      if (overrides.replaceDesignIssues !== undefined) {
        return { ok: false, issues: overrides.replaceDesignIssues };
      }
      return { ok: true, url: "http://localhost:8710/w/w1" };
    },
    resetWidgetDesign: async (id: string): Promise<{ ok: boolean }> => {
      resetIds.push(id);
      return { ok: true };
    },
    saveSettings: async (): Promise<{ ok: boolean; issues: Array<{ message: string }> }> => ({
      ok: true,
      issues: overrides.saveSettingsIssues ?? [],
    }),
    openUrl: async (url: string): Promise<{ ok: boolean }> => {
      openedUrls.push(url);
      return { ok: true };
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
    // Production loads errors.js as a module and publishes the same map.
    __SWC_ERROR_EXPLANATIONS: ERROR_EXPLANATIONS,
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
    URLSearchParams,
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
    detailIds,
    savedConfigs,
    openedUrls,
    simulatedIds,
    resetIds,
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

async function bootedShell(overrides: BootOverrides = {}): Promise<Harness> {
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
    expect(second.children[1]?.children[1]?.textContent).toBe("Esperando eventos en vivo…");
  });
});

describe("shell renderer — capture panel", () => {
  it("renders the socket, grouped counters and event list the panel shows today", async () => {
    const shell = await bootedShell();
    expect(shell.doc.getElementById("capture-socket")?.textContent).toBe("Recibiendo eventos en vivo");
    expect(shell.doc.getElementById("capture-lamp")?.dataset.state).toBe("live");
    expect(shell.doc.getElementById("capture-updated")?.textContent).toBe("Actualizado ahora");

    const groups = shell.captureGroups();
    // The row pool stays at nine so polls patch in place; only rows with data
    // are visible (S25: the seven "—" tiles are gone from the panel).
    expect(groups.children).toHaveLength(9);
    expect(groups.children.map((row) => row.hidden)).toEqual([
      false,
      false,
      true,
      true,
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(groups.children[0]?.children[0]?.textContent).toBe("Seguidores");
    expect(groups.children[0]?.children[1]?.textContent).toBe("ahora");
    expect(groups.children[1]?.children[1]?.textContent).toBe("hace 4 min");
    expect(groups.children[8]?.children[1]?.textContent).toBe("");

    const events = shell.captureEvents();
    expect(events.children).toHaveLength(1);
    expect(events.children[0]?.children.map((child) => child.className)).toEqual([
      "type",
      "actor",
      "snippet",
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
    expect(shell.doc.getElementById("capture-error-text")?.textContent).toBe(
      "No se pudo leer la captura (ahora).",
    );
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

/* ── a11y semantics (S6-S7) ───────────────────────────────────── */

const A11Y_WIDGETS: Array<Record<string, unknown>> = [
  {
    id: "w1",
    type: "alert-follow",
    name: "Alerta",
    description: "",
    size: { width: 200, height: 80 },
    hasOverride: false,
  },
  {
    id: "w2",
    type: "goal-followers",
    name: "Meta",
    description: "",
    size: { width: 300, height: 60 },
    hasOverride: false,
  },
];

function a11yDetail(id: string): unknown {
  const widget = A11Y_WIDGETS.find((entry) => entry.id === id);
  if (!widget) return { ok: false };
  return {
    ok: true,
    detail: {
      type: widget.type,
      id: widget.id,
      name: widget.name,
      description: "",
      size: widget.size,
      url: `http://localhost:8710/w/${id}`,
      source: "builtin",
      designSystem: true,
      textSlots: [],
      options: [],
      config: {},
    },
  };
}

describe("shell renderer — a11y semantics (S6-S7)", () => {
  it("mounts #toast and #settings-ok as polite live regions and keeps the toast flow working", async () => {
    const shell = await bootedShell();
    const toast = shell.doc.getElementById("toast") as FakeElement;
    expect(toast.getAttribute("role")).toBe("status");
    expect(toast.getAttribute("aria-live")).toBe("polite");

    const settingsOk = shell.doc.getElementById("settings-ok") as FakeElement;
    expect(settingsOk.getAttribute("role")).toBe("status");
    expect(settingsOk.getAttribute("aria-live")).toBe("polite");

    shell.run('toast("URL copiada")');
    expect(shell.doc.getElementById("toast-text")?.textContent).toBe("URL copiada");
    expect(toast.hidden).toBe(false);
    await shell.tick(16);
    expect(toast.classList.contains("show")).toBe(true);
    // The live region node is never replaced, so the announcement stays wired.
    expect(shell.doc.getElementById("toast")).toBe(toast);
    expect(toast.getAttribute("role")).toBe("status");
    await shell.tick(1900);
    expect(toast.classList.contains("show")).toBe(false);
    await shell.tick(280);
    expect(toast.hidden).toBe(true);
  });

  it("marks the selected tile with aria-current instead of aria-selected", async () => {
    const shell = await bootedShell({ widgets: A11Y_WIDGETS, widgetDetail: a11yDetail });
    const tiles = shell.doc.querySelectorAll(".tile");
    // Two widgets plus the grouped alerts entry (S34).
    expect(tiles).toHaveLength(3);
    expect(tiles.map((tile) => tile.getAttribute("aria-selected"))).toEqual([null, null, null]);

    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();

    const tileOf = (id: string): FakeElement =>
      tiles.find((tile) => tile.dataset.id === id) as FakeElement;
    const w1 = tileOf("w1");
    const w2 = tileOf("w2");
    expect(w1.getAttribute("aria-current")).toBe("true");
    expect(w1.getAttribute("aria-selected")).toBeNull();
    expect(w2.getAttribute("aria-current")).toBeNull();

    await shell.run<Promise<unknown>>('selectWidget("w2")');
    await shell.flush();
    expect(w1.getAttribute("aria-current")).toBeNull();
    expect(w2.getAttribute("aria-current")).toBe("true");
    expect(w2.getAttribute("aria-selected")).toBeNull();
  });

  it("keys the selected-tile visual on aria-current and keeps the stripe", () => {
    const css = readFileSync(resolve(HERE, "../../src/ui/styles.css"), "utf8");
    expect(css).toContain('.tile[aria-current="true"] {');
    expect(css).not.toContain(".tile[aria-selected]");
    expect(css).toContain("box-shadow: inset 2px 0 0 var(--accent);");
    expect(css).toContain(
      "background: linear-gradient(120deg, rgba(235, 153, 255, 0.16), rgba(179, 66, 232, 0.1));",
    );
  });

  it("keeps group-head aria-expanded in sync with the collapsed state", async () => {
    const shell = await bootedShell({ widgets: A11Y_WIDGETS, widgetDetail: a11yDetail });
    const heads = shell.doc.querySelectorAll(".group-head");
    const headOf = (name: string): FakeElement =>
      heads.find((head) => head.innerHTML.includes(`<span>${name}</span>`)) as FakeElement;
    const metas = headOf("Metas");
    const alertas = headOf("Alertas");
    // First run: every group starts collapsed.
    expect([metas.getAttribute("aria-expanded"), alertas.getAttribute("aria-expanded")]).toEqual([
      "false",
      "false",
    ]);

    metas.dispatch("click");
    expect(metas.getAttribute("aria-expanded")).toBe("true");
    expect(alertas.getAttribute("aria-expanded")).toBe("false");
    metas.dispatch("click");
    expect(metas.getAttribute("aria-expanded")).toBe("false");

    // Selecting a widget in a collapsed group opens it and updates the head.
    await shell.run<Promise<unknown>>('selectWidget("w2")');
    await shell.flush();
    expect(metas.getAttribute("aria-expanded")).toBe("true");
    expect(metas.closest(".group")?.classList.contains("collapsed")).toBe(false);

    // A search opens every matching group (debounced render).
    const search = shell.doc.getElementById("widget-search") as FakeElement;
    search.value = "alerta";
    search.dispatch("input");
    await shell.tick(200);
    const filtered = shell.doc.querySelectorAll(".group-head");
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.getAttribute("aria-expanded")).toBe("true");
  });

  it("exposes the preview mode as aria-pressed and keeps the fit toggle working", async () => {
    const shell = await bootedShell();
    const group = shell.doc.getElementById("wd-preview-mode") as FakeElement;
    const demo = shell.doc.createElement("button");
    demo.dataset.mode = "demo";
    demo.setAttribute("aria-pressed", "true");
    demo.classList.add("is-active");
    const real = shell.doc.createElement("button");
    real.dataset.mode = "real";
    real.setAttribute("aria-pressed", "false");
    group.append(demo, real);

    shell.run('state.previewMode = "demo"; syncPreviewTools()');
    expect(demo.getAttribute("aria-pressed")).toBe("true");
    expect(real.getAttribute("aria-pressed")).toBe("false");
    expect(demo.classList.contains("is-active")).toBe(true);
    expect(real.classList.contains("is-active")).toBe(false);
    // The existing fit control keeps its aria-pressed state in sync.
    const fitGroup = shell.doc.getElementById("wd-preview-fit") as FakeElement;
    const fit = shell.doc.createElement("button");
    fit.dataset.fit = "fit";
    fit.setAttribute("data-fit", "fit");
    fit.setAttribute("aria-pressed", "true");
    fit.classList.add("is-active");
    const native = shell.doc.createElement("button");
    native.dataset.fit = "native";
    native.setAttribute("data-fit", "native");
    native.setAttribute("aria-pressed", "false");
    fitGroup.append(fit, native);
    shell.run('state.previewFit = true; syncPreviewTools()');
    expect(fit.getAttribute("aria-pressed")).toBe("true");
    expect(native.getAttribute("aria-pressed")).toBe("false");

    shell.run('state.previewMode = "real"; syncPreviewTools()');
    expect(demo.getAttribute("aria-pressed")).toBe("false");
    expect(real.getAttribute("aria-pressed")).toBe("true");
    expect(real.classList.contains("is-active")).toBe(true);
    expect(demo.classList.contains("is-active")).toBe(false);
  });

  it("ships the initial seg aria-pressed and the decorative ready lamp hidden", () => {
    const html = readFileSync(HTML_PATH, "utf8");
    expect(html).toContain(
      '<button type="button" data-mode="demo" class="is-active" aria-pressed="true">Datos de ejemplo</button>',
    );
    expect(html).toContain(
      '<button type="button" data-mode="real" aria-pressed="false">Real</button>',
    );
    const chipLine = html
      .split("\n")
      .find((line) => line.includes('class="chip ready"'));
    expect(chipLine).toBeDefined();
    // The lamp stays decorative (aria-hidden) and its state comes from app.js now.
    expect(chipLine).toContain('<span class="lamp" id="wd-ready-lamp" data-state="idle" aria-hidden="true"></span>');
  });
});

/* ── copy & feedback (S12-S23, S36) ───────────────────────────── */

const GOAL_WIDGETS: Array<Record<string, unknown>> = [
  {
    id: "goal-followers",
    type: "goal-followers",
    name: "Meta",
    description: "",
    size: { width: 300, height: 60 },
    hasOverride: false,
  },
];

function goalDetail(): unknown {
  return {
    ok: true,
    detail: {
      type: "goal-followers",
      id: "goal-followers",
      name: "Meta",
      description: "",
      size: { width: 300, height: 60 },
      url: "http://localhost:8710/w/goal-followers",
      source: "builtin",
      designSystem: true,
      textSlots: [],
      goal: "followers",
      options: [],
      config: {},
    },
  };
}

const keydown = (key: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  key,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  preventDefault: () => {},
  ...extra,
});

describe("shell renderer — copy & feedback (S12-S16)", () => {
  it("says live events instead of naming a socket or a poller (S12)", async () => {
    const shell = await bootedShell();
    expect(shell.doc.getElementById("capture-socket")?.textContent).toBe(
      "Recibiendo eventos en vivo",
    );
    expect(shell.doc.getElementById("capture-updated")?.textContent).toBe("Actualizado ahora");
  });

  it("hides the local port in the topbar and keeps it as a tooltip (S12)", async () => {
    const shell = await bootedShell();
    const status = shell.doc.getElementById("topbar-status") as FakeElement;
    expect(status.textContent).toBe("Servidor local activo");
    expect(status.title).toContain("8710");
  });

  it("does not repeat the period on the token expiry line (S15)", async () => {
    const shell = await bootedShell({
      info: {
        account: {
          connected: true,
          enabled: true,
          user: { name: "Ana" },
          channel: { slug: "ana", live: false },
          tokenValid: true,
          tokenExpiresAt: "2026-12-15T02:34:00.000Z",
        },
      },
    });
    const line = shell.doc.getElementById("account-token")?.textContent ?? "";
    // The localized time already carries its own period ("p. m."): the fix is
    // to print it verbatim, never with a second period appended.
    const expected = `Token vence el ${new Date("2026-12-15T02:34:00.000Z").toLocaleString(
      "es-AR",
      { dateStyle: "short", timeStyle: "short" },
    )}`;
    expect(line).toBe(expected);
    expect(line.endsWith("..")).toBe(false);
  });

  it("shows a plain list-load error with Reintentar and retries (S16)", async () => {
    const overrides: BootOverrides = {
      widgetListError: "ENOENT: no such file or directory, open 'C:/secret/path'",
      widgets: A11Y_WIDGETS,
      widgetDetail: a11yDetail,
    };
    const shell = await bootedShell(overrides);
    const groups = shell.doc.getElementById("widget-groups") as FakeElement;
    const retry = groups.querySelectorAll("button").find((b) => b.textContent === "Reintentar");
    expect(retry).toBeDefined();
    // Plain Spanish cause, never the raw IPC message.
    const empty = groups.querySelectorAll(".empty")[0] as FakeElement;
    expect(empty.children[0]?.textContent).toBe("No se pudo cargar la lista de widgets.");
    expect(groups.innerHTML).not.toContain("ENOENT");
    expect(shell.doc.getElementById("toast-text")?.textContent).toBe(
      "No se pudo cargar la lista de widgets",
    );

    // The retry path reloads the list.
    delete overrides.widgetListError;
    shell.calls.widgetList = 0;
    retry?.dispatch("click");
    await shell.flush();
    expect(shell.calls.widgetList).toBe(1);
    expect(shell.doc.querySelectorAll(".tile")).toHaveLength(3);
  });

  it("shows the capture error in plain Spanish with a working Reintentar (S16)", async () => {
    const shell = await bootedShell();
    const channel = shell.capture.channels[0];
    if (channel) channel.lastError = { at: iso(0), message: "403 Forbidden" };
    await shell.tick(5000);

    const errorBox = shell.doc.getElementById("capture-error") as FakeElement;
    expect(errorBox.hidden).toBe(false);
    expect(shell.doc.getElementById("capture-error-text")?.textContent).toBe(
      "No se pudo leer la captura (ahora).",
    );

    shell.calls.capture = 0;
    (shell.doc.getElementById("capture-retry") as FakeElement).dispatch("click");
    await shell.flush();
    expect(shell.calls.capture).toBe(1);
  });

  it("selects the URL as the fallback and explains when copying fails (S16)", async () => {
    const shell = await bootedShell({ widgets: A11Y_WIDGETS, widgetDetail: a11yDetail });
    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();
    const url = shell.doc.getElementById("wd-url") as FakeElement;
    expect(url.textContent).toBe("http://localhost:8710/w/w1");
    let selected = 0;
    url.select = () => {
      selected += 1;
    };

    (shell.doc.getElementById("wd-copy") as FakeElement).dispatch("click");
    await shell.flush();
    expect(shell.doc.getElementById("toast-text")?.textContent).toBe(
      "No se pudo copiar — seleccioná la URL",
    );
    expect(selected).toBe(1);
  });
});

describe("shell renderer — shortcuts, save label and goal validation (S17-S19)", () => {
  it("scopes Ctrl+Shift+C to the Designer screen and marks onboarding copied (S17)", async () => {
    const shell = await bootedShell({ widgets: A11Y_WIDGETS, widgetDetail: a11yDetail });
    shell.run("window.isSecureContext = true; navigator.clipboard = { writeText: async () => {} }");
    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();

    // Boot lands on Canales: the shortcut must not fire there.
    expect(shell.run<string | null>("state.screen")).toBe("channels");
    shell.doc.dispatch("keydown", keydown("c", { ctrlKey: true, shiftKey: true }));
    await shell.flush();
    expect(shell.run<boolean>("state.onboarding.copied")).toBe(false);

    shell.run('switchScreen("designer")');
    await shell.flush();
    shell.doc.dispatch("keydown", keydown("c", { ctrlKey: true, shiftKey: true }));
    await shell.flush();
    expect(shell.run<boolean>("state.onboarding.copied")).toBe(true);
    expect(shell.doc.getElementById("toast-text")?.textContent).toBe("URL copiada");
  });

  it("only shows the live save note when the channel is live (S18)", async () => {
    const shell = await bootedShell({ widgets: GOAL_WIDGETS, widgetDetail: goalDetail });
    await shell.run<Promise<unknown>>('selectWidget("goal-followers")');
    await shell.flush();
    const hint = shell.doc.getElementById("wd-save-hint") as FakeElement;
    expect(hint.hidden).toBe(true);
    expect(hint.textContent).toBe("");

    const offline = await bootedShell({
      widgets: GOAL_WIDGETS,
      widgetDetail: goalDetail,
      info: { channels: [{ slug: "ana", channelId: "12345", live: true }] },
    });
    await offline.run<Promise<unknown>>('selectWidget("goal-followers")');
    await offline.flush();
    const liveHint = offline.doc.getElementById("wd-save-hint") as FakeElement;
    expect(liveHint.hidden).toBe(false);
    expect(liveHint.textContent).toContain("overlay");
  });

  it("validates the goal inline and refuses to save an invalid target (S19)", async () => {
    const shell = await bootedShell({ widgets: GOAL_WIDGETS, widgetDetail: goalDetail });
    await shell.run<Promise<unknown>>('selectWidget("goal-followers")');
    await shell.flush();
    const form = shell.doc.getElementById("wd-settings") as FakeElement;
    const goalInput = form
      .querySelectorAll("input")
      .find((input) => input.dataset.goalTarget === "1") as FakeElement;
    expect(goalInput.min).toBe("1");
    // The shim matches attributes, so mirror the data attribute for app.js's selectors.
    goalInput.setAttribute("data-goal-target", "1");
    const save = shell.doc.getElementById("wd-save") as FakeElement;
    const error = form
      .querySelectorAll("p")
      .find((node) => node.getAttribute("data-goal-error") !== null) as FakeElement;

    goalInput.value = "0";
    goalInput.dispatch("input");
    expect(error.textContent).toBe("El objetivo tiene que ser un número de 1 o más.");
    expect(save.disabled).toBe(true);
    expect(save.hidden).toBe(false);

    await shell.run<Promise<unknown>>("saveConfig()");
    await shell.flush();
    expect(shell.savedConfigs).toHaveLength(0);

    goalInput.value = "";
    goalInput.dispatch("input");
    expect(error.textContent).toBe("Ingresá un objetivo de 1 o más.");
    expect(save.disabled).toBe(true);

    goalInput.value = "250";
    goalInput.dispatch("input");
    expect(error.textContent).toBe("");
    expect(save.disabled).toBe(false);

    await shell.run<Promise<unknown>>("saveConfig()");
    await shell.flush();
    expect(shell.savedConfigs).toHaveLength(1);
    const payload = shell.savedConfigs[0] as { config?: { goal?: unknown } };
    expect(payload.config?.goal).toEqual({ target: 250, mode: "total" });
  });
});

describe("shell renderer — chip state, demo button, settings errors, search (S20-S23, S36)", () => {
  it("ties the ready chip to the capture state instead of hard-coding 'listo' (S20)", async () => {
    const shell = await bootedShell({ widgets: GOAL_WIDGETS, widgetDetail: goalDetail });
    await shell.run<Promise<unknown>>('selectWidget("goal-followers")');
    await shell.flush();
    const text = shell.doc.getElementById("wd-ready-text") as FakeElement;
    const lamp = shell.doc.getElementById("wd-ready-lamp") as FakeElement;
    expect(text.textContent).toBe("listo para OBS");
    expect(lamp.dataset.state).toBe("live");

    const channel = shell.capture.channels[0];
    if (channel) channel.socket = "disconnected";
    shell.run('switchScreen("channels")');
    await shell.tick(5000);
    expect(text.textContent).toBe("sin captura en vivo");
    expect(lamp.dataset.state).toBe("idle");
  });

  it("opens the alerts group with sample data from a button (S21)", async () => {
    const shell = await bootedShell({ widgets: A11Y_WIDGETS, widgetDetail: a11yDetail });
    await shell.run<Promise<unknown>>('selectWidget("alerts-group")');
    await shell.flush();
    const button = shell.doc.getElementById("wd-demo") as FakeElement;
    button.dispatch("click");
    await shell.flush();
    expect(shell.openedUrls).toHaveLength(1);
    expect(shell.openedUrls[0]).toMatch(/\/alerts\?demo=1/);
  });

  it("keeps the six per-alert test buttons working after the rename (PRESERVE)", async () => {
    const shell = await bootedShell({ widgets: A11Y_WIDGETS, widgetDetail: a11yDetail });
    await shell.run<Promise<unknown>>('selectWidget("alerts-group")');
    await shell.flush();
    const row = shell.doc.getElementById("wd-alert-tests") as FakeElement;
    const buttons = row.querySelectorAll("button");
    expect(buttons).toHaveLength(6);
    expect(buttons.map((b) => b.textContent)).toEqual([
      "Lanzar prueba: seguidor",
      "Lanzar prueba: suscripción",
      "Lanzar prueba: regalo",
      "Lanzar prueba: donación",
      "Lanzar prueba: canje",
      "Lanzar prueba: host",
    ]);
    buttons[0]?.dispatch("click");
    await shell.flush();
    expect(shell.simulatedIds).toEqual(["alert-follow"]);
  });

  it("accumulates every settings issue instead of overwriting (S22)", async () => {
    const shell = await bootedShell({
      saveSettingsIssues: [
        { message: "La regla 1 necesita una palabra clave." },
        { message: "La regla 2 necesita una etiqueta." },
      ],
    });
    (shell.doc.getElementById("save-settings-btn") as FakeElement).dispatch("click");
    await shell.flush();
    const error = shell.doc.getElementById("keyword-rules-error")?.textContent ?? "";
    expect(error).toContain("La regla 1 necesita una palabra clave.");
    expect(error).toContain("La regla 2 necesita una etiqueta.");
    expect((shell.doc.getElementById("settings-ok") as FakeElement).hidden).toBe(true);
  });

  it("debounces the search and never replays the entry animation while filtering (S36)", async () => {
    const shell = await bootedShell({ widgets: A11Y_WIDGETS, widgetDetail: a11yDetail });
    shell.run(
      "window.Motion = { animate: function () { window.__anim = (window.__anim || 0) + 1; } }",
    );
    shell.run("renderWidgetGroups()");
    expect(shell.run<number>("window.__anim")).toBe(1);

    const search = shell.doc.getElementById("widget-search") as FakeElement;
    const groups = shell.doc.getElementById("widget-groups") as FakeElement;
    const writesBefore = groups.innerHTMLWrites;
    search.value = "alerta";
    search.dispatch("input");
    search.dispatch("input");
    // Nothing re-renders on the keystroke itself: the filter is debounced.
    expect(groups.innerHTMLWrites).toBe(writesBefore);
    await shell.tick(200);
    expect(groups.innerHTMLWrites).toBe(writesBefore + 1);
    const heads = shell.doc.querySelectorAll(".group-head");
    expect(heads).toHaveLength(1);
    expect(heads[0]?.innerHTML).toContain("<span>Alertas</span>");
    // Filtering never replays the tile entry animation.
    expect(shell.run<number>("window.__anim")).toBe(1);
  });
});

/* ── Canales & Designer polish (S24-S25, S27, S29-S30, S32-S33) ── */

const OVERRIDE_WIDGETS: Array<Record<string, unknown>> = [
  {
    id: "w1",
    type: "alert-follow",
    name: "Alerta",
    description: "",
    size: { width: 200, height: 80 },
    hasOverride: true,
  },
];

function overrideDetail(): unknown {
  return {
    ok: true,
    detail: {
      type: "alert-follow",
      id: "w1",
      name: "Alerta",
      description: "",
      size: { width: 200, height: 80 },
      url: "http://localhost:8710/w/w1",
      source: "override",
      designSystem: true,
      textSlots: [],
      options: [],
      config: {},
    },
  };
}

const LIVE_INFO = { channels: [{ slug: "ana", channelId: "12345", live: true }] };

describe("shell renderer — finished checklist collapses (S24)", () => {
  it("collapses to a one-line success bar once every step is done", async () => {
    const shell = await bootedShell({ info: { onboarding: { dismissed: false, copied: true } } });
    const section = shell.doc.getElementById("onboarding") as FakeElement;
    expect(section.classList.contains("is-complete")).toBe(true);
    expect(shell.doc.getElementById("onboarding-title")?.textContent).toBe("Todo listo para OBS ✓");
    expect(shell.doc.getElementById("onboarding-count")?.textContent).toBe("3/3");
    // The steps stay mounted (hidden by CSS only) so a regression re-expands them.
    expect(shell.onboardingSteps().children).toHaveLength(3);
  });

  it("re-expands the checklist in place when a done step regresses", async () => {
    const shell = await bootedShell({ info: { onboarding: { dismissed: false, copied: true } } });
    const section = shell.doc.getElementById("onboarding") as FakeElement;
    const before = shell.onboardingSteps().children.map((li) => li.children[2] as FakeElement);

    const channel = shell.capture.channels[0];
    if (channel) channel.socket = "disconnected";
    await shell.tick(5000);

    expect(section.classList.contains("is-complete")).toBe(false);
    expect(shell.doc.getElementById("onboarding-title")?.textContent).toBe(
      "Dejá tu primer widget listo",
    );
    expect(shell.doc.getElementById("onboarding-count")?.textContent).toBe("2/3");
    const after = shell.onboardingSteps().children.map((li) => li.children[2] as FakeElement);
    expect(sameNodes(after, before)).toBe(true);
    expect(shell.onboardingSteps().innerHTMLWrites).toBe(0);
  });
});

describe("shell renderer — capture panel noise (S25)", () => {
  it("hides the counter rows that have no data instead of showing '—' tiles", async () => {
    const shell = await bootedShell();
    const groups = shell.captureGroups();
    const visible = groups.children.filter((row) => row.hidden === false);
    expect(visible).toHaveLength(2);
    expect(groups.children.filter((row) => row.hidden === true)).toHaveLength(7);
    expect(visible.map((row) => row.children[1]?.textContent)).toEqual(["ahora", "hace 4 min"]);
    for (const row of groups.children.filter((entry) => entry.hidden)) {
      expect(row.children[1]?.textContent).toBe("");
    }
    expect((shell.doc.getElementById("capture-groups-empty") as FakeElement).hidden).toBe(true);
  });

  it("says when no counter arrived yet instead of an empty grid", async () => {
    const shell = await bootedShell({
      capture: {
        channels: [{ slug: "ana", socket: "connected", groups: {} }],
        recent: [],
        errors: [],
      },
    });
    expect(shell.captureGroups().children.every((row) => row.hidden === true)).toBe(true);
    const empty = shell.doc.getElementById("capture-groups-empty") as FakeElement;
    expect(empty.hidden).toBe(false);
    // The copy itself lives in the static markup (pinned by ui-designer-polish).
  });

  it("shows a snippet of the chat message when the payload carries one", async () => {
    const shell = await bootedShell({
      capture: {
        channels: [
          { slug: "ana", socket: "connected", lastCounterAt: iso(0), groups: { chat: iso(0) } },
        ],
        recent: [
          { type: "chat", actor: "makrozai", at: iso(0), message: "hola  que tal" },
          { type: "follow", actor: "ana", at: iso(0) },
        ],
        errors: [],
      },
    });
    const events = shell.captureEvents();
    const chat = events.children[0] as FakeElement;
    expect(chat.children.map((child) => child.className)).toEqual([
      "type",
      "actor",
      "snippet",
      "time",
    ]);
    const snippet = chat.children[2] as FakeElement;
    expect(snippet.textContent).toBe("hola que tal");
    expect(snippet.hidden).toBe(false);
    // No message in the payload: the row keeps its three visible fields.
    const follow = events.children[1] as FakeElement;
    expect((follow.children[2] as FakeElement).hidden).toBe(true);
    expect((follow.children[2] as FakeElement).textContent).toBe("");
  });

  it("marks events older than an hour as stale instead of live", async () => {
    const shell = await bootedShell({
      capture: {
        channels: [
          { slug: "ana", socket: "connected", groups: { chat: iso(14 * 24 * 3_600_000) } },
        ],
        recent: [
          { type: "chat", actor: "makrozai", at: iso(14 * 24 * 3_600_000), message: "viejo" },
          { type: "chat", actor: "ana", at: iso(30 * 60_000) },
        ],
        errors: [],
      },
    });
    const events = shell.captureEvents();
    const stale = events.children[0] as FakeElement;
    expect(stale.children[3]?.textContent).toBe("hace 14 d · sin actividad reciente");
    expect(stale.className).toBe("capture-event is-stale");
    const fresh = events.children[1] as FakeElement;
    expect(fresh.children[3]?.textContent).toBe("hace 30 min");
    expect(fresh.className).toBe("capture-event");
  });
});

describe("shell renderer — segmented preview controls (S27)", () => {
  /** Adds the option buttons the flat DOM shim cannot nest from index.html. */
  function segGroup(
    shell: Harness,
    id: string,
    attr: string,
    values: string[],
  ): FakeElement[] {
    const group = shell.doc.getElementById(id) as FakeElement;
    return values.map((value) => {
      const button = shell.doc.createElement("button");
      button.dataset[attr] = value;
      button.setAttribute(`data-${attr}`, value);
      group.append(button);
      return button;
    });
  }

  it("shows the three background options and syncs aria-pressed with the state", async () => {
    const shell = await bootedShell();
    const [dark, checker, light] = segGroup(shell, "wd-preview-bg", "bg", [
      "dark",
      "checker",
      "light",
    ]);
    const pressed = (): Array<string | null> => [
      dark?.getAttribute("aria-pressed") ?? null,
      checker?.getAttribute("aria-pressed") ?? null,
      light?.getAttribute("aria-pressed") ?? null,
    ];

    shell.run('state.previewBg = "dark"; syncPreviewTools()');
    expect(pressed()).toEqual(["true", "false", "false"]);
    expect(dark?.classList.contains("is-active")).toBe(true);

    shell.run('state.previewBg = "checker"; syncPreviewTools()');
    expect(pressed()).toEqual(["false", "true", "false"]);
    expect(checker?.classList.contains("is-active")).toBe(true);

    shell.run('state.previewBg = "light"; syncPreviewTools()');
    expect(pressed()).toEqual(["false", "false", "true"]);
    expect(light?.classList.contains("is-active")).toBe(true);
  });

  it("offers Ajustar | 100% as two options and keeps aria-pressed synced", async () => {
    const shell = await bootedShell();
    const [fit, native] = segGroup(shell, "wd-preview-fit", "fit", ["fit", "native"]);

    shell.run("state.previewFit = true; syncPreviewTools()");
    expect(fit?.getAttribute("aria-pressed")).toBe("true");
    expect(native?.getAttribute("aria-pressed")).toBe("false");
    expect(fit?.classList.contains("is-active")).toBe(true);

    shell.run("state.previewFit = false; syncPreviewTools()");
    expect(fit?.getAttribute("aria-pressed")).toBe("false");
    expect(native?.getAttribute("aria-pressed")).toBe("true");
    expect(native?.classList.contains("is-active")).toBe(true);
  });

  it("switches background and fit from the segmented controls", async () => {
    const shell = await bootedShell();
    const bgGroup = shell.doc.getElementById("wd-preview-bg") as FakeElement;
    const [, checker] = segGroup(shell, "wd-preview-bg", "bg", ["dark", "checker", "light"]);
    bgGroup.dispatch("click", { target: checker });
    expect(shell.run<string>("state.previewBg")).toBe("checker");
    expect(checker?.getAttribute("aria-pressed")).toBe("true");

    const fitGroup = shell.doc.getElementById("wd-preview-fit") as FakeElement;
    const [, native] = segGroup(shell, "wd-preview-fit", "fit", ["fit", "native"]);
    fitGroup.dispatch("click", { target: native });
    expect(shell.run<boolean>("state.previewFit")).toBe(false);
    expect(native?.getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps switching the sample/real preview mode (PRESERVE)", async () => {
    const shell = await bootedShell();
    const modeGroup = shell.doc.getElementById("wd-preview-mode") as FakeElement;
    const [demo, real] = segGroup(shell, "wd-preview-mode", "mode", ["demo", "real"]);
    modeGroup.dispatch("click", { target: real });
    expect(shell.run<string>("state.previewMode")).toBe("real");
    expect(real?.getAttribute("aria-pressed")).toBe("true");
    expect(demo?.getAttribute("aria-pressed")).toBe("false");

    modeGroup.dispatch("click", { target: demo });
    expect(shell.run<string>("state.previewMode")).toBe("demo");
    expect(demo?.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("shell renderer — template reset confirmation (S29)", () => {
  it("confirms and names the custom design before resetting", async () => {
    const shell = await bootedShell({ widgets: OVERRIDE_WIDGETS, widgetDetail: overrideDetail });
    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();
    expect(shell.doc.getElementById("wd-source")?.textContent).toBe("Diseño propio");

    const reset = shell.doc.getElementById("wd-reset") as FakeElement;
    const modal = shell.doc.getElementById("confirm-modal") as FakeElement;
    reset.dispatch("click");
    await shell.flush();
    expect(modal.hidden).toBe(false);
    expect(shell.doc.getElementById("confirm-title")?.textContent).toBe(
      "Volver al diseño incluido",
    );
    expect(shell.doc.getElementById("confirm-message")?.textContent).toContain("diseño propio");
    expect(shell.resetIds).toEqual([]);

    (shell.doc.getElementById("confirm-cancel") as FakeElement).dispatch("click");
    await shell.flush();
    expect(modal.hidden).toBe(true);
    expect(shell.resetIds).toEqual([]);

    reset.dispatch("click");
    await shell.flush();
    (shell.doc.getElementById("confirm-ok") as FakeElement).dispatch("click");
    await shell.flush();
    expect(shell.resetIds).toEqual(["w1"]);
  });

  it("keeps resetting a built-in design without a dialog (PRESERVE)", async () => {
    const shell = await bootedShell({ widgets: A11Y_WIDGETS, widgetDetail: a11yDetail });
    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();
    (shell.doc.getElementById("wd-reset") as FakeElement).dispatch("click");
    await shell.flush();
    expect((shell.doc.getElementById("confirm-modal") as FakeElement).hidden).toBe(true);
    expect(shell.resetIds).toEqual(["w1"]);
  });
});

describe("shell renderer — live test-alert warning (S30)", () => {
  it("fires the widget test alert directly when the channel is offline", async () => {
    const shell = await bootedShell({ widgets: A11Y_WIDGETS, widgetDetail: a11yDetail });
    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();
    (shell.doc.getElementById("wd-test") as FakeElement).dispatch("click");
    await shell.flush();
    expect((shell.doc.getElementById("confirm-modal") as FakeElement).hidden).toBe(true);
    expect(shell.simulatedIds).toEqual(["w1"]);
  });

  it("warns that the test will be seen on the OBS overlay while live", async () => {
    const shell = await bootedShell({
      widgets: A11Y_WIDGETS,
      widgetDetail: a11yDetail,
      info: LIVE_INFO,
    });
    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();
    (shell.doc.getElementById("wd-test") as FakeElement).dispatch("click");
    await shell.flush();

    const modal = shell.doc.getElementById("confirm-modal") as FakeElement;
    expect(modal.hidden).toBe(false);
    expect(shell.doc.getElementById("confirm-message")?.textContent).toBe(
      "Se verá en tu overlay de OBS — ¿lanzar la prueba?",
    );
    // Not a destructive action: focus lands on Confirmar.
    expect(shell.doc.activeElement?.id).toBe("confirm-ok");
    expect(shell.simulatedIds).toEqual([]);

    (shell.doc.getElementById("confirm-cancel") as FakeElement).dispatch("click");
    await shell.flush();
    expect(shell.simulatedIds).toEqual([]);

    (shell.doc.getElementById("wd-test") as FakeElement).dispatch("click");
    await shell.flush();
    (shell.doc.getElementById("confirm-ok") as FakeElement).dispatch("click");
    await shell.flush();
    expect(shell.simulatedIds).toEqual(["w1"]);
  });

  it("asks the same question for the per-alert test buttons while live", async () => {
    const shell = await bootedShell({ widgets: A11Y_WIDGETS, widgetDetail: a11yDetail, info: LIVE_INFO });
    await shell.run<Promise<unknown>>('selectWidget("alerts-group")');
    await shell.flush();
    const row = shell.doc.getElementById("wd-alert-tests") as FakeElement;
    const button = row.querySelectorAll("button")[0] as FakeElement;
    button.dispatch("click");
    await shell.flush();
    expect((shell.doc.getElementById("confirm-modal") as FakeElement).hidden).toBe(false);
    expect(shell.doc.getElementById("confirm-message")?.textContent).toBe(
      "Se verá en tu overlay de OBS — ¿lanzar la prueba?",
    );
    expect(shell.simulatedIds).toEqual([]);

    (shell.doc.getElementById("confirm-ok") as FakeElement).dispatch("click");
    await shell.flush();
    expect(shell.simulatedIds).toEqual(["alert-follow"]);
  });
});

describe("shell renderer — designer entry auto-selects a widget (S32)", () => {
  it("opens the first widget on Designer entry instead of a blank pane", async () => {
    const shell = await bootedShell({ widgets: A11Y_WIDGETS, widgetDetail: a11yDetail });
    expect((shell.doc.getElementById("wd-empty") as FakeElement).hidden).toBe(false);

    shell.run('switchScreen("designer")');
    await shell.flush();

    expect(shell.run<{ id?: string } | null>("state.detail")?.id).toBe("w1");
    expect((shell.doc.getElementById("wd-body") as FakeElement).hidden).toBe(false);
    expect((shell.doc.getElementById("wd-empty") as FakeElement).hidden).toBe(true);
    const selected = shell.doc.querySelectorAll(".tile").find((tile) => tile.dataset.id === "w1");
    expect(selected?.getAttribute("aria-current")).toBe("true");
  });

  it("remembers the last-used widget for the next Designer entry", async () => {
    const shell = await bootedShell({ widgets: A11Y_WIDGETS, widgetDetail: a11yDetail });
    shell.run('switchScreen("designer")');
    await shell.flush();
    await shell.run<Promise<unknown>>('selectWidget("w2")');
    await shell.flush();

    shell.run('switchScreen("channels")');
    shell.run("state.detail = null; state.dirty = false");
    shell.run('switchScreen("designer")');
    await shell.flush();

    expect(shell.run<{ id?: string } | null>("state.detail")?.id).toBe("w2");
  });

  it("keeps the empty state when there are no widgets at all", async () => {
    const shell = await bootedShell({ widgets: [] });
    shell.run('switchScreen("designer")');
    await shell.flush();
    expect(shell.run("state.detail")).toBeNull();
    expect((shell.doc.getElementById("wd-empty") as FakeElement).hidden).toBe(false);
  });
});

describe("shell renderer — list tiles drop the size chip (S33)", () => {
  it("keeps sizes out of the list tiles and shows them only in the detail view", async () => {
    const shell = await bootedShell({ widgets: A11Y_WIDGETS, widgetDetail: a11yDetail });
    const tiles = shell.doc.querySelectorAll(".tile");
    expect(tiles).toHaveLength(3);
    for (const tile of tiles) {
      expect(tile.innerHTML).not.toContain("×");
      expect(tile.innerHTML).not.toContain('class="tchip"');
    }

    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();
    expect(shell.doc.getElementById("wd-size")?.textContent).toBe("200×80");
    expect(shell.doc.getElementById("wd-preview-size")?.textContent).toBe("200×80");
  });

  it("keeps the 'propio' chip on a custom design tile", async () => {
    const shell = await bootedShell({ widgets: OVERRIDE_WIDGETS, widgetDetail: overrideDetail });
    const tile = shell.doc
      .querySelectorAll(".tile")
      .find((entry) => entry.dataset.id === "w1") as FakeElement;
    expect(tile.innerHTML).toContain('<span class="tchip own">propio</span>');
  });
});


/* ── custom widget in the Designer (T14) ──────────────────────── */

const CUSTOM_WIDGETS: Array<Record<string, unknown>> = [
  {
    id: "custom",
    type: "custom",
    name: "Personalizado",
    description: "Selección libre de variables con el catálogo completo como guía.",
    hasOverride: false,
  },
];

function customEmptyDetail(): unknown {
  return {
    ok: true,
    detail: {
      type: "custom",
      id: "custom",
      name: "Personalizado",
      description: "Selección libre de variables con el catálogo completo como guía.",
      url: "http://localhost:8710/w/custom",
      source: "empty",
      designSystem: true,
      textSlots: [],
      options: [],
      config: {},
    },
  };
}

function customUploadedDetail(): unknown {
  return {
    ok: true,
    detail: {
      type: "custom",
      id: "custom",
      name: "Personalizado",
      description: "Selección libre de variables con el catálogo completo como guía.",
      size: { width: 320, height: 100 },
      url: "http://localhost:8710/w/custom",
      source: "override",
      designSystem: true,
      textSlots: [{ key: "title", label: "Título", default: "Hola" }],
      goal: "followers",
      options: [],
      config: {},
    },
  };
}

describe("shell renderer — custom widget in the Designer (T14)", () => {
  it("lists custom under its own Personalizado group with its Spanish name", async () => {
    const shell = await bootedShell({
      widgets: CUSTOM_WIDGETS,
      widgetDetail: customEmptyDetail,
    });
    const head = shell.doc
      .querySelectorAll(".group-head")
      .find((node) => node.innerHTML.includes("<span>Personalizado</span>"));
    expect(head).toBeDefined();
    expect(head?.getAttribute("aria-expanded")).toBe("false");
    const group = head?.closest(".group");
    const tile = group?.querySelectorAll(".tile").find((node) => node.dataset.id === "custom");
    expect(tile).toBeDefined();
    expect(tile?.innerHTML).toContain("Personalizado");
  });

  it("opens the fixed /w/custom URL with Spanish upload empty state and Copy/Open", async () => {
    const shell = await bootedShell({
      widgets: CUSTOM_WIDGETS,
      widgetDetail: customEmptyDetail,
    });
    await shell.run<Promise<unknown>>('selectWidget("custom")');
    await shell.flush();

    expect(shell.detailIds).toEqual(["custom"]);
    expect(shell.doc.getElementById("wd-title")?.textContent).toBe("Personalizado");
    expect(shell.doc.getElementById("wd-id")?.textContent).toBe("custom");
    expect(shell.doc.getElementById("wd-url")?.textContent).toBe(
      "http://localhost:8710/w/custom",
    );
    expect(shell.doc.getElementById("wd-desc")?.textContent).toContain("catálogo");

    const empty = shell.doc.getElementById("wd-custom-empty") as FakeElement;
    expect(empty.hidden).toBe(false);
    // Static Spanish copy lives in index.html (the vm DOM keeps ids/attrs only).
    const html = readFileSync(HTML_PATH, "utf8");
    expect(html).toContain("id=\"wd-custom-empty\"");
    expect(html).toContain("Personalizado no incluye un diseño propio");
    expect(html).toContain("Este widget necesita un template");
    expect((shell.doc.getElementById("wd-split") as FakeElement).hidden).toBe(true);
    expect((shell.doc.getElementById("wd-template") as FakeElement).hidden).toBe(false);
    expect((shell.doc.getElementById("wd-replace") as FakeElement).hidden).toBe(false);
    expect((shell.doc.getElementById("wd-reset") as FakeElement).hidden).toBe(false);
    expect((shell.doc.getElementById("wd-docs") as FakeElement).hidden).toBe(false);
    expect((shell.doc.getElementById("wd-custom-upload") as FakeElement).hidden).toBe(false);
    expect(shell.doc.getElementById("wd-source")?.textContent).toBe("Sin template");
    // The preview iframe must not request the missing /w/custom document.
    expect((shell.doc.getElementById("wd-preview") as FakeElement).src).not.toContain(
      "/w/custom",
    );

    shell.run(
      `window.isSecureContext = true; navigator.clipboard = { writeText: async (text) => { window.__copied = text; } }`,
    );
    (shell.doc.getElementById("wd-copy") as FakeElement).dispatch("click");
    await shell.flush();
    expect(shell.run<string>("window.__copied")).toBe("http://localhost:8710/w/custom");

    (shell.doc.getElementById("wd-open") as FakeElement).dispatch("click");
    await shell.flush();
    expect(shell.openedUrls[0]).toBe("http://localhost:8710/w/custom?v=1700000000000");
  });

  it("shows an uploaded custom design like a built-in (preview, settings, Save-when-dirty, reset)", async () => {
    const shell = await bootedShell({
      widgets: [{ ...(CUSTOM_WIDGETS[0] as Record<string, unknown>), hasOverride: true }],
      widgetDetail: customUploadedDetail,
    });
    await shell.run<Promise<unknown>>('selectWidget("custom")');
    await shell.flush();

    expect((shell.doc.getElementById("wd-custom-empty") as FakeElement).hidden).toBe(true);
    expect((shell.doc.getElementById("wd-split") as FakeElement).hidden).toBe(false);
    expect((shell.doc.getElementById("wd-settings-pane") as FakeElement).hidden).toBe(false);
    expect(shell.doc.getElementById("wd-source")?.textContent).toBe("Diseño propio");
    expect(shell.doc.getElementById("wd-size")?.textContent).toBe("320×100");
    expect((shell.doc.getElementById("wd-preview") as FakeElement).src).toContain(
      "http://localhost:8710/w/custom?demo=1",
    );

    const settings = shell.doc.getElementById("wd-settings") as FakeElement;
    const textInput = settings
      .querySelectorAll("input")
      .find((input) => input.dataset.textKey === "title") as FakeElement | undefined;
    expect(textInput).toBeDefined();
    expect(textInput?.value).toBe("Hola");
    textInput?.setAttribute("data-text-key", "title");
    const goalInput = settings
      .querySelectorAll("input")
      .find((input) => input.dataset.goalTarget === "1") as FakeElement | undefined;
    expect(goalInput).toBeDefined();
    goalInput?.setAttribute("data-goal-target", "1");

    const save = shell.doc.getElementById("wd-save") as FakeElement;
    expect(save.hidden).toBe(true);
    expect(shell.run<boolean>("state.dirty")).toBe(false);
    if (goalInput) {
      goalInput.value = "100";
      goalInput.dispatch("input");
    }
    if (textInput) {
      textInput.value = "Nuevo";
      textInput.dispatch("input");
    }
    expect(save.hidden).toBe(false);
    expect(shell.run<boolean>("state.dirty")).toBe(true);
    save.dispatch("click");
    await shell.flush();
    expect(shell.savedConfigs[0]).toMatchObject({
      id: "custom",
      config: { texts: { title: "Nuevo" } },
    });

    const reset = shell.doc.getElementById("wd-reset") as FakeElement;
    reset.dispatch("click");
    await shell.flush();
    expect((shell.doc.getElementById("confirm-modal") as FakeElement).hidden).toBe(false);
    (shell.doc.getElementById("confirm-ok") as FakeElement).dispatch("click");
    await shell.flush();
    expect(shell.resetIds).toEqual(["custom"]);
  });

  it("opens the generic custom docs guide (files, widget.json, variables/tokens, how it works)", async () => {
    const shell = await bootedShell({
      widgets: CUSTOM_WIDGETS,
      widgetDetail: customEmptyDetail,
      guide: () => ({
        ok: true,
        entries: [
          {
            variableId: "swc:last_follow.name",
            label: "Último seguidor",
            type: "string",
            guidance: "",
          },
        ],
      }),
    });
    await shell.run<Promise<unknown>>('selectWidget("custom")');
    await shell.flush();
    (shell.doc.getElementById("wd-docs") as FakeElement).dispatch("click");
    await shell.flush();

    const html = shell.doc.getElementById("docs-body")?.innerHTML ?? "";
    expect(html).toContain("Guía para un widget personalizado");
    expect(html).toContain("index.html");
    expect(html).toContain("style.css");
    expect(html).toContain("widget.js");
    expect(html).toContain("widget.json");
    expect(html).toContain("opcional");
    expect(html).toContain("Cómo usar las variables y tokens");
    expect(html).toContain("{{swc:last_follow.name}}");
    expect(html).toContain("Cómo hacer que tu diseño funcione");
    expect(html).toContain("http://localhost:8710/w/custom");
  });
});

/* ── structural: alerts group detail + docs (S34-S35) ─────────── */

/** Every built-in package: its widget type, manifest variables and dir name. */
function widgetPackages(): Array<{ dir: string; type: string; vars: string[] }> {
  const root = resolve(HERE, "../../widgets");
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const manifest = JSON.parse(
        readFileSync(resolve(root, entry.name, "widget.json"), "utf8"),
      ) as { type: string; variables?: string[] };
      return { dir: entry.name, type: manifest.type, vars: manifest.variables ?? [] };
    })
    .sort((a, b) => a.dir.localeCompare(b.dir));
}

describe("shell renderer — alerts group detail page (S34)", () => {
  it("lists 'Todas las alertas (en cola)' as its own entry in the Alertas group", async () => {
    const shell = await bootedShell({ widgets: A11Y_WIDGETS, widgetDetail: a11yDetail });
    const tile = shell.doc.querySelectorAll(".tile").find((t) => t.dataset.id === "alerts-group");
    expect(tile).toBeDefined();
    expect(tile?.innerHTML).toContain("Todas las alertas (en cola)");
    const alertsGroup = shell.doc
      .querySelectorAll(".group")
      .find((group) => (group.querySelector(".group-head")?.innerHTML ?? "").includes("<span>Alertas</span>"));
    expect(alertsGroup?.querySelectorAll(".tile").map((t) => t.dataset.id)).toEqual([
      "alerts-group",
      "w1",
    ]);
    // The group entry never counts as an extra widget nor gets a size chip.
    expect(shell.doc.getElementById("widget-count")?.textContent).toBe("2");
    expect(tile?.innerHTML).not.toContain("×");
  });

  it("opens the grouped alerts page with its own URL box and test controls", async () => {
    const shell = await bootedShell({ widgets: A11Y_WIDGETS, widgetDetail: a11yDetail });
    await shell.run<Promise<unknown>>('selectWidget("alerts-group")');
    await shell.flush();

    // The synthetic id never reaches the widgetDetail IPC.
    expect(shell.detailIds).toEqual([]);
    expect(shell.doc.getElementById("wd-title")?.textContent).toBe("Todas las alertas (en cola)");
    expect(shell.doc.getElementById("wd-url")?.textContent).toBe("http://localhost:8710/alerts");
    expect(shell.doc.getElementById("wd-desc")?.textContent).toBe(
      "Un solo enlace para las seis alertas, en cola.",
    );
    // Reuses the #wd-* detail structure: head visible, widget-only blocks hidden.
    expect((shell.doc.getElementById("wd-body") as FakeElement).hidden).toBe(false);
    expect((shell.doc.getElementById("wd-empty") as FakeElement).hidden).toBe(true);
    // L14: the preview card shows for the group too (only the settings pane is
    // widget-only), and its iframe loads the live queue page.
    expect((shell.doc.getElementById("wd-split") as FakeElement).hidden).toBe(false);
    expect((shell.doc.getElementById("wd-settings-pane") as FakeElement).hidden).toBe(true);
    expect((shell.doc.getElementById("wd-split") as FakeElement).classList.contains("is-group")).toBe(
      true,
    );
    expect((shell.doc.getElementById("wd-template") as FakeElement).hidden).toBe(true);
    expect((shell.doc.getElementById("wd-test") as FakeElement).hidden).toBe(true);
    expect((shell.doc.getElementById("wd-alert-tests") as FakeElement).hidden).toBe(false);
    expect((shell.doc.getElementById("wd-preview") as FakeElement).src).toBe(
      "http://localhost:8710/alerts?demo=1&t=1700000000000",
    );
    // Selecting the entry marks its tile like any other list entry.
    const tile = shell.doc.querySelectorAll(".tile").find((t) => t.dataset.id === "alerts-group");
    expect(tile?.getAttribute("aria-current")).toBe("true");
  });

  it("previews the live queue page in the detail iframe, following the demo/real switch (L14)", async () => {
    const shell = await bootedShell({ widgets: A11Y_WIDGETS, widgetDetail: a11yDetail });
    await shell.run<Promise<unknown>>('selectWidget("alerts-group")');
    await shell.flush();

    const frame = shell.doc.getElementById("wd-preview") as FakeElement;
    // Demo plumbing reused: the same base URL as the OBS box plus `?demo=1`.
    expect(frame.src).toBe("http://localhost:8710/alerts?demo=1&t=1700000000000");
    // Sized from the synthetic detail (the /alerts 480x160 stage) and fit-scaled.
    expect(frame.style.width).toBe("480px");
    expect(frame.style.height).toBe("160px");
    // The settings pane stays hidden: the group has no widget config.
    expect((shell.doc.getElementById("wd-settings") as FakeElement).children).toHaveLength(0);

    // The Real option reuses the same refresh path: same URL without `demo=1`.
    const modeGroup = shell.doc.getElementById("wd-preview-mode") as FakeElement;
    const real = shell.doc.createElement("button");
    real.dataset.mode = "real";
    modeGroup.append(real);
    modeGroup.dispatch("click", { target: real });
    await shell.flush();
    expect(shell.run<string>("state.previewMode")).toBe("real");
    expect(frame.src).toBe("http://localhost:8710/alerts?t=1700000000000");

    // The group has no widget of its own: the preview never seeds a sample event.
    await shell.tick(1000);
    expect(shell.simulatedIds).toEqual([]);
  });

  it("copies and opens the grouped URL from the detail page", async () => {
    const shell = await bootedShell({ widgets: A11Y_WIDGETS, widgetDetail: a11yDetail });
    await shell.run<Promise<unknown>>('selectWidget("alerts-group")');
    await shell.flush();
    shell.run(
      `window.isSecureContext = true; navigator.clipboard = { writeText: async (text) => { window.__copied = text; } }`,
    );
    (shell.doc.getElementById("wd-copy") as FakeElement).dispatch("click");
    await shell.flush();
    expect(shell.run<string>("window.__copied")).toBe("http://localhost:8710/alerts");
    expect(shell.doc.getElementById("toast-text")?.textContent).toBe("URL copiada");

    (shell.doc.getElementById("wd-demo") as FakeElement).dispatch("click");
    await shell.flush();
    expect(shell.openedUrls[0]).toBe("http://localhost:8710/alerts?demo=1&v=1700000000000");
  });

  it("returns to a regular widget detail with its preview and template blocks (PRESERVE)", async () => {
    const shell = await bootedShell({ widgets: A11Y_WIDGETS, widgetDetail: a11yDetail });
    await shell.run<Promise<unknown>>('selectWidget("alerts-group")');
    await shell.flush();
    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();

    expect(shell.doc.getElementById("wd-title")?.textContent).toBe("Alerta: nuevo seguidor");
    expect(shell.doc.getElementById("wd-url")?.textContent).toBe("http://localhost:8710/w/w1");
    expect((shell.doc.getElementById("wd-split") as FakeElement).hidden).toBe(false);
    expect((shell.doc.getElementById("wd-template") as FakeElement).hidden).toBe(false);
    expect((shell.doc.getElementById("wd-alert-tests") as FakeElement).hidden).toBe(true);
    expect((shell.doc.getElementById("wd-preview") as FakeElement).src).toContain(
      "http://localhost:8710/w/w1?demo=1",
    );
  });
});

describe("shell renderer — docs OBS guide and per-type examples (S35)", () => {
  it("leads with a step-by-step OBS guide carrying the real size and fixed URL", async () => {
    const shell = await bootedShell({ widgets: A11Y_WIDGETS, widgetDetail: a11yDetail });
    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();
    (shell.doc.getElementById("wd-docs") as FakeElement).dispatch("click");
    await shell.flush();

    const html = shell.doc.getElementById("docs-body")?.innerHTML ?? "";
    expect(html).toContain("<h3>Cómo agregarlo en OBS</h3>");
    expect(html).toContain("<ol class=\"docs-steps\">");
    expect(html).toContain("Fuentes → + → Navegador");
    expect(html).toContain("Browser Source");
    // The widget's real size (200x80 in this detail) fills the ancho/alto step.
    expect(html).toContain("<b>Ancho</b> <b>200</b>");
    expect(html).toContain("<b>Alto</b> <b>80</b>");
    expect(html).toContain("Desactivar cuando no esté visible");
    // The fixed OBS URL is printed verbatim (never the ?demo=1 preview link).
    expect(html).toContain("http://localhost:8710/w/w1");
    expect(html).not.toContain("demo=1");
    // Streamer content first, developer tokens after it.
    expect(html.indexOf("Cómo agregarlo en OBS")).toBeLessThan(html.indexOf("Tokens a colocar"));
    expect(html.indexOf("Cómo agregarlo en OBS")).toBeLessThan(html.indexOf("data-mk-text"));
    expect(html).toContain("Archivos a subir");
    expect(html).toContain("Cómo funciona");
    expect(html).not.toContain("<h4");
  });

  it("gives every widget type an index.html example in its own package shape", async () => {
    const shell = await bootedShell();
    const packages = widgetPackages();
    const byType = new Map<string, string>();
    for (const pkg of packages) {
      const example = shell.run<string>(`docsExampleHtml(${JSON.stringify(pkg.type)})`);
      byType.set(pkg.type, example);
      // Every token in the snippet is one the real package binds.
      for (const match of example.matchAll(/\{\{([^}]+)\}\}/g)) {
        const token = match[1] as string;
        const known =
          pkg.vars.includes(token) || pkg.vars.some((name) => token.startsWith(`${name}[`));
        expect(known, `${pkg.type}: unknown token ${token}`).toBe(true);
      }
    }

    // An alert example is an alert card, not the old mk-pill snippet.
    expect(byType.get("alert-follow")).toContain("mk-alert");
    expect(byType.get("alert-follow")).not.toContain("mk-pill");
    expect(byType.get("alert-follow")).toContain("last_follow.name");
    // Chat, goal, poll, pin and pill shapes follow their own packages.
    expect(byType.get("chat-overlay")).toContain("swc-chat-rows");
    expect(byType.get("chat-overlay")).toContain("last_chat.user");
    expect(byType.get("chat-overlay")).not.toContain("mk-alert");
    expect(byType.get("goal-followers")).toContain("mk-progress-v");
    expect(byType.get("goal-followers")).toContain("goal.followers.current");
    expect(byType.get("poll-overlay")).toContain("poll-card");
    expect(byType.get("pin-banner")).toContain("pin-card");
    expect(byType.get("pill-last-follower")).toContain("mk-pill");
    expect(new Set(byType.values()).size).toBeGreaterThanOrEqual(18);
  });

  it("escapes the description and the guide tokens it inserts", async () => {
    const shell = await bootedShell({
      widgets: A11Y_WIDGETS,
      widgetDetail: (id) => {
        const base = a11yDetail(id) as { ok: boolean; detail: Record<string, unknown> };
        if (base.ok) base.detail.description = "<img src=x onerror=alert(1)>";
        return base;
      },
      guide: () => ({ ok: true, entries: [{ variableId: "swc:last_follow.name<b>" }] }),
    });
    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();
    (shell.doc.getElementById("wd-docs") as FakeElement).dispatch("click");
    await shell.flush();

    const html = shell.doc.getElementById("docs-body")?.innerHTML ?? "";
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("{{swc:last_follow.name&lt;b&gt;}}");
  });

  it("still fills the size step when a detail carries no size", async () => {
    const shell = await bootedShell();
    const html = shell.run<string>(
      'docsObsSteps({ type: "alert-follow", id: "w1", name: "Alerta", size: undefined, url: "http://localhost:8710/w/w1" })',
    );
    expect(html).toContain("<h3>Cómo agregarlo en OBS</h3>");
    expect(html).toContain("la app mide tu diseño");
    expect(html).toContain("http://localhost:8710/w/w1");
    expect(html).not.toContain("NaN");
  });
});

/* ── per-widget docs modal completeness (T16, S7) ─────────────── */

const DOCS_GOAL_WIDGET: Array<Record<string, unknown>> = [
  {
    id: "goal-stream-kicks",
    type: "goal-stream-kicks",
    name: "Meta de Kicks",
    description: "Barra de progreso de la meta de Kicks.",
    size: { width: 232, height: 88 },
    hasOverride: false,
  },
];

function docsGoalDetail(): unknown {
  return {
    ok: true,
    detail: {
      type: "goal-stream-kicks",
      id: "goal-stream-kicks",
      name: "Meta de Kicks",
      description: "Barra de progreso de la meta de Kicks.",
      size: { width: 232, height: 88 },
      url: "http://localhost:8710/w/goal-stream-kicks",
      source: "builtin",
      designSystem: true,
      textSlots: [
        { key: "badgeText", label: "Etiqueta del badge", default: "STREAM KICKS GOAL" },
        { key: "remainingLabel", label: "Línea de restante", default: "to go" },
      ],
      goal: "kicks",
      options: [],
      config: {},
    },
  };
}

const GOAL_GUIDE = {
  ok: true,
  entries: [
    { variableId: "swc:goal.kicks.current", label: "Actual", type: "number", guidance: "" },
    { variableId: "swc:goal.kicks.target", label: "Meta", type: "number", guidance: "" },
    { variableId: "swc:goal.kicks.percent", label: "Porcentaje", type: "number", guidance: "" },
    { variableId: "swc:goal.kicks.remaining", label: "Restante", type: "number", guidance: "" },
  ],
};

function docsHtmlFromDecodedEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

 async function openDocsFor(shell: Harness): Promise<string> {
  (shell.doc.getElementById("wd-docs") as FakeElement).dispatch("click");
  await shell.flush();
  return shell.doc.getElementById("docs-body")?.innerHTML ?? "";
}

describe("shell renderer — per-widget docs modal completeness (T16/S7)", () => {
  it("renders a schema-correct widget.json example for the viewed type", async () => {
    const shell = await bootedShell({
      widgets: DOCS_GOAL_WIDGET,
      widgetDetail: docsGoalDetail,
      guide: () => GOAL_GUIDE,
    });
    await shell.run<Promise<unknown>>('selectWidget("goal-stream-kicks")');
    await shell.flush();
    const html = await openDocsFor(shell);

    expect(html).toContain("Ejemplo de widget.json");
    const pres = [...html.matchAll(/<pre>([\s\S]*?)<\/pre>/g)].map((match) => match[1] ?? "");
    // First block is the index.html example, second is widget.json.
    expect(pres.length).toBeGreaterThanOrEqual(2);
    const manifestJson = docsHtmlFromDecodedEntities(pres[1] ?? "");
    const parsed = JSON.parse(manifestJson) as {
      type?: string;
      size?: { width?: number; height?: number };
      config?: { texts?: Record<string, { label?: string; default?: string }> };
    };
    expect(parsed.type).toBe("goal-stream-kicks");
    expect(parsed.size).toEqual({ width: 232, height: 88 });
    expect(parsed.config?.texts).toEqual({
      badgeText: { label: "Etiqueta del badge", default: "STREAM KICKS GOAL" },
      remainingLabel: { label: "Línea de restante", default: "to go" },
    });
    // The real manifest parser accepts the rendered example unchanged.
    const normalized = parseManifest(manifestJson);
    expect(normalized.type).toBe("goal-stream-kicks");
    expect(normalized.size).toEqual({ width: 232, height: 88 });
    expect(Object.keys(normalized.config?.texts ?? {}).sort()).toEqual([
      "badgeText",
      "remainingLabel",
    ]);
    // No slots invented from another widget type.
    expect(manifestJson).not.toContain("followHeadline");
  });

  it("lists the concrete text slots of the viewed type and its config.texts entries", async () => {
    const shell = await bootedShell({
      widgets: DOCS_GOAL_WIDGET,
      widgetDetail: docsGoalDetail,
      guide: () => GOAL_GUIDE,
    });
    await shell.run<Promise<unknown>>('selectWidget("goal-stream-kicks")');
    await shell.flush();
    const html = await openDocsFor(shell);

    expect(html).toContain("Textos editables");
    expect(html).toContain("badgeText");
    expect(html).toContain("Etiqueta del badge");
    expect(html).toContain("STREAM KICKS GOAL");
    expect(html).toContain("remainingLabel");
    expect(html).toContain("Línea de restante");
    expect(html).toContain("config.texts");
    expect(html).not.toContain("followHeadline");
  });

  it("says when the viewed type has no declared text slots or goal tokens", async () => {
    const shell = await bootedShell({
      widgets: A11Y_WIDGETS,
      widgetDetail: (id) => {
        if (id !== "w1") return a11yDetail(id);
        const base = a11yDetail(id) as { ok: boolean; detail: Record<string, unknown> };
        base.detail.textSlots = [];
        return base;
      },
      guide: () => ({
        ok: true,
        entries: [
          { variableId: "swc:last_follow.name", label: "Nombre", type: "string", guidance: "" },
        ],
      }),
    });
    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();
    const html = await openDocsFor(shell);

    expect(html).toContain("no declara textos editables");
    expect(html).toContain("no usa tokens de meta");
    expect(html).not.toContain("{{swc:goal.");
  });

  it("shows the goal section with the concrete swc:goal.* tokens of the viewed type", async () => {
    const shell = await bootedShell({
      widgets: DOCS_GOAL_WIDGET,
      widgetDetail: docsGoalDetail,
      guide: () => GOAL_GUIDE,
    });
    await shell.run<Promise<unknown>>('selectWidget("goal-stream-kicks")');
    await shell.flush();
    const html = await openDocsFor(shell);

    expect(html).toContain("Meta del widget");
    for (const token of [
      "swc:goal.kicks.current",
      "swc:goal.kicks.target",
      "swc:goal.kicks.percent",
      "swc:goal.kicks.remaining",
    ]) {
      expect(html, token).toContain(`{{${token}}}`);
    }
    expect(html).toContain("config.goal");
    expect(html).not.toContain("swc:goal.subs.");
  });

  it("renders every mapped code, why and fix in the common-errors table from errors.ts", async () => {
    const escape = (value: string): string =>
      value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    const shell = await bootedShell({
      widgets: A11Y_WIDGETS,
      widgetDetail: a11yDetail,
    });
    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();
    const html = await openDocsFor(shell);

    expect(html).toContain("Errores comunes");
    expect(html).toContain('class="docs-errors"');
    for (const [code, entry] of Object.entries(ERROR_EXPLANATIONS)) {
      expect(html, `${code} code`).toContain(`<code>${escape(code)}</code>`);
      expect(html, `${code} why`).toContain(escape(entry.why));
      expect(html, `${code} fix`).toContain(escape(entry.fix));
    }
  });

  it("escapes hostile error explanations rendered in the common-errors table", async () => {
    const shell = await bootedShell({
      widgets: A11Y_WIDGETS,
      widgetDetail: a11yDetail,
    });
    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();
    shell.run(
      `window.__SWC_ERROR_EXPLANATIONS = { evil_code: { why: "<img src=x onerror=alert(1)>", fix: "<b>arreglalo</b>" } }`,
    );
    const html = await openDocsFor(shell);

    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<b>arreglalo</b>");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("&lt;b&gt;arreglalo&lt;/b&gt;");
  });
});

describe("shell renderer — hardening: HTML interpolation escaping (S38)", () => {
  it("keeps hostile widget-save issues inert and still wraps tokens", async () => {
    const shell = await bootedShell({
      widgets: A11Y_WIDGETS,
      widgetDetail: a11yDetail,
      widgetSaveIssues: [
        { message: '<img src=x onerror=alert(1)> {{swc:last_follow.name}}' },
      ],
    });
    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();
    (shell.doc.getElementById("wd-save") as FakeElement).dispatch("click");
    await shell.flush();

    const issues = shell.doc.getElementById("wd-issues") as FakeElement;
    expect(issues.hidden).toBe(false);
    expect(issues.innerHTML).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(issues.innerHTML).not.toContain("<img src=x");
    // The token highlight still wraps the (already escaped) token text.
    expect(issues.innerHTML).toContain('<span class="token">{{swc:last_follow.name}}</span>');
  });

  it("renders widget option labels as text while keeping normal labels", async () => {
    const shell = await bootedShell({
      widgets: A11Y_WIDGETS,
      widgetDetail: (id) => {
        const base = a11yDetail(id) as { ok: boolean; detail: Record<string, unknown> };
        if (base.ok) {
          base.detail.options = [
            { key: "title", type: "text", value: "Mi meta", label: "Etiqueta" },
            { key: "evil", type: "text", value: "", label: '<img src=x onerror=alert(1)>' },
          ];
        }
        return base;
      },
    });
    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();

    const settings = shell.doc.getElementById("wd-settings") as FakeElement;
    // No node in the settings form carries the hostile label as markup.
    for (const node of settings.querySelectorAll(".field")) {
      expect(node.innerHTML).not.toContain("<img src=x");
    }
    const labels = settings.querySelectorAll(".field").map((node) => node.textContent);
    expect(labels).toContain("Etiqueta");
    expect(labels).toContain('<img src=x onerror=alert(1)>');
    // The inputs are still appended under their labels (PRESERVE).
    const evil = settings
      .querySelectorAll(".field")
      .find((node) => node.textContent === '<img src=x onerror=alert(1)>');
    expect(evil?.querySelectorAll("input")).toHaveLength(1);
  });
});

describe("shell renderer — plain-language validation errors (S6/T15)", () => {
  const escape = (value: string): string =>
    value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  it("renders each mapped code's why + fix as primary and keeps code/message as debug detail", async () => {
    const failures = Object.entries(ERROR_EXPLANATIONS).map(([code, entry]) => ({
      code,
      message: `Technical detail for ${code}`,
      why: entry.why,
      fix: entry.fix,
    }));
    const shell = await bootedShell({
      widgets: A11Y_WIDGETS,
      widgetDetail: a11yDetail,
      widgetSaveIssues: failures,
    });
    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();
    (shell.doc.getElementById("wd-save") as FakeElement).dispatch("click");
    await shell.flush();

    const box = shell.doc.getElementById("wd-issues") as FakeElement;
    expect(box.hidden).toBe(false);
    const html = box.innerHTML;
    expect(html).toContain("No se pudo aplicar el cambio.");
    expect(html).toContain('class="issue-why"');
    expect(html).toContain('class="issue-fix"');
    expect(html).toContain('class="issue-debug"');
    for (const [code, entry] of Object.entries(ERROR_EXPLANATIONS)) {
      expect(html, `${code} why`).toContain(escape(entry.why));
      expect(html, `${code} fix`).toContain(escape(entry.fix));
      // The plain-language why leads; the raw technical message is secondary.
      expect(html.indexOf(escape(entry.why)), `${code} why before debug`).toBeLessThan(
        html.indexOf(`Technical detail for ${code}`),
      );
      expect(html).toContain(code);
    }
  });

  it("falls back to the raw message for an unmapped code instead of inventing an explanation", async () => {
    const shell = await bootedShell({
      widgets: A11Y_WIDGETS,
      widgetDetail: a11yDetail,
      widgetSaveIssues: [{ code: "totally_unknown_code", message: "Falla técnica cruda: xyz" }],
    });
    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();
    (shell.doc.getElementById("wd-save") as FakeElement).dispatch("click");
    await shell.flush();

    const html = (shell.doc.getElementById("wd-issues") as FakeElement).innerHTML;
    expect(html).toContain("No se pudo aplicar el cambio.");
    expect(html).toContain("Falla técnica cruda: xyz");
    expect(html).toContain("totally_unknown_code");
    expect(html).not.toContain("Cómo arreglarlo:");
  });

  it("renders a non-empty fallback when a failure carries no message or code", async () => {
    const shell = await bootedShell({
      widgets: A11Y_WIDGETS,
      widgetDetail: a11yDetail,
      widgetSaveIssues: [{}],
    });
    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();
    (shell.doc.getElementById("wd-save") as FakeElement).dispatch("click");
    await shell.flush();

    const box = shell.doc.getElementById("wd-issues") as FakeElement;
    expect(box.hidden).toBe(false);
    const html = box.innerHTML;
    // The heading is always present; the fallback must live in its own issue-why paragraph.
    expect(html).toContain("<b>No se pudo aplicar el cambio.</b>");
    expect(html).toContain('<ul class="issues"><li class="issue">');
    const fallback = /<p class="issue-why">([^<]*)<\/p>/.exec(html)?.[1]?.trim() ?? "";
    expect(fallback).not.toBe("");
    expect(fallback).toBe("No se pudo aplicar el cambio.");
  });

  it("renders the why + fix when a template upload is rejected", async () => {
    const shell = await bootedShell({
      widgets: A11Y_WIDGETS,
      widgetDetail: a11yDetail,
      pickDesignFolderResult: {
        ok: true,
        name: "mi-diseno",
        files: {
          html: "<p>x</p>",
          manifest: '{"type":"alert-follow","size":{"width":200,"height":80}}',
        },
      },
      replaceDesignIssues: [
        {
          code: "unknown_event",
          message: 'Unknown data-swc-anim event "nope"',
          why: "El template usa data-swc-anim con un evento que no existe.",
          fix: "Cambiá el valor por un evento soportado.",
        },
      ],
    });
    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();
    (shell.doc.getElementById("wd-replace") as FakeElement).dispatch("click");
    await shell.flush();

    const box = shell.doc.getElementById("wd-issues") as FakeElement;
    expect(box.hidden).toBe(false);
    const html = box.innerHTML;
    expect(html).toContain("El template usa data-swc-anim con un evento que no existe.");
    expect(html).toContain("Cambiá el valor por un evento soportado.");
    expect(html).toContain("Unknown data-swc-anim event &quot;nope&quot;");
    expect(html).toContain("unknown_event");
  });

  it("renders why + fix when the folder picker rejects the chosen folder", async () => {
    const shell = await bootedShell({
      widgets: A11Y_WIDGETS,
      widgetDetail: a11yDetail,
      pickDesignFolderResult: {
        ok: false,
        code: "missing_html",
        message: "no index.html in the design folder",
        why: "La carpeta no tiene un index.html utilizable.",
        fix: "Elegí la carpeta que contiene index.html directamente.",
      },
    });
    await shell.run<Promise<unknown>>('selectWidget("w1")');
    await shell.flush();
    (shell.doc.getElementById("wd-replace") as FakeElement).dispatch("click");
    await shell.flush();

    const html = (shell.doc.getElementById("wd-issues") as FakeElement).innerHTML;
    expect(html).toContain("No se pudo aplicar el cambio.");
    expect(html).toContain("La carpeta no tiene un index.html utilizable.");
    expect(html).toContain("Elegí la carpeta que contiene index.html directamente.");
    expect(html).toContain("missing_html");
  });
});
