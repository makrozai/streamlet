import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp, type App } from "../../src/app/compose.js";
import { openSseProbe, type SseProbe } from "../bus/sse-harness.js";

/* LIFO teardown (Windows EPERM: release in reverse acquisition order). */
const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

describe("app shutdown with open SSE streams", () => {
  it("stop() resolves in under 2 s while a widget bus stream is open", async () => {
    const dir = mkdtempSync(join(tmpdir(), "swc-shutdown-"));
    const app: App = createApp({ dbPath: join(dir, "swc.db"), kick: { slug: "" }, port: 0 });
    let probe: SseProbe | undefined;
    cleanups.push(async () => {
      probe?.close();
      await app.stop().catch(() => {});
      rmSync(dir, { recursive: true, force: true });
    });

    const port = await app.start();
    probe = await openSseProbe(`http://127.0.0.1:${port}/live?channel=probe`);
    await probe.waitFor(() => (probe?.frames().length ?? 0) > 0, "first SSE chunk");

    const startedAt = Date.now();
    await app.stop();
    const elapsedMs = Date.now() - startedAt;

    expect(elapsedMs).toBeLessThan(2000);
    await app.stop(); // idempotent after shutdown
    probe.close();
  });
});
