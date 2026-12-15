/**
 * Hardening pass (audit T7 / S37-S38).
 *
 * S37: the Electron renderer ships a Content-Security-Policy meta tag that
 * silences Electron's "Insecure Content-Security-Policy" warning (no
 * 'unsafe-eval', no remote script sources) without breaking the file:// shell
 * (styles, Poppins fonts, logo, vendor/motion.js + app.js), the local font and
 * avatar loads, or the `http://localhost:<port>` preview iframes; the widget
 * server sends its own CSP header derived from what widgets actually load
 * (inline design-system CSS + widget.js/bridge scripts, /fonts, the Kick emote
 * CDN + badges/avatars, the same-origin SSE stream).
 *
 * S38: the docs tokens stay escaped and the remaining HTML interpolations
 * (group head, widget option labels) never inject markup.
 *
 * src/ui/{index.html,app.js} and src/server/widget-server.ts are the exact
 * artifacts Electron ships, so these rules are pinned by reading those files.
 */

import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const HTML = readFileSync(resolve(HERE, "../../src/ui/index.html"), "utf8");
const APP = readFileSync(resolve(HERE, "../../src/ui/app.js"), "utf8");
const CSS = readFileSync(resolve(HERE, "../../src/ui/styles.css"), "utf8");
const SERVER = readFileSync(resolve(HERE, "../../src/server/widget-server.ts"), "utf8");

function cspMetaContents(html: string): string[] {
  const out: string[] = [];
  const re = /<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/gi;
  for (const match of html.matchAll(re)) {
    const tag = match[0];
    const content = /content="([^"]*)"/i.exec(tag)?.[1] ?? /content='([^']*)'/i.exec(tag)?.[1];
    if (content !== undefined) out.push(content);
  }
  return out;
}

function parseDirectives(policy: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const chunk of policy.split(";")) {
    const parts = chunk.trim().split(/\s+/).filter(Boolean);
    const name = parts.shift();
    if (name === undefined) continue;
    out.set(name.toLowerCase(), parts);
  }
  return out;
}

const RENDERER_POLICIES = cspMetaContents(HTML);
const RENDERER_POLICY = RENDERER_POLICIES[0] ?? "";
const RENDERER = parseDirectives(RENDERER_POLICY);

/** Effective source list for a fetch directive, falling back to default-src. */
function sources(name: string): string[] {
  return RENDERER.get(name) ?? RENDERER.get("default-src") ?? [];
}

/** A relative/file:// asset is allowed when the directive keeps same-origin/file. */
function allowsLocal(name: string): boolean {
  const list = sources(name);
  return list.includes("'self'") || list.includes("file:");
}

/** Host-source matcher for `http://host:port` (with `*` as the port wildcard). */
function allowsUrl(name: string, url: string): boolean {
  const target = new URL(url);
  return sources(name).some((source) => {
    if (source === "*") return true;
    const match = /^(https?):\/\/([^:/]+)(?::(\*|\d+))?$/.exec(source);
    if (match === null) return false;
    if (`${match[1]}:` !== target.protocol) return false;
    if (match[2] !== target.hostname) return false;
    if (match[3] === "*") return true;
    // A source with no port only covers the scheme's default port.
    return (match[3] ?? "") === target.port;
  });
}

