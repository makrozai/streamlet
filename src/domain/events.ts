/**
 * Normalized stream-event domain model.
 *
 * Platform connectors emit `StreamEvent`; the store persists them; the bus
 * republishes them to widgets. Field mapping per platform source lives in
 * docs/superpowers/specs/kick-capture-catalog.md.
 */

export const PLATFORMS = ["kick"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const EVENT_TYPES = [
  "follow",
  "subscription",
  "gift",
  "donation",
  "redeem",
  "host",
  "chat",
  "poll",
  "pin",
  "moderation",
  "stream_up",
  "stream_down",
  "counter_update",
  "leaderboard_update",
  "milestone",
  "raw",
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export interface EventActor {
  /** Platform user id when known. */
  id?: string;
  name: string;
  /** Profile picture URL when known. */
  avatar?: string;
}

export interface StreamEvent {
  /** Stable id (platform-provided when available, generated otherwise). */
  id: string;
  platform: Platform;
  /** Every record is channel-scoped from day one (multi-channel model). */
  channelId: string;
  type: EventType;
  actor?: EventActor;
  /** Normalized type-specific fields (see the capture catalog). */
  payload: Record<string, unknown>;
  /** Stream session this event belongs to, when one was open. */
  sessionId?: number;
  /** ISO-8601 timestamp of the event. */
  at: string;
}

export interface StreamSession {
  id: number;
  platform: Platform;
  channelId: string;
  startedAt: string;
  /** Undefined while the session is open. */
  endedAt?: string;
}
