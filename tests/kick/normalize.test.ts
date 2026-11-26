import { describe, expect, it } from "vitest";
import { normalizeFrame, type NormalizeContext } from "../../src/kick/normalize.js";
import type { PusherFrame } from "../../src/kick/pusher-client.js";
import {
  channelSubscriptionEvent,
  chatMessageEvent,
  chatMoveToSupportedChannelEvent,
  chatroomUpdatedEvent,
  expectedFollowersUpdatedAt,
  fixedNow,
  followEvent,
  followersUpdatedFollowed,
  followersUpdatedNotFollowed,
  giftedSubscriptionsEvent,
  giftsLeaderboardUpdated,
  giftsLeaderboardUpdatedStripped,
  kicksGifted,
  kicksGiftedBasic,
  kicksLeaderboardUpdated,
  luckyUsersWhoGotGiftSubscriptionsEvent,
  pinnedMessageCreatedEvent,
  pollUpdateEvent,
  rewardRedeemedEvent,
  rewardRedeemedEventNested,
  stopStreamBroadcast,
  streamHostEvent,
  streamerIsLive,
  subscriptionEvent,
  unknownEventData,
  unknownEventName,
  unknownEventWithCredentials,
  unknownEventWithCredentialsStripped,
  userBannedEvent,
  userBannedEventTimeout,
  userUnbannedEvent,
} from "./fixtures.js";

const ctx: NormalizeContext = {
  channelId: "42",
  now: () => fixedNow,
};

const NOW = "2026-11-26T12:00:00.000Z";
const CHAT_AT = "2026-11-26T10:00:00.000Z";

function frame(event: string, data: unknown): PusherFrame {
  return { channel: "chatrooms.1177.v2", event, data };
}

