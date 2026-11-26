/**
 * Pusher frame -> AddEventInput mapping per the capture catalog
 * (docs/superpowers/specs/kick-capture-catalog.md, "Normalized events").
 *
 * Rules implemented:
 *  - event names are looked up by their bare name, so `App\Events\FollowEvent`
 *    and `FollowEvent` normalize identically;
 *  - unknown application events fall back to `raw` with `{ rawEvent, data }`
 *    preserved in the payload — never dropped (catalog, "Unknown events");
 *  - `at` is now (injectable clock) unless the payload carries a timestamp;
 *  - `channelId` is the Kick channel id the connector is bound to;
 *  - actor names/ids come from `username` / `user.username` / `sender.username`
 *    style fields (person values may be a plain string or a record).
 *
 * Where the catalog is silent on payload keys, the conservative choice is the
 * catalog's own field list for that source row — nothing extra is invented and
 * nothing named is dropped.
 */

import type { EventActor, EventType } from "../domain/events.js";
import type { AddEventInput } from "../store/event-store.js";
import type { PusherFrame } from "./pusher-client.js";

export interface NormalizeContext {
  /** The Kick channel/user id the connector is bound to. */
  channelId: string;
  /** Clock injection for deterministic timestamps. Defaults to now. */
  now?: () => Date;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads `path` (dot notation) from a record; undefined when absent. */
function readPath(source: unknown, path: string): unknown {
  let current: unknown = source;
  for (const segment of path.split(".")) {
    if (!isRecord(current)) return undefined;
    current = current[segment];
  }
  return current;
}

/** A person value: a plain name string or a record with a `username`. */
function asName(value: unknown): string | undefined {
  if (typeof value === "string" && value !== "") return value;
  if (isRecord(value)) return asName(value["username"]);
  return undefined;
}

/** An id value: string, finite number, or a record with an `id`. */
function asId(value: unknown): string | undefined {
  if (typeof value === "string" && value !== "") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (isRecord(value)) return asId(value["id"]);
  return undefined;
}

/** First non-null value found at any path. */
function pickValue(source: unknown, paths: readonly string[]): unknown {
  for (const path of paths) {
    const value = readPath(source, path);
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function pickName(source: unknown, paths: readonly string[]): string | undefined {
  for (const path of paths) {
    const name = asName(readPath(source, path));
    if (name !== undefined) return name;
  }
  return undefined;
}

function pickId(source: unknown, paths: readonly string[]): string | undefined {
  for (const path of paths) {
    const id = asId(readPath(source, path));
    if (id !== undefined) return id;
  }
  return undefined;
}

function pickActor(
  source: unknown,
  namePaths: readonly string[],
  idPaths: readonly string[],
): EventActor | undefined {
  const name = pickName(source, namePaths);
  if (name === undefined) return undefined;
  const actor: EventActor = { name };
  const id = pickId(source, idPaths);
  if (id !== undefined) actor.id = id;
  return actor;
}

/**
 * ISO-8601 conversion of a payload timestamp. Accepts date strings and
 * numeric epochs (seconds or milliseconds — values below 1e12 are seconds).
 */
function toIso(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value < 1e12 ? value * 1000 : value).toISOString();
  }
  if (typeof value === "string" && value.trim() !== "") {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  return undefined;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

/**
 * `playback_url` is a signed stream credential (kicksdk rule: never keep or
 * log it). Stripped recursively from every payload we retain.
 */
function stripPlaybackUrl(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripPlaybackUrl);
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (key === "playback_url") continue;
      out[key] = stripPlaybackUrl(entry);
    }
    return out;
  }
  return value;
}

