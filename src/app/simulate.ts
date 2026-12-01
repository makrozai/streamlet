/**
 * Sample events for the Designer preview ("Probar") and the auto-seed on
 * selection (S5).
 *
 * The widget server only shows an alert when its hook fires and the goal/
 * counter widgets need counter values, so an empty preview cannot show the
 * design. The app publishes these synthetic `StreamEvent`s on the local bus
 * (the same envelope the connectors use); the preview widget receives them,
 * resolves the sample data and renders/animates.
 *
 * Pure: only builds events; the caller publishes them.
 */

import type { EventType, StreamEvent } from "../domain/events.js";

function make(
  type: EventType,
  channelId: string,
  payload: Record<string, unknown> = {},
  extra: Partial<StreamEvent> = {},
): StreamEvent {
  return {
    id: `test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    platform: "kick",
    channelId,
    type,
    at: new Date().toISOString(),
    payload,
    ...extra,
  };
}

function counter(
  channelId: string,
  name: string,
  value: string | number | boolean,
): StreamEvent {
  return make("counter_update", channelId, { counter: name, value });
}

function listCounter(channelId: string, name: string, entries: unknown[]): StreamEvent {
  return counter(channelId, name, JSON.stringify(entries));
}

function goalEvents(channelId: string, goal: string, targetRaw?: number): StreamEvent[] {
  const target = targetRaw && targetRaw > 0 ? targetRaw : 500;
  const current = Math.max(0, Math.min(target, Math.round(target * 0.65)));
  return [
    counter(channelId, `goal_${goal}_current`, current),
    counter(channelId, `goal_${goal}_target`, target),
  ];
}

export function sampleEventsForWidget(
  typeId: string,
  channelId: string,
  goalTarget?: number,
): StreamEvent[] {
  switch (typeId) {
    case "goal-followers":
      return goalEvents(channelId, "followers", goalTarget);
    case "goal-subs":
      return goalEvents(channelId, "subs", goalTarget);
    case "goal-stream-kicks":
      return goalEvents(channelId, "kicks", goalTarget);

    case "alert-follow":
    case "pill-last-follower":
      return [make("follow", channelId, {}, { actor: { name: "LunaNeko" } })];

    case "alert-sub":
    case "pill-last-subscriber":
      return [
        make(
          "subscription",
          channelId,
          { months: 3, is_gift: false, gifter: "" },
          { actor: { name: "AstralMochi" } },
        ),
      ];

    case "alert-gift":
      return [
        make(
          "gift",
          channelId,
          { count: 5, giftees: ["LunaNeko", "Kai"] },
          { actor: { name: "AstralMochi" } },
        ),
      ];

    case "alert-donation":
    case "pill-last-donor":
      return [
        make(
          "donation",
          channelId,
          { amount: 250, gift_name: "Rosa", tier: "Tier 2", message: "¡Vamos!" },
          { actor: { name: "Kai" } },
        ),
      ];

    case "alert-redeem":
      return [
        make(
          "redeem",
          channelId,
          { reward: "!discord", cost: 500, user_input: "hola", status: "approved" },
          { actor: { name: "LunaNeko" } },
        ),
      ];

    case "alert-host":
      return [
        make(
          "host",
          channelId,
          { viewers: 128, message: "¡Gran stream!" },
          { actor: { name: "Nyx" } },
        ),
      ];

    case "chat-overlay":
      return [
        make(
          "chat",
          channelId,
          { content: "¡Hola a todos! Kappa", color: "#d98bf0", badges: [] },
          { actor: { name: "LunaNeko" } },
        ),
      ];

    case "poll-overlay":
      return [
        make("poll", channelId, {
          title: "¿Qué jugamos hoy?",
          options: [
            { id: "1", label: "Aim", votes: 189 },
            { id: "2", label: "Valorant", votes: 140 },
            { id: "3", label: "Minecraft", votes: 121 },
          ],
          remaining: 120,
        }),
      ];

    case "pin-banner":
      return [
        make(
          "pin",
          channelId,
          { content: "Recordá seguir para no perderte el próximo stream", duration: 300 },
          { actor: { name: "Nyx" } },
        ),
      ];

    case "last-n-lists":
      return [
        listCounter(channelId, "list_followers", [
          { name: "LunaNeko", at: "hace 1m" },
          { name: "Kai", at: "hace 3m" },
        ]),
        listCounter(channelId, "list_subs", [
          { name: "AstralMochi", at: "hace 5m" },
          { name: "Nyx", at: "hace 9m" },
        ]),
        listCounter(channelId, "list_donors", [
          { name: "AstralMochi", amount: 250, at: "hace 2m" },
          { name: "Nyx", amount: 120, at: "hace 7m" },
        ]),
        listCounter(channelId, "list_redeems", [
          { name: "LunaNeko", at: "hace 4m" },
        ]),
        listCounter(channelId, "list_bans", [
          { user: "Kai", reason: "spam", at: "hace 6m" },
        ]),
      ];

    case "top-donors":
      return [
        listCounter(channelId, "top_donors_stream", [
          { name: "LunaNeko", amount: 12400 },
          { name: "AstralMochi", amount: 8900 },
          { name: "Kai", amount: 6250 },
        ]),
        listCounter(channelId, "top_donors_weekly", [
          { name: "LunaNeko", amount: 18200 },
          { name: "Nyx", amount: 9100 },
        ]),
        listCounter(channelId, "top_donors_monthly", [
          { name: "AstralMochi", amount: 32100 },
          { name: "LunaNeko", amount: 27400 },
        ]),
        listCounter(channelId, "top_gifters_weekly", [
          { name: "Nyx", amount: 12 },
          { name: "Kai", amount: 7 },
        ]),
        listCounter(channelId, "top_gifters_monthly", [
          { name: "AstralMochi", amount: 40 },
          { name: "Nyx", amount: 22 },
        ]),
      ];

    case "session-counters":
      return [
        counter(channelId, "follows_stream", 38),
        counter(channelId, "subs_stream", 12),
        counter(channelId, "kicks_stream", 4820),
        counter(channelId, "gifts_stream", 9),
        counter(channelId, "redeems_stream", 5),
        counter(channelId, "chat_messages_stream", 1284),
      ];

    case "viewers-uptime":
      return [
        counter(channelId, "viewers", 1284),
        counter(channelId, "viewers_peak", 1530),
        counter(channelId, "stream_is_live", true),
        counter(channelId, "stream_started_at", new Date(Date.now() - 2 * 3600 * 1000).toISOString()),
        counter(channelId, "stream_title", "Ranked hasta el amanecer"),
        counter(channelId, "stream_category", "Just Chatting"),
      ];

    case "redeem-moderation":
      return [
        make(
          "redeem",
          channelId,
          { reward: "!discord", cost: 500, user_input: "hola", status: "approved" },
          { actor: { name: "LunaNeko" } },
        ),
        listCounter(channelId, "list_bans", [
          { user: "Kai", reason: "spam", at: "hace 5m" },
          { user: "Nyx", reason: "insultos", at: "hace 12m" },
        ]),
      ];

    default:
      return [];
  }
}
