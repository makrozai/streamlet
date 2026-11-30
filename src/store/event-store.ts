import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type {
  EventType,
  Platform,
  StreamEvent,
  StreamSession,
} from "../domain/events.js";

export interface AddEventInput {
  /** Platform-provided id; generated when omitted. */
  id?: string;
  platform: Platform;
  channelId: string;
  type: EventType;
  actor?: { id?: string; name: string; avatar?: string };
  payload?: Record<string, unknown>;
  /** ISO-8601 timestamp; defaults to "now". */
  at?: string;
}

interface EventRow {
  id: string;
  platform: string;
  channel_id: string;
  type: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_avatar: string | null;
  payload_json: string;
  session_id: number | null;
  at: string;
}

interface SessionRow {
  id: number;
  platform: string;
  channel_id: string;
  started_at: string;
  ended_at: string | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  type TEXT NOT NULL,
  actor_id TEXT,
  actor_name TEXT,
  actor_avatar TEXT,
  payload_json TEXT NOT NULL DEFAULT '{}',
  session_id INTEGER,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_channel_type_at ON events (channel_id, type, at DESC);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  platform TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

/**
 * Channel-keyed persistence for normalized events, stream sessions and
 * settings. Every query is scoped to a single channel (multi-channel model).
 *
 * Storage engine: `node:sqlite` (`DatabaseSync`) — the built-in SQLite that
 * ships inside Node and Electron, so no native addon can ever mismatch the
 * host ABI (the better-sqlite3 crash that kept the shell from booting).
 */
export class EventStore {
  #db: DatabaseSync;

  constructor(dbPath: string) {
    this.#db = new DatabaseSync(dbPath);
    this.#db.exec("PRAGMA journal_mode = WAL");
    this.#db.exec(SCHEMA);
  }

  /** Persists one event, attaching it to the channel's open session if any. */
  addEvent(input: AddEventInput): StreamEvent {
    const at = input.at ?? new Date().toISOString();
    const id = input.id ?? randomUUID();
    const session = this.currentSession(input.channelId);
    const payload = input.payload ?? {};

    this.#db
      .prepare(
        `INSERT INTO events (id, platform, channel_id, type, actor_id, actor_name, actor_avatar, payload_json, session_id, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.platform,
        input.channelId,
        input.type,
        input.actor?.id ?? null,
        input.actor?.name ?? null,
        input.actor?.avatar ?? null,
        JSON.stringify(payload),
        session?.id ?? null,
        at,
      );

    const event: StreamEvent = {
      id,
      platform: input.platform,
      channelId: input.channelId,
      type: input.type,
      payload,
      at,
    };
    if (input.actor) event.actor = input.actor;
    if (session) event.sessionId = session.id;
    return event;
  }

  addEvents(inputs: AddEventInput[]): StreamEvent[] {
    // All-or-nothing batch (was better-sqlite3's db.transaction wrapper).
    this.#db.exec("BEGIN");
    try {
      const events = inputs.map((item) => this.addEvent(item));
      this.#db.exec("COMMIT");
      return events;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  /** Deletes every event of one channel (the app-owned demo channel). */
  clearChannel(channelId: string): void {
    this.#db.prepare(`DELETE FROM events WHERE channel_id = ?`).run(channelId);
  }

  /** Newest events of one channel across every type (capture panel). */
  recentEvents(
    channelId: string,
    limit: number,
    excludeTypes: readonly EventType[] = [],
  ): StreamEvent[] {
    const excluded =
      excludeTypes.length > 0
        ? ` AND type NOT IN (${excludeTypes.map(() => "?").join(", ")})`
        : "";
    const rows = this.#db
      .prepare(
        `SELECT * FROM events
         WHERE channel_id = ?${excluded}
         ORDER BY at DESC, rowid DESC
         LIMIT ?`,
      )
      .all(channelId, ...excludeTypes, limit) as unknown as EventRow[];
    return rows.map((row) => this.#toEvent(row));
  }

  /** Newest first, at most `limit`, for one channel and type. */
  lastByType(type: EventType, channelId: string, limit: number): StreamEvent[] {
    const rows = this.#db
      .prepare(
        `SELECT * FROM events
         WHERE channel_id = ? AND type = ?
         ORDER BY at DESC, rowid DESC
         LIMIT ?`,
      )
      // node:sqlite types rows generically; the shape is enforced by #toEvent.
      .all(channelId, type, limit) as unknown as EventRow[];
    return rows.map((row) => this.#toEvent(row));
  }

  openSession(channelId: string, platform: Platform, startedAt?: string): StreamSession {
    const at = startedAt ?? new Date().toISOString();
    const info = this.#db
      .prepare(`INSERT INTO sessions (platform, channel_id, started_at) VALUES (?, ?, ?)`)
      .run(platform, channelId, at);
    return { id: Number(info.lastInsertRowid), platform, channelId, startedAt: at };
  }

  /** Closes the channel's open session. Returns it, or undefined when none. */
  closeSession(channelId: string, endedAt?: string): StreamSession | undefined {
    const row = this.#db
      .prepare(
        `SELECT * FROM sessions
         WHERE channel_id = ? AND ended_at IS NULL
         ORDER BY id DESC LIMIT 1`,
      )
      .get(channelId) as SessionRow | undefined;
    if (!row) return undefined;

    const at = endedAt ?? new Date().toISOString();
    this.#db.prepare(`UPDATE sessions SET ended_at = ? WHERE id = ?`).run(at, row.id);
    return {
      id: row.id,
      platform: row.platform as Platform,
      channelId: row.channel_id,
      startedAt: row.started_at,
      endedAt: at,
    };
  }

  currentSession(channelId: string): StreamSession | undefined {
    const row = this.#db
      .prepare(
        `SELECT * FROM sessions
         WHERE channel_id = ? AND ended_at IS NULL
         ORDER BY id DESC LIMIT 1`,
      )
      .get(channelId) as SessionRow | undefined;
    if (!row) return undefined;
    return {
      id: row.id,
      platform: row.platform as Platform,
      channelId: row.channel_id,
      startedAt: row.started_at,
    };
  }

  countInSession(type: EventType, sessionId: number): number {
    const row = this.#db
      .prepare(`SELECT COUNT(*) AS n FROM events WHERE session_id = ? AND type = ?`)
      .get(sessionId, type) as { n: number };
    return row.n;
  }

  getSetting(key: string): string | undefined {
    const row = this.#db.prepare(`SELECT value FROM settings WHERE key = ?`).get(key) as
      | { value: string }
      | undefined;
    return row?.value;
  }

  setSetting(key: string, value: string): void {
    this.#db
      .prepare(
        `INSERT INTO settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      )
      .run(key, value);
  }

  close(): void {
    this.#db.close();
  }

  #toEvent(row: EventRow): StreamEvent {
    const event: StreamEvent = {
      id: row.id,
      platform: row.platform as Platform,
      channelId: row.channel_id,
      type: row.type as EventType,
      payload: JSON.parse(row.payload_json) as Record<string, unknown>,
      at: row.at,
    };
    if (row.actor_name !== null) {
      event.actor = {
        name: row.actor_name,
        ...(row.actor_id !== null ? { id: row.actor_id } : {}),
        ...(row.actor_avatar !== null ? { avatar: row.actor_avatar } : {}),
      };
    }
    if (row.session_id !== null) event.sessionId = row.session_id;
    return event;
  }
}
