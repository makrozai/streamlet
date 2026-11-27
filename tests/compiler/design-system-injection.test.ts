/**
 * Design system by default (T20): the compiler injects the MakroZai layer
 * (token layer, glass primitives, motion, icon sprite) into every compiled
 * widget unless the manifest opts out with `"designSystem": false`.
 *
 * The injected layer must never change binding behavior: the binding table is
 * identical with the layer on and off, and the layer is token-clean (no
 * `{{...}}` text the compile scanner would bind).
 */

import { describe, expect, it } from "vitest";
import {
  BRIDGE_PLACEHOLDER,
  DESIGN_SYSTEM_ATTR,
  compileWidget,
  type CompileInput,
} from "../../src/compiler/compile.js";
import type { WidgetManifest } from "../../src/compiler/manifest.js";

const HTML = `<html><head><title>t</title></head><body><div class="mk-glass">{{swc:last_follow.name}}</div></body></html>`;
const CSS = ".custom { color: var(--mk-cream); }";

function run(manifest: Partial<WidgetManifest> = {}, css: string | undefined = CSS) {
  const input: CompileInput = {
    design: { html: HTML, ...(css !== undefined ? { css } : {}) },
    manifest: { type: "custom", size: { width: 400, height: 120 }, ...manifest },
  };
  return compileWidget(input);
}

function styleBlock(html: string, layer: string): string | undefined {
  const re = new RegExp(
    `<style ${DESIGN_SYSTEM_ATTR}="${layer}">([\\s\\S]*?)</style>`,
  );
  return re.exec(html)?.[1];
}

describe("design system injection (default on)", () => {
  it("injects the token layer, primitives, motion and the icon sprite", () => {
    const { html } = run();

    const tokens = styleBlock(html, "tokens");
    expect(tokens, "token layer missing").toBeDefined();
    expect(tokens).toContain("--mk-cream: #fffaca;");
    expect(tokens).toContain("--mk-abyss: #250d3a;");

    const primitives = styleBlock(html, "primitives");
    expect(primitives, "primitives missing").toBeDefined();
    expect(primitives).toContain(".mk-glass {");

    const motion = styleBlock(html, "motion");
    expect(motion, "motion missing").toBeDefined();
    expect(motion).toContain(".swc-anim.mk-rise");

    expect(html).toContain(`<svg ${DESIGN_SYSTEM_ATTR}="sprite"`);
    expect(html).toContain('<symbol id="mk-i-paw"');
  });

  it("puts the layer before the design's own style.css so designs can override tokens", () => {
    const { html } = run();
    const tokensAt = html.indexOf(`<style ${DESIGN_SYSTEM_ATTR}="tokens">`);
    const designAt = html.indexOf('<style data-swc-asset="style.css">');
    expect(tokensAt).toBeGreaterThanOrEqual(0);
    expect(designAt).toBeGreaterThan(tokensAt);
    expect(html.indexOf(`<style ${DESIGN_SYSTEM_ATTR}="primitives">`)).toBeGreaterThan(tokensAt);
    expect(html.indexOf(`<style ${DESIGN_SYSTEM_ATTR}="motion">`)).toBeGreaterThan(
      html.indexOf(`<style ${DESIGN_SYSTEM_ATTR}="primitives">`),
    );
  });

  it("places the sprite right after the body opening tag", () => {
    const { html } = run();
    const bodyAt = html.indexOf("<body>");
    const spriteAt = html.indexOf(`<svg ${DESIGN_SYSTEM_ATTR}="sprite"`);
    expect(bodyAt).toBeGreaterThanOrEqual(0);
    expect(spriteAt).toBeGreaterThan(bodyAt);
    expect(html.slice(bodyAt, spriteAt)).not.toContain("mk-i-");
  });

  it("keeps the layer token-clean: no {{ in the injected text", () => {
    const { html } = run();
    const spriteStart = html.indexOf(`<svg ${DESIGN_SYSTEM_ATTR}="sprite"`);
    const spriteEnd = html.indexOf("</svg>", spriteStart);
    const sprite = html.slice(spriteStart, spriteEnd + "</svg>".length);
    const injected = [
      styleBlock(html, "tokens") ?? "",
      styleBlock(html, "primitives") ?? "",
      styleBlock(html, "motion") ?? "",
      sprite,
    ].join("\n");
    expect(sprite).toContain('<symbol id="mk-i-paw"');
    expect(injected).not.toContain("{{");
  });

  it("changes no binding behavior: same binding table with the layer on and off", () => {
    const on = run();
    const off = run({ designSystem: false });
    expect(on.bindingTable).toEqual(off.bindingTable);
    expect(on.assets).toEqual(off.assets);
    expect(on.html).toContain(BRIDGE_PLACEHOLDER);
    expect(off.html).toContain(BRIDGE_PLACEHOLDER);
  });

  it("treats an explicit true exactly like the default", () => {
    expect(run({ designSystem: true }).html).toBe(run().html);
  });
});

describe("design system opt-out (designSystem: false)", () => {
  it("injects nothing and keeps the design's own assets untouched", () => {
    const { html } = run({ designSystem: false });
    expect(html).not.toContain(DESIGN_SYSTEM_ATTR);
    expect(html).not.toContain("--mk-cream:");
    expect(html).not.toContain('id="mk-i-paw"');
    expect(html).toContain('<style data-swc-asset="style.css">');
    expect(html).toContain(CSS);
  });

  it("still binds swc: tokens normally", () => {
    const { html, bindingTable } = run({ designSystem: false });
    expect(html).toContain("{{swc:last_follow.name}}");
    expect(bindingTable.bindings["swc:last_follow.name"]).toHaveLength(1);
  });
});
