/**
 * Browser-side bridge source (BRIDGE_SOURCE) parity: the plain-JavaScript
 * mirror that a server inlines into compiled widgets is executed in a node:vm
 * sandbox against the same fakes as the TypeScript core, so both
 * implementations must exhibit the same observable behavior.
 */

import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

import { BRIDGE_SOURCE } from "../../src/runtime/bridge-source.js";
import { ANIM_CLASS } from "../../src/runtime/bridge-core.js";
import {
  eventEnvelope,
  snapshotEnvelope,
  streamEvent,
  widgetFixture,
} from "./fixtures.js";
import { FakeEventSource } from "./helpers/fake-event-source.js";
import type { FakeDocument } from "./helpers/fake-dom.js";

interface SwcWindow {
  document: FakeDocument;
  EventSource: new (url: string) => FakeEventSource;
  swc: {
    init(options: { busUrl: string; channelId: string }): void;
    on(event: string, fn: (payload: Record<string, unknown>) => void): () => void;
    destroy(): void;
  };
}

function boot(doc: FakeDocument): { win: SwcWindow; sources: FakeEventSource[] } {
  const sources: FakeEventSource[] = [];
  class CapturingEventSource extends FakeEventSource {
    constructor(url: string) {
      super(url);
      sources.push(this);
    }
  }
  const win = { document: doc, EventSource: CapturingEventSource } as unknown as SwcWindow;
  const sandbox = { window: win };
  runInNewContext(BRIDGE_SOURCE, sandbox);
  return { win, sources };
}

describe("BRIDGE_SOURCE", () => {
  it("defines window.swc with init/on/destroy and stays safe to inline", () => {
    const fixture = widgetFixture();
    const { win } = boot(fixture.doc);
    expect(typeof win.swc.init).toBe("function");
    expect(typeof win.swc.on).toBe("function");
    expect(typeof win.swc.destroy).toBe("function");
    // The source must never carry token or closing-script literals: it is
    // inlined into <script> and must not self-substitute as an asset.
    expect(BRIDGE_SOURCE).not.toContain("{{swc:");
    expect(BRIDGE_SOURCE.toLowerCase()).not.toContain("</script");
    expect(BRIDGE_SOURCE.toLowerCase()).not.toContain("<!--swc:bridge-->");
  });

  it("clears every token at load, before init and any envelope", () => {
    const fixture = widgetFixture();
    boot(fixture.doc);
    // No init(): a late or missing init must never leave tokens on screen.
    expect(fixture.textOf("name")).toBe("");
    expect(fixture.textOf("donor0")).toBe(" ()");
    expect(fixture.byKey("avatar").getAttribute("src")).toBe("");
    // swc:stream.uptime is NOT in the fixture table: unknown ids render the
    // placeholder too — never the token.
    expect(fixture.textOf("uptime")).toBe("Uptime: ");
  });

  it("wires init to a fake EventSource: snapshot then event", () => {
    const fixture = widgetFixture();
    const { win, sources } = boot(fixture.doc);
    const followNames: string[] = [];
    win.swc.on("follow", (payload) => followNames.push(String(payload["name"] ?? "")));
    win.swc.init({ busUrl: "http://localhost:7331/live", channelId: "chan-1" });

    const source = sources[0];
    expect(source).toBeDefined();
    expect(source?.url).toBe("http://localhost:7331/live?channel=chan-1");
    expect(source?.listenerCount("snapshot")).toBe(1);
    expect(source?.listenerCount("event")).toBe(1);

    source?.emit(
      "snapshot",
      snapshotEnvelope("chan-1", { followers: 5 }, {
        follow: streamEvent("follow", { actor: { name: "ana", avatar: "https://img/a.png" } }),
      }),
    );
    expect(fixture.textOf("name")).toBe("ana");
    expect(fixture.textOf("count")).toBe("Followers: 5");
    expect(fixture.byKey("avatar").getAttribute("src")).toBe("https://img/a.png");

    source?.emit(
      "event",
      eventEnvelope("chan-1", streamEvent("follow", { actor: { name: "beto" } })),
    );
    expect(fixture.textOf("name")).toBe("beto");
    expect(followNames).toEqual(["beto"]);
  });

  it("restarts animations and accumulates lists like the core", () => {
    const fixture = widgetFixture();
    const { win, sources } = boot(fixture.doc);
    win.swc.init({ busUrl: "/live", channelId: "chan-1" });
    const source = sources[0];
    fixture.doc.timeline.length = 0;

    source?.emit("event", eventEnvelope("chan-1", streamEvent("follow", { actor: { name: "ana" } })));
    expect(fixture.doc.timeline).toEqual([
      `remove:${ANIM_CLASS}`,
      "reflow",
      `add:${ANIM_CLASS}`,
    ]);

    source?.emit(
      "event",
      eventEnvelope(
        "chan-1",
        streamEvent("donation", { actor: { name: "ana" }, payload: { amount: 500 } }),
      ),
    );
    expect(fixture.textOf("donor0")).toBe("ana (500)");
  });

  it("dispatches the chat and keyword hooks like the core", () => {
    const fixture = widgetFixture();
    const { win, sources } = boot(fixture.doc);
    win.swc.init({ busUrl: "/live", channelId: "chan-1" });
    const fired: string[] = [];
    const payloads: Array<Record<string, unknown>> = [];
    win.swc.on("chat", (payload) => {
      fired.push("chat");
      payloads.push(payload);
    });
    win.swc.on("keyword", () => fired.push("keyword"));

    const source = sources[0];
    source?.emit(
      "event",
      eventEnvelope(
        "chan-1",
        streamEvent("chat", { actor: { name: "caro" }, payload: { content: "hi" } }),
      ),
    );
    expect(fired).toEqual(["chat"]);
    expect(payloads[0]).toMatchObject({ content: "hi", user: "caro" });

    source?.emit(
      "event",
      eventEnvelope(
        "chan-1",
        streamEvent("chat", {
          actor: { name: "caro" },
          payload: { content: "hi", keyword: "hi" },
        }),
      ),
    );
    expect(fired).toEqual(["chat", "chat", "keyword"]);
  });

  it("applies initialValues, keeps non-swc tokens and tolerates bad envelopes", () => {
    const fixture = widgetFixture({
      initialValues: { "swc:last_follow.name": "Ana" },
    });
    const { win, sources } = boot(fixture.doc);
    win.swc.init({ busUrl: "/live", channelId: "chan-1" });
    expect(fixture.textOf("name")).toBe("Ana");

    const source = sources[0];
    expect(() => {
      source?.emit("snapshot", "{not json");
      source?.emit("event", eventEnvelope("other", streamEvent("follow", {})));
    }).not.toThrow();
    expect(fixture.textOf("name")).toBe("Ana");
    win.swc.destroy();
    expect(source?.closed).toBe(true);
  });
});
