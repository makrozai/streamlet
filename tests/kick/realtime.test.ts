import { describe, expect, it } from "vitest";
import {
  classifyDisconnectCode,
  kickFeeds,
  KickRealtimeClient,
} from "../../src/kick/realtime.js";
import type {
  FetchLike,
  HttpResponseLike,
  RequestInitLike,
} from "../../src/kick/chatroom-id.js";
import type { PusherFrame, WebSocketLike } from "../../src/kick/pusher-client.js";

const DISCOVERY_URL = "https://web.kick.com/api/v1/realtime/connection";
const AUTH_URL = "https://web.kick.com/api/v1/realtime/auth/connection";
const WS_URL = "wss://realtime.us-west-2.platform.kick.com/connection/websocket";
const FEEDS = kickFeeds("1177", "42");

/** Minimal fake of the global WebSocket surface the client uses. */
class FakeWebSocket implements WebSocketLike {
  static instances: FakeWebSocket[] = [];

  url: string;
  readonly sent: string[] = [];
  closed = false;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
  }

  open(): void {
    this.onopen?.({});
  }

  /** A text frame carrying `payload` (objects are JSON-encoded). */
  message(payload: unknown): void {
    this.rawMessage(typeof payload === "string" ? payload : JSON.stringify(payload));
  }

  rawMessage(text: string): void {
    this.onmessage?.({ data: text });
  }

  closeFromServer(code: number, reason: string): void {
    this.onclose?.({ code, reason });
  }
}

interface ScheduledTimer {
  fn: () => void;
  ms: number;
  cleared: boolean;
}

function fakeTimers() {
  const scheduled: ScheduledTimer[] = [];
  return {
    scheduled,
    setTimeoutImpl: (fn: () => void, ms: number) => {
      const timer: ScheduledTimer = { fn, ms, cleared: false };
      scheduled.push(timer);
      return timer;
    },
    clearTimeoutImpl: (handle: unknown) => {
      (handle as ScheduledTimer).cleared = true;
    },
  };
}

interface FetchCall {
  url: string;
  init?: RequestInitLike;
}

function jsonResponse(body: unknown): HttpResponseLike {
  return { ok: true, status: 200, json: async () => body };
}

/** Fake HTTP for discovery + guest auth; records calls and bodies. */
function fakeFetch() {
  const calls: FetchCall[] = [];
  let authCount = 0;
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    if (url === DISCOVERY_URL) {
      return jsonResponse({
        data: {
          connections: [
            {
              provider: "centrifugo",
              credentials: { url: WS_URL },
            },
          ],
          mode: "websocket",
        },
      });
    }
    if (url === AUTH_URL) {
      authCount += 1;
      return jsonResponse({ data: { token: `jwt-${authCount}` } });
    }
    throw new Error(`unexpected request: ${url}`);
  };
  return { fetchImpl, calls };
}

function sentCommands(ws: FakeWebSocket): { id?: number; [key: string]: unknown }[] {
  return ws.sent.map((raw) => JSON.parse(raw) as { id?: number; [key: string]: unknown });
}

function subscribeChannels(ws: FakeWebSocket): string[] {
  return sentCommands(ws)
    .filter((cmd) => cmd["subscribe"])
    .map((cmd) => (cmd["subscribe"] as { channel: string }).channel);
}

const connectReply = {
  id: 1,
  connect: {
    client: "server-uuid",
    version: "6.9.7 PRO",
    expires: true,
    ttl: 2700,
    ping: 25,
    pong: true,
  },
};

