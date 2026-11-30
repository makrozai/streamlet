import { existsSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  APP_DATA_DIRNAME,
  LEGACY_DEV_DIRNAME,
  migrateUserData,
  readChannelSlugs,
} from "../../electron/user-data.js";

const cleanups: string[] = [];
afterEach(() => {
  for (const dir of cleanups.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function appDataRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), "swc-userdata-"));
  cleanups.push(dir);
  return dir;
}

function writeStore(root: string, folder: string, channels: string[]): string {
  const dir = join(root, folder);
  mkdirSync(dir, { recursive: true });
  const dbPath = join(dir, "swc.db");
  const db = new DatabaseSync(dbPath);
  db.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)").run(
    "channels",
    JSON.stringify(channels),
  );
  db.close();
  return dbPath;
}

describe("migrateUserData", () => {
  it("is a no-op on a fresh machine", () => {
    const root = appDataRoot();
    const result = migrateUserData({ appDataRoot: root });

    expect(result.status).toBe("fresh");
    expect(result.targetDir).toBe(join(root, APP_DATA_DIRNAME));
    expect(existsSync(result.targetDir)).toBe(true);
    expect(existsSync(join(result.targetDir, "swc.db"))).toBe(false);
  });

  it("copies the legacy dev store when the target has none", () => {
    const root = appDataRoot();
    writeStore(root, LEGACY_DEV_DIRNAME, ["makrozai"]);

    const result = migrateUserData({ appDataRoot: root });

    expect(result.status).toBe("copied");
    expect(readChannelSlugs(join(root, APP_DATA_DIRNAME, "swc.db"))).toEqual(["makrozai"]);
  });

  it("replaces an empty target with the legacy store and keeps a backup", () => {
    const root = appDataRoot();
    writeStore(root, LEGACY_DEV_DIRNAME, ["makrozai"]);
    writeStore(root, APP_DATA_DIRNAME, []);
    const now = () => 1234;

    const result = migrateUserData({ appDataRoot: root, now });

    expect(result.status).toBe("replaced");
    expect(result.backupPath).toBe(join(root, APP_DATA_DIRNAME, "swc.db.bak-1234"));
    expect(existsSync(result.backupPath ?? "")).toBe(true);
    expect(readChannelSlugs(join(root, APP_DATA_DIRNAME, "swc.db"))).toEqual(["makrozai"]);
  });

  it("keeps a target that already has a channel", () => {
    const root = appDataRoot();
    writeStore(root, LEGACY_DEV_DIRNAME, ["other"]);
    writeStore(root, APP_DATA_DIRNAME, ["makrozai"]);

    const result = migrateUserData({ appDataRoot: root });

    expect(result.status).toBe("kept");
    expect(readChannelSlugs(join(root, APP_DATA_DIRNAME, "swc.db"))).toEqual(["makrozai"]);
  });
});
