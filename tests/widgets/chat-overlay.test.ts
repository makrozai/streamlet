/**
 * Chat overlay built-in design (T11) — structure and contract tests.
 *
 * These tests pin the compile contract of `widgets/chat-overlay/`: the
 * package compiles cleanly as a `chat-overlay`, its binding table references
 * every `swc:last_chat.*` id the type requires (badges through their
 * `[N].field` accessors, plus the keyword hook), the design subscribes to the
 * chat and keyword hooks, and the compiled document is a self-contained widget
 * that keeps the bridge placeholder (external image/font refs are https,
 * never local files). Visual quality is reviewed by a human, not asserted
 * here.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { getWidgetType } from "../../src/catalog/widget-types.js";
import { getVariable } from "../../src/catalog/variables.js";
import {
  BRIDGE_PLACEHOLDER,
  compileWidget,
  type CompileResult,
} from "../../src/compiler/compile.js";
import { parseManifest, type WidgetManifest } from "../../src/compiler/manifest.js";

const WIDGET_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "widgets",
  "chat-overlay",
);

const CHAT_IDS = [
  "swc:last_chat.user",
  "swc:last_chat.content",
  "swc:last_chat.color",
  "swc:last_chat.badges",
  "swc:last_chat.at",
];

interface DesignFiles {
  html: string;
  css: string;
  js: string;
}

function loadDesign(): DesignFiles {
  return {
    html: readFileSync(join(WIDGET_DIR, "index.html"), "utf8"),
    css: readFileSync(join(WIDGET_DIR, "style.css"), "utf8"),
    js: readFileSync(join(WIDGET_DIR, "widget.js"), "utf8"),
  };
}

function loadManifest(): WidgetManifest {
  return parseManifest(readFileSync(join(WIDGET_DIR, "widget.json"), "utf8"));
}

function compilePackage(): CompileResult {
  return compileWidget({ design: loadDesign(), manifest: loadManifest() });
}

/** Base catalog ids referenced by the binding table (accessors stripped). */
function boundBaseIds(out: CompileResult): Set<string> {
  const bases = new Set<string>();
  for (const id of Object.keys(out.bindingTable.bindings)) {
    bases.add(id.replace(/\[\d+\](\.[a-z0-9_]+)?$/, ""));
  }
  return bases;
}

// ── Minimal DOM harness for the wall's own JS (no jsdom, no dependencies) ────

class WallText {
  readonly nodeType = 3;
  parentNode: WallElement | null = null;
  constructor(public nodeValue: string) {}
  get textContent(): string {
    return this.nodeValue;
  }
}

class WallFragment {
  readonly childNodes: Array<WallElement | WallText> = [];
  appendChild(node: WallElement | WallText): WallElement | WallText {
    this.childNodes.push(node);
    return node;
  }
}

class WallElement {
  readonly nodeType = 1;
  className = "";
  parentNode: WallElement | null = null;
  readonly childNodes: Array<WallElement | WallText | WallFragment> = [];
  readonly style: Record<string, string> = {};
  scrollTop = 0;
  scrollHeight = 0;
  readonly #attrs = new Map<string, string>();
  readonly #classes = new Set<string>();
  readonly #listeners = new Map<string, Set<() => void>>();

  readonly classList = {
    contains: (name: string): boolean => this.#classes.has(name),
    add: (name: string): void => {
      this.#classes.add(name);
    },
  };

  constructor(readonly tagName: string) {}

  get children(): Array<WallElement | WallText | WallFragment> {
    return this.childNodes;
  }

  get firstElementChild(): WallElement | null {
    return this.childNodes.find((n): n is WallElement => n instanceof WallElement) ?? null;
  }

  get textContent(): string {
    return this.childNodes
      .map((n) => (n instanceof WallFragment ? "" : n.textContent))
      .join("");
  }

  set textContent(value: string) {
    const node = new WallText(value);
    node.parentNode = this;
    this.childNodes.length = 0;
    this.childNodes.push(node);
  }

  getAttribute(name: string): string | null {
    return this.#attrs.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.#attrs.set(name, value);
  }

  addEventListener(type: string, fn: () => void): void {
    const set = this.#listeners.get(type) ?? new Set<() => void>();
    set.add(fn);
    this.#listeners.set(type, set);
  }

  appendChild(node: WallElement | WallText | WallFragment): WallElement | WallText | WallFragment {
    if (node instanceof WallFragment) {
      for (const child of node.childNodes) {
        child.parentNode = this;
        this.childNodes.push(child);
      }
      return node;
    }
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }

