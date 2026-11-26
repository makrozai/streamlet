/**
 * Fixture payload samples for the Kick connector tests.
 *
 * Transcribed from docs/superpowers/specs/kick-capture-catalog.md (the
 * authoritative field-level mapping) and the sources it cites:
 *  - Pusher payload types gist (Digital39999/ffe7df2bfc08797c2ba19d42e8f739a0)
 *  - AnisAbdellatif/kicksdk docs/KICK.md (production notes, verified field names)
 *
 * Shapes marked "trimmed" keep only the fields the catalog lists plus the
 * identifiers the mapping reads; unmodeled fields are not asserted.
 */

/** `FollowEvent` (channel_{id}) — catalog: "follower username/id". */
export const followEvent = {
  username: "NewFollower",
  id: 987,
};

/**
 * `FollowersUpdated` (gist): followersCount, channel_id, username,
 * created_at (epoch number), followed.
 */
export const followersUpdatedFollowed = {
  followersCount: 1234,
  channel_id: 42,
  username: "NewFollower",
  created_at: 1795687200,
  followed: true,
};

export const followersUpdatedNotFollowed = {
  followersCount: 1233,
  channel_id: 42,
  username: "NewFollower",
  created_at: 1795687200,
  followed: false,
};

/** `SubscriptionEvent` (gist): chatroom_id, username, months. */
export const subscriptionEvent = {
  chatroom_id: 1177,
  username: "AstralMochi",
  months: 8,
};

/** `ChannelSubscriptionEvent` (gist): user_ids, username, channel_id. */
export const channelSubscriptionEvent = {
  user_ids: [555, 556],
  username: "AstralMochi",
  channel_id: 42,
};

/** `GiftedSubscriptionsEvent` (gist): chatroom_id, gifted_usernames, gifter_username. */
export const giftedSubscriptionsEvent = {
  chatroom_id: 1177,
  gifted_usernames: ["FanOne", "FanTwo"],
  gifter_username: "LunaNeko",
};

/**
 * `LuckyUsersWhoGotGiftSubscriptionsEvent` (gist): channel{...}, usernames,
 * gifter_username. Channel object trimmed.
 */
export const luckyUsersWhoGotGiftSubscriptionsEvent = {
  channel: { id: 42, user_id: 555, slug: "lunaneko", chatroom: { id: 1177 } },
  usernames: ["FanOne", "FanTwo"],
  gifter_username: "LunaNeko",
};

/**
 * `KicksGifted` (kicksdk KICK.md §6.4): gift_transaction_id, message (beside
 * gift, only larger gifts carry one), sender{id, username, username_color,
 * profile_picture}, gift{gift_id, name, amount, type, tier, character_limit,
 * pinned_time}, created_at.
 */
export const kicksGifted = {
  gift_transaction_id: "gt_01",
  message: "Go go go!",
  sender: {
    id: 555,
    username: "LunaNeko",
    username_color: "#00e701",
    profile_picture: "https://files.kick.com/user/555/picture",
  },
  gift: {
    gift_id: 7,
    name: "Fire",
    amount: 500,
    type: "LEVEL_UP",
    tier: "MID",
    character_limit: 100,
    pinned_time: 600,
  },
  created_at: "2026-11-26T10:05:00+00:00",
};

/** Basic gift without a message (only larger gifts carry one). */
export const kicksGiftedBasic = {
  gift_transaction_id: "gt_02",
  sender: { id: 556, username: "FanOne" },
  gift: {
    gift_id: 1,
    name: "Kicks",
    amount: 10,
    type: "BASIC",
    tier: "BASIC",
    character_limit: 0,
    pinned_time: 0,
  },
  created_at: "2026-11-26T10:06:00+00:00",
};

/** `KicksLeaderboardUpdated` — catalog: "leaderboard entries". */
export const kicksLeaderboardUpdated = {
  leaderboard: [
    { user_id: 555, username: "LunaNeko", quantity: 12000 },
    { user_id: 556, username: "FanOne", quantity: 500 },
  ],
};

/**
 * `GiftsLeaderboardUpdated` (gist): channel{...trimmed}, leaderboard,
 * weekly_leaderboard, monthly_leaderboard (each {user_id, username, quantity}),
 * gifter_id, gifted_quantity.
 */
export const giftsLeaderboardUpdated = {
  channel: {
    id: 42,
    user_id: 555,
    slug: "lunaneko",
    playback_url: "https://stream.kick.com/signed-token.m3u8",
  },
  leaderboard: [{ user_id: 555, username: "LunaNeko", quantity: 10 }],
  weekly_leaderboard: [{ user_id: 555, username: "LunaNeko", quantity: 10 }],
  monthly_leaderboard: [{ user_id: 556, username: "FanOne", quantity: 25 }],
  gifter_id: 555,
  gifted_quantity: 10,
};