describe("renderer Content-Security-Policy (S37)", () => {
  it("ships exactly one CSP meta tag in the head before any resource loads", () => {
    expect(RENDERER_POLICIES).toHaveLength(1);
    const metaAt = HTML.indexOf('http-equiv="Content-Security-Policy"');
    expect(metaAt).toBeGreaterThan(-1);
    expect(metaAt).toBeLessThan(HTML.indexOf('<link rel="stylesheet"'));
    expect(metaAt).toBeLessThan(HTML.indexOf('<script src="vendor/motion.js"'));
    expect(metaAt).toBeLessThan(HTML.indexOf('<script src="app.js"'));
  });

  it("keeps script execution local and free of 'unsafe-eval' (silences Electron's warning)", () => {
    expect(RENDERER_POLICY).not.toBe("");
    // Electron warns when there is no CSP or one with 'unsafe-eval'.
    expect(RENDERER_POLICY).not.toContain("unsafe-eval");
    const script = sources("script-src");
    expect(script).not.toContain("'unsafe-inline'");
    expect(script.some((source) => /^https?:\/\//.test(source) || source === "*")).toBe(false);
    expect(allowsLocal("script-src")).toBe(true);
    // The two scripts the shell actually loads are local files.
    expect(HTML).toContain('<script src="vendor/motion.js"></script>');
    expect(HTML).toContain('<script src="app.js"></script>');
  });

  it("allows local styles, inline style attributes and the bundled Poppins fonts", () => {
    expect(HTML).toContain('<link rel="stylesheet" href="styles.css" />');
    // Inline style attributes ship in the static markup (progress bar, sprite).
    expect(HTML).toContain('style="width: 0%"');
    expect(allowsLocal("style-src")).toBe(true);
    expect(sources("style-src")).toContain("'unsafe-inline'");
    // T2's @font-face rules load the bundled woff2 files relative to index.html.
    expect(CSS).toContain('url("fonts/poppins-400.woff2")');
    expect(CSS).toContain('url("fonts/poppins-700.woff2")');
    expect(allowsLocal("font-src")).toBe(true);
  });

  it("allows the local logo, data URIs and the Kick asset host for avatars", () => {
    expect(HTML).toContain('src="assets/logo.svg"');
    expect(APP).toContain("image.src = url");
    expect(allowsLocal("img-src")).toBe(true);
    expect(sources("img-src")).toContain("data:");
    expect(allowsUrl("img-src", "https://files.kick.com/user/77/picture")).toBe(true);
    expect(sources("img-src")).not.toContain("*");
    expect(sources("img-src")).not.toContain("https:");
  });

  it("allows the preview iframes and the widget server on localhost only", () => {
    expect(HTML).toContain('<iframe id="wd-preview"');
    const frame = sources("frame-src");
    expect(frame.some((source) => /^https?:\/\//.test(source))).toBe(true);
    // Default widget-server port and an SWC_PORT override both stay reachable.
    expect(allowsUrl("frame-src", "http://localhost:8710/w/goal-followers?demo=1&t=1")).toBe(true);
    expect(allowsUrl("frame-src", "http://localhost:8710/alerts")).toBe(true);
    expect(allowsUrl("frame-src", "http://localhost:19613/w/goal-followers")).toBe(true);
    expect(allowsUrl("frame-src", "https://evil.example/w/x")).toBe(false);
    expect(allowsUrl("frame-src", "http://evil.example/w/x")).toBe(false);
    expect(sources("connect-src")).toContain("'self'");
    expect(allowsUrl("connect-src", "http://localhost:8710/live?channel=1")).toBe(true);
  });

  it("locks down plugins and base URLs", () => {
    expect(RENDERER.get("object-src")).toEqual(["'none'"]);
    expect(RENDERER.get("base-uri")).toEqual(["'self'"]);
  });
});

describe("widget server Content-Security-Policy (S37)", () => {
  it("derives the widget policy from what widgets actually load", () => {
    const literal = /export const WIDGET_CSP =\s*("(?:[^"\\]|\\.)*")/.exec(SERVER)?.[1];
    const policy = literal === undefined ? "" : (JSON.parse(literal) as string);
    expect(policy).not.toBe("");
    // inline compiled design-system <style> blocks and inline script tags
    expect(policy).toContain("script-src 'self' 'unsafe-inline'");
    expect(policy).toContain("style-src 'self' 'unsafe-inline'");
    // fonts are served from the same origin at /fonts/*
    expect(policy).toContain("font-src 'self'");
    // Kick emote CDN + badge/avatar images, plus data: design assets
    expect(policy).toContain("img-src 'self' data: https://files.kick.com");
    // T8 probe regression: every alert widget plays a data:audio/wav ding.
    expect(policy).toContain("media-src 'self' data:");
    // same-origin SSE stream (/live) and the /alerts page's own iframes
    expect(policy).toContain("connect-src 'self'");
    expect(policy).toContain("frame-src 'self'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).not.toContain("unsafe-eval");
  });

  it("covers every resource kind the widget packages actually load (audit pin)", () => {
    const literal = /export const WIDGET_CSP =\s*("(?:[^"\\]|\\.)*")/.exec(SERVER)?.[1];
    const policy = literal === undefined ? "" : (JSON.parse(literal) as string);
    const directives = parseDirectives(policy);
    const directiveSources = (name: string): string[] =>
      directives.get(name) ?? directives.get("default-src") ?? [];

    const widgetDirs = resolve(HERE, "../../widgets");
    const packages = readdirSync(widgetDirs);
    const loadedHosts = new Set<string>();
    let needsAudioData = false;
    let needsImageData = false;

    for (const pkg of packages) {
      const dir = resolve(widgetDirs, pkg);
      const sources: string[] = [];
      for (const file of readdirSync(dir)) {
        if (file.endsWith(".html") || file.endsWith(".css") || file.endsWith(".js")) {
          sources.push(readFileSync(resolve(dir, file), "utf8"));
        }
      }
      const text = sources.join("\n");
      // Every external host a widget package can reach must be in a directive.
      for (const match of text.matchAll(/https?:\/\/[a-zA-Z0-9.-]+/g)) {
        const host = new URL(match[0]).host;
        if (host === "www.w3.org") continue;
        loadedHosts.add(host);
      }
      if (/new Audio\(/.test(text) && /data:audio\//.test(text)) needsAudioData = true;
      if (/data:image\//.test(text)) needsImageData = true;
    }

    // Grounded facts from the packages themselves.
    expect(needsAudioData).toBe(true);
    expect([...loadedHosts]).toEqual(["files.kick.com"]);
    expect(needsImageData).toBe(false);

    // The policy covers each one (and stays tight: no remote media/images).
    for (const host of loadedHosts) {
      expect(directiveSources("img-src"), `img-src for ${host}`).toContain(`https://${host}`);
    }
    expect(directiveSources("media-src")).toContain("data:");
    expect(directiveSources("media-src")).toContain("'self'");
    expect(directiveSources("media-src")).not.toContain("*");
    expect(directiveSources("media-src")).not.toContain("https:");
  });
});

describe("HTML interpolation escaping (S38)", () => {
  it("keeps the docs tokens escaped", () => {
    expect(APP).toContain("escapeHtml(`{{${t}}}`)");
    expect(APP).not.toContain("<code>{{${t}}}</code>");
  });

  it("escapes the group head label and the tile icon slug", () => {
    const headLine = APP.split("\n").find((l) =>
      l.includes('head.innerHTML = `<svg class="chev">'),
    );
    expect(headLine).toBeDefined();
    expect(headLine).toContain("escapeHtml(name)");
    const tileLine = APP.split("\n").find((l) => l.includes('tile.innerHTML = `'));
    expect(tileLine).toBeDefined();
    expect(tileLine).toContain("escapeHtml(iconOf(widget.type))");
  });

  it("renders widget option labels as text, never as markup", () => {
    expect(APP).not.toContain('el("label", "field", option.label)');
    expect(APP).toContain("label.textContent = option.label;");
  });
});
