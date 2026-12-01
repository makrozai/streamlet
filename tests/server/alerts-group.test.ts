import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync("src/server/widget-server.ts", "utf8");
const literal = /const ALERTS_PAGE = ("(?:[^"\\]|\\.)*");/.exec(source);
const page = literal && literal[1] ? JSON.parse(literal[1]) : "";

describe("alerts group page", () => {
  it("has a single SSE subscription instead of six child bindings", () => {
    expect(page).toContain("new EventSource('/live?channel='");
    expect((page.match(/new EventSource/g) ?? []).length).toBe(1);
  });

  it("embeds every alert widget in controlled mode", () => {
    for (const mode of ["follow", "sub", "gift", "donation", "redeem", "host"]) {
      expect(page).toContain(`src="/w/alert-${mode}?controlled=1"`);
    }
  });

  it("honours demo and channel overrides", () => {
    expect(page).toContain("demo?'demo'");
    expect(page).toContain(".get('channel')");
  });

  it("listens to the named event frame and reads data.event.type", () => {
    expect(page).toContain("addEventListener('event'");
    expect(page).toContain("data.event.type");
  });

  it("normalizes subscription and other aliases into the queue modes", () => {
    expect(page).toContain("subscription:'sub'");
    expect(page).toContain("hosting:'host'");
  });

  it("queues events and advances on the child's done message with a backstop", () => {
    expect(page).toContain("queue.push(type)");
    expect(page).toContain("swc-done");
    expect(page).toContain("setTimeout(finish,8000)");
  });

  it("is a clean OBS source: no test bar", () => {
    expect(page).not.toContain("Probar");
    expect(page).not.toContain('class="bar"');
  });
});