/** Same payload with the signed `playback_url` stripped (kicksdk rule). */
export const giftsLeaderboardUpdatedStripped = {
  channel: { id: 42, user_id: 555, slug: "lunaneko" },
  leaderboard: [{ user_id: 555, username: "LunaNeko", quantity: 10 }],
  weekly_leaderboard: [{ user_id: 555, username: "LunaNeko", quantity: 10 }],
  monthly_leaderboard: [{ user_id: 556, username: "FanOne", quantity: 25 }],
  gifter_id: 555,
  gifted_quantity: 10,
};

/**
 * `RewardRedeemedEvent` (catalog: "reward, cost, user"; kicksdk: title as
 * `reward_title` or `reward.title`, typed input as `user_input`).
 */
export const rewardRedeemedEvent = {
  reward_title: "Hydrate",
  cost: 500,
  user: { id: 556, username: "FanOne", slug: "fanone" },
  user_input: "now!",
};

/** Alternate `RewardRedeemedEvent` shape (webhook-like, nested reward). */
export const rewardRedeemedEventNested = {
  reward: { id: "01JABCDEF", title: "Hydrate", cost: 500 },
  redeemer: { id: 556, username: "FanOne" },
  status: "pending",
  redeemed_at: "2026-11-26T10:07:00+00:00",
};

/** `StreamerIsLive` (gist): livestream{id, channel_id, session_title, source, created_at}. */
export const streamerIsLive = {
  livestream: {
    id: 3,
    channel_id: 42,
    session_title: "Speedrun night",
    source: null,
    created_at: "2026-11-26T10:00:00.000Z",
  },
};

/** `StopStreamBroadcast` (gist/kicksdk): livestream{id, channel{id, is_banned}}. */
export const stopStreamBroadcast = {
  livestream: { id: 3, channel: { id: 42, is_banned: false } },
};

/** `StreamHostEvent` (gist): chatroom_id, optional_message, number_viewers, host_username. */
export const streamHostEvent = {
  chatroom_id: 1177,
  optional_message: "thanks for the raid!",
  number_viewers: 42,
  host_username: "RaidLeader",
};

/**
 * `ChatMoveToSupportedChannelEvent` (gist): slug, hosted{id, username, slug,
 * viewers_count, is_live, profile_pic, category, preview_thumbnail} — trimmed.
 */
export const chatMoveToSupportedChannelEvent = {
  slug: "friendchannel",
  hosted: {
    id: 77,
    username: "FriendChannel",
    slug: "friendchannel",
    viewers_count: 42,
    is_live: true,
    profile_pic: "https://files.kick.com/user/77/picture",
    category: "Gaming",
  },
};

/** `PollUpdateEvent` (gist): poll{title, options[{id,label,votes}], duration, remaining, result_display_duration}. */
export const pollUpdateEvent = {
  poll: {
    title: "Next game?",
    options: [
      { id: 1, label: "Celeste", votes: 3 },
      { id: 2, label: "Hollow Knight", votes: 5 },
    ],
    duration: 300,
    remaining: 120,
    result_display_duration: 30,
  },
};

/** `ChatMessageEvent` (gist/kicksdk §6.2): id, chatroom_id, content, type, created_at, sender, metadata. */
export const chatMessageEvent = {
  id: "0b9f0e2e-6f2b-4c0a-9c8b-1d2e3f4a5b6c",
  chatroom_id: 1177,
  content: "hello [emote:123:wave]",
  type: "message",
  created_at: "2026-11-26T10:00:00+00:00",
  sender: {
    id: 555,
    username: "LunaNeko",
    slug: "lunaneko",
    identity: {
      color: "#00e701",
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
    },
  },
  metadata: { message_ref: "1764232800000" },
};

/** `PinnedMessageCreatedEvent` (gist/kicksdk §6.4): message{...a full chat message}, pinnedBy, duration (string seconds). */
export const pinnedMessageCreatedEvent = {
  message: {
    chatroom_id: 1177,
    content: "Rules in the title",
    created_at: "2026-11-26T10:00:00+00:00",
    id: "pin-1",
    sender: {
      id: 555,
      username: "LunaNeko",
      slug: "lunaneko",
      identity: { color: "#00e701", badges: [] },
    },
    type: "message",
  },
  pinnedBy: { id: 555, username: "LunaNeko" },
  duration: "1200",
};

/**
 * `UserBannedEvent` (gist/kicksdk §6.4): id, user{id, slug, username},
 * banned_by{...}, permanent, duration (timeouts only, minutes), expires_at.
 */
export const userBannedEvent = {
  id: "ban-1",
  user: { id: 556, slug: "fanone", username: "FanOne" },
  banned_by: { id: 555, slug: "lunaneko", username: "LunaNeko" },
  permanent: true,
};

export const userBannedEventTimeout = {
  id: "ban-2",
  user: { id: 556, slug: "fanone", username: "FanOne" },
  banned_by: { id: 555, slug: "lunaneko", username: "LunaNeko" },
  permanent: false,
  duration: 5,
  expires_at: "2026-11-26T10:10:00+00:00",
};

/** `UserUnbannedEvent` (gist/kicksdk §6.4): id, user, unbanned_by, permanent. */
export const userUnbannedEvent = {
  id: "unban-1",
  user: { id: 556, slug: "fanone", username: "FanOne" },
  unbanned_by: { id: 555, slug: "lunaneko", username: "LunaNeko" },
  permanent: true,
};