  removeChild(node: WallElement | WallText | WallFragment): void {
    const at = this.childNodes.indexOf(node);
    if (at >= 0) this.childNodes.splice(at, 1);
  }

  replaceChild(next: WallElement | WallText, prev: WallElement | WallText): void {
    const at = this.childNodes.indexOf(prev);
    if (at >= 0) {
      next.parentNode = this;
      this.childNodes[at] = next;
    }
  }

  querySelector(selector: string): WallElement | null {
    const want = selector.startsWith(".") ? selector.slice(1) : null;
    const walk = (node: WallElement): WallElement | null => {
      for (const child of node.childNodes) {
        if (!(child instanceof WallElement)) continue;
        const classes = child.className.split(/\s+/);
        if (want !== null && classes.includes(want)) return child;
        const nested = walk(child);
        if (nested) return nested;
      }
      return null;
    };
    return walk(this);
  }
}

class WallDocument {
  constructor(readonly root: WallElement) {}

  getElementById(id: string): WallElement | null {
    const walk = (node: WallElement): WallElement | null => {
      if (node.getAttribute("id") === id) return node;
      for (const child of node.childNodes) {
        if (child instanceof WallElement) {
          const hit = walk(child);
          if (hit) return hit;
        }
      }
      return null;
    };
    return walk(this.root);
  }

  createElement(tagName: string): WallElement {
    return new WallElement(tagName);
  }

  createTextNode(value: string): WallText {
    return new WallText(value);
  }

  createDocumentFragment(): WallFragment {
    return new WallFragment();
  }
}

class WallMutationObserver {
  constructor(readonly callback: () => void) {}
  observe(): void {
    // The fallback feed is exercised through its seeding call; live mutation
    // delivery is not needed to assert what the wall paints.
  }
}

interface WallHarness {
  rows: WallElement;
  doc: WallDocument;
  runWidget(): void;
  rowTexts(): string[];
}

function wallHarness(mirrorAttrs: Record<string, string>): WallHarness {
  const rows = new WallElement("ol");
  rows.className = "rows";
  rows.setAttribute("id", "swc-chat-rows");
  for (const [name, value] of Object.entries(mirrorAttrs)) rows.setAttribute(name, value);
  const hint = new WallElement("li");
  hint.className = "hint";
  hint.textContent = "Chat messages will appear here";
  rows.appendChild(hint);

  const doc = new WallDocument(rows);
  return {
    rows,
    doc,
    runWidget(): void {
      const sandbox = {
        window: { swc: { on() {} } },
        document: doc,
        MutationObserver: WallMutationObserver,
      };
      runInNewContext(readFileSync(join(WIDGET_DIR, "widget.js"), "utf8"), sandbox);
    },
    rowTexts(): string[] {
      return rows.childNodes
        .filter(
          (n): n is WallElement =>
            n instanceof WallElement && n.className.split(/\s+/).includes("row"),
        )
        .map((row) => row.textContent);
    },
  };
}

const RAW_MIRROR = {
  "data-user": "{{swc:last_chat.user}}",
  "data-content": "{{swc:last_chat.content}}",
  "data-color": "{{swc:last_chat.color}}",
  "data-at": "{{swc:last_chat.at}}",
  "data-b0-src": "{{swc:last_chat.badges[0].image_url}}",
  "data-b0-name": "{{swc:last_chat.badges[0].name}}",
};

