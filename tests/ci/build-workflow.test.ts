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

/** Parse the matrix `include` entries (os, artifact name and artifact paths). */
function matrixEntries(block: string): Array<{
  os: string;
  artifactName: string;
  artifactPaths: string[];
}> {
  const lines = block.split(/\r?\n/);
  const includeIndex = lines.findIndex((line) => /^\s+include:\s*$/.test(line));
  if (includeIndex === -1) return [];
  const includeIndent = (lines[includeIndex]?.match(/^(\s*)/)?.[1] ?? "").length;
  const entries: Array<{ os: string; artifactName: string; artifactPaths: string[] }> = [];
  let current: { os: string; artifactName: string; artifactPaths: string[] } | null = null;
  let currentIndent = -1;
  let pathIndent = -1;

  for (let i = includeIndex + 1; i < lines.length; i += 1) {
    const raw = lines[i] ?? "";
    if (raw.trim().length === 0) continue;
    const indent = (raw.match(/^(\s*)/)?.[1] ?? "").length;
    if (indent <= includeIndent) break;

    const itemMatch = raw.match(/^(\s*)-\s+os:\s*(\S+)\s*$/);
    if (itemMatch) {
      if (current) entries.push(current);
      currentIndent = (itemMatch[1] ?? "").length;
      current = { os: itemMatch[2] ?? "", artifactName: "", artifactPaths: [] };
      pathIndent = -1;
      continue;
    }
    if (!current) continue;

    if (indent === currentIndent + 2) {
      pathIndent = indent;
      const nameMatch = raw.match(/^\s*artifact_name:\s*(\S+)\s*$/);
      if (nameMatch) {
        current.artifactName = nameMatch[1] ?? "";
      }
      continue;
    }
    if (pathIndent !== -1 && indent > pathIndent) {
      current.artifactPaths.push(raw.trim());
    }
  }
  if (current) entries.push(current);
  return entries;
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

  it("runs a windows/macos/ubuntu matrix with one named artifact per OS", () => {
    expect(build).toContain("runs-on: ${{ matrix.os }}");
    const entries = matrixEntries(build);
    expect(entries.map((entry) => [entry.os, entry.artifactName])).toEqual([
      ["windows-latest", "streamlet-installer-windows"],
      ["macos-latest", "streamlet-installer-macos"],
      ["ubuntu-latest", "streamlet-installer-linux"],
    ]);
    expect(entries).toHaveLength(3);
  });

  it("uploads per-OS installer globs excluding unpacked trees and builder-debug.yml", () => {
    expect(build).toContain("uses: actions/upload-artifact@v7");
    expect(build).toContain("name: ${{ matrix.artifact_name }}");
    expect(build).toContain("path: ${{ matrix.artifact_path }}");
    expect(build).toContain("if-no-files-found: error");
    expect(build).toContain("retention-days: 90");

    const entries = matrixEntries(build);
    expect(entries.find((entry) => entry.os === "windows-latest")?.artifactPaths).toEqual([
      "release/*-setup.exe",
      "release/*.blockmap",
      "release/latest.yml",
      "!release/win-unpacked/**",
      "!release/builder-debug.yml",
    ]);
    expect(entries.find((entry) => entry.os === "macos-latest")?.artifactPaths).toEqual([
      "release/*.dmg",
      "release/*.zip",
      "release/*.blockmap",
      "release/latest-mac.yml",
      "!release/win-unpacked/**",
      "!release/builder-debug.yml",
    ]);
    expect(entries.find((entry) => entry.os === "ubuntu-latest")?.artifactPaths).toEqual([
      "release/*.AppImage",
      "release/*.deb",
      "release/*.blockmap",
      "release/latest-linux.yml",
      "!release/win-unpacked/**",
      "!release/builder-debug.yml",
    ]);
    for (const entry of entries) {
      expect(entry.artifactPaths).toContain("!release/win-unpacked/**");
      expect(entry.artifactPaths).toContain("!release/builder-debug.yml");
    }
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
