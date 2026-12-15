/**
 * Local widget server (S4/S9) on `node:http`, zero dependencies: serves
 * compiled widgets to OBS Browser Sources and exposes the SSE bus endpoint.
 *
 * Routes (anything else is 404; errors never crash the server):
 * - `GET /live?channel=<channelId>` → SSE stream (`SseBus.addClient`).
 * - `GET /w/<id>` → stored widget HTML with the runtime bridge injected.
 * - `GET /bridge.js` → the runtime bridge source.
 *
 * The bridge is injected through the app-supplied `bridgeInjector` /
 * `bridgeSource` (the app wires T5's bridge later; tests stub both).
 *
 * App-level sink composition (the connector is wired to this in T14):
 * `sink = (input) => { const e = store.addEvent(input); bus.publish(e); }`
 * — provided by {@link createEventSink} and proven end-to-end in
 * `tests/server/widget-server.test.ts`.
 */

import { createServer, type Server, type ServerResponse } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DEMO_CHANNEL } from "../domain/demo-channel.js";
import type { StreamEvent } from "../domain/events.js";
import type { AddEventInput } from "../store/event-store.js";
import { applyPreviewConfig, parsePreviewConfig } from "./preview-config.js";

/** SSE endpoint path — the bus contract's `busUrl`. */
export const BUS_PATH = "/live";

/**
 * Widget-page Content-Security-Policy (S37), derived from what compiled
 * widgets actually load (audited across `widgets/<pkg>/{index.html,style.css,widget.js}`
 * and the compiler/runtime injection):
 * - inline `<style>` blocks (design-system tokens/primitives/motion + the
 *   design's `style.css`) and inline `<script>` tags (widget.js, the injected
 *   bridge) → 'unsafe-inline' on script-src/style-src;
 * - widget fonts served by this same server at `/fonts/*` → font-src 'self';
 * - Kick emote CDN (`https://files.kick.com/emotes/` in chat-overlay's
 *   widget.js) plus badge/avatar images from the same host (`image_url` /
 *   `profile_pic`), and `data:` for inlined design assets → img-src;
 * - the alert widgets' `DEFAULT_DING = "data:audio/wav;base64,…"` played via
 *   `new Audio(url).play()` (all six `widgets/alert-<x>/widget.js`) →
 *   media-src 'self' data:. `soundUrl` is read from `#swc-config`, but no
 *   declared option produces one (`widget-options.ts` declares only
 *   `durationSeconds` for alerts, and unknown keys are dropped), so no remote
 *   media host is allowed;
 * - the same-origin SSE stream (`/live`, EventSource) → connect-src 'self';
 * - the `/alerts` page's own widget iframes (`/w/...`) → frame-src 'self'.
 * No `unsafe-eval`: nothing in the runtime evaluates strings as code.
 */
export const WIDGET_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://files.kick.com; media-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'self'";

/** Options handed to the bridge injector per widget. */
export interface BridgeInjectOptions {
  /** SSE endpoint URL the widget's bridge connects to (bus contract `busUrl`). */
  busUrl: string;
  /** Channel the widget is bound to. */
  channelId: string;
}

export interface StoredWidget {
  /** Compiled widget document (T4 compile output). */
  html: string;
  /** Channel the widget is bound to. */
  channelId: string;
}

/** Widget lookup surface (app-owned store; stubbed in tests). */
export interface WidgetStoreReader {
  get(id: string): StoredWidget | undefined;
}

/** Bus surface the server needs; an `SseBus` satisfies it. */
export interface WidgetServerBus {
  addClient(res: ServerResponse, channelId: string): void;
  publish(event: StreamEvent): void;
}

export interface WidgetServerOptions {
  /** TCP port to bind; `0` binds an ephemeral port. */
  port: number;
  /** Bind host (default "127.0.0.1" — loopback only, never LAN-exposed). */
  host?: string;
  bus: WidgetServerBus;
  widgetStore: WidgetStoreReader;
  /** Injects the runtime bridge into compiled HTML (T5's bridge in the app). */
  bridgeInjector: (html: string, options: BridgeInjectOptions) => string;
  /** Runtime bridge source served at `/bridge.js` (T5's `BRIDGE_SOURCE`). */
  bridgeSource: string;
  /**
   * Directory with the widget-owned font files (`<name>.woff2`). Served at
   * `/fonts/<name>`; widgets import their own font, never the app shell's.
   */
  fontsDir?: string;
}

