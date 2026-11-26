# Kick Capture Catalog — field-level mapping (verified 2026-11-26)

Authority for "everything is captured from day one" (G2). Maps every Kick source to normalized events and `swc:` variables.

**Sources**: Kick Dev Docs `events/event-types.md` (official webhook payloads) · Pusher payload types (gist `Digital39999/ffe7df2bfc08797c2ba19d42e8f739a0`) · `streamer-bot-kick-socket` WEBSOCKET-EVENTS.md (verified live, Aug 2026, ~3,200 frames over 6 channels) · `AnisAbdellatif/kicksdk` docs/KICK.md (production notes).

## Normalized events

### follow
| Source | Fields |
|---|---|
| Pusher `FollowEvent` / `App\Events\FollowEvent` (channel_{id}) | follower username/id |
| Pusher `FollowersUpdated` | `followersCount`, `followed`, `username`, `created_at` |
| Webhook `channel.followed` | `follower{user_id, username, profile_picture, channel_slug, is_verified}` |

→ `swc:last_follow.{name,avatar,at}` · `swc:count.followers` · `swc:on.follow`
Note: avatar is not on the socket event; enrich via `GET /public/v1/users?id=` (batch) or leave empty.

### subscription (new / renewal / gift)
| Source | Fields |
|---|---|
| Pusher `SubscriptionEvent` | `username`, `months` |
| Pusher `ChannelSubscriptionEvent` | `user_ids[]`, `username` |
| Pusher `GiftedSubscriptionsEvent` | `gifter_username`, `gifted_usernames[]` |
| Pusher `LuckyUsersWhoGotGiftSubscriptionsEvent` | `usernames[]`, `gifter_username` |
| Webhook `channel.subscription.new` | `subscriber{...}`, `duration`, `expires_at` |
| Webhook `channel.subscription.renewal` | `subscriber{...}`, `duration` |
| Webhook `channel.subscription.gifts` | `gifter{...}`, `giftees[]{...}` |

→ `swc:last_sub.{name,months,at,is_gift,gifter}` · `swc:last_gift.{gifter,count,giftees,at}` · `swc:count.{subs_stream,gifts_stream}` · `swc:on.{sub,gift}`

### donation (Kicks)
| Source | Fields |
|---|---|
| Pusher `KicksGifted` (channel_{id}) | sender, amount, gift name |
| Webhook `kicks.gifted` | `sender{...}`, `gift{amount, name, type, tier, message, pinned_time_seconds}` |

→ `swc:last_donor.{name,amount,gift_name,tier,message,at}` · `swc:count.kicks_stream` · `swc:on.donation`

### leaderboards
| Source | Fields |
|---|---|
| Pusher `KicksLeaderboardUpdated` | leaderboard entries |
| Pusher `GiftsLeaderboardUpdated` | `leaderboard[]`, `weekly_leaderboard[]`, `monthly_leaderboard[]` (each `{user_id, username, quantity}`), `gifter_id`, `gifted_quantity` |
| REST `GET /public/v1/kicks/leaderboard` (OAuth — authenticated broadcaster) | official KICKs ranking |

→ `swc:top.{donors_stream,donors_weekly,donors_monthly,gifters_weekly,gifters_monthly}[0..N]`
Boundary rule: weekly/monthly use **Kick's own leaderboard boundaries** (server-side); `*_stream` uses our stream sessions. Display in streamer-local time.

### reward redemption
| Source | Fields |
|---|---|
| Pusher `RewardRedeemedEvent` | reward, cost, user |
| Webhook `channel.reward.redemption.updated` | `id`, `user_input`, `status` (pending/accepted/rejected), `redeemed_at`, `reward{id,title,cost,description}`, `redeemer{...}` |

→ `swc:last_redeem.{user,reward,cost,user_input,status,at}` · `swc:count.redeems_stream` · `swc:on.redeem`