/** Flushes the microtask chain behind the client's async open sequence. */
function tick(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function publication(channel: string, event: string, data: unknown): unknown {
  return {
    push: {
      channel,
      pub: {
        data: { event, data: typeof data === "string" ? data : JSON.stringify(data) },
        tags: { event },
      },
    },
  };
}

interface Harness {
  client: KickRealtimeClient;
  ws: () => FakeWebSocket;
  timers: ReturnType<typeof fakeTimers>;
  fetch: ReturnType<typeof fakeFetch>;
  frames: PusherFrame[];
  errors: Error[];
  closes: { code?: number; reason?: string }[];
  uuidCount: () => number;
}

function harness(options: { feeds?: string[] } = {}): Harness {
  const timers = fakeTimers();
  const fetch = fakeFetch();
  const frames: PusherFrame[] = [];
  const errors: Error[] = [];
  const closes: { code?: number; reason?: string }[] = [];
  let uuids = 0;
  const client = new KickRealtimeClient({
    feeds: options.feeds ?? FEEDS,
    fetchImpl: fetch.fetchImpl,
    webSocketFactory: (url) => new FakeWebSocket(url),
    uuidFactory: () => {
      uuids += 1;
      return `uuid-${uuids}`;
    },
    setTimeoutImpl: timers.setTimeoutImpl,
    clearTimeoutImpl: timers.clearTimeoutImpl,
    onFrame: (frame) => frames.push(frame),
    onError: (error) => errors.push(error),
    onClose: (info) => closes.push(info),
  });
  return {
    client,
    ws: () => FakeWebSocket.instances[FakeWebSocket.instances.length - 1]!,
    timers,
    fetch,
    frames,
    errors,
    closes,
    uuidCount: () => uuids,
  };
}

async function connected(h: Harness): Promise<FakeWebSocket> {
  await h.client.connect();
  const ws = h.ws();
  ws.open();
  ws.message(connectReply);
  return ws;
}

describe("KickRealtimeClient", () => {
  it("discovers the socket URL, fetches a guest token and sends the connect command on open", async () => {
    const h = harness();

    await h.client.connect();
    const ws = h.ws();
    ws.open();

    expect(h.fetch.calls.map((call) => call.url)).toEqual([DISCOVERY_URL, AUTH_URL]);
    const discoveryBody = JSON.parse(h.fetch.calls[0]?.init?.body ?? "{}") as {
      client: { id: string; type: string };
      capabilities: { accepted_providers: { provider: string }[] };
    };
    expect(discoveryBody.client).toEqual({ id: "uuid-1", type: "web" });
    expect(discoveryBody.capabilities.accepted_providers.map((p) => p.provider)).toEqual([
      "pusher",
      "centrifugo",
    ]);
    const authBody = JSON.parse(h.fetch.calls[1]?.init?.body ?? "{}") as {
      client_id: string;
    };
    expect(authBody.client_id).toBe("uuid-1");
    expect(ws.url).toBe(WS_URL);
    expect(sentCommands(ws)[0]).toEqual({
      id: 1,
      connect: { token: "jwt-1", name: "js" },
    });
  });

  it("subscribes to every feed after the connect reply", async () => {
    const h = harness();

    const ws = await connected(h);

    expect(subscribeChannels(ws)).toEqual(FEEDS);
  });

  it("handles line-batched commands in a single frame", async () => {
    const h = harness();
    await h.client.connect();
    const ws = h.ws();
    ws.open();

    ws.rawMessage(`${JSON.stringify(connectReply)}\n${JSON.stringify({ id: 2, subscribe: {} })}`);

    expect(subscribeChannels(ws)).toEqual(FEEDS);
    expect(h.errors).toEqual([]);
  });

  it("answers server pings with an empty {} frame", async () => {
    const h = harness();
    const ws = await connected(h);

    ws.rawMessage("{}");

    expect(ws.sent[ws.sent.length - 1]).toBe("{}");
  });

  it("reports unparseable frame lines without crashing", async () => {
    const h = harness();
    const ws = await connected(h);

    ws.rawMessage("garbage, not json");

    expect(h.errors).toHaveLength(1);
  });

  it("surfaces publications as {channel,event,data} with JSON data parsed", async () => {
    const h = harness();
    const ws = await connected(h);

    ws.message(publication("chatrooms.1177.v2", "ChatMessageEvent", { id: "m1" }));

    expect(h.frames).toEqual([
      {
        channel: "chatrooms.1177.v2",
        event: "ChatMessageEvent",
        data: { id: "m1" },
      },
    ]);
  });

  it("keeps non-JSON publication data as a string", async () => {
    const h = harness();
    const ws = await connected(h);

    ws.message(publication("channel_42", "SomeEvent", "plain text"));

    expect(h.frames[0]?.data).toBe("plain text");
  });

  it("skips a feed on a 103 subscribe error but keeps the rest", async () => {
    const h = harness();
    const ws = await connected(h);

    ws.message({ id: 3, error: { code: 103, message: "permission denied" } });
    ws.message(publication("chatrooms.1177.v2", "ChatMessageEvent", { id: "m1" }));

    expect(h.errors).toHaveLength(1);
    expect(h.errors[0]?.message).toContain("permission denied");
    expect(h.frames).toHaveLength(1);
    expect(ws.closed).toBe(false);
  });

  it("refresh() fetches a new guest token and sends the refresh command", async () => {
    const h = harness();
    const ws = await connected(h);

    await h.client.refresh();

    const refresh = sentCommands(ws).find((cmd) => cmd["refresh"]);
    expect(refresh?.["refresh"]).toEqual({ token: "jwt-2" });
  });

  it("classifies disconnect codes as reconnect or terminal", () => {
    expect(classifyDisconnectCode(3100)).toBe("reconnect");
    expect(classifyDisconnectCode(4200)).toBe("reconnect");
    expect(classifyDisconnectCode(1006)).toBe("reconnect");
    expect(classifyDisconnectCode(3600)).toBe("terminal");
    expect(classifyDisconnectCode(4700)).toBe("terminal");
    expect(classifyDisconnectCode(3999)).toBe("terminal");
  });

  it("schedules a backoff reconnect on a retryable close and resubscribes when it fires", async () => {
    const h = harness();
    const ws = await connected(h);

    ws.closeFromServer(3100, "lost");

    expect(h.closes).toEqual([{ code: 3100, reason: "lost" }]);
    expect(h.timers.scheduled).toHaveLength(1);
    const timer = h.timers.scheduled[0]!;
    expect(timer.ms).toBeGreaterThan(0);
    expect(timer.ms).toBeLessThan(300_000);

    timer.fn();
    await tick();
    const ws2 = h.ws();
    expect(ws2).not.toBe(ws);
    ws2.open();
    ws2.message(connectReply);

    expect(subscribeChannels(ws2)).toEqual(FEEDS);
    // Reconnects get a fresh guest token under the same client id.
    const lastAuth = h.fetch.calls[h.fetch.calls.length - 1];
    expect(lastAuth?.url).toBe(AUTH_URL);
    expect(JSON.parse(lastAuth?.init?.body ?? "{}")).toEqual({ client_id: "uuid-1" });
    expect(h.uuidCount()).toBe(1);
  });

  it("waits 5 minutes and reconnects as a new client on a terminal close", async () => {
    const h = harness();
    const ws = await connected(h);

    ws.closeFromServer(3600, "bye");

    expect(h.timers.scheduled).toHaveLength(1);
    expect(h.timers.scheduled[0]?.ms).toBe(300_000);

    h.timers.scheduled[0]?.fn();
    await tick();
    const lastAuth = h.fetch.calls[h.fetch.calls.length - 1];
    expect(lastAuth?.url).toBe(AUTH_URL);
    expect(JSON.parse(lastAuth?.init?.body ?? "{}")).toEqual({ client_id: "uuid-2" });
  });

  it("fetches a fresh token when the connect reply reports error 109", async () => {
    const h = harness();
    await h.client.connect();
    const ws = h.ws();
    ws.open();

    ws.message({ id: 1, error: { code: 109, message: "token expired" } });

    expect(h.timers.scheduled).toHaveLength(1);
    h.timers.scheduled[0]?.fn();
    await tick();
    const ws2 = h.ws();
    ws2.open();
    expect(sentCommands(ws2)[0]?.["connect"]).toEqual({ token: "jwt-2", name: "js" });
  });

  it("applies the reconnect policy to push.disconnect frames", async () => {
    const h = harness();
    const ws = await connected(h);

    ws.message({ push: { disconnect: { code: 3500, reason: "shutdown" } } });

    expect(h.timers.scheduled).toHaveLength(1);
    expect(h.timers.scheduled[0]?.ms).toBe(300_000);
  });

  it("disconnect() stops the reconnect loop", async () => {
    const h = harness();
    const ws = await connected(h);

    h.client.disconnect();
    ws.closeFromServer(3100, "lost");

    expect(ws.closed).toBe(true);
    expect(h.timers.scheduled.filter((timer) => !timer.cleared)).toHaveLength(0);
  });
});
