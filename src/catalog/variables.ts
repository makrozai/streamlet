/**
 * The `swc:` variable catalog — the product's public variable API.
 *
 * Ids are a FROZEN contract (T8–T12 widgets bind to them) and are derived
 * exactly from the design doc's catalog table
 * (docs/superpowers/specs/2026-11-26-kick-widget-engine-design.md,
 * "Variable system (the API)"). Payload shapes come from
 * docs/superpowers/specs/kick-capture-catalog.md. Where the design is silent
 * (entry fields of `swc:top.*`, badge entry fields, scalar `giftees` entries)
 * the conservative choices are noted on the descriptors and in the T4 report.
 */

export const VARIABLE_TYPES = ["string", "number", "url", "list", "event"] as const;
export type VariableType = (typeof VARIABLE_TYPES)[number];

export interface VariableDescriptor {
  /** Fully-qualified `swc:` id, e.g. "swc:last_follow.name". */
  id: string;
  label: string;
  type: VariableType;
  /** Design-doc catalog group. */
  group: string;
  description: string;
  /**
   * Fields of each entry when `type === "list"` (token accessors
   * `{{id[N].field}}`). Undefined for lists of scalar entries.
   */
  entryFields?: readonly string[];
}

const LAST_EVENTS = "Last events";
const COUNTERS = "Counters";
const STREAM_STATE = "Stream state";
const GOALS = "Goals";
const LISTS = "Lists";
const LIVE_OVERLAYS = "Live overlays";
const EVENT_HOOKS = "Event hooks";

