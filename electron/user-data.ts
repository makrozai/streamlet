/**
 * One data root for every launch mode (S1).
 *
 * Electron's default userData name is `Electron` when the app runs from a
 * script (`npm start`), while a packaged build uses the app name. That split
 * makes the same person see two different channels/events depending on how the
 * app was started. This module points every launch at
 * `<appData>/stream-widgets-connector` and migrates the legacy dev folder once:
 *
 * - fresh machine: nothing to migrate;
 * - legacy dev DB exists and the target has no channel yet: copy it (with a
 *   backup of any target DB it replaces);
 * - target already has a channel: keep it untouched.
 */

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Directory name shared by `npm start` and the packaged app. */
export const APP_DATA_DIRNAME = "stream-widgets-connector";

/** Electron's default userData folder while running from a script. */
export const LEGACY_DEV_DIRNAME = "Electron";

export type UserDataMigrationStatus = "fresh" | "copied" | "replaced" | "kept";

export interface UserDataMigrationResult {
  status: UserDataMigrationStatus;
  targetDir: string;
  /** Backup path when a target DB was replaced. */
  backupPath?: string;
}

export interface UserDataMigrationOptions {
  /** `app.getPath("appData")` (the roaming folder). */
  appDataRoot: string;
  targetName?: string;
  legacyName?: string;
  /** Injectable clock for backup names (tests). */
  now?: () => number;
}

const DB_FILE = "swc.db";
const TOKENS_FILE = "tokens.json";
const DESIGNS_DIR = "designs";
const CHANNELS_SETTING = "channels";

/** Reads the persisted channel slugs from one store (empty when unreadable). */
export function readChannelSlugs(dbPath: string): string[] {
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const row = db
        .prepare("SELECT value FROM settings WHERE key = ?")
        .get(CHANNELS_SETTING) as { value?: unknown } | undefined;
      if (row === undefined || typeof row.value !== "string") return [];
      const parsed: unknown = JSON.parse(row.value);
      return Array.isArray(parsed)
        ? parsed.filter((entry): entry is string => typeof entry === "string" && entry !== "")
        : [];
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

function copyDatabase(fromDir: string, toDir: string): void {
  // The WAL sidecars travel with the database so SQLite can recover the same
  // state it would see in the source folder.
  for (const suffix of ["", "-wal", "-shm"]) {
    const source = join(fromDir, `${DB_FILE}${suffix}`);
    if (!existsSync(source)) continue;
    copyFileSync(source, join(toDir, `${DB_FILE}${suffix}`));
  }
}

function copyDesigns(fromDir: string, toDir: string): void {
  const source = join(fromDir, DESIGNS_DIR);
  const target = join(toDir, DESIGNS_DIR);
  if (!existsSync(source) || existsSync(target)) return;
  mkdirSync(target, { recursive: true });
  for (const entry of readdirSync(source)) {
    const from = join(source, entry);
    if (!statSync(from).isDirectory()) continue;
    const to = join(target, entry);
    mkdirSync(to, { recursive: true });
    for (const file of readdirSync(from)) {
      copyFileSync(join(from, file), join(to, file));
    }
  }
}

function copyTokens(fromDir: string, toDir: string): void {
  const source = join(fromDir, TOKENS_FILE);
  const target = join(toDir, TOKENS_FILE);
  if (!existsSync(source) || existsSync(target)) return;
  copyFileSync(source, target);
}

/**
 * Points the app at one data folder and migrates the legacy dev folder once.
 * Pure aside from the filesystem; safe to call on every launch.
 */
export function migrateUserData(options: UserDataMigrationOptions): UserDataMigrationResult {
  const targetName = options.targetName ?? APP_DATA_DIRNAME;
  const legacyName = options.legacyName ?? LEGACY_DEV_DIRNAME;
  const targetDir = join(options.appDataRoot, targetName);
  const legacyDir = join(options.appDataRoot, legacyName);
  const now = options.now ?? (() => Date.now());

  mkdirSync(targetDir, { recursive: true });
  if (targetDir === legacyDir) return { status: "kept", targetDir };

  const legacyDb = join(legacyDir, DB_FILE);
  if (!existsSync(legacyDb)) return { status: "fresh", targetDir };

  const targetDb = join(targetDir, DB_FILE);
  if (!existsSync(targetDb)) {
    copyDatabase(legacyDir, targetDir);
    copyDesigns(legacyDir, targetDir);
    copyTokens(legacyDir, targetDir);
    return { status: "copied", targetDir };
  }

  const targetChannels = readChannelSlugs(targetDb);
  const legacyChannels = readChannelSlugs(legacyDb);
  if (targetChannels.length > 0 || legacyChannels.length === 0) {
    return { status: "kept", targetDir };
  }

  const backupPath = `${targetDb}.bak-${now()}`;
  renameSync(targetDb, backupPath);
  for (const suffix of ["-wal", "-shm"]) {
    const sidecar = `${targetDb}${suffix}`;
    if (existsSync(sidecar)) renameSync(sidecar, `${backupPath}${suffix}`);
  }
  copyDatabase(legacyDir, targetDir);
  copyDesigns(legacyDir, targetDir);
  copyTokens(legacyDir, targetDir);
  return { status: "replaced", targetDir, backupPath };
}