/** `ChatroomUpdatedEvent` (gist): id + chat mode settings. */
export const chatroomUpdatedEvent = {
  id: 1177,
  slow_mode: { enabled: true, message_interval: 5 },
  subscribers_mode: { enabled: false },
  followers_mode: { enabled: false, min_duration: 0 },
  emotes_mode: { enabled: false },
  advanced_bot_protection: { enabled: false, remaining_time: 0 },
};

/** Unrecognized application event — must fall back to raw preservation. */
export const unknownEventName = "App\\Events\\SomethingBrandNewEvent";
export const unknownEventData = { foo: "bar", list: [1, 2, 3] };

/**
 * Unknown event carrying the signed `playback_url` credential (kicksdk rule:
 * strip it from anything we keep or log) — at top level and nested.
 */
export const unknownEventWithCredentials = {
  playback_url: "https://stream.kick.com/signed-token.m3u8",
  keep: "yes",
  nested: { playback_url: "https://stream.kick.com/other.m3u8", keep: 1 },
};
export const unknownEventWithCredentialsStripped = {
  keep: "yes",
  nested: { keep: 1 },
};

/** Channel / chatroom id resolution fixtures. */

/**
 * `GET kick.com/api/v2/channels/<slug>` with a plain UA (parent probe,
 * 2026-11-26): `{id: <numeric channel>, user_id, slug, chatroom: {id:
 * <numeric chatroom>, chatable_id, ...}, followers_count, playback_url, ...}`.
 * Primary (and only) source of the NUMERIC feed ids — string-id feeds are
 * silent on the realtime socket. `playback_url` is a signed credential and is
 * never kept.
 */
export const v2ChannelResponse = {
  id: 42,
  user_id: 555,
  slug: "lunaneko",
  followers_count: 1234,
  chatroom: {
    id: 1177,
    chatable_id: 42,
    channel_id: 42,
  },
  playback_url: "https://stream.kick.com/signed-token.m3u8",
};

/** `followers_count` came as a string in some recordings (kicksdk KICK.md §5.1). */
export const v2ChannelResponseStringFollowers = {
  ...v2ChannelResponse,
  followers_count: "1234",
};

/** The private API's opaque string ids — unusable for socket naming. */
export const v2ChannelResponseOpaqueIds = {
  id: "channel_01HXYZ",
  user_id: "user_01HABC",
  slug: "lunaneko",
  followers_count: 1234,
  chatroom: {
    id: "room_01HDEF",
    chatable_id: "channel_01HXYZ",
  },
};

/** Expected normalized timestamps. */
export const expectedFollowersUpdatedAt = "2026-11-26T10:00:00.000Z"; // = 1795687200 epoch seconds
export const fixedNow = new Date("2026-11-26T12:00:00.000Z");

/** REST polling fixtures (T3). */

/**
 * `GET /public/v1/channels?slug=<slug>` (app token, Kick docs + kicksdk §3):
 * slug, broadcaster id, `stream` {is_live, viewer_count, title, category},
 * and the subscriber counts. `data` is a list.
 */
export const publicChannelsResponse = {
  data: [
    {
      broadcaster_user_id: 555,
      slug: "lunaneko",
      active_subscribers_count: 10,
      active_gifted_subscribers_count: 3,
      canceled_subscribers_count: 1,
      stream: {
        is_live: true,
        viewer_count: 42,
        title: "Speedrun night",
        category: { id: 1, name: "Gaming", thumbnail: "https://files.kick.com/cat.png" },
      },
    },
  ],
  message: "OK",
};

/**
 * `GET /public/v1/users/livestreams?user_id=<id>` (app token): each is
 * LivestreamV2 with `broadcaster_user` {id, username, ...} and `viewer_count`.
 * An offline user is absent from the list.
 */
export const publicUsersLivestreamsResponse = {
  data: [
    {
      id: "ls-1",
      broadcaster_user: { id: 555, username: "LunaNeko", profile_picture: null },
      channel: { slug: "lunaneko" },
      title: "Speedrun night",
      viewer_count: 40,
    },
    {
      id: "ls-2",
      broadcaster_user: { id: 999, username: "OtherChannel" },
      channel: { slug: "otherchannel" },
      title: "Other",
      viewer_count: 5,
    },
  ],
  message: "OK",
};

/**
 * `GET https://api.kick.com/private/v1/livestreams` (no auth; parent probe
 * 2026-11-26): all live streams, matched by
 * `data.livestreams[].streamer.user.username` == slug (case-insensitive —
 * usernames keep their case, slugs are lowercase).
 */
export const privateLivestreamsResponse = {
  data: {
    livestreams: [
      {
        livestream_id: "abc",
        viewer_count: 17,
        streamer: { user: { username: "LunaNeko", id: 555 } },
      },
      {
        livestream_id: "def",
        viewer_count: 3,
        streamer: { user: { username: "OtherChannel", id: 999 } },
      },
    ],
  },
};
