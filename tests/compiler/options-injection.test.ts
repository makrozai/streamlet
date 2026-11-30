import { describe, expect, it } from "vitest";
import { compileWidget, type CompileInput } from "../../src/compiler/compile.js";

const HTML = `<html><head></head><body><ol class="rows"></ol></body></html>`;

function run(options?: Record<string, string | number | boolean>): string {
  const input: CompileInput = {
    design: { html: HTML, js: "/* design logic */" },
    manifest: { type: "chat-overlay", size: { width: 420, height: 720 } },
    ...(options !== undefined ? { instanceConfig: { options } } : {}),
  };
  return compileWidget(input).html;
}

describe("config.options injection (widget-options)", () => {
  it("injects #swc-config when options are present", () => {
    const html = run({ maxMessages: 8, showBadges: false, excludedUsers: "botrix" });
    expect(html).toContain('<script type="application/json" id="swc-config">');
    expect(html).toContain('"maxMessages":8');
    expect(html).toContain('"showBadges":false');
    expect(html).toContain('"excludedUsers":"botrix"');
  });

  it("puts the config before the design's widget.js so it can read it", () => {
    const html = run({ maxMessages: 8 });
    const configAt = html.indexOf('id="swc-config"');
    const jsAt = html.indexOf('data-swc-asset="widget.js"');
    expect(configAt).toBeGreaterThanOrEqual(0);
    expect(jsAt).toBeGreaterThan(configAt);
  });

  it("does not inject when options are absent or empty", () => {
    expect(run()).not.toContain('id="swc-config"');
    expect(run({})).not.toContain('id="swc-config"');
  });

  it("escapes script-breaking content in option values", () => {
    const html = run({ excludedUsers: "</script><b>pwn</b>" });
    expect(html).not.toContain("</script><b>pwn</b>");
  });

  it("keeps the binding table and bridge intact alongside the config", () => {
    const html = run({ maxMessages: 8 });
    expect(html).toContain('id="swc-binding-table"');
    expect(html).toContain("<!--swc:bridge-->");
  });
});
