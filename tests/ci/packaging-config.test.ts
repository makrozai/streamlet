/**
 * Packaging config pin for `electron-builder.yml` (macOS + Linux targets) and
 * the README install instructions. The Windows NSIS target stays intact and no
 * publish provider is configured (local-first builds; CI forces --publish never).
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const BUILDER = readFileSync(resolve(ROOT, "electron-builder.yml"), "utf8");
const PACKAGE = JSON.parse(readFileSync(resolve(ROOT, "package.json"), "utf8")) as {
  author: string;
  description: string;
  version: string;
};
const README = readFileSync(resolve(ROOT, "README.md"), "utf8");

/** Slice a top-level YAML key block (from `key:` up to the next top-level key). */
function topLevelBlock(text: string, key: string): string {
  const lines = text.split(/\r?\n/);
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

describe("electron-builder macOS config", () => {
  const mac = topLevelBlock(BUILDER, "mac");

  it("builds dmg and zip for x64 and arm64 under the entertainment category", () => {
    expect(mac.length).toBeGreaterThan(0);
    const targets = [...mac.matchAll(/^\s+-\s+target:\s*(\S+)\s*$/gm)].map((m) => m[1]);
    expect(targets).toEqual(["dmg", "zip"]);
    const lines = mac.split(/\r?\n/).map((line) => line.trim());
    expect(lines.filter((line) => line === "- x64")).toHaveLength(2);
    expect(lines.filter((line) => line === "- arm64")).toHaveLength(2);
    expect(mac).toContain("category: public.app-category.entertainment");
  });

  it("omits the mac icon key while build/icon.png is not a 512x512 PNG", () => {
    expect(mac).not.toMatch(/^\s+icon:/m);
  });
});

describe("electron-builder Linux config", () => {
  const linux = topLevelBlock(BUILDER, "linux");

  it("builds AppImage and deb for x64 with AudioVideo category", () => {
    expect(linux.length).toBeGreaterThan(0);
    const targets = [...linux.matchAll(/^\s+-\s+target:\s*(\S+)\s*$/gm)].map((m) => m[1]);
    expect(targets).toEqual(["AppImage", "deb"]);
    const lines = linux.split(/\r?\n/).map((line) => line.trim());
    expect(lines.filter((line) => line === "- x64")).toHaveLength(2);
    expect(lines.filter((line) => line === "- arm64")).toHaveLength(0);
    expect(linux).toContain("category: AudioVideo");
  });

  it("derives synopsis and description from package.json and maintainer from author", () => {
    const synopsis = PACKAGE.description.split(":")[0];
    expect(linux).toContain(`synopsis: ${JSON.stringify(synopsis)}`);
    expect(linux).toContain(`description: ${JSON.stringify(PACKAGE.description)}`);
    expect(linux).toContain(`maintainer: ${PACKAGE.author}`);
  });

  it("names the Linux executable and installers after the Streamlet product", () => {
    expect(linux).toContain("executableName: streamlet");
    const patternMatch = linux.match(/^\s+artifactName:\s*"([^"]+)"\s*$/m);
    expect(patternMatch?.[1]).toBe("${productName}-${version}-${arch}.${ext}");

    const productMatch = BUILDER.match(/^productName:\s*(\S+)\s*$/m);
    const productName = productMatch?.[1] ?? "";
    const expand = (ext: string, arch: string) =>
      (patternMatch?.[1] ?? "")
        .replaceAll("${productName}", productName)
        .replaceAll("${version}", PACKAGE.version)
        .replaceAll("${arch}", arch)
        .replaceAll("${ext}", ext);
    expect(expand("deb", "amd64")).toBe(`Streamlet-${PACKAGE.version}-amd64.deb`);
    expect(expand("AppImage", "x86_64")).toBe(`Streamlet-${PACKAGE.version}-x86_64.AppImage`);
  });

  it("sets desktopName and syncDesktopName from electron-builder.yml", () => {
    const extraMetadata = topLevelBlock(BUILDER, "extraMetadata");
    expect(extraMetadata).toContain("desktopName: streamlet.desktop");
    expect(linux).toContain("syncDesktopName: true");
  });
});

describe("electron-builder Windows and publish settings", () => {
  it("keeps the Windows NSIS target and config", () => {
    const win = topLevelBlock(BUILDER, "win");
    const nsis = topLevelBlock(BUILDER, "nsis");
    expect(win).toContain("icon: build/icon.ico");
    expect(win).toContain("- target: nsis");
    expect(win).toContain("- x64");
    expect(win).toContain('artifactName: "${productName}-${version}-setup.${ext}"');
    expect(nsis).toContain("oneClick: false");
    expect(nsis).toContain("perMachine: false");
    expect(nsis).toContain("allowToChangeInstallationDirectory: true");
    expect(nsis).toContain("createDesktopShortcut: true");
    expect(nsis).toContain("createStartMenuShortcut: true");
  });

  it("keeps no publish provider configured", () => {
    const activeLines = BUILDER.split(/\r?\n/)
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
    expect(activeLines).not.toMatch(/^publish:/m);
  });
});

describe("README install instructions", () => {
  const install = README.slice(
    README.indexOf("## Install"),
    README.indexOf("### Account credentials"),
  );

  it("documents each platform and the GitHub Releases download source", () => {
    expect(install.length).toBeGreaterThan(0);
    expect(install).toContain("GitHub Releases");
    expect(install).toContain("Streamlet-<version>-setup.exe");
    expect(install).toContain(".dmg");
    expect(install).toContain(".zip");
    expect(install).toContain(".AppImage");
    expect(install).toContain(".deb");
  });

  it("states the honest signing caveats for each platform", () => {
    expect(install).toContain("SmartScreen");
    expect(install).toContain("SignPath");
    expect(install).toContain("Gatekeeper");
    expect(install).toContain("right-click");
    expect(install).toMatch(/Open/);
    expect(install).toMatch(/no signing|need no signing/i);
  });
});

describe("README development commands", () => {
  const development = README.slice(
    README.indexOf("## Development"),
    README.indexOf("Environment / CLI switches"),
  );

  it("describes npm run dist as producing all platform installers", () => {
    const distLine = development
      .split(/\r?\n/)
      .find((line) => line.trim().startsWith("npm run dist"));
    expect(distLine).toBeDefined();
    expect(distLine).toContain("setup.exe");
    expect(distLine).toContain(".dmg");
    expect(distLine).toContain(".zip");
    expect(distLine).toContain("AppImage");
    expect(distLine).toContain("deb");
  });
});
