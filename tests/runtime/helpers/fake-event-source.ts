/**
 * EventSource-like fake for the runtime bridge tests (no network).
 * Records the constructed URL, registered listeners and close() calls, and
 * lets tests emit named SSE messages with JSON `data`.
 */

export type FakeListener = (event: { data: string }) => void;

export class FakeEventSource {
  readonly url: string;
  closed = false;
  readonly listeners = new Map<string, Set<FakeListener>>();

  constructor(url: string) {
    this.url = url;
  }

  addEventListener(type: string, listener: FakeListener): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  close(): void {
    this.closed = true;
  }

  /** Emits a named SSE message; `data` is JSON-encoded like the real wire. */
  emit(type: string, data: unknown): void {
    const payload = typeof data === "string" ? data : JSON.stringify(data);
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ data: payload });
    }
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

export interface FakeEventSourceHarness {
  factory: (url: string) => FakeEventSource;
  created: FakeEventSource[];
  /** The most recently created stream (fails loudly when none). */
  last(): FakeEventSource;
}

export function fakeEventSourceFactory(): FakeEventSourceHarness {
  const created: FakeEventSource[] = [];
  return {
    created,
    factory(url: string): FakeEventSource {
      const source = new FakeEventSource(url);
      created.push(source);
      return source;
    },
    last(): FakeEventSource {
      const source = created[created.length - 1];
      if (!source) throw new Error("no FakeEventSource was created");
      return source;
    },
  };
}
