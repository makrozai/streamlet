/**
 * Widget type registry and import-flow guide data (S6).
 *
 * The 14 pack types from the design doc's Widget pack table plus `custom`.
 * Variable governance (fixed): the type is authoritative for the guided flow
 * only — it defines the required variable set the app presents. A design may
 * bind any catalog variable beyond the required set; compile-time validation
 * is against the CATALOG, never against the type.
 */

import {
  VARIABLE_CATALOG,
  getVariable,
  type VariableType,
} from "./variables.js";

export interface WidgetType {
  id: string;
  label: string;
  description: string;
  /** Required variables in guided-flow order (pack table "key variables"). */
  requiredVariables: readonly string[];
  /** Optional extras beyond the required set; never enforced at compile time. */
  optionalVariables: readonly string[];
}

export const WIDGET_TYPES: readonly WidgetType[] = [
  {
    id: "pill-last-follower",
    label: "Pill: last follower",
    description: "Compact pill showing the most recent follower.",
    requiredVariables: [
      "swc:last_follow.name",
      "swc:last_follow.avatar",
      "swc:last_follow.at",
      "swc:count.followers",
    ],
    optionalVariables: ["swc:count.follows_stream"],
  },
  {
    id: "pill-last-subscriber",
    label: "Pill: last subscriber",
    description: "Compact pill showing the most recent subscriber.",
    requiredVariables: [
      "swc:last_sub.name",
      "swc:last_sub.months",
      "swc:last_sub.at",
      "swc:last_sub.is_gift",
      "swc:last_sub.gifter",
    ],
    optionalVariables: ["swc:count.subs_active"],
  },
  {
    id: "pill-last-donor",
    label: "Pill: last donor (Kicks)",
    description: "Compact pill showing the most recent Kicks donor.",
    requiredVariables: [
      "swc:last_donor.name",
      "swc:last_donor.amount",
      "swc:last_donor.gift_name",
      "swc:last_donor.tier",
      "swc:last_donor.message",
      "swc:last_donor.at",
    ],
    optionalVariables: ["swc:count.kicks_stream"],
  },
  {
    id: "goal-followers",
    label: "Goal bar: followers",
    description: "Progress bar for the followers goal.",
    requiredVariables: [
      "swc:goal.followers.current",
      "swc:goal.followers.target",
      "swc:goal.followers.percent",
      "swc:goal.followers.remaining",
    ],
    optionalVariables: ["swc:count.followers"],
  },
  {
    id: "goal-subs",
    label: "Goal bar: subscribers",
    description: "Progress bar for the subscribers goal.",
    requiredVariables: [
      "swc:goal.subs.current",
      "swc:goal.subs.target",
      "swc:goal.subs.percent",
      "swc:goal.subs.remaining",
    ],
    optionalVariables: ["swc:count.subs_active"],
  },
  {
    id: "goal-stream-kicks",
    label: "Goal bar: stream Kicks",
    description: "Progress bar for the stream Kicks goal.",
    requiredVariables: [
      "swc:goal.kicks.current",
      "swc:goal.kicks.target",
      "swc:goal.kicks.percent",
      "swc:goal.kicks.remaining",
    ],
    optionalVariables: ["swc:count.kicks_stream"],
  },
  {
    id: "alert-follow",
    label: "Alert: new follower",
    description: "Alert when someone follows.",
    requiredVariables: [
      "swc:on.follow",
      "swc:last_follow.name",
      "swc:last_follow.avatar",
      "swc:last_follow.at",
    ],
    optionalVariables: [],
  },
  {
    id: "alert-sub",
    label: "Alert: new subscriber",
    description: "Alert for a new subscription.",
    requiredVariables: [
      "swc:on.sub",
      "swc:last_sub.name",
      "swc:last_sub.months",
      "swc:last_sub.is_gift",
      "swc:last_sub.gifter",
      "swc:last_sub.at",
    ],
    optionalVariables: [],
  },
  {
    id: "alert-gift",
    label: "Alert: gifted subs",
    description: "Alert for gifted subscriptions.",
    requiredVariables: [
      "swc:on.gift",
      "swc:last_gift.gifter",
      "swc:last_gift.count",
      "swc:last_gift.giftees",
      "swc:last_gift.at",
    ],
    optionalVariables: [],
  },
  {
    id: "alert-donation",
    label: "Alert: donation (Kicks)",
    description: "Alert for a Kicks donation.",
    requiredVariables: [
      "swc:on.donation",
      "swc:last_donor.name",
      "swc:last_donor.amount",
      "swc:last_donor.gift_name",
      "swc:last_donor.tier",
      "swc:last_donor.message",
      "swc:last_donor.at",
    ],
    optionalVariables: [],
  },
  {
    id: "alert-redeem",
    label: "Alert: reward redeemed",
    description: "Alert when a reward is redeemed.",
    requiredVariables: [
      "swc:on.redeem",
      "swc:last_redeem.user",
      "swc:last_redeem.reward",
      "swc:last_redeem.cost",
      "swc:last_redeem.user_input",
      "swc:last_redeem.status",
      "swc:last_redeem.at",
    ],
    optionalVariables: [],
  },
  {
    id: "alert-host",
    label: "Alert: host / raid",
    description: "Alert when someone hosts you.",
    requiredVariables: [
      "swc:on.host",
      "swc:last_host.host",
      "swc:last_host.viewers",
      "swc:last_host.message",
      "swc:last_host.at",
    ],
    optionalVariables: [],
  },
  {
    id: "alerts-combined",
    label: "Alerts (all events, queued)",
    description: "One source for every alert: follow, sub, gift, donation, redeem and host, shown one at a time in a queue.",
    requiredVariables: [
      "swc:on.follow",
      "swc:on.sub",
      "swc:on.gift",
      "swc:on.donation",
      "swc:on.redeem",
      "swc:on.host",
    ],
    optionalVariables: [],
  },
  {
    id: "last-n-lists",
    label: "Last-N lists",
    description: "Lists of the most recent followers / subs / donors / redeems / bans.",
    requiredVariables: [
      "swc:list.followers",
      "swc:list.subs",
      "swc:list.donors",
      "swc:list.redeems",
      "swc:list.bans",
    ],
    optionalVariables: [],
  },
  {
    id: "top-donors",
    label: "Top donors + top gifters",
    description: "Top donors this stream and top gifters this week.",
    requiredVariables: ["swc:top.donors_stream", "swc:top.gifters_weekly"],
    optionalVariables: ["swc:last_donor.name", "swc:last_donor.amount"],
  },
  {
    id: "session-counters",
    label: "Stream session counters",
    description: "Follows, subs, kicks, gifts, redeems and chat of this stream.",
    requiredVariables: [
      "swc:count.follows_stream",
      "swc:count.subs_stream",
      "swc:count.kicks_stream",
      "swc:count.gifts_stream",
      "swc:count.redeems_stream",
      "swc:count.chat_messages_stream",
    ],
    optionalVariables: ["swc:stream.uptime", "swc:stream.is_live"],
  },
  {
    id: "viewers-uptime",
    label: "Viewers live + peak + uptime",
    description: "Current viewers, session peak and stream uptime.",
    requiredVariables: [
      "swc:count.viewers",
      "swc:count.viewers_peak",
      "swc:stream.uptime",
    ],
    optionalVariables: ["swc:stream.started_at", "swc:stream.is_live", "swc:stream.title"],
  },
  {
    id: "chat-overlay",
    label: "Chat en vivo",
    description: "Chat messages with badges and colors, plus keyword alerts.",
    requiredVariables: [
      "swc:last_chat.user",
      "swc:last_chat.content",
      "swc:last_chat.color",
      "swc:last_chat.badges",
      "swc:last_chat.at",
      "swc:on.keyword",
      "swc:on.chat",
    ],
    optionalVariables: ["swc:count.chat_messages_stream", "swc:on.milestone"],
  },
  {
    id: "poll-overlay",
    label: "Live poll overlay",
    description: "Active poll with results updating in real time.",
    requiredVariables: ["swc:poll.title", "swc:poll.options", "swc:poll.remaining"],
    optionalVariables: ["swc:on.poll"],
  },
  {
    id: "pin-banner",
    label: "Pinned-message banner",
    description: "Banner showing the most recent pinned message.",
    requiredVariables: [
      "swc:last_pin.user",
      "swc:last_pin.content",
      "swc:last_pin.duration",
      "swc:last_pin.at",
    ],
    optionalVariables: ["swc:on.pin"],
  },
  {
    id: "redeem-moderation",
    label: "Reward redemption alerts + moderation log",
    description: "Redemption alerts and a log of recent redemptions and moderation actions.",
    requiredVariables: [
      "swc:last_redeem.user",
      "swc:last_redeem.reward",
      "swc:last_redeem.cost",
      "swc:last_redeem.user_input",
      "swc:last_redeem.status",
      "swc:last_redeem.at",
      "swc:on.redeem",
      "swc:list.bans",
    ],
    optionalVariables: [
      "swc:count.redeems_stream",
      "swc:last_ban.user",
      "swc:last_ban.moderator",
      "swc:last_ban.reason",
      "swc:last_ban.expires_at",
      "swc:last_ban.permanent",
      "swc:last_ban.duration",
      "swc:last_ban.at",
    ],
  },
  {
    id: "custom",
    label: "Custom",
    description: "Free variable selection with the full catalog as guidance.",
    requiredVariables: [],
    optionalVariables: [],
  },
];