describe("chat-overlay widget package", () => {
  it("compiles via compileWidget without errors as a 420x720 chat-overlay", () => {
    const manifest = loadManifest();
    expect(manifest.type).toBe("chat-overlay");
    expect(manifest.size).toEqual({ width: 420, height: 720 });

    const type = getWidgetType("chat-overlay");
    expect(type).toBeDefined();
    expect(manifest.variables).toEqual([...(type?.requiredVariables ?? [])]);

    const out = compilePackage(); // a CompileError fails this test
    expect(out.bindingTable.widgetType).toBe("chat-overlay");
    expect(out.bindingTable.size).toEqual({ width: 420, height: 720 });
    expect(out.assets).toEqual(["style.css", "widget.js"]);
  });

  it("binding table references every swc:last_chat.* id, badges via accessors", () => {
    const out = compilePackage();
    const bound = boundBaseIds(out);
    for (const id of CHAT_IDS) {
      expect(bound.has(id), `binding ${id} referenced`).toBe(true);
    }

    // Badge entries expose name / badge_type / image_url through [N].field.
    const exact = new Set(Object.keys(out.bindingTable.bindings));
    for (const field of ["image_url", "name"]) {
      expect(exact.has(`swc:last_chat.badges[0].${field}`)).toBe(true);
      expect(exact.has(`swc:last_chat.badges[3].${field}`)).toBe(true);
    }

    // Every declared binding target points at a real element identity.
    for (const targets of Object.values(out.bindingTable.bindings)) {
      for (const target of targets) {
        expect(["text", "attribute"]).toContain(target.kind);
        expect(target.key).toBeTruthy();
        expect(out.html).toContain(`data-swc-key="${target.key}"`);
      }
    }
  });

  it("references the hooks literally: swc:on.keyword anim, chat+keyword subscriptions", () => {
    const out = compilePackage();

    // The keyword hook rides the binding table as a data-swc-anim animation
    // (literal identity: the anim event maps to the catalog id swc:on.keyword).
    const keyword = out.bindingTable.animations.filter((a) => a.event === "keyword");
    expect(keyword.length).toBeGreaterThan(0);
    for (const anim of keyword) {
      expect(anim.key).toBeTruthy();
      expect(out.html).toContain(`data-swc-key="${anim.key}"`);
    }
    expect(out.html).toContain('data-swc-anim="keyword"');
    expect(getVariable("swc:on.keyword")?.type).toBe("event");

    // Design JS subscribes to the per-message chat hook and the keyword hook.
    expect(out.html).toContain('swc.on("chat"');
    expect(out.html).toContain('swc.on("keyword"');

    // Preferred form (amendment T11b): a binding table can reference swc:on.chat
    // through data-swc-anim="chat". The shipped design keeps its keyword-only
    // markup (widgets/ is frozen for this amendment), so the capability is
    // pinned here for when the wall declares its own chat animation.
    const probe = compileWidget({
      design: { html: `<b data-swc-anim="chat">x</b>` },
      manifest: { type: "custom", size: { width: 1, height: 1 } },
    });
    expect(probe.bindingTable.animations.map((a) => a.event)).toEqual(["chat"]);
    expect(probe.html).toContain('data-swc-anim="chat"');
    expect(getVariable("swc:on.chat")?.type).toBe("event");
  });

  it("is self-contained: https refs only, no local file refs, bridge kept", () => {
    const out = compilePackage();

    expect(out.html).toContain(BRIDGE_PLACEHOLDER);
    expect(out.html).toContain("files.kick.com/emotes/");

    // Every src/href is an https ref or a swc: binding token — never a local
    // file reference.
    const refs = [...out.html.matchAll(/\b(?:src|href)="([^"]*)"/g)].map((m) => m[1] ?? "");
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      if (ref === "") continue;
      const allowed =
        ref.startsWith("https://") ||
        ref.startsWith("{{swc:") ||
        ref.startsWith("#");
      expect(allowed, `ref "${ref}" must be https, a swc: token, or a fragment`).toBe(true);
    }
    expect(out.html).not.toMatch(/\b(?:src|href)="(?:file:|\.|\.\.|[A-Za-z]:|\/)/);
  });
});

describe("chat wall seeding (owner bug: no visible token text)", () => {
  it("never paints a row from unresolved mirror attributes", () => {
    // Reproduction: the wall seeds its first row from the list element's
    // rendered data-* attributes. If those still hold raw template tokens
    // (late or missing bridge init), the row must not show them.
    const wall = wallHarness(RAW_MIRROR);
    wall.runWidget();
    for (const text of wall.rowTexts()) {
      expect(text, `row leaked token text: ${text}`).not.toContain("{{");
    }
  });

  it("seeds nothing from empty mirrors and renders real rows from values", () => {
    const wall = wallHarness({
      "data-user": "",
      "data-content": "",
      "data-color": "",
      "data-at": "",
      "data-b0-src": "",
      "data-b0-name": "",
    });
    wall.runWidget();
    expect(wall.rowTexts()).toHaveLength(0);

    const filled = wallHarness({
      "data-user": "caro",
      "data-content": "hello",
      "data-color": "#123456",
      "data-at": "2026-11-26T12:00:00.000Z",
      "data-b0-src": "https://files.kick.com/badges/mod",
      "data-b0-name": "mod",
    });
    filled.runWidget();
    const rows = filled.rowTexts();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("caro");
    expect(rows[0]).toContain("hello");
    expect(rows[0]).not.toContain("{{");
  });
});
