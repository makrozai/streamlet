import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PUSHER_APP_KEY,
  KickPusherClient,
  type PusherFrame,
  type WebSocketLike,
} from "../../src/kick/pusher-client.js";

const EXPECTED_URL = `wss://ws-us2.pusher.com/app/${DEFAULT_PUSHER_APP_KEY}?protocol=7&client=swc`;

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

  /** Test helpers simulating server-side activity. */
  open(): void {
    this.onopen?.({});
  }

  /** A text frame carrying `payload` (string frames arrive as-is). */
  message(payload: unknown): void {
    this.onmessage?.({
      data: typeof payload === "string" ? payload : JSON.stringify(payload),
    });
  }

  error(): void {
    this.onerror?.({});
  }

  closeFromServer(code: number, reason: string): void {
    this.onclose?.({ code, reason });
  }
}

function sentFrames(ws: FakeWebSocket): { event: string; data: unknown }[] {
  return ws.sent.map((raw) => JSON.parse(raw) as { event: string; data: unknown });
}

afterEach(() => {
  FakeWebSocket.instances = [];
  delete (globalThis as { WebSocket?: unknown }).WebSocket;
});

describe("KickPusherClient", () => {
  it("connects to the Kick Pusher URL with the default app key", () => {
    const ws = new FakeWebSocket("");
    const client = new KickPusherClient({
      chatroomId: "1177",
      channelId: "42",
      webSocketFactory: (url) => {
        ws.url = url;
        return ws;
      },
    });

    client.connect();

    expect(ws.url).toBe(EXPECTED_URL);
  });

  it("uses a custom app key when provided", () => {
    const ws = new FakeWebSocket("");
    const client = new KickPusherClient({
      chatroomId: "1177",
      channelId: "42",
      appKey: "customkey",
      webSocketFactory: (url) => {
        ws.url = url;
        return ws;
      },
    });

    client.connect();

    expect(ws.url).toBe("wss://ws-us2.pusher.com/app/customkey?protocol=7&client=swc");
  });

  it("uses the global WebSocket when no factory is injected", () => {
    (globalThis as { WebSocket?: unknown }).WebSocket = FakeWebSocket;

    const client = new KickPusherClient({ chatroomId: "1177", channelId: "42" });
    client.connect();

    const ws = FakeWebSocket.instances[0];
    expect(ws?.url).toBe(EXPECTED_URL);
  });

  it("subscribes to chatrooms.{chatroomId}.v2 and channel_{channelId} after connection_established", () => {
    const ws = new FakeWebSocket("");
    const client = new KickPusherClient({
      chatroomId: "1177",
      channelId: "42",
      webSocketFactory: () => ws,
    });
    client.connect();

    ws.message({ event: "pusher:connection_established", data: '{"socket_id":"1.2"}' });

    const frames = sentFrames(ws);
    const subscriptions = frames.filter((f) => f.event === "pusher:subscribe");
    expect(subscriptions).toHaveLength(2);
    const channels = subscriptions.map((f) => (f.data as { channel: string }).channel);
    expect(channels).toEqual(["chatrooms.1177.v2", "channel_42"]);
  });

  it("does not subscribe before connection_established", () => {
    const ws = new FakeWebSocket("");
    const client = new KickPusherClient({
      chatroomId: "1177",
      channelId: "42",
      webSocketFactory: () => ws,
    });
    client.connect();

    expect(ws.sent).toHaveLength(0);
  });

  it("surfaces application frames with JSON string data parsed", () => {
    const frames: PusherFrame[] = [];
    const ws = new FakeWebSocket("");
    const client = new KickPusherClient({
      chatroomId: "1177",
      channelId: "42",
      webSocketFactory: () => ws,
      onFrame: (frame) => frames.push(frame),
    });
    client.connect();

    ws.message({
      event: "App\\Events\\ChatMessageEvent",
      channel: "chatrooms.1177.v2",
      data: '{"id":"m1","content":"hi"}',
    });

    expect(frames).toHaveLength(1);
    expect(frames[0]?.channel).toBe("chatrooms.1177.v2");
    expect(frames[0]?.event).toBe("App\\Events\\ChatMessageEvent");
    expect(frames[0]?.data).toEqual({ id: "m1", content: "hi" });
  });

  it("keeps non-JSON data as a string", () => {
    const frames: PusherFrame[] = [];
    const ws = new FakeWebSocket("");
    const client = new KickPusherClient({
      chatroomId: "1177",
      channelId: "42",
      webSocketFactory: () => ws,
      onFrame: (frame) => frames.push(frame),
    });
    client.connect();

    ws.message({ event: "SomeEvent", channel: "channel_42", data: "plain text" });

    expect(frames[0]?.data).toBe("plain text");
  });

  it("accepts data that is already an object", () => {
    const frames: PusherFrame[] = [];
    const ws = new FakeWebSocket("");
    const client = new KickPusherClient({
      chatroomId: "1177",
      channelId: "42",
      webSocketFactory: () => ws,
      onFrame: (frame) => frames.push(frame),
    });
    client.connect();

    ws.message({ event: "SomeEvent", channel: "channel_42", data: { a: 1 } });

    expect(frames[0]?.data).toEqual({ a: 1 });
  });

  it("surfaces pusher_internal:subscription_succeeded per channel", () => {
    const frames: PusherFrame[] = [];
    const ws = new FakeWebSocket("");
    const client = new KickPusherClient({
      chatroomId: "1177",
      channelId: "42",
      webSocketFactory: () => ws,
      onFrame: (frame) => frames.push(frame),
    });
    client.connect();

    ws.message({
      event: "pusher_internal:subscription_succeeded",
      channel: "chatrooms.1177.v2",
      data: "{}",
    });

    expect(frames).toHaveLength(1);
    expect(frames[0]?.channel).toBe("chatrooms.1177.v2");
    expect(frames[0]?.event).toBe("pusher_internal:subscription_succeeded");
  });

  it("answers pusher:ping with pusher:pong", () => {
    const ws = new FakeWebSocket("");
    const client = new KickPusherClient({
      chatroomId: "1177",
      channelId: "42",
      webSocketFactory: () => ws,
    });
    client.connect();

    ws.message({ event: "pusher:ping", data: "{}" });

    const pong = sentFrames(ws).find((f) => f.event === "pusher:pong");
    expect(pong).toBeDefined();
  });

  it("does not surface protocol frames (connection_established, ping, pong)", () => {
    const frames: PusherFrame[] = [];
    const ws = new FakeWebSocket("");
    const client = new KickPusherClient({
      chatroomId: "1177",
      channelId: "42",
      webSocketFactory: () => ws,
      onFrame: (frame) => frames.push(frame),
    });
    client.connect();

    ws.message({ event: "pusher:connection_established", data: "{}" });
    ws.message({ event: "pusher:ping", data: "{}" });
    ws.message({ event: "pusher:pong", data: "{}" });

    expect(frames).toHaveLength(0);
  });

  it("reports pusher:error via onError", () => {
    const errors: Error[] = [];
    const ws = new FakeWebSocket("");
    const client = new KickPusherClient({
      chatroomId: "1177",
      channelId: "42",
      webSocketFactory: () => ws,
      onError: (error) => errors.push(error),
    });
    client.connect();

    ws.message({
      event: "pusher:error",
      data: { code: 4001, message: "App key not in this cluster" },
    });

    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toContain("App key not in this cluster");
  });

  it("reports socket errors via onError", () => {
    const errors: Error[] = [];
    const ws = new FakeWebSocket("");
    const client = new KickPusherClient({
      chatroomId: "1177",
      channelId: "42",
      webSocketFactory: () => ws,
      onError: (error) => errors.push(error),
    });
    client.connect();

    ws.error();

    expect(errors).toHaveLength(1);
  });

  it("reports unparseable frames via onError without crashing", () => {
    const errors: Error[] = [];
    const ws = new FakeWebSocket("");
    const client = new KickPusherClient({
      chatroomId: "1177",
      channelId: "42",
      webSocketFactory: () => ws,
      onError: (error) => errors.push(error),
    });
    client.connect();

    ws.message("garbage, not json");

    expect(errors).toHaveLength(1);
  });

  it("reports close with code and reason via onClose", () => {
    const closes: { code?: number; reason?: string }[] = [];
    const ws = new FakeWebSocket("");
    const client = new KickPusherClient({
      chatroomId: "1177",
      channelId: "42",
      webSocketFactory: () => ws,
      onClose: (info) => closes.push(info),
    });
    client.connect();

    ws.closeFromServer(4001, "terminated");

    expect(closes).toEqual([{ code: 4001, reason: "terminated" }]);
  });

  it("disconnect() closes the socket", () => {
    const ws = new FakeWebSocket("");
    const client = new KickPusherClient({
      chatroomId: "1177",
      channelId: "42",
      webSocketFactory: () => ws,
    });
    client.connect();

    client.disconnect();

    expect(ws.closed).toBe(true);
  });
});