describe("normalizeFrame", () => {
  it("maps FollowEvent to follow with the follower as actor", () => {
    const events = normalizeFrame(frame("FollowEvent", followEvent), ctx);

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "follow",
        actor: { id: "987", name: "NewFollower" },
        payload: {},
        at: NOW,
      },
    ]);
  });

  it("maps the App\\Events\\FollowEvent alias identically", () => {
    const events = normalizeFrame(frame("App\\Events\\FollowEvent", followEvent), ctx);

    expect(events[0]?.type).toBe("follow");
    expect(events[0]?.actor).toEqual({ id: "987", name: "NewFollower" });
  });

  it("maps FollowersUpdated to counter_update and, when followed, also to follow", () => {
    const events = normalizeFrame(frame("FollowersUpdated", followersUpdatedFollowed), ctx);

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "counter_update",
        payload: { counter: "followers", value: 1234 },
        at: expectedFollowersUpdatedAt,
      },
      {
        platform: "kick",
        channelId: "42",
        type: "follow",
        actor: { name: "NewFollower" },
        payload: {},
        at: expectedFollowersUpdatedAt,
      },
    ]);
  });

  it("maps FollowersUpdated to a single counter_update when followed is false", () => {
    const events = normalizeFrame(
      frame("FollowersUpdated", followersUpdatedNotFollowed),
      ctx,
    );

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "counter_update",
        payload: { counter: "followers", value: 1233 },
        at: expectedFollowersUpdatedAt,
      },
    ]);
  });

  it("maps SubscriptionEvent to subscription with months", () => {
    const events = normalizeFrame(frame("SubscriptionEvent", subscriptionEvent), ctx);

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "subscription",
        actor: { name: "AstralMochi" },
        payload: { months: 8 },
        at: NOW,
      },
    ]);
  });

  it("maps ChannelSubscriptionEvent to subscription with user_ids", () => {
    const events = normalizeFrame(
      frame("ChannelSubscriptionEvent", channelSubscriptionEvent),
      ctx,
    );

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "subscription",
        actor: { name: "AstralMochi" },
        payload: { user_ids: [555, 556] },
        at: NOW,
      },
    ]);
  });

  it("maps GiftedSubscriptionsEvent to gift with the gifter as actor", () => {
    const events = normalizeFrame(
      frame("GiftedSubscriptionsEvent", giftedSubscriptionsEvent),
      ctx,
    );

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "gift",
        actor: { name: "LunaNeko" },
        payload: { gifter: "LunaNeko", count: 2, giftees: ["FanOne", "FanTwo"] },
        at: NOW,
      },
    ]);
  });

  it("maps LuckyUsersWhoGotGiftSubscriptionsEvent to gift", () => {
    const events = normalizeFrame(
      frame("LuckyUsersWhoGotGiftSubscriptionsEvent", luckyUsersWhoGotGiftSubscriptionsEvent),
      ctx,
    );

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "gift",
        actor: { name: "LunaNeko" },
        payload: { gifter: "LunaNeko", count: 2, giftees: ["FanOne", "FanTwo"] },
        at: NOW,
      },
    ]);
  });

  it("maps KicksGifted to donation with amount, gift_name, tier and message", () => {
    const events = normalizeFrame(frame("KicksGifted", kicksGifted), ctx);

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "donation",
        actor: { id: "555", name: "LunaNeko" },
        payload: { amount: 500, gift_name: "Fire", tier: "MID", message: "Go go go!" },
        at: "2026-11-26T10:05:00.000Z",
      },
    ]);
  });

  it("omits the donation message when the gift carries none", () => {
    const events = normalizeFrame(frame("KicksGifted", kicksGiftedBasic), ctx);

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "donation",
        actor: { id: "556", name: "FanOne" },
        payload: { amount: 10, gift_name: "Kicks", tier: "BASIC" },
        at: "2026-11-26T10:06:00.000Z",
      },
    ]);
  });

  it("maps KicksLeaderboardUpdated to leaderboard_update keeping the arrays", () => {
    const events = normalizeFrame(
      frame("KicksLeaderboardUpdated", kicksLeaderboardUpdated),
      ctx,
    );

    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("leaderboard_update");
    expect(events[0]?.payload).toEqual(kicksLeaderboardUpdated);
  });

  it("maps GiftsLeaderboardUpdated to leaderboard_update keeping all boards", () => {
    const events = normalizeFrame(
      frame("GiftsLeaderboardUpdated", giftsLeaderboardUpdated),
      ctx,
    );

    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("leaderboard_update");
    expect(events[0]?.payload).toEqual(giftsLeaderboardUpdatedStripped);
  });

  it("maps RewardRedeemedEvent to redeem (flat shape)", () => {
    const events = normalizeFrame(frame("RewardRedeemedEvent", rewardRedeemedEvent), ctx);

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "redeem",
        actor: { id: "556", name: "FanOne" },
        payload: { reward: "Hydrate", cost: 500, user_input: "now!" },
        at: NOW,
      },
    ]);
  });

  it("maps RewardRedeemedEvent to redeem (nested reward shape)", () => {
    const events = normalizeFrame(
      frame("RewardRedeemedEvent", rewardRedeemedEventNested),
      ctx,
    );

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "redeem",
        actor: { id: "556", name: "FanOne" },
        payload: { reward: "Hydrate", cost: 500, status: "pending" },
        at: "2026-11-26T10:07:00.000Z",
      },
    ]);
  });

  it("maps StreamerIsLive to stream_up", () => {
    const events = normalizeFrame(frame("StreamerIsLive", streamerIsLive), ctx);

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "stream_up",
        payload: {
          id: 3,
          channel_id: 42,
          session_title: "Speedrun night",
          created_at: "2026-11-26T10:00:00.000Z",
        },
        at: CHAT_AT,
      },
    ]);
  });

  it("maps StopStreamBroadcast to stream_down", () => {
    const events = normalizeFrame(frame("StopStreamBroadcast", stopStreamBroadcast), ctx);

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "stream_down",
        payload: { id: 3, channel_id: 42 },
        at: NOW,
      },
    ]);
  });

  it("maps StreamHostEvent to host", () => {
    const events = normalizeFrame(frame("StreamHostEvent", streamHostEvent), ctx);

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "host",
        actor: { name: "RaidLeader" },
        payload: { host: "RaidLeader", viewers: 42, message: "thanks for the raid!" },
        at: NOW,
      },
    ]);
  });

  it("maps ChatMoveToSupportedChannelEvent to host", () => {
    const events = normalizeFrame(
      frame("ChatMoveToSupportedChannelEvent", chatMoveToSupportedChannelEvent),
      ctx,
    );

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "host",
        actor: { name: "FriendChannel" },
        payload: {
          host: "FriendChannel",
          viewers: 42,
          category: "Gaming",
          profile_pic: "https://files.kick.com/user/77/picture",
        },
        at: NOW,
      },
    ]);
  });

  it("maps PollUpdateEvent to poll", () => {
    const events = normalizeFrame(frame("PollUpdateEvent", pollUpdateEvent), ctx);

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "poll",
        payload: {
          title: "Next game?",
          options: [
            { id: 1, label: "Celeste", votes: 3 },
            { id: 2, label: "Hollow Knight", votes: 5 },
          ],
          duration: 300,
          remaining: 120,
          result_display_duration: 30,
        },
        at: NOW,
      },
    ]);
  });

  it("maps ChatMessageEvent to chat with content, badges, color and type", () => {
    const events = normalizeFrame(frame("ChatMessageEvent", chatMessageEvent), ctx);

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "chat",
        actor: { id: "555", name: "LunaNeko" },
        payload: {
          id: "0b9f0e2e-6f2b-4c0a-9c8b-1d2e3f4a5b6c",
          content: "hello [emote:123:wave]",
          type: "message",
          badges: [
            { type: "moderator", text: "Moderator" },
            { type: "subscriber", text: "Subscriber", count: 8 },
          ],
          badges_v2: [
            {
              name: "subscriber",
              badge_type: "subscriber",
              image_url: "https://files.kick.com/badges/sub.png",
              metadata: { level: 8 },
              selected: true,
              sort_order: 1,
            },
          ],
          color: "#00e701",
          metadata: { message_ref: "1764232800000" },
        },
        at: CHAT_AT,
      },
    ]);
  });

  it("maps the App\\Events\\ChatMessageEvent alias identically", () => {
    const events = normalizeFrame(
      frame("App\\Events\\ChatMessageEvent", chatMessageEvent),
      ctx,
    );

    expect(events[0]?.type).toBe("chat");
    expect(events[0]?.actor?.name).toBe("LunaNeko");
  });

  it("maps PinnedMessageCreatedEvent to pin", () => {
    const events = normalizeFrame(
      frame("PinnedMessageCreatedEvent", pinnedMessageCreatedEvent),
      ctx,
    );

    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("pin");
    expect(events[0]?.actor?.name).toBe("LunaNeko");
    expect(events[0]?.payload).toEqual({
      content: "Rules in the title",
      duration: 1200,
      message: pinnedMessageCreatedEvent.message,
    });
    expect(events[0]?.at).toBe(CHAT_AT);
  });

  it("maps UserBannedEvent to moderation", () => {
    const events = normalizeFrame(frame("UserBannedEvent", userBannedEvent), ctx);

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "moderation",
        actor: { id: "556", name: "FanOne" },
        payload: {
          action: "ban",
          user: "FanOne",
          banned_by: "LunaNeko",
          permanent: true,
        },
        at: NOW,
      },
    ]);
  });

  it("keeps timeout details on ban events", () => {
    const events = normalizeFrame(frame("UserBannedEvent", userBannedEventTimeout), ctx);

    expect(events[0]?.payload).toEqual({
      action: "ban",
      user: "FanOne",
      banned_by: "LunaNeko",
      permanent: false,
      duration: 5,
      expires_at: "2026-11-26T10:10:00+00:00",
    });
  });

  it("maps UserUnbannedEvent to moderation", () => {
    const events = normalizeFrame(frame("UserUnbannedEvent", userUnbannedEvent), ctx);

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "moderation",
        actor: { id: "556", name: "FanOne" },
        payload: {
          action: "unban",
          user: "FanOne",
          banned_by: "LunaNeko",
          permanent: true,
        },
        at: NOW,
      },
    ]);
  });

  it("maps ChatroomUpdatedEvent to raw preserving event and data", () => {
    const events = normalizeFrame(frame("ChatroomUpdatedEvent", chatroomUpdatedEvent), ctx);

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "raw",
        payload: { rawEvent: "ChatroomUpdatedEvent", data: chatroomUpdatedEvent },
        at: NOW,
      },
    ]);
  });

  it("keeps unknown events as raw and never drops them", () => {
    const events = normalizeFrame(frame(unknownEventName, unknownEventData), ctx);

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "raw",
        payload: { rawEvent: unknownEventName, data: unknownEventData },
        at: NOW,
      },
    ]);
  });

  it("strips the signed playback_url from raw payloads (kicksdk rule)", () => {
    const events = normalizeFrame(
      frame(unknownEventName, unknownEventWithCredentials),
      ctx,
    );

    expect(events[0]?.payload).toEqual({
      rawEvent: unknownEventName,
      data: unknownEventWithCredentialsStripped,
    });
  });

  it("emits nothing for Pusher protocol frames", () => {
    expect(
      normalizeFrame(frame("pusher_internal:subscription_succeeded", {}), ctx),
    ).toEqual([]);
    expect(normalizeFrame(frame("pusher:ping", {}), ctx)).toEqual([]);
    expect(normalizeFrame(frame("pusher:pong", {}), ctx)).toEqual([]);
  });

  it("emits the mapped type even when data is unusable", () => {
    const events = normalizeFrame(frame("FollowEvent", "not an object"), ctx);

    expect(events).toEqual([
      {
        platform: "kick",
        channelId: "42",
        type: "follow",
        payload: {},
        at: NOW,
      },
    ]);
  });
});
