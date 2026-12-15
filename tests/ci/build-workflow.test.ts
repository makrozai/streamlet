/**
 * CI hardening pin for `.github/workflows/build.yml`.
 *
 * The workflow is the only automated path that produces the Windows installer
 * and it runs with a read-only token. These assertions read the workflow as
 * raw text (no YAML dependency) and pin the properties an independent verifier
 * flagged: current action majors, no publish path, no write permission and no
 * secret reference, the exact build step order, the artifact exclusions, and
 * the disabled signing job staying disabled with a single placeholder step.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const WF = readFileSync(resolve(HERE, "../../.github/workflows/build.yml"), "utf8");

/** Non-empty, non-comment lines of a text block, trimmed of trailing spaces. */
function contentLines(block: string): string[] {
  return block
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trim();
      return trimmed.length > 0 && !trimmed.startsWith("#");
    })
    .map((line) => line.replace(/\s+$/, ""));
}

/** Slice a top-level YAML key block (from `key:` up to the next top-level key). */
function topLevelBlock(key: string): string {
  const lines = WF.split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp(`^${key}:`).test(line));
  if (start === -1) return "";
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (line.length > 0 && !/^\s/.test(line) && !line.startsWith("#")) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}

/** Slice a top-level job block (`  <id>:` under `jobs:`) up to the next job. */
function jobBlock(jobId: string): string {
  const lines = WF.split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp(`^  ${jobId}:(\\s|#|$)`).test(line));
  if (start === -1) return "";
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (/^ {2}\S/.test(line) && !line.trim().startsWith("#")) {
      end = i;
      break;
    }
    if (/^\S/.test(line) && !line.trim().startsWith("#")) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}

describe("build workflow triggers and permissions", () => {
  it("runs only on manual dispatch and v* tag pushes", () => {
    const block = topLevelBlock("on");
    expect(block.length).toBeGreaterThan(0);
    expect(contentLines(block)).toEqual([
      "on:",
      "  workflow_dispatch:",
      "  push:",
      "    tags:",
      '      - "v*"',
    ]);
  });

  it("requests contents: read and nothing else", () => {
    const block = topLevelBlock("permissions");
    expect(block.length).toBeGreaterThan(0);
    expect(contentLines(block)).toEqual(["permissions:", "  contents: read"]);
  });

  it("references no secret, no pull_request_target and no write permission", () => {
    expect(WF).not.toMatch(/secrets\./);
    expect(WF).not.toContain("pull_request_target");
    expect(WF).not.toMatch(/\bwrite\b/);
  });
});

describe("build job", () => {
  const build = jobBlock("build");

  it("uses the current action majors", () => {
    expect(build).toContain("uses: actions/checkout@v7");
    expect(build).toContain("uses: actions/setup-node@v7");
    expect(build).toContain("uses: actions/upload-artifact@v7");
    const majors = [...build.matchAll(/uses:\s*actions\/(checkout|setup-node|upload-artifact)@(\S+)/g)].map(
      (m) => `${m[1]}@${m[2]}`,
    );
    expect(majors.sort()).toEqual(["checkout@v7", "setup-node@v7", "upload-artifact@v7"]);
  });

  it("runs the steps in the exact expected order", () => {
    const anchors = [
      "uses: actions/checkout@v7",
      "uses: actions/setup-node@v7",
      "run: npm ci",
      "run: npm test",
      "run: npm run dist -- --publish never",
      "uses: actions/upload-artifact@v7",
    ];
    const offsets = anchors.map((anchor) => {
      const index = build.indexOf(anchor);
      expect(index, `missing step anchor: ${anchor}`).toBeGreaterThan(-1);
      return index;
    });
    const sorted = [...offsets].sort((a, b) => a - b);
    expect(offsets).toEqual(sorted);
  });

  it("never invokes electron-builder without --publish never", () => {
    const distLines = build
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^run:\s*npm run dist\b/.test(line));
    expect(distLines).toEqual(["run: npm run dist -- --publish never"]);
  });

  it("uploads release/ excluding win-unpacked and builder-debug.yml", () => {
    expect(build).toContain("uses: actions/upload-artifact@v7");
    expect(build).toContain("!release/win-unpacked/**");
    expect(build).toContain("!release/builder-debug.yml");
    expect(build).toContain("if-no-files-found: error");
    expect(build).toContain("retention-days: 90");

    const upload = build.slice(build.indexOf("uses: actions/upload-artifact@v7"));
    // The exclusion lines must live inside the artifact `path:` block, right
    // after the `release/` root entry.
    const pathBlock = upload.slice(upload.indexOf("path:"));
    expect(contentLines(pathBlock).slice(0, 4).map((line) => line.trim())).toEqual([
      "path: |",
      "release/",
      "!release/win-unpacked/**",
      "!release/builder-debug.yml",
    ]);
  });
});

describe("sign job", () => {
  const sign = jobBlock("sign");

  it("is gated off with if: ${{ false }}", () => {
    expect(sign.length).toBeGreaterThan(0);
    expect(sign).toContain("if: ${{ false }}");
  });

  it("has exactly one placeholder step", () => {
    expect(sign).toContain("steps:");
    expect([...sign.matchAll(/^\s+- name:/gm)].length).toBe(1);
    expect([...sign.matchAll(/^\s+run:/gm)].length).toBe(1);
    expect(sign).not.toMatch(/uses:/);
  });
});