export const VARIABLE_CATALOG: readonly VariableDescriptor[] = [
  // ── Last events ─────────────────────────────────────────────────────────
  {
    id: "swc:last_follow.name",
    label: "Follower name",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the most recent follower.",
  },
  {
    id: "swc:last_follow.avatar",
    label: "Follower avatar",
    type: "url",
    group: LAST_EVENTS,
    description:
      "Profile picture URL of the most recent follower (empty when not enriched).",
  },
  {
    id: "swc:last_follow.at",
    label: "Followed at",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 timestamp of the most recent follow.",
  },
  {
    id: "swc:last_sub.name",
    label: "Subscriber name",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the most recent subscriber.",
  },
  {
    id: "swc:last_sub.months",
    label: "Subscription months",
    type: "number",
    group: LAST_EVENTS,
    description: "Months of the most recent subscription.",
  },
  {
    id: "swc:last_sub.at",
    label: "Subscribed at",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 timestamp of the most recent subscription.",
  },
  {
    id: "swc:last_sub.is_gift",
    label: "Subscription is gift",
    type: "string",
    group: LAST_EVENTS,
    description:
      "Whether the most recent subscription was gifted (boolean rendered as 'true'/'false'; the type enum has no boolean).",
  },
  {
    id: "swc:last_sub.gifter",
    label: "Subscription gifter",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the gifter when the subscription was gifted.",
  },
  {
    id: "swc:last_gift.gifter",
    label: "Gift gifter",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the most recent gift-subscription gifter.",
  },
  {
    id: "swc:last_gift.count",
    label: "Gift count",
    type: "number",
    group: LAST_EVENTS,
    description: "Number of subs in the most recent gift.",
  },
  {
    id: "swc:last_gift.giftees",
    label: "Gift recipients",
    type: "list",
    group: LAST_EVENTS,
    description:
      "Usernames that received a sub in the most recent gift (scalar entries: {{swc:last_gift.giftees[N]}}).",
  },
  {
    id: "swc:last_gift.at",
    label: "Gifted at",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 timestamp of the most recent gift.",
  },
  {
    id: "swc:last_donor.name",
    label: "Donor name",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the most recent Kicks donor.",
  },
  {
    id: "swc:last_donor.amount",
    label: "Donation amount",
    type: "number",
    group: LAST_EVENTS,
    description: "Kicks amount of the most recent donation.",
  },
  {
    id: "swc:last_donor.gift_name",
    label: "Donation gift name",
    type: "string",
    group: LAST_EVENTS,
    description: "Name of the gifted item of the most recent donation.",
  },
  {
    id: "swc:last_donor.tier",
    label: "Donation tier",
    type: "string",
    group: LAST_EVENTS,
    description:
      "Platform-defined tier of the most recent donation gift (string label; the source is silent on its shape).",
  },
  {
    id: "swc:last_donor.message",
    label: "Donation message",
    type: "string",
    group: LAST_EVENTS,
    description: "Message attached to the most recent donation.",
  },
  {
    id: "swc:last_donor.at",
    label: "Donated at",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 timestamp of the most recent donation.",
  },
  {
    id: "swc:last_redeem.user",
    label: "Redeemer name",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the most recent reward redeemer.",
  },
  {
    id: "swc:last_redeem.reward",
    label: "Redeemed reward",
    type: "string",
    group: LAST_EVENTS,
    description: "Title of the most recently redeemed reward.",
  },
  {
    id: "swc:last_redeem.cost",
    label: "Redeem cost",
    type: "number",
    group: LAST_EVENTS,
    description: "Channel-points cost of the most recent redemption.",
  },
  {
    id: "swc:last_redeem.user_input",
    label: "Redeem user input",
    type: "string",
    group: LAST_EVENTS,
    description: "User-supplied input of the most recent redemption.",
  },
  {
    id: "swc:last_redeem.status",
    label: "Redeem status",
    type: "string",
    group: LAST_EVENTS,
    description: "Status of the most recent redemption (pending/accepted/rejected).",
  },
  {
    id: "swc:last_redeem.at",
    label: "Redeemed at",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 timestamp of the most recent redemption.",
  },
  {
    id: "swc:last_host.host",
    label: "Host name",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the most recent host.",
  },
  {
    id: "swc:last_host.viewers",
    label: "Host viewers",
    type: "number",
    group: LAST_EVENTS,
    description: "Viewers brought by the most recent host.",
  },
  {
    id: "swc:last_host.message",
    label: "Host message",
    type: "string",
    group: LAST_EVENTS,
    description: "Optional message of the most recent host.",
  },
  {
    id: "swc:last_host.at",
    label: "Hosted at",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 timestamp of the most recent host.",
  },
  {
    id: "swc:last_pin.user",
    label: "Pinned message author",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the author of the most recent pinned message.",
  },
  {
    id: "swc:last_pin.content",
    label: "Pinned message content",
    type: "string",
    group: LAST_EVENTS,
    description: "Content of the most recent pinned message.",
  },
  {
    id: "swc:last_pin.duration",
    label: "Pin duration",
    type: "number",
    group: LAST_EVENTS,
    description: "Pin duration of the most recent pinned message, in seconds.",
  },
  {
    id: "swc:last_pin.at",
    label: "Pinned at",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 timestamp of the most recent pinned message.",
  },
  {
    id: "swc:last_ban.user",
    label: "Banned user",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the most recently banned or timed-out user.",
  },
  {
    id: "swc:last_ban.moderator",
    label: "Moderator",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the moderator who issued the most recent ban.",
  },
  {
    id: "swc:last_ban.reason",
    label: "Ban reason",
    type: "string",
    group: LAST_EVENTS,
    description: "Reason of the most recent ban.",
  },
  {
    id: "swc:last_ban.expires_at",
    label: "Ban expiry",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 expiry of the most recent timeout, empty for permanent bans.",
  },
  {
    id: "swc:last_ban.permanent",
    label: "Ban permanent",
    type: "string",
    group: LAST_EVENTS,
    description: "\"true\" when the most recent ban is permanent, \"false\" for timeouts.",
  },
  {
    id: "swc:last_ban.duration",
    label: "Ban duration",
    type: "number",
    group: LAST_EVENTS,
    description: "Timeout duration of the most recent ban, in minutes (0 when permanent).",
  },
  {
    id: "swc:last_ban.at",
    label: "Banned at",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 timestamp of the most recent ban.",
  },
  {
    id: "swc:last_chat.user",
    label: "Chat author",
    type: "string",
    group: LAST_EVENTS,
    description: "Username of the author of the most recent chat message.",
  },
  {
    id: "swc:last_chat.content",
    label: "Chat message content",
    type: "string",
    group: LAST_EVENTS,
    description: "Content of the most recent chat message.",
  },
  {
    id: "swc:last_chat.color",
    label: "Chat name color",
    type: "string",
    group: LAST_EVENTS,
    description: "Name color of the author of the most recent chat message.",
  },
  {
    id: "swc:last_chat.badges",
    label: "Chat badges",
    type: "list",
    group: LAST_EVENTS,
    description:
      "Badges of the author of the most recent chat message (identity.badges_v2 entries).",
    entryFields: ["name", "badge_type", "image_url"],
  },
  {
    id: "swc:last_chat.at",
    label: "Chat at",
    type: "string",
    group: LAST_EVENTS,
    description: "ISO-8601 timestamp of the most recent chat message.",
  },

  // ── Counters ────────────────────────────────────────────────────────────
  {
    id: "swc:count.followers",
    label: "Followers",
    type: "number",
    group: COUNTERS,
    description: "Total follower count of the channel.",
  },
  {
    id: "swc:count.subs_active",
    label: "Active subscribers",
    type: "number",
    group: COUNTERS,
    description: "Active subscriber count.",
  },
  {
    id: "swc:count.subs_gifted",
    label: "Active gifted subscribers",
    type: "number",
    group: COUNTERS,
    description: "Active gifted-subscriber count.",
  },
  {
    id: "swc:count.subs_canceled",
    label: "Canceled subscribers",
    type: "number",
    group: COUNTERS,
    description: "Canceled-subscriber count.",
  },
  {
    id: "swc:count.viewers",
    label: "Viewers live",
    type: "number",
    group: COUNTERS,
    description: "Current viewer count of the live stream.",
  },
  {
    id: "swc:count.viewers_peak",
    label: "Viewers peak",
    type: "number",
    group: COUNTERS,
    description: "Peak viewer count of the current stream session.",
  },
  {
    id: "swc:count.kicks_stream",
    label: "Kicks this stream",
    type: "number",
    group: COUNTERS,
    description: "Kicks donated during the current stream session.",
  },
  {
    id: "swc:count.follows_stream",
    label: "Follows this stream",
    type: "number",
    group: COUNTERS,
    description: "Follows received during the current stream session.",
  },
  {
    id: "swc:count.subs_stream",
    label: "Subs this stream",
    type: "number",
    group: COUNTERS,
    description: "Subscriptions during the current stream session.",
  },
  {
    id: "swc:count.gifts_stream",
    label: "Gifts this stream",
    type: "number",
    group: COUNTERS,
    description: "Gifted subs during the current stream session.",
  },
  {
    id: "swc:count.redeems_stream",
    label: "Redeems this stream",
    type: "number",
    group: COUNTERS,
    description: "Reward redemptions during the current stream session.",
  },
  {
    id: "swc:count.chat_messages_stream",
    label: "Chat messages this stream",
    type: "number",
    group: COUNTERS,
    description: "Chat messages during the current stream session.",
  },

  // ── Stream state ────────────────────────────────────────────────────────
  {
    id: "swc:stream.is_live",
    label: "Is live",
    type: "string",
    group: STREAM_STATE,
    description:
      "Whether the channel is live (boolean rendered as 'true'/'false'; the type enum has no boolean).",
  },
  {
    id: "swc:stream.title",
    label: "Stream title",
    type: "string",
    group: STREAM_STATE,
    description: "Title of the current (or last) stream.",
  },
  {
    id: "swc:stream.category",
    label: "Stream category",
    type: "string",
    group: STREAM_STATE,
    description: "Category of the current (or last) stream.",
  },
  {
    id: "swc:stream.language",
    label: "Stream language",
    type: "string",
    group: STREAM_STATE,
    description: "Language of the current (or last) stream.",
  },
  {
    id: "swc:stream.started_at",
    label: "Stream started at",
    type: "string",
    group: STREAM_STATE,
    description: "ISO-8601 timestamp of when the current stream started.",
  },
  {
    id: "swc:stream.uptime",
    label: "Stream uptime",
    type: "number",
    group: STREAM_STATE,
    description:
      "Uptime of the current stream in seconds (formatting is the design's concern).",
  },

  // ── Goals ───────────────────────────────────────────────────────────────
  {
    id: "swc:goal.followers.current",
    label: "Followers goal current",
    type: "number",
    group: GOALS,
    description: "Current value of the followers goal.",
  },
  {
    id: "swc:goal.followers.target",
    label: "Followers goal target",
    type: "number",
    group: GOALS,
    description: "Target value of the followers goal.",
  },
  {
    id: "swc:goal.followers.percent",
    label: "Followers goal percent",
    type: "number",
    group: GOALS,
    description: "Completion percentage of the followers goal.",
  },
  {
    id: "swc:goal.followers.remaining",
    label: "Followers goal remaining",
    type: "number",
    group: GOALS,
    description: "Remaining amount of the followers goal.",
  },
  {
    id: "swc:goal.kicks.current",
    label: "Kicks goal current",
    type: "number",
    group: GOALS,
    description: "Current value of the stream Kicks goal.",
  },
  {
    id: "swc:goal.kicks.target",
    label: "Kicks goal target",
    type: "number",
    group: GOALS,
    description: "Target value of the stream Kicks goal.",
  },
  {
    id: "swc:goal.kicks.percent",
    label: "Kicks goal percent",
    type: "number",
    group: GOALS,
    description: "Completion percentage of the stream Kicks goal.",
  },
  {
    id: "swc:goal.kicks.remaining",
    label: "Kicks goal remaining",
    type: "number",
    group: GOALS,
    description: "Remaining amount of the stream Kicks goal.",
  },
  {
    id: "swc:goal.subs.current",
    label: "Subs goal current",
    type: "number",
    group: GOALS,
    description: "Current value of the subs goal.",
  },
  {
    id: "swc:goal.subs.target",
    label: "Subs goal target",
    type: "number",
    group: GOALS,
    description: "Target value of the subs goal.",
  },
  {
    id: "swc:goal.subs.percent",
    label: "Subs goal percent",
    type: "number",
    group: GOALS,
    description: "Completion percentage of the subs goal.",
  },
  {
    id: "swc:goal.subs.remaining",
    label: "Subs goal remaining",
    type: "number",
    group: GOALS,
    description: "Remaining amount of the subs goal.",
  },

  // ── Lists ───────────────────────────────────────────────────────────────
  {
    id: "swc:list.followers",
    label: "Recent followers",
    type: "list",
    group: LISTS,
    description: "Most recent followers of the current session window.",
    entryFields: ["name", "at"],
  },
  {
    id: "swc:list.subs",
    label: "Recent subscribers",
    type: "list",
    group: LISTS,
    description: "Most recent subscribers of the current session window.",
    entryFields: ["name", "at"],
  },
  {
    id: "swc:list.donors",
    label: "Recent donors",
    type: "list",
    group: LISTS,
    description: "Most recent Kicks donors of the current session window.",
    entryFields: ["name", "at", "amount"],
  },
  {
    id: "swc:list.bans",
    label: "Recent bans",
    type: "list",
    group: LISTS,
    description: "Most recent moderation bans and timeouts (newest first).",
    entryFields: ["user", "reason", "at"],
  },
  {
    id: "swc:list.redeems",
    label: "Recent redeems",
    type: "list",
    group: LISTS,
    description: "Most recent reward redemptions of the current session window.",
    entryFields: ["name", "at"],
  },
  {
    id: "swc:top.donors_stream",
    label: "Top donors this stream",
    type: "list",
    group: LISTS,
    description: "Top Kicks donors of the current stream session.",
    entryFields: ["name", "amount"],
  },
  {
    id: "swc:top.donors_weekly",
    label: "Top donors weekly",
    type: "list",
    group: LISTS,
    description: "Top Kicks donors of the week (Kick's leaderboard boundaries).",
    entryFields: ["name", "amount"],
  },
  {
    id: "swc:top.donors_monthly",
    label: "Top donors monthly",
    type: "list",
    group: LISTS,
    description: "Top Kicks donors of the month (Kick's leaderboard boundaries).",
    entryFields: ["name", "amount"],
  },
  {
    id: "swc:top.gifters_weekly",
    label: "Top gifters weekly",
    type: "list",
    group: LISTS,
    description: "Top gift-subscription gifters of the week.",
    entryFields: ["name", "amount"],
  },
  {
    id: "swc:top.gifters_monthly",
    label: "Top gifters monthly",
    type: "list",
    group: LISTS,
    description: "Top gift-subscription gifters of the month.",
    entryFields: ["name", "amount"],
  },

  // ── Live overlays ───────────────────────────────────────────────────────
  {
    id: "swc:poll.title",
    label: "Poll title",
    type: "string",
    group: LIVE_OVERLAYS,
    description: "Title of the active poll.",
  },
  {
    id: "swc:poll.options",
    label: "Poll options",
    type: "list",
    group: LIVE_OVERLAYS,
    description: "Options of the active poll with live vote counts.",
    entryFields: ["label", "votes"],
  },
  {
    id: "swc:poll.remaining",
    label: "Poll remaining",
    type: "number",
    group: LIVE_OVERLAYS,
    description: "Remaining time of the active poll, in seconds.",
  },

  // ── Event hooks ─────────────────────────────────────────────────────────
  {
    id: "swc:on.follow",
    label: "On follow",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when a new follow arrives.",
  },
  {
    id: "swc:on.sub",
    label: "On subscription",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when a new subscription arrives.",
  },
  {
    id: "swc:on.gift",
    label: "On gift",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when gifted subscriptions arrive.",
  },
  {
    id: "swc:on.donation",
    label: "On donation",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when a Kicks donation arrives.",
  },
  {
    id: "swc:on.redeem",
    label: "On redeem",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when a reward redemption arrives.",
  },
  {
    id: "swc:on.host",
    label: "On host",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when a host arrives.",
  },
  {
    id: "swc:on.pin",
    label: "On pin",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when a message is pinned.",
  },
  {
    id: "swc:on.poll",
    label: "On poll",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when a poll updates.",
  },
  {
    id: "swc:on.chat",
    label: "On chat message",
    type: "event",
    group: EVENT_HOOKS,
    description:
      "Fires per chat message (the chat wall's primary feed; amendment T11b).",
  },
  {
    id: "swc:on.stream_live",
    label: "On stream live",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when the stream goes live.",
  },
  {
    id: "swc:on.stream_offline",
    label: "On stream offline",
    type: "event",
    group: EVENT_HOOKS,
    description: "Fires when the stream goes offline.",
  },
  {
    id: "swc:on.milestone",
    label: "On milestone",
    type: "event",
    group: EVENT_HOOKS,
    description:
      "Fires on user-configured thresholds in settings (goal reached; every N followers/viewers/Kicks).",
  },
  {
    id: "swc:on.keyword",
    label: "On keyword",
    type: "event",
    group: EVENT_HOOKS,
    description:
      "Fires when chat matches a user-configured keyword rule and carries the matched swc:last_chat.* payload.",
  },
];

const CATALOG_BY_ID = new Map(VARIABLE_CATALOG.map((v) => [v.id, v]));

/** Looks up a catalog variable by its full `swc:` id. */
export function getVariable(id: string): VariableDescriptor | undefined {
  return CATALOG_BY_ID.get(id);
}

/**
 * Event names of the `swc:on.*` hooks (e.g. "follow"), derived from the
 * catalog so there is a single source of truth.
 */
export const HOOK_EVENTS: readonly string[] = VARIABLE_CATALOG.filter(
  (v) => v.type === "event" && v.id.startsWith("swc:on."),
).map((v) => v.id.slice("swc:on.".length));
