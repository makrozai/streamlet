/**
 * App-side widget registry and bridge injection (T14, specs S1/S4/S9).
 *
 * - {@link FileWidgetStore} is the app-owned `widgetStore` the widget server
 *   reads through its `WidgetStoreReader` contract: compiled widget HTML is
 *   persisted under a widgets directory (`<id>.html` + a `widgets.json`
 *   registry) so widgets survive restarts and stay ready for OBS.
 * - {@link bridgeInjector} is the frozen serve-time injection snippet from
 *   the runtime conventions (T5/T6 seam): the `BRIDGE_SOURCE` script plus the
 *   `window.swc.init({ busUrl, channelId })` call, inlined at the compiler's
 *   bridge placeholder.
 * - {@link widgetUrl} builds the OBS Browser Source URL for a widget id.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BRIDGE_PLACEHOLDER } from "../compiler/compile.js";
import { BRIDGE_SOURCE } from "../runtime/bridge-source.js";
import type {
  BridgeInjectOptions,
  StoredWidget,
  WidgetStoreReader,
} from "../server/widget-server.js";

/** Widget ids are route- and filename-safe: letters, digits, `_`, `-`. */
const WIDGET_ID_RE = /^[A-Za-z0-9_-]+$/;

/** Registry file name inside the widgets directory. */
const REGISTRY_FILE = "widgets.json";

export interface FileWidgetStoreOptions {
  /** Directory holding `<id>.html` documents and the `widgets.json` registry. */
  dir: string;
}

export interface WidgetSummary {
  id: string;
  channelId: string;
}

/**
 * Serve-time bridge injection — the exact frozen snippet:
 * `html.replace("<!--swc:bridge-->", "<script>\n" + BRIDGE_SOURCE + "\n</script>\n" +
 * "<script>window.swc.init(" + JSON.stringify({busUrl, channelId}) + ");</script>")`.
 */
export function bridgeInjector(html: string, options: BridgeInjectOptions): string {
  return html.replace(
    BRIDGE_PLACEHOLDER,
    "<script>\n" +
      BRIDGE_SOURCE +
      "\n</script>\n" +
      "<script>window.swc.init(" +
      JSON.stringify({ busUrl: options.busUrl, channelId: options.channelId }) +
      ");</script>",
  );
}

/** The OBS Browser Source URL for a widget (`<base>/w/<id>`, no trailing slash). */
export function widgetUrl(baseUrl: string, widgetId: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/w/${widgetId}`;
}

/**
 * Compiled-widget registry backed by a directory on disk. In-memory reads are
 * authoritative at runtime; every `put` rewrites `<id>.html` and the registry
 * so the next launch serves the same widgets without recompiling.
 */
export class FileWidgetStore implements WidgetStoreReader {
  readonly #dir: string;
  readonly #widgets = new Map<string, StoredWidget>();

  constructor(options: FileWidgetStoreOptions) {
    this.#dir = options.dir;
    mkdirSync(this.#dir, { recursive: true });
    this.#load();
  }

  get(id: string): StoredWidget | undefined {
    return this.#widgets.get(id);
  }

  put(id: string, widget: StoredWidget): void {
    if (!WIDGET_ID_RE.test(id)) {
      throw new Error(`invalid widget id "${id}": use letters, digits, "_" or "-"`);
    }
    this.#widgets.set(id, widget);
    this.#persist(id, widget);
  }

  /** All registered widgets, sorted by id (stable UI order). */
  list(): WidgetSummary[] {
    return [...this.#widgets.entries()]
      .map(([id, widget]) => ({ id, channelId: widget.channelId }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  #load(): void {
    const registryPath = join(this.#dir, REGISTRY_FILE);
    if (!existsSync(registryPath)) return;
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(registryPath, "utf8"));
    } catch {
      return; // unreadable registry: start empty, never crash the app
    }
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return;
    for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
      if (!WIDGET_ID_RE.test(id) || typeof entry !== "object" || entry === null) continue;
      const channelId = (entry as { channelId?: unknown }).channelId;
      const htmlPath = join(this.#dir, `${id}.html`);
      if (typeof channelId !== "string" || !existsSync(htmlPath)) continue;
      this.#widgets.set(id, { html: readFileSync(htmlPath, "utf8"), channelId });
    }
  }

  #persist(id: string, widget: StoredWidget): void {
    writeFileSync(join(this.#dir, `${id}.html`), widget.html, "utf8");
    const registry: Record<string, { channelId: string }> = {};
    for (const [key, value] of this.#widgets) registry[key] = { channelId: value.channelId };
    writeFileSync(join(this.#dir, REGISTRY_FILE), JSON.stringify(registry, null, 2), "utf8");
  }
}