const TYPES_BY_ID = new Map(WIDGET_TYPES.map((t) => [t.id, t]));

export function getWidgetType(id: string): WidgetType | undefined {
  return TYPES_BY_ID.get(id);
}

export interface VariableGuideEntry {
  variableId: string;
  label: string;
  type: VariableType;
  /** Insertion guidance shown by the app's variable inserter. */
  guidance: string;
}

function guidanceFor(variableId: string): string {
  const variable = getVariable(variableId);
  if (!variable) return `Place \`{{${variableId}}}\` where its value should appear.`;
  if (variable.type === "event") {
    const event = variableId.slice("swc:on.".length);
    return (
      `Handle \`${variable.id}\` by marking an element with ` +
      `\`data-swc-anim="${event}"\` or in widget.js via \`window.swc.on("${event}", fn)\`.`
    );
  }
  if (variable.type === "list") {
    const fields = variable.entryFields;
    const token = fields ? `{{${variable.id}[0].${fields[0]}}}` : `{{${variable.id}[0]}}`;
    const fieldNote = fields && fields.length > 1 ? `; entry fields: ${fields.join(", ")}` : "";
    return `Repeat \`${token}\` per row — [N] is the row index${fieldNote}.`;
  }
  return `Place \`{{${variable.id}}}\` where the ${variable.label.toLowerCase()} should appear.`;
}

/**
 * Guide data for the import flow (S6): the ordered required variables of a
 * widget type with insertion guidance text. For `custom` the full catalog is
 * the guidance (free variable selection).
 */
export function getWidgetGuide(typeId: string): VariableGuideEntry[] {
  const type = getWidgetType(typeId);
  if (!type) {
    throw new Error(`Unknown widget type: ${typeId}`);
  }
  const ids =
    type.requiredVariables.length > 0
      ? type.requiredVariables
      : VARIABLE_CATALOG.map((v) => v.id);
  return ids.map((variableId) => {
    const variable = getVariable(variableId);
    return {
      variableId,
      label: variable?.label ?? variableId,
      type: variable?.type ?? "string",
      guidance: guidanceFor(variableId),
    };
  });
}
