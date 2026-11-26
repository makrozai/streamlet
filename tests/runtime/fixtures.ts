/**
 * Shared fixtures for the runtime bridge tests.
 *
 * The BindingTable fixtures are hand-built to the EXACT shape compile.ts emits
 * (frozen contract: see tests/compiler/compile.test.ts), so the runtime tests
 * pin consumption of that shape without importing the compiler at runtime.
 */

import type { BindingTable } from "../../src/compiler/compile.js";
import type { EventActor, EventType, StreamEvent } from "../../src/domain/events.js";
import { FakeDocument, FakeElement, el, text } from "./helpers/fake-dom.js";

export interface StreamEventOpts {
  id?: string;
  channelId?: string;
  payload?: Record<string, unknown>;
  at?: string;
  actor?: EventActor;
  sessionId?: number;
}

export function streamEvent(type: EventType, opts: StreamEventOpts = {}): StreamEvent {
  return {
    id: opts.id ?? `evt-${type}`,
    platform: "kick",
    channelId: opts.channelId ?? "chan-1",
    type,
    payload: opts.payload ?? {},
    at: opts.at ?? "2026-11-26T12:00:00.000Z",
    ...(opts.actor ? { actor: opts.actor } : {}),
    ...(opts.sessionId !== undefined ? { sessionId: opts.sessionId } : {}),
  };
}

export function snapshotEnvelope(
  channelId: string,
  counters: Record<string, string | number | boolean>,
  last: Record<string, StreamEvent>,
): Record<string, unknown> {
  return { kind: "snapshot", channelId, counters, last };
}

export function eventEnvelope(channelId: string, event: StreamEvent): Record<string, unknown> {
  return { kind: "event", channelId, event };
}

export interface WidgetFixture {
  doc: FakeDocument;
  root: FakeElement;
  table: BindingTable;
  /** The element behind a data-swc-key (fails loudly when absent). */
  byKey(key: string): FakeElement;
  /** First text node of the element behind a key. */
  textOf(key: string): string;
}

export interface WidgetFixtureOpts {
  /** Extra bindings merged into the table (e.g. missing-element cases). */
  extraBindings?: BindingTable["bindings"];
  /** Compile-time initial values embedded into the table. */
  initialValues?: BindingTable["initialValues"];
  /** Table JSON embedded into the DOM; defaults to the fixture table. */
  tableJson?: string;
  /** Omit the swc-binding-table script entirely. */
  omitTableScript?: boolean;
}

export function widgetFixture(opts: WidgetFixtureOpts = {}): WidgetFixture {
  const table: BindingTable = {
    widgetType: "pill-last-follower",
    size: { width: 400, height: 120 },
    bindings: {
      "swc:last_follow.avatar": [{ kind: "attribute", key: "avatar", attribute: "src" }],
      "swc:last_follow.name": [{ kind: "text", key: "name" }],
      "swc:count.followers": [{ kind: "text", key: "count" }],
      "swc:list.donors[0].name": [{ kind: "text", key: "donor0" }],
      "swc:list.donors[0].amount": [{ kind: "text", key: "donor0" }],
      ...(opts.extraBindings ?? {}),
    },
    animations: [{ key: "badge", event: "follow" }],
    ...(opts.initialValues ? { initialValues: opts.initialValues } : {}),
  };

  const root = el("html", {}, [
    el("body", {}, [
      el("div", { class: "pill" }, [
        el("img", { "data-swc-key": "avatar", src: "{{swc:last_follow.avatar}}" }),
        el("span", { "data-swc-key": "name" }, [text("{{swc:last_follow.name}}")]),
        el("span", { "data-swc-key": "count" }, [text("Followers: {{swc:count.followers}}")]),
        el("b", { "data-swc-key": "badge", "data-swc-anim": "follow" }, [text("NEW")]),
        el("li", { "data-swc-key": "donor0" }, [
          text("{{swc:list.donors[0].name}} ({{swc:list.donors[0].amount}})"),
        ]),
        el("span", { "data-swc-key": "uptime" }, [text("Uptime: {{swc:stream.uptime}}")]),
      ]),
      ...(opts.omitTableScript
        ? []
        : [
            el("script", { id: "swc-binding-table" }, [
              text(opts.tableJson ?? JSON.stringify(table)),
            ]),
          ]),
    ]),
  ]);

  const doc = new FakeDocument(root);

  return {
    doc,
    root,
    table,
    byKey(key: string): FakeElement {
      const found = findKeyed(root, key);
      if (!found) throw new Error(`no element with data-swc-key="${key}"`);
      return found;
    },
    textOf(key: string): string {
      const element = this.byKey(key);
      const node = element.childNodes.find((c) => c.nodeType === 3);
      if (!node || node.nodeType !== 3) throw new Error(`no text node under key "${key}"`);
      return node.nodeValue ?? "";
    },
  };
}

function findKeyed(root: FakeElement, key: string): FakeElement | undefined {
  for (const child of root.childNodes) {
    if (child instanceof FakeElement) {
      if (child.getAttribute("data-swc-key") === key) return child;
      const nested = findKeyed(child, key);
      if (nested) return nested;
    }
  }
  return undefined;
}
