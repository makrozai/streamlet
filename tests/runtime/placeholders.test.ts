/**
 * Placeholder rendering (owner bug fix): rendered widget output must NEVER
 * contain visible token text. From the moment the page paints (before any
 * snapshot/event) every binding target — text nodes, attribute values,
 * `[N].field` accessors and asset (css/js) text — shows the placeholder (empty
 * string by default), never `{{swc:...}}`, never `undefined`. The bridge owns
 * this at LOAD time (createBridge), not only at init(): a late or missing
 * init() must never leave raw tokens on screen.
 */

import { describe, expect, it } from "vitest";

import type { BindingTable } from "../../src/compiler/compile.js";
import { createBridge } from "../../src/runtime/bridge-core.js";
import { asTextNode, el, text, FakeDocument, FakeElement, FakeTextNode } from "./helpers/fake-dom.js";
import { fakeEventSourceFactory } from "./helpers/fake-event-source.js";
import { eventEnvelope, snapshotEnvelope, streamEvent } from "./fixtures.js";

const TABLE: BindingTable = {
  widgetType: "custom",
  size: { width: 1, height: 1 },
  bindings: {
    "swc:last_follow.name": [{ kind: "text", key: "name" }],
    "swc:list.donors[0].name": [{ kind: "text", key: "donor" }],
    "swc:last_chat.user": [{ kind: "attribute", key: "rows", attribute: "data-user" }],
    "swc:last_chat.badges[0].image_url": [
      { kind: "attribute", key: "rows", attribute: "data-b0-src" },
    ],
    "swc:last_follow.avatar": [
      { kind: "asset", file: "style.css" },
      { kind: "asset", file: "index.html" },
    ],
    "swc:last_sub.name": [{ kind: "asset", file: "widget.js" }],
    "swc:unknown.id": [{ kind: "text", key: "weird" }],
  },
  animations: [],
};

function tokenRichFixture(): { doc: FakeDocument; root: FakeElement } {
  const root = el("html", {}, [
    el("head", {}, [
      el("style", { "data-swc-asset": "style.css" }, [
        text('.x { background: url("{{swc:last_follow.avatar}}"); }'),
      ]),
      el("style", {}, [text(".inline { color: {{swc:last_follow.avatar}}; }")]),
    ]),
    el("body", {}, [
      el("div", { "data-swc-key": "name" }, [text("{{swc:last_follow.name}}")]),
      el(
        "ol",
        {
          "data-swc-key": "rows",
          "data-user": "{{swc:last_chat.user}}",
          "data-b0-src": "{{swc:last_chat.badges[0].image_url}}",
        },
        [el("li", {}, [text("hi")])],
      ),
      el("li", { "data-swc-key": "donor" }, [text("{{swc:list.donors[0].name}}")]),
      el("span", { "data-swc-key": "weird" }, [text("{{swc:unknown.id}}")]),
      el("script", { "data-swc-asset": "widget.js" }, [
        text('var n = "{{swc:last_sub.name}}";'),
      ]),
      el("script", { id: "swc-binding-table" }, [text(JSON.stringify(TABLE))]),
    ]),
  ]);
  return { doc: new FakeDocument(root), root };
}

/** Every string a viewer can see: text nodes and attribute values. */
function visibleStrings(root: FakeElement): string[] {
  const out: string[] = [];
  const walk = (node: FakeElement | FakeTextNode): void => {
    if (node instanceof FakeTextNode) {
      out.push(node.nodeValue ?? "");
      return;
    }
    for (const name of node.attributeNames()) out.push(node.getAttribute(name) ?? "");
    for (const child of node.childNodes) walk(child);
  };
  walk(root);
  return out;
}

function findByKey(root: FakeElement, key: string): FakeElement {
  const walk = (node: FakeElement): FakeElement | undefined => {
    if (node.getAttribute("data-swc-key") === key) return node;
    for (const child of node.childNodes) {
      if (child instanceof FakeElement) {
        const hit = walk(child);
        if (hit) return hit;
      }
    }
    return undefined;
  };
  const found = walk(root);
  if (!found) throw new Error(`no element with data-swc-key="${key}"`);
  return found;
}

function collectTexts(root: FakeElement): string[] {
  const out: string[] = [];
  const walk = (node: FakeElement): void => {
    for (const child of node.childNodes) {
      if (child instanceof FakeElement) walk(child);
      else out.push(child.nodeValue ?? "");
    }
  };
  walk(root);
  return out;
}

describe("placeholder rendering (no visible tokens)", () => {
  it("clears every binding target at load, before init() and before any envelope", () => {
    const { doc, root } = tokenRichFixture();
    const harness = fakeEventSourceFactory();

    // No init() call: a late or missing init must never leave tokens on screen.
    createBridge({ doc, eventSourceFactory: harness.factory });

    for (const value of visibleStrings(root)) {
      expect(value, `visible token text: ${value}`).not.toContain("{{");
    }
    const rows = findByKey(root, "rows");
    expect(rows.getAttribute("data-user")).toBe("");
    expect(rows.getAttribute("data-b0-src")).toBe("");
  });

  it("placeholders at load also cover asset text (css/js) and unknown swc ids", () => {
    const { doc, root } = tokenRichFixture();
    createBridge({ doc, eventSourceFactory: fakeEventSourceFactory().factory });

    const all = collectTexts(root).join("\n");
    expect(all).not.toContain("{{");
    // Unknown swc ids render the placeholder too — never the token.
    expect(asTextNode(findByKey(root, "weird").childNodes[0]).nodeValue).toBe("");
  });

  it("init() without envelopes keeps placeholders, then data fills real values", () => {
    const { doc, root } = tokenRichFixture();
    const harness = fakeEventSourceFactory();
    const bridge = createBridge({ doc, eventSourceFactory: harness.factory });
    bridge.init({ busUrl: "/live", channelId: "chan-1" });

    for (const value of visibleStrings(root)) {
      expect(value, `visible token text: ${value}`).not.toContain("{{");
    }

    harness.last().emit(
      "snapshot",
      snapshotEnvelope("chan-1", {}, {
        follow: streamEvent("follow", { actor: { name: "ana", avatar: "https://img/a.png" } }),
      }),
    );
    expect(asTextNode(findByKey(root, "name").childNodes[0]).nodeValue).toBe("ana");

    harness.last().emit(
      "event",
      eventEnvelope(
        "chan-1",
        streamEvent("chat", { actor: { name: "caro" }, payload: { content: "hi" } }),
      ),
    );
    const rows = findByKey(root, "rows");
    expect(rows.getAttribute("data-user")).toBe("caro");
    bridge.destroy();
  });
});
