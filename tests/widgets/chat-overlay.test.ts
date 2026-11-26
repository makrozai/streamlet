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
