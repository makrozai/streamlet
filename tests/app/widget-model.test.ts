import { describe, expect, it } from "vitest";
import { buildWidgetDetail, type WidgetDetailInput } from "../../src/ui/widget-model.js";

const CHAT_MANIFEST = JSON.stringify({
  type: "chat-overlay",
  size: { width: 420, height: 720 },
  config: { texts: { hint: { label: "Empty hint", default: "Chat messages will appear here" } } },
});

const CHAT_HTML = `<html><body><ol><li class="hint" data-mk-text="hint">Chat messages will appear here</li></ol></body></html>`;

function input(overrides: Partial<WidgetDetailInput> = {}): WidgetDetailInput {
  return {
    type: "chat-overlay",
    id: "chat",
    name: "Chat overlay",
    description: "Chat with badges.",
    files: { html: CHAT_HTML, manifest: CHAT_MANIFEST },
    baseUrl: "http://localhost:8710",
    hasOverride: false,
    ...overrides,
  };
}

describe("buildWidgetDetail", () => {
  it("builds the URL, size and source from the resolved files", () => {
    const d = buildWidgetDetail(input());
    expect(d.url).toBe("http://localhost:8710/w/chat");
    expect(d.size).toEqual({ width: 420, height: 720 });
    expect(d.source).toBe("builtin");
    expect(d.designSystem).toBe(true);
  });

  it("marks an uploaded override", () => {
    expect(buildWidgetDetail(input({ hasOverride: true })).source).toBe("override");
  });

  it("exposes the editable text slots with their labels/defaults", () => {
    const d = buildWidgetDetail(input());
    expect(d.textSlots).toEqual([
      { key: "hint", label: "Empty hint", default: "Chat messages will appear here" },
    ]);
  });

  it("lists the chat display options with defaults", () => {
    const d = buildWidgetDetail(input());
    expect(d.options.map((o) => o.key)).toEqual([
      "excludedUsers",
      "maxMessages",
      "hideCommands",
      "showBadges",
      "showColors",
    ]);
    expect(d.options.find((o) => o.key === "excludedUsers")?.value).toBe(
      "streamelements, botrix, nightbot, streamlabs",
    );
  });

  it("merges saved option values over the defaults", () => {
    const d = buildWidgetDetail(input({ config: { options: { maxMessages: 8 } } }));
    expect(d.options.find((o) => o.key === "maxMessages")?.value).toBe(8);
    expect(d.options.find((o) => o.key === "showBadges")?.value).toBe(true);
  });

  it("detects the goal a design drives", () => {
    const goalHtml = `<div>{{swc:goal.followers.current}}</div>`;
    const goalManifest = JSON.stringify({
      type: "goal-followers",
      size: { width: 208, height: 50 },
      config: { goal: { target: 100, mode: "total" } },
    });
    const d = buildWidgetDetail(
      input({
        type: "goal-followers",
        id: "goal-followers",
        name: "Followers goal",
        files: { html: goalHtml, manifest: goalManifest },
      }),
    );
    expect(d.goal).toBe("followers");
    expect(d.options).toEqual([]);
  });
});
