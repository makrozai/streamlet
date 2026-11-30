/**
 * Designer demo data: deterministic sample events stored under the reserved
 * {@link DEMO_CHANNEL} so the preview and its `?demo=1` URL show real content.
 *
 * Why storage instead of a one-shot publish: the widget gets its initial state
 * from the SSE `snapshot` on connect. Publishing samples on the bus only
 * reaches clients that are already listening, which made the designer preview
 * (and every freshly opened URL) look empty. Seeding the store means any
 * widget that connects later gets the same data, with no timing races.
 *
 * Idempotent by construction: the channel is cleared before each seed, so
 * repeated app starts or config saves never accumulate duplicates.
 */

import { WIDGET_TYPES } from "../catalog/widget-types.js";
import type { StreamEvent } from "../domain/events.js";
import type { AddEventInput } from "../store/event-store.js";
import { sampleEventsForWidget } from "./simulate.js";

/** The two store operations the seed needs (EventStore satisfies it). */
export interface DemoSeedStore {
  clearChannel(channelId: string): void;
  addEvent(input: AddEventInput): StreamEvent;
}

export interface DemoSeedDeps {
  store: DemoSeedStore;
  /** Channel to seed (the reserved demo channel). */
  channelId: string;
  /** Per-widget-type goal target (the saved instance config). */
  targetFor?: (typeId: string) => number | undefined;
}

/** Seeds every built-in widget's sample data; returns the events written. */
export function seedDemoChannel(deps: DemoSeedDeps): number {
  deps.store.clearChannel(deps.channelId);

  // Sample builders share values across widgets (e.g. the donor list appears in
  // two designs); write each distinct value once. Later events win on reads
  // (newest first), so keep distinct values distinct.
  const seen = new Set<string>();
  const pending: AddEventInput[] = [];
  const base = Date.now();
  for (const type of WIDGET_TYPES) {
    if (type.id === "custom") continue;
    for (const event of sampleEventsForWidget(
      type.id,
      deps.channelId,
      deps.targetFor?.(type.id),
    )) {
      const key = `${event.type}|${JSON.stringify(event.payload)}|${JSON.stringify(event.actor ?? null)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pending.push({
        platform: event.platform,
        channelId: deps.channelId,
        type: event.type,
        payload: event.payload,
        ...(event.actor !== undefined ? { actor: event.actor } : {}),
        // Monotonic timestamps so `lastByType` ordering is deterministic.
        at: new Date(base + pending.length).toISOString(),
      });
    }
  }
  for (const input of pending) deps.store.addEvent(input);
  return pending.length;
}