/** Numeric seconds from a number or a numeric string ("1200"). */
function asCount(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

/** `App\Events\FollowEvent` -> `FollowEvent`. */
function canonicalEventName(event: string): string {
  const separator = event.lastIndexOf("\\");
  return separator === -1 ? event : event.slice(separator + 1);
}

function eventTime(
  data: unknown,
  ctx: NormalizeContext,
  extraPaths: readonly string[] = [],
): string {
  for (const path of [...extraPaths, "created_at", "at", "timestamp"]) {
    const at = toIso(readPath(data, path));
    if (at !== undefined) return at;
  }
  return (ctx.now?.() ?? new Date()).toISOString();
}

function makeEvent(
  ctx: NormalizeContext,
  type: EventType,
  payload: Record<string, unknown>,
  at: string,
  actor?: EventActor,
): AddEventInput {
  const event: AddEventInput = {
    platform: "kick",
    channelId: ctx.channelId,
    type,
    payload,
    at,
  };
  if (actor) event.actor = actor;
  return event;
}

// Actor field candidates per the catalog's source rows. Person values may be
// plain strings (`gifter_username`) or records (`sender{id, username, ...}`).
const FOLLOW_NAMES = ["username", "user", "sender", "follower"] as const;
const FOLLOW_IDS = ["id", "user_id", "follower_id", "user", "follower", "sender"] as const;

function normalizeFollowersUpdated(
  data: unknown,
  ctx: NormalizeContext,
): AddEventInput[] {
  const at = eventTime(data, ctx);
  const rawCount = pickValue(data, ["followersCount", "followers_count"]);
  const value =
    typeof rawCount === "string" && Number.isFinite(Number(rawCount))
      ? Number(rawCount)
      : rawCount;

  const events: AddEventInput[] = [
    makeEvent(ctx, "counter_update", { counter: "followers", value }, at),
  ];

  // A positive `followed` flag is a follow announcement on this event too.
  if (readPath(data, "followed") === true) {
    events.push(
      makeEvent(ctx, "follow", {}, at, pickActor(data, FOLLOW_NAMES, FOLLOW_IDS)),
    );
  }
  return events;
}

function normalizeGift(
  data: unknown,
  ctx: NormalizeContext,
): AddEventInput[] {
  const gifteesRaw = pickValue(data, ["gifted_usernames", "usernames"]);
  const giftees = Array.isArray(gifteesRaw) ? gifteesRaw : [];
  const gifter = pickName(data, ["gifter_username", "gifter", "username"]);
  const payload: Record<string, unknown> = { count: giftees.length, giftees };
  if (gifter !== undefined) payload["gifter"] = gifter;

  return [
    makeEvent(
      ctx,
      "gift",
      payload,
      eventTime(data, ctx),
      pickActor(data, ["gifter_username", "gifter", "username"], ["gifter", "gifter_id", "user"]),
    ),
  ];
}

function normalizeDonation(
  data: unknown,
  ctx: NormalizeContext,
): AddEventInput[] {
  const payload: Record<string, unknown> = {};

  const amount = pickValue(data, ["gift.amount", "amount"]);
  if (amount !== undefined) payload["amount"] = amount;

  const giftName = pickValue(data, ["gift.name", "gift_name", "name"]);
  if (isNonEmptyString(giftName)) payload["gift_name"] = giftName;

  const tier = pickValue(data, ["gift.tier", "tier"]);
  if (isNonEmptyString(tier)) payload["tier"] = tier;

  // KicksGifted carries `message` beside `gift`; the webhook shape has it
  // inside `gift`. Only larger gifts carry one.
  const message = pickValue(data, ["message", "gift.message"]);
  if (isNonEmptyString(message)) payload["message"] = message;

  return [
    makeEvent(
      ctx,
      "donation",
      payload,
      eventTime(data, ctx),
      pickActor(data, ["sender", "username", "user"], ["sender", "user", "user_id"]),
    ),
  ];
}

function normalizeRedeem(
  data: unknown,
  ctx: NormalizeContext,
): AddEventInput[] {
  const payload: Record<string, unknown> = {};

  const rewardRaw = pickValue(data, ["reward_title", "reward"]);
  if (isNonEmptyString(rewardRaw)) {
    payload["reward"] = rewardRaw;
  } else if (isRecord(rewardRaw) && isNonEmptyString(rewardRaw["title"])) {
    payload["reward"] = rewardRaw["title"];
  }

  const cost = pickValue(data, ["cost", "reward.cost"]);
  if (cost !== undefined) payload["cost"] = cost;

  const userInput = pickValue(data, ["user_input"]);
  if (isNonEmptyString(userInput)) payload["user_input"] = userInput;

  const status = pickValue(data, ["status"]);
  if (isNonEmptyString(status)) payload["status"] = status;

  return [
    makeEvent(
      ctx,
      "redeem",
      payload,
      eventTime(data, ctx, ["redeemed_at"]),
      pickActor(data, ["user", "redeemer", "username"], ["user", "redeemer", "user_id"]),
    ),
  ];
}

function normalizeStream(
  data: unknown,
  ctx: NormalizeContext,
  type: "stream_up" | "stream_down",
): AddEventInput[] {
  const payload: Record<string, unknown> = {};

  const id = pickValue(data, ["livestream.id", "id"]);
  if (id !== undefined) payload["id"] = id;

  // The channel id lives at `livestream.channel_id` (start) or
  // `livestream.channel.id` (stop).
  const channelId = pickValue(data, ["livestream.channel_id", "livestream.channel.id"]);
  if (channelId !== undefined) payload["channel_id"] = channelId;

  const title = pickValue(data, ["livestream.session_title"]);
  if (isNonEmptyString(title)) payload["session_title"] = title;

  const createdAt = pickValue(data, ["livestream.created_at"]);
  if (createdAt !== undefined) payload["created_at"] = createdAt;

  return [makeEvent(ctx, type, payload, eventTime(data, ctx, ["livestream.created_at"]))];
}

function normalizeHost(data: unknown, ctx: NormalizeContext): AddEventInput[] {
  const payload: Record<string, unknown> = {};

  const host = pickName(data, ["host_username", "hosted", "host", "username"]);
  if (host !== undefined) payload["host"] = host;

  const viewers = pickValue(data, [
    "number_viewers",
    "hosted.viewers_count",
    "viewers_count",
    "viewers",
  ]);
  if (viewers !== undefined) payload["viewers"] = viewers;

  // StreamHostEvent: optional free text. ChatMoveToSupportedChannelEvent
  // carries the hosted channel's category and picture instead.
  const message = pickValue(data, ["optional_message", "message"]);
  if (isNonEmptyString(message)) payload["message"] = message;

  const category = pickValue(data, ["hosted.category", "category"]);
  if (isNonEmptyString(category)) payload["category"] = category;

  const profilePic = pickValue(data, ["hosted.profile_pic", "profile_pic"]);
  if (isNonEmptyString(profilePic)) payload["profile_pic"] = profilePic;

  return [
    makeEvent(
      ctx,
      "host",
      payload,
      eventTime(data, ctx),
      pickActor(data, ["host_username", "hosted", "host", "username"], ["host", "host_id"]),
    ),
  ];
}

function normalizePoll(data: unknown, ctx: NormalizeContext): AddEventInput[] {
  const poll = readPath(data, "poll");
  const source = isRecord(poll) ? poll : data;
  const payload: Record<string, unknown> = {};

  for (const key of ["title", "options", "duration", "remaining", "result_display_duration"]) {
    const value = readPath(source, key);
    if (value !== undefined && value !== null) payload[key] = value;
  }

  return [makeEvent(ctx, "poll", payload, eventTime(data, ctx))];
}

function normalizeChat(data: unknown, ctx: NormalizeContext): AddEventInput[] {
  const payload: Record<string, unknown> = {};

  const id = pickValue(data, ["id"]);
  if (id !== undefined) payload["id"] = id;

  for (const key of ["content", "type"]) {
    const value = readPath(data, key);
    if (isNonEmptyString(value)) payload[key] = value;
  }

  const badges = pickValue(data, ["sender.identity.badges", "identity.badges", "badges"]);
  if (badges !== undefined) payload["badges"] = badges;

  const badgesV2 = pickValue(data, [
    "sender.identity.badges_v2",
    "identity.badges_v2",
    "badges_v2",
  ]);
  if (badgesV2 !== undefined) payload["badges_v2"] = badgesV2;

  const color = pickValue(data, ["sender.identity.color", "identity.color"]);
  if (isNonEmptyString(color)) payload["color"] = color;

  const metadata = pickValue(data, ["metadata"]);
  if (metadata !== undefined) payload["metadata"] = metadata;

  return [
    makeEvent(
      ctx,
      "chat",
      payload,
      eventTime(data, ctx),
      pickActor(data, ["sender", "username", "user"], ["sender", "user"]),
    ),
  ];
}

function normalizePin(data: unknown, ctx: NormalizeContext): AddEventInput[] {
  const payload: Record<string, unknown> = {};

  const content = pickValue(data, ["message.content", "content"]);
  if (isNonEmptyString(content)) payload["content"] = content;

  // The wire sends `duration` as a string of seconds ("1200"); normalize it
  // to a number of seconds (unit unsettled upstream — passes through as-is
  // otherwise).
  const duration = pickValue(data, ["duration"]);
  const durationSeconds = asCount(duration);
  if (durationSeconds !== undefined) payload["duration"] = durationSeconds;
  else if (duration !== undefined) payload["duration"] = duration;

  // The catalog shows the full pinned message; keep it verbatim.
  const message = pickValue(data, ["message"]);
  if (message !== undefined) payload["message"] = message;

  return [
    makeEvent(
      ctx,
      "pin",
      payload,
      eventTime(data, ctx, ["message.created_at"]),
      pickActor(data, ["message.sender", "sender", "username"], ["message.sender", "sender", "user"]),
    ),
  ];
}

function normalizeModeration(
  data: unknown,
  ctx: NormalizeContext,
  action: "ban" | "unban",
): AddEventInput[] {
  const payload: Record<string, unknown> = { action };

  const user = pickName(data, ["user", "username"]);
  if (user !== undefined) payload["user"] = user;

  const moderatorPaths =
    action === "ban" ? ["banned_by", "moderator"] : ["unbanned_by", "banned_by", "moderator"];
  const moderator = pickName(data, moderatorPaths);
  if (moderator !== undefined) payload["banned_by"] = moderator;

  const expiresAt = pickValue(data, ["expires_at"]);
  if (expiresAt !== undefined) payload["expires_at"] = expiresAt;

  const permanent = pickValue(data, ["permanent"]);
  if (typeof permanent === "boolean") payload["permanent"] = permanent;

  const duration = pickValue(data, ["duration"]);
  if (typeof duration === "number") payload["duration"] = duration;

  return [
    makeEvent(
      ctx,
      "moderation",
      payload,
      eventTime(data, ctx),
      pickActor(data, ["user", "username"], ["user", "user_id"]),
    ),
  ];
}

function normalizeRaw(
  eventName: string,
  data: unknown,
  ctx: NormalizeContext,
): AddEventInput[] {
  return [
    makeEvent(
      ctx,
      "raw",
      { rawEvent: eventName, data },
      eventTime(data, ctx),
    ),
  ];
}

/**
 * Maps one Pusher frame to zero or more normalized events.
 *
 * Returns more than one event when a frame announces several things
 * (e.g. `FollowersUpdated` with `followed: true` is both a counter update and
 * a follow). Pusher protocol frames produce nothing.
 */
export function normalizeFrame(
  frame: PusherFrame,
  ctx: NormalizeContext,
): AddEventInput[] {
  if (
    frame.event.startsWith("pusher:") ||
    frame.event.startsWith("pusher_internal:")
  ) {
    return [];
  }

  const data = stripPlaybackUrl(frame.data);

  switch (canonicalEventName(frame.event)) {
    case "FollowEvent":
      return [
        makeEvent(
          ctx,
          "follow",
          {},
          eventTime(data, ctx),
          pickActor(data, FOLLOW_NAMES, FOLLOW_IDS),
        ),
      ];
    case "FollowersUpdated":
      return normalizeFollowersUpdated(data, ctx);
    case "SubscriptionEvent": {
      const payload: Record<string, unknown> = {};
      const months = pickValue(data, ["months"]);
      if (months !== undefined) payload["months"] = months;
      return [
        makeEvent(
          ctx,
          "subscription",
          payload,
          eventTime(data, ctx),
          pickActor(data, ["username", "user", "sender"], ["user", "user_id", "sender"]),
        ),
      ];
    }
    case "ChannelSubscriptionEvent": {
      const payload: Record<string, unknown> = {};
      const userIds = pickValue(data, ["user_ids"]);
      if (userIds !== undefined) payload["user_ids"] = userIds;
      return [
        makeEvent(
          ctx,
          "subscription",
          payload,
          eventTime(data, ctx),
          pickActor(data, ["username", "user"], ["user", "user_id"]),
        ),
      ];
    }
    case "GiftedSubscriptionsEvent":
    case "LuckyUsersWhoGotGiftSubscriptionsEvent":
      return normalizeGift(data, ctx);
    case "KicksGifted":
      return normalizeDonation(data, ctx);
    case "KicksLeaderboardUpdated":
    case "GiftsLeaderboardUpdated":
      // Leaderboards carry several arrays; keep the payload verbatim.
      return [
        makeEvent(
          ctx,
          "leaderboard_update",
          isRecord(data) ? { ...data } : {},
          eventTime(data, ctx),
        ),
      ];
    case "RewardRedeemedEvent":
      return normalizeRedeem(data, ctx);
    case "StreamerIsLive":
      return normalizeStream(data, ctx, "stream_up");
    case "StopStreamBroadcast":
      return normalizeStream(data, ctx, "stream_down");
    case "StreamHostEvent":
    case "ChatMoveToSupportedChannelEvent":
      return normalizeHost(data, ctx);
    case "PollUpdateEvent":
      return normalizePoll(data, ctx);
    case "ChatMessageEvent":
      return normalizeChat(data, ctx);
    case "PinnedMessageCreatedEvent":
      return normalizePin(data, ctx);
    case "UserBannedEvent":
      return normalizeModeration(data, ctx, "ban");
    case "UserUnbannedEvent":
      return normalizeModeration(data, ctx, "unban");
    case "ChatroomUpdatedEvent":
      return normalizeRaw(frame.event, data, ctx);
    default:
      // Unknown application event: keep it raw, never drop it.
      return normalizeRaw(frame.event, data, ctx);
  }
}