### stream state
| Source | Fields |
|---|---|
| Pusher `StreamerIsLive` / `StopStreamBroadcast` | livestream `{id, channel_id, session_title, created_at}` |
| Webhook `livestream.status.updated` | `is_live`, `title`, `started_at`, `ended_at` |
| Webhook `livestream.metadata.updated` | `metadata{title, language, has_mature_content, category{id,name,thumbnail}}` |
| REST `GET /public/v1/channels` | `stream{is_live, viewer_count, title, category, tags, start}` |
| REST `GET /public/v1/users/livestreams` | `viewer_count` (~60 s refresh) |

→ `swc:stream.{is_live,title,category,language,started_at,uptime}` · `swc:count.{viewers,viewers_peak}` · `swc:on.{stream_live,stream_offline}`

### chat
| Source | Fields |
|---|---|
| Pusher `ChatMessageEvent` | `id`, `content`, `type`, `sender{id,username,slug,identity{color,badges[{type,text,count}]}}`, `metadata` |
| Webhook `chat.message.sent` | + `profile_picture`, `emotes[{emote_id, positions}]`, `replies_to` |

Emote inline format: `[emote:id:NAME]` with `positions[]` for rendering. Emote images from Kick's emote CDN (URL pattern is a builder research point) with local cache; badge images mapped from `identity.badges[].type` with text fallback.
→ `swc:last_chat.{user,content,color,badges,at}` · `swc:count.chat_messages_stream` · `swc:on.keyword`

### poll
Pusher `PollUpdateEvent` `{poll{title, options[{id,label,votes}], duration, remaining, result_display_duration}}`, `PollDeleteEvent` → `swc:poll.*`

### pin
Pusher `PinnedMessageCreatedEvent` `{message{...}, duration}`, `PinnedMessageDeletedEvent` → `swc:last_pin.{user,content,duration,at}`

### host
Pusher `StreamHostEvent` `{host_username, number_viewers, optional_message}`; `ChatMoveToSupportedChannelEvent` `{hosted{username, viewers_count, category, profile_pic}}` → `swc:last_host.{host,viewers,message,at}` · `swc:on.host`

### moderation
Pusher `UserBannedEvent` `{user, banned_by, expires_at}`, `UserUnbannedEvent`; webhook `moderation.banned` `{banned_user, moderator, metadata{reason, created_at, expires_at}}` → moderation log widget

## Counters (REST, official)

- `GET /public/v1/channels` (app token, any channel): `active_subscribers_count`, `active_gifted_subscribers_count`, `canceled_subscribers_count`
- Followers total: Pusher `FollowersUpdated.followersCount` while live → fallback (unofficial adapter): `kick.com/api/v2/channels/{slug}` (`followers_count`), `api.kick.com/channels/:id/followers-count`, `api.kick.com/private/v1/channels/:slug`

## Chatroom-id resolution (required to subscribe to the socket)

1. `api.kick.com/private/v1/channels/:slug` (200, no auth)
2. `kick.com/api/v2/channels/{slug}` → `chatroom.id` (Cloudflare-protected; embedded Chromium performs it)
3. Cache the result in the store.

## Enrichment

- `GET /public/v1/users?id=` (batch, app token): `name`, `profile_picture`, `email` → avatars for alerts/pills
- `GET /public/v1/channels/rewards` (OAuth `channel:rewards:read`): rewards catalog for redemption alerts
- Anonymous gifters (webhook `is_anonymous`) resolve to no name — render "Anonymous".

## Unknown events

Any unrecognized Pusher event is kept as raw frame (name + payload), logged and exposed — never dropped. New Kick events become usable before the catalog is updated.

## OAuth-dependency matrix

| Capability | No login | Connected account |
|---|---|---|
| All socket events (follows, subs, gifts, Kicks, redeems, polls, chat, hosts, pins) | ✅ | ✅ |
| Subscriber counts, viewer counts, stream state (REST) | ✅ | ✅ |
| Top donors weekly/monthly (socket leaderboards) | ✅ | ✅ |
| Official KICKs leaderboard (`/public/v1/kicks/leaderboard`) | ❌ | ✅ |
| Rewards catalog (`/public/v1/channels/rewards`) | ❌ | ✅ |
| Chat/management actions (future phases) | ❌ | ✅ |