export interface WidgetServer {
  readonly server: Server;
  /** Starts listening; resolves with the bound port (useful with port 0). */
  listen(): Promise<number>;
  /** Stops listening and drops open SSE connections. */
  close(): Promise<void>;
}

export function createWidgetServer(options: WidgetServerOptions): WidgetServer {
  const host = options.host ?? "127.0.0.1";
  const server = createServer((req, res) => {
    try {
      route(options, req.method ?? "GET", req.url ?? "/", res);
    } catch {
      if (!res.headersSent) respond(res, 500, "text/plain; charset=utf-8", "Internal Server Error");
      else res.end();
    }
  });

  return {
    server,
    listen() {
      return new Promise<number>((resolve, reject) => {
        const onError = (error: Error): void => {
          server.off("listening", onListening);
          reject(error);
        };
        const onListening = (): void => {
          server.off("error", onError);
          const address = server.address();
          resolve(address !== null && typeof address === "object" ? address.port : options.port);
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(options.port, host);
      });
    },
    close() {
      return new Promise<void>((resolve) => {
        server.close(() => resolve());
        // SSE connections stay open by design; drop them so close() completes.
        server.closeAllConnections();
      });
    },
  };
}

const ALERTS_PAGE = "<!DOCTYPE html>\n<html lang=\"en\"><head><meta charset=\"UTF-8\" /><meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\" />\n<title>Alerts</title>\n<style>\nhtml,body{margin:0;height:100%;background:transparent;overflow:hidden}\n.stage{position:relative;width:480px;height:160px}\niframe{position:absolute;inset:0;width:100%;height:100%;border:0;background:transparent;display:none}\niframe.on{display:block}\n</style></head><body>\n<div class=\"stage\" id=\"stage\">\n<iframe data-mode=\"follow\" src=\"/w/alert-follow?controlled=1\"></iframe>\n<iframe data-mode=\"sub\" src=\"/w/alert-sub?controlled=1\"></iframe>\n<iframe data-mode=\"gift\" src=\"/w/alert-gift?controlled=1\"></iframe>\n<iframe data-mode=\"donation\" src=\"/w/alert-donation?controlled=1\"></iframe>\n<iframe data-mode=\"redeem\" src=\"/w/alert-redeem?controlled=1\"></iframe>\n<iframe data-mode=\"host\" src=\"/w/alert-host?controlled=1\"></iframe>\n</div>\n<script>\n(function(){\nvar MODES=[\"follow\",\"sub\",\"gift\",\"donation\",\"redeem\",\"host\"];\nvar demo=location.search.indexOf('demo=1')!==-1;\nvar channel=demo?'demo':(new URLSearchParams(location.search).get('channel')||window.ALERT_CHANNEL||'demo');\nvar frames={};var queue=[];var busy=false;var safety=0;\nMODES.forEach(function(m){frames[m]=document.querySelector('iframe[data-mode=\"'+m+'\"]');});\nfunction finish(){clearTimeout(safety);busy=false;pump();}\nfunction pump(){if(busy||!queue.length)return;var m=queue.shift();var f=frames[m];if(!f){pump();return;}busy=true;MODES.forEach(function(k){frames[k].classList.remove('on');});f.classList.add('on');try{f.contentWindow.postMessage({'swc-show':m},'*');}catch(e){}safety=setTimeout(finish,8000);}\nwindow.addEventListener('message',function(e){var d=e.data&&e.data['swc-done'];if(!d)return;MODES.forEach(function(k){frames[k].classList.remove('on');});finish();});\nvar es=new EventSource('/live?channel='+encodeURIComponent(channel));\nes.addEventListener('event',function(e){var data;try{data=JSON.parse(e.data);}catch(err){return;}if(!data||data.kind!=='event'||!data.event)return;var type=data.event.type;var aliases={subscription:'sub',subscriptions:'sub',subs:'sub',follower:'follow',follows:'follow',gifted:'gift',gifts:'gift',donations:'donation',redemption:'redeem',hosting:'host'};type=aliases[type]||type;if(MODES.indexOf(type)===-1)return;queue.push(type);pump();});\n})();\n</script></body></html>";

function route(
  options: WidgetServerOptions,
  method: string,
  urlPath: string,
  res: ServerResponse,
): void {
  const url = new URL(urlPath, "http://localhost");

  if (method !== "GET") {
    respond(res, 404, "text/plain; charset=utf-8", "Not Found");
    return;
  }

  if (url.pathname === BUS_PATH) {
    const channelId = url.searchParams.get("channel");
    if (channelId === null || channelId === "") {
      respond(res, 404, "text/plain; charset=utf-8", "Not Found");
      return;
    }
    options.bus.addClient(res, channelId);
    return;
  }

  if (url.pathname === "/alerts") {
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": WIDGET_CSP,
    });
    res.end(ALERTS_PAGE.replaceAll("'demo'", JSON.stringify(DEMO_CHANNEL)));
    return;
  }

  if (url.pathname.startsWith("/fonts/")) {
    const name = url.pathname.slice("/fonts/".length);
    if (options.fontsDir === undefined || !/^[a-z0-9-]+\.woff2$/.test(name)) {
      respond(res, 404, "text/plain; charset=utf-8", "Not Found");
      return;
    }
    const file = join(options.fontsDir, name);
    if (!existsSync(file)) {
      respond(res, 404, "text/plain; charset=utf-8", "Not Found");
      return;
    }
    res.writeHead(200, {
      "Content-Type": "font/woff2",
      "Cache-Control": "public, max-age=31536000, immutable",
    });
    res.end(readFileSync(file));
    return;
  }

  if (url.pathname === "/bridge.js") {
    respond(res, 200, "text/javascript; charset=utf-8", options.bridgeSource);
    return;
  }

  if (url.pathname.startsWith("/w/")) {
    const id = url.pathname.slice("/w/".length);
    if (id === "" || id.includes("/")) {
      respond(res, 404, "text/plain; charset=utf-8", "Not Found");
      return;
    }
    const widget = options.widgetStore.get(id);
    if (widget === undefined) {
      respond(res, 404, "text/plain; charset=utf-8", "Not Found");
      return;
    }
    // `?preview=<json>` carries the Designer's UNSAVED form config: the served
    // document applies it without persisting anything (saving stays with
    // "Guardar y recompilar"). Malformed/absent = the stored widget as-is.
    const preview = parsePreviewConfig(url.searchParams.get("preview"));
    const source = preview === undefined ? widget.html : applyPreviewConfig(widget.html, preview);
    const html = options.bridgeInjector(source, {
      busUrl: BUS_PATH,
      // `?demo=1` binds the widget to the app-owned demo channel so a browser
      // tab can show the same seeded sample data as the Designer preview.
      channelId:
        url.searchParams.get("demo") === "1" ? DEMO_CHANNEL : widget.channelId,
    });
    respond(res, 200, "text/html; charset=utf-8", html);
    return;
  }

  respond(res, 404, "text/plain; charset=utf-8", "Not Found");
}

function respond(res: ServerResponse, status: number, contentType: string, body: string): void {
  res.writeHead(status, {
    "Content-Type": contentType,
    // Widget documents embed the channel id, so a cached copy can pin a stale
    // binding forever (an OBS source or a browser tab would keep an empty
    // widget after a rebuild). Never let them cache.
    "Cache-Control": "no-store, no-cache, must-revalidate",
    Pragma: "no-cache",
    "Content-Security-Policy": WIDGET_CSP,
  });
  res.end(body);
}

/**
 * The app-level sink composition — the exact shape the app wires the
 * connector to in T14:
 *
 * `sink = (input) => { const e = store.addEvent(input); bus.publish(e); }`
 *
 * Persist first, then fan out: widgets only ever see stored events.
 */
export function createEventSink(
  store: { addEvent(input: AddEventInput): StreamEvent },
  bus: Pick<WidgetServerBus, "publish">,
): (input: AddEventInput) => StreamEvent {
  return (input) => {
    const event = store.addEvent(input);
    bus.publish(event);
    return event;
  };
}
