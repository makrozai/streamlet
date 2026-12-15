import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { EventEnvelope, StoreReader } from "../../src/bus/sse-bus.js";
import { SseBus } from "../../src/bus/sse-bus.js";
import type { StreamEvent } from "../../src/domain/events.js";
import { EventStore } from "../../src/store/event-store.js";
import type {
  BridgeInjectOptions,
  StoredWidget,
  WidgetServer,
  WidgetServerBus,
} from "../../src/server/widget-server.js";
import { createEventSink, createWidgetServer } from "../../src/server/widget-server.js";
import { openSseProbe, type SseProbe } from "../bus/sse-harness.js";
import { request } from "./http-harness.js";

const STORED_HTML = "<html><body><!--swc:bridge--></body></html>";
const BRIDGE_SOURCE = "window.swc = { on() {} };";

describe("widget server", () => {
  let server: WidgetServer | undefined;
  let port: number;
  let probes: SseProbe[] = [];
  let store: EventStore | undefined;
  let scratch: string | undefined;
  const injectCalls: Array<{ html: string; options: BridgeInjectOptions }> = [];

  const widgetStore: { get(id: string): StoredWidget | undefined } = {
    get(id) {
      const widgets: Record<string, StoredWidget> = {
        abc: { html: STORED_HTML, channelId: "chan-1" },
        boom: { html: "<html>boom<!--swc:bridge--></html>", channelId: "chan-1" },
      };
      return widgets[id];
    },
  };

  const bridgeInjector = (html: string, options: BridgeInjectOptions): string => {
    injectCalls.push({ html, options });
    if (html.includes("boom")) throw new Error("bridge injector exploded");
    return html.replace(
      "<!--swc:bridge-->",
      `<script>window.__bridge=${JSON.stringify(options)}</script>`,
    );
  };

  async function startServer(bus: WidgetServerBus): Promise<number> {
    server = createWidgetServer({ port: 0, bus, widgetStore, bridgeInjector, bridgeSource: BRIDGE_SOURCE });
    port = await server.listen();
    return port;
  }

  function stubBus(): WidgetServerBus {
    return {
      addClient: () => {
        throw new Error("unexpected addClient");
      },
      publish: () => {
        throw new Error("unexpected publish");
      },
    };
  }

  async function openProbe(channel: string): Promise<SseProbe> {
    const probe = await openSseProbe(`http://127.0.0.1:${port}/live?channel=${channel}`);
    probes.push(probe);
    return probe;
  }

  afterEach(async () => {
    for (const probe of probes) probe.close();
    probes = [];
    injectCalls.length = 0;
    await server?.close();
    server = undefined;
    store?.close();
    store = undefined;
    if (scratch !== undefined) {
      rmSync(scratch, { recursive: true, force: true });
      scratch = undefined;
    }
  });

  it("serves /w/<id> with the bridge injected into the stored HTML", async () => {
    await startServer(stubBus());

    const res = await request(port, "/w/abc");

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.headers["cache-control"]).toContain("no-store");
    expect(res.body).toContain('window.__bridge={"busUrl":"/live","channelId":"chan-1"}');
    expect(injectCalls).toHaveLength(1);
    expect(injectCalls[0]?.html).toBe(STORED_HTML);
    expect(injectCalls[0]?.options).toEqual({ busUrl: "/live", channelId: "chan-1" });
  });

  it("sends the widget CSP header on /w/<id> and /alerts (S37)", async () => {
    await startServer(stubBus());

    const widget = await request(port, "/w/abc");
    const header = widget.headers["content-security-policy"];
    expect(typeof header).toBe("string");
    const policy = String(header);
    // Derived from what compiled widgets load: inline design-system CSS and
    // inline widget.js/bridge scripts, same-origin /fonts, the Kick emote CDN
    // (plus badge/avatar images) and the same-origin SSE stream.
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain("script-src 'self' 'unsafe-inline'");
    expect(policy).toContain("style-src 'self' 'unsafe-inline'");
    expect(policy).toContain("font-src 'self'");
    expect(policy).toContain("img-src 'self' data: https://files.kick.com");
    // The alert widgets play their data:audio/wav ding through new Audio().
    expect(policy).toContain("media-src 'self' data:");
    expect(policy).toContain("connect-src 'self'");
    expect(policy).toContain("frame-src 'self'");
    expect(policy).toContain("object-src 'none'");
    expect(policy).not.toContain("unsafe-eval");

    // ?preview=<json> keeps serving the same document under the same policy.
    const preview = await request(port, "/w/abc?preview=%7B%7D");
    expect(preview.status).toBe(200);
    expect(preview.headers["content-security-policy"]).toBe(policy);

    const alerts = await request(port, "/alerts");
    expect(alerts.status).toBe(200);
    expect(alerts.headers["content-security-policy"]).toBe(policy);
  });

  it("keeps the CSP header additive on 404s, /bridge.js and /alerts (S37)", async () => {
    await startServer(stubBus());

    const cases = [
      { path: "/nope", status: 404, body: "Not Found" },
      { path: "/w/nope", status: 404, body: "Not Found" },
      { path: "/bridge.js", status: 200, body: BRIDGE_SOURCE },
    ];
    for (const { path, status, body } of cases) {
      const label = `GET ${path}`;
      const res = await request(port, path);
      expect(res.status, label).toBe(status);
      expect(res.body, label).toBe(body);
      expect(res.headers["cache-control"], label).toBe("no-store, no-cache, must-revalidate");
      expect(String(res.headers["content-security-policy"]), label).toContain(
        "media-src 'self' data:",
      );
    }

    const alerts = await request(port, "/alerts");
    expect(alerts.status).toBe(200);
    expect(alerts.headers["cache-control"]).toBe("no-store");
    expect(String(alerts.headers["content-security-policy"])).toContain("media-src 'self' data:");
  });

  it("binds ?demo=1 to the reserved demo channel", async () => {
    await startServer(stubBus());

    const res = await request(port, "/w/abc?demo=1");

    expect(res.status).toBe(200);
    expect(res.body).toContain('window.__bridge={"busUrl":"/live","channelId":"preview"}');
    expect(injectCalls.at(-1)?.options).toEqual({ busUrl: "/live", channelId: "preview" });
  });

  it("serves the stored widget byte-identically for absent or malformed ?preview=", async () => {
    await startServer(stubBus());

    const baseline = await request(port, "/w/abc");
    expect(baseline.status).toBe(200);
    expect(injectCalls[0]?.html).toBe(STORED_HTML);
    expect(injectCalls[0]?.options).toEqual({ busUrl: "/live", channelId: "chan-1" });

    const previews = [
      "",
      "not-json",
      "{}",
      "[1]",
      "null",
      '{"texts":5}',
      '{"goal":{"key":"bogus","target":5}}',
    ];
    for (const preview of previews) {
      injectCalls.length = 0;
      const label = `?preview=${preview}`;
      const res = await request(port, `/w/abc?preview=${encodeURIComponent(preview)}`);
      expect(res.status, label).toBe(200);
      expect(res.headers["cache-control"], label).toContain("no-store");
      expect(res.body, label).toBe(baseline.body);
      expect(injectCalls, label).toHaveLength(1);
      expect(injectCalls[0]?.html, label).toBe(STORED_HTML);
      expect(injectCalls[0]?.options, label).toEqual({ busUrl: "/live", channelId: "chan-1" });
    }
  });

  it("binds the demo channel even when ?preview= is malformed", async () => {
    await startServer(stubBus());

    for (const preview of ["", "not-json", "[1]", '{"texts":5}']) {
      injectCalls.length = 0;
      const label = `?demo=1&preview=${preview}`;
      const res = await request(
        port,
        `/w/abc?demo=1&preview=${encodeURIComponent(preview)}`,
      );
      expect(res.status, label).toBe(200);
      expect(res.body, label).toContain(
        'window.__bridge={"busUrl":"/live","channelId":"preview"}',
      );
      expect(injectCalls, label).toHaveLength(1);
      expect(injectCalls[0]?.html, label).toBe(STORED_HTML);
      expect(injectCalls[0]?.options, label).toEqual({ busUrl: "/live", channelId: "preview" });
    }
  });

  it("returns 404 for an unknown widget id", async () => {    await startServer(stubBus());

    const res = await request(port, "/w/nope");

    expect(res.status).toBe(404);
    expect(injectCalls).toHaveLength(0);
  });

  it("serves /bridge.js from the injected bridge source", async () => {
    await startServer(stubBus());

    const res = await request(port, "/bridge.js");

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/javascript");
    expect(res.body).toBe(BRIDGE_SOURCE);
  });

  it("serves widget-owned fonts and rejects traversal", async () => {
    const fonts = mkdtempSync(join(tmpdir(), "swc-fonts-"));
    writeFileSync(join(fonts, "poppins-400.woff2"), Buffer.from([0, 1, 2, 3]));
    server = createWidgetServer({
      port: 0,
      bus: stubBus(),
      widgetStore,
      bridgeInjector,
      bridgeSource: BRIDGE_SOURCE,
      fontsDir: fonts,
    });
    port = await server.listen();

    const res = await request(port, "/fonts/poppins-400.woff2");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("font/woff2");
    expect(res.headers["cache-control"]).toContain("immutable");

    const missing = await request(port, "/fonts/poppins-900.woff2");
    expect(missing.status).toBe(404);
    const traversal = await request(port, "/fonts/..%2f..%2fbridge.js");
    expect(traversal.status).toBe(404);
    const wrongExt = await request(port, "/fonts/poppins-400.ttf");
    expect(wrongExt.status).toBe(404);

    rmSync(fonts, { recursive: true, force: true });
  });

  it("returns 404 for anything else", async () => {
    await startServer(stubBus());

    for (const path of ["/", "/w/", "/w/a/b", "/live", "/live?channel=", "/nope"]) {
      const res = await request(port, path);
      expect(res.status, `GET ${path}`).toBe(404);
    }

    const posted = await request(port, "/w/abc", "POST");
    expect(posted.status).toBe(404);
  });

  it("never crashes on errors: 500 for the failing request, healthy afterwards", async () => {
    await startServer(stubBus());

    const boom = await request(port, "/w/boom");
    expect(boom.status).toBe(500);

    const ok = await request(port, "/w/abc");
    expect(ok.status).toBe(200);
  });

  it("routes /live?channel=<id> into the bus snapshot stream", async () => {
    const bus = new SseBus({ store: fakeEmptyReader(), heartbeatMs: 0 });
    await startServer(bus);

    const probe = await openProbe("chan-9");
    await probe.waitFor(() => probe.raw().startsWith("event: snapshot"), "snapshot frame");

    const snapshot = probe.frames()[0]?.data as { kind: string; channelId: string };
    expect(snapshot.kind).toBe("snapshot");
    expect(snapshot.channelId).toBe("chan-9");
  });

  it("composes the app-level sink: addEvent then bus delivery", async () => {
    scratch = mkdtempSync(join(tmpdir(), "swc-sink-"));
    store = new EventStore(join(scratch, "test.db"));
    const bus = new SseBus({ store, heartbeatMs: 0 });
    await startServer(bus);

    const probe = await openProbe("chan-1");
    await probe.waitFor(() => probe.raw().startsWith("event: snapshot"), "snapshot frame");

    const sink = createEventSink(store, bus);
    const event = sink({
      platform: "kick",
      channelId: "chan-1",
      type: "follow",
      actor: { name: "LunaNeko" },
      at: "2026-11-26T12:00:00.000Z",
    });

    await probe.waitFor(
      () => probe.frames().some((frame) => frame.name === "event"),
      "sink event delivery",
    );
    const delivered = probe.frames().find((frame) => frame.name === "event")?.data as EventEnvelope;
    expect(delivered).toEqual({ kind: "event", channelId: "chan-1", event } satisfies EventEnvelope);
    // The same event the store persisted (composition = addEvent THEN publish).
    expect(store.lastByType("follow", "chan-1", 1)[0]?.id).toBe(event.id);
    expect(event.id).toBeTruthy();
    expect(event.actor?.name).toBe("LunaNeko");
  });
});

function fakeEmptyReader(): StoreReader {
  return {
    lastByType: (): StreamEvent[] => [],
  };
}
