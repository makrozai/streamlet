/**
 * Test harness for reading Server-Sent Events over a real loopback socket.
 * Loopback only — no external network. Not a test file (no `.test.` suffix).
 */

import { get as httpGet, type ClientRequest, type IncomingMessage } from "node:http";

export interface SseFrame {
  /** SSE event name (`event:` field); never empty for parsed data frames. */
  name: string;
  /** Parsed JSON from the frame's `data:` field. */
  data: unknown;
}

export interface SseProbe {
  /** Raw bytes received so far (framing assertions run against this). */
  raw(): string;
  /** Complete frames parsed from the raw stream (trailing partial frame ignored). */
  frames(): SseFrame[];
  /** Resolves when the predicate holds; rejects after `timeoutMs` (default 2000). */
  waitFor(predicate: () => boolean, label: string, timeoutMs?: number): Promise<void>;
  /** Destroys the connection (server sees the client close). */
  close(): void;
}

/** Opens an SSE connection and starts collecting bytes. */
export async function openSseProbe(url: string): Promise<SseProbe> {
  return await new Promise<SseProbe>((resolve, reject) => {
    const req: ClientRequest = httpGet(url, (res: IncomingMessage) => {
      let raw = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        raw += chunk;
      });
      res.on("error", () => {
        // Aborted during test teardown; bytes collected so far are kept.
      });
      resolve({
        raw: () => raw,
        frames: () => parseFrames(raw),
        waitFor: async (predicate, label, timeoutMs) => {
          await waitFor(predicate, label, timeoutMs);
        },
        close: () => {
          req.destroy();
        },
      });
    });
    req.on("error", reject);
  });
}

/** Parses complete SSE frames; the possibly-incomplete trailing block is ignored. */
export function parseFrames(raw: string): SseFrame[] {
  const blocks = raw.split("\n\n");
  blocks.pop();
  const frames: SseFrame[] = [];
  for (const block of blocks) {
    if (block === "" || block.startsWith(":")) continue;
    let name = "";
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) name = line.slice("event: ".length);
      else if (line.startsWith("data: ")) dataLines.push(line.slice("data: ".length));
    }
    if (name !== "" && dataLines.length > 0) {
      frames.push({ name, data: JSON.parse(dataLines.join("\n")) as unknown });
    }
  }
  return frames;
}

/** Polls a predicate until it holds; rejects on timeout with the label. */
export async function waitFor(
  predicate: () => boolean,
  label: string,
  timeoutMs = 2000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (predicate()) return;
    if (Date.now() > deadline) throw new Error(`timed out waiting for: ${label}`);
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 5);
    });
  }
}
