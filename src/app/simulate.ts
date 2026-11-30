/**
 * Sample events for the Designer's "Probar" button (S5).
 *
 * The widget server only shows an alert when its hook fires, so an empty
 * preview cannot show the alert design. The app publishes one of these
 * synthetic events on the local bus (same envelope the connectors use); the
 * preview widget receives it, resolves the sample data and runs its animation.
 *
 * Pure: only builds the StreamEvent; the caller publishes it.
 */

import type { EventType, StreamEvent } from "../domain/events.js";

export function sampleEventForWidget(typeId: string, channelId: string): StreamEvent | undefined {
  const make = (type: EventType, extra: Partial<StreamEvent> = {}): StreamEvent => ({
    id: `test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    platform: "kick",
    channelId,
    type,
    at: new Date().toISOString(),
    payload: {},
    ...extra,
  });

  switch (typeId) {
    case "alert-follow":
    case "pill-last-follower":
    case "last-n-lists":
      return make("follow", { actor: { name: "LunaNeko", avatar: "" } });
    case "alert-sub":
    case "pill-last-subscriber":
      return make("subscription", {
        actor: { name: "AstralMochi" },
        payload: { months: 3, is_gift: false, gifter: "" },
      });
    case "alert-gift":
      return make("gift", {
        actor: { name: "AstralMochi" },
        payload: { count: 5, giftees: ["LunaNeko", "Kai"] },
      });
    case "alert-donation":
    case "pill-last-donor":
    case "top-donors":
      return make("donation", {
        actor: { name: "Kai" },
        payload: { amount: 250, gift_name: "Rosa", tier: "Tier 2", message: "¡Vamos!" },
      });
    case "alert-redeem":
    case "redeem-moderation":
      return make("redeem", {
        actor: { name: "LunaNeko" },
        payload: { reward: "!discord", cost: 500, user_input: "hola", status: "approved" },
      });
    case "alert-host":
      return make("host", {
        actor: { name: "Nyx" },
        payload: { viewers: 128, message: "¡Gran stream!" },
      });
    case "chat-overlay":
      return make("chat", {
        actor: { name: "LunaNeko" },
        payload: { content: "¡Hola a todos! Kappa", color: "#d98bf0", badges: [] },
      });
    case "poll-overlay":
      return make("poll", {
        payload: {
          title: "¿Qué jugamos hoy?",
          options: [
            { id: "1", label: "Aim", votes: 189 },
            { id: "2", label: "Valorant", votes: 140 },
            { id: "3", label: "Minecraft", votes: 121 },
          ],
          remaining: 120,
        },
      });
    case "pin-banner":
      return make("pin", {
        actor: { name: "Nyx" },
        payload: { content: "Recordá seguir para no perderte el próximo stream", duration: 300 },
      });
    default:
      return undefined;
  }
}
