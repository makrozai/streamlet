# Stream Widgets Connector — Design: Local-first Widget Engine for OBS (Kick-first MVP)

A distributable desktop app that connects streaming platform accounts, captures every event and counter in real time, and turns user-authored or built-in HTML/CSS/JS designs into live OBS widgets through an app-owned variable system. The end user only grants OAuth permissions and accepts — the app does everything else: no tunnels, no public URLs, no external tools. Kick is the first platform; Twitch, YouTube and TikTok follow later behind pluggable transports.

**Status:** awaiting owner approval. **Scope decision (owner, 2026-11-26):** full Kick widget pack in MVP.

## Quick path (how the product works)

1. User installs the app and adds a Kick channel (any public channel by name; connecting their own account via OAuth unlocks extras).
2. User imports a widget design (their own HTML/CSS/JS) or picks a built-in one, and selects its widget type (e.g. "last follower").
3. The app lists which `swc:` variables to insert and where; user places them in their HTML/CSS/JS.
4. The app compiles the design and serves it; the user pastes one local URL into an OBS Browser Source.
5. Widgets update live from the local event bus — no page reloads, ever.

## Intent and why

Streamers want dynamic on-screen widgets (last follower, goal bars, alerts, chat, polls) sourced from their own platform data. Existing options (StreamElements, Streamlabs) own the data layer and impose their variable contracts; designs cannot be freely swapped and data cannot be exported or reused. This product inverts that: **the app is the data engine and exposes its own variable catalog "like an API"**; any HTML/CSS/JS design can be wired to it. Designs stay swappable without touching automation.

Owner's requirement, verbatim: *"el objetivo es que nuestro proyecto sea como una api, yo como usuario pueda importar o agregar un widget tipo de ultimo seguidor, que el proyecto me diga que variables debo agregar a mi html css o js, para que cuando la importe compile y sea dinamico, la fuente de variables sea propia de nuestra app para evitar colisiones o problemas de fundamentos con otros proyectos"*.

## Goals

| # | Goal |
|---|------|
| G1 | Connect Kick with zero end-user setup beyond granting permissions ("el cliente solo de permisos y acepte para usar el app, no haga cosas externas, que todo lo haga el app"). |
| G2 | Capture the complete Kick surface (all events + counters) into a local store from day one. |
| G3 | Own the variable catalog (`swc:` namespace), collision-free with StreamElements/Streamlabs/others. |
| G4 | Import any HTML/CSS/JS design → app tells the user which variables to insert → compiles → live widget. |
| G5 | Swap designs at any time without interfering with automation. |
| G6 | Ship the **full Kick widget pack** in MVP (see Widget Pack). |
| G7 | Low resource usage inside OBS (vanilla JS widgets, CSS animations, one push connection per widget). |
| G8 | Distributable product from day one: installers, auto-update, per-user local tokens. |

## Non-goals (MVP)

- No cloud dependency of any kind (relay/tunnel) — a cloud relay for official Kick webhooks is a future optional enhancement.
- No Twitch, YouTube or TikTok connections (next phases; architecture keeps transports pluggable).
- No StreamElements/Streamlabs compatibility — `fields.json`-style contracts are explicitly discarded as a base.
- No stream management actions (changing title/category, sending chat) — read/overlay only in MVP.
- No mobile/web-hosted variant.

## Anti-goals

- Never require the user to run a tunnel, expose a public URL, or configure external tools.
- Never encode design assumptions into the automation layer (a design change must never require code changes).
- Never expose OAuth tokens to widgets (widgets receive data only through the local bus).

## Constraints

| Constraint | Consequence |
|---|---|
| Kick's only official real-time channel is webhooks, which need a public URL | Primary transport is Kick's public realtime feed — **Centrifugo** since Oct 2026 (the Pusher socket it replaced is dead: both known app keys answer 4001; verified live 2026-11-26). Official REST polling backs counters. Unofficial endpoints are isolated in a fallback adapter. |
| The realtime socket is undocumented and may change | Transport abstraction per platform; raw-event fallback; official REST polling keeps counters alive if the socket breaks; official webhook relay remains an upgrade path. |
| Chatroom id (needed to subscribe to the socket) is not in the official API | Resolution: `kick.com/api/v2/channels/{slug}` is the **verified primary** (200 from Node with a plain UA; numeric `chatroom.id` + `followers_count`); `api.kick.com/private/v1/channels/:slug` is a degraded identity fallback (opaque string ids, no chatroom id). Feeds require the numeric ids. |
| Follower total is not in the official REST API | Take `FollowersUpdated` (socket) while live; cache last known; unofficial endpoints as backfill. |
| OBS Browser Sources are CEF instances (~50–100 MB each) | Widgets are framework-free: vanilla JS + CSS animations (GPU-composited), one shared-protocol push connection (SSE) per widget. |
| Distributable desktop app | Electron (see Approaches); OAuth 2.1 + PKCE with loopback redirect; tokens stored locally per user. |

## Approaches considered

| Approach | Trade-off | Verdict |
|---|---|---|
| **A. Cloud-first overlay platform** (StreamElements-style: data in our servers, widgets hosted) | Zero local setup for users, but: cloud dependency, our operating cost, data leaves the user's machine, variables not self-owned | **Rejected** — violates the owner's local-first and self-owned-variables requirements |
| **B. Local server + browser UI (no shell)** | Lightest and fastest to build, but: no installer/auto-update, no embedded Chromium for Cloudflare-protected lookups, weaker OAuth UX | Rejected for the product; kept as a dev-mode fallback |
| **C. Electron desktop app** with embedded local server | Installer + auto-update mature, entire JS/Node connector ecosystem inside (incl. `tiktok-live-connector` later), real Chromium solves Cloudflare TLS checks natively. RAM cost of Electron is real but acceptable for a desktop tool | **Picked** |
| **D. Tauri + Node sidecar** | Smaller footprint, but two-process complexity and Node connectors need a sidecar anyway | Rejected for now; revisit if footprint becomes a problem |
| **Kick transport: official webhooks via our cloud relay** | Reliable and official, but adds a server we must operate and a hard external dependency | Rejected as dependency; kept as optional future mode |
| **Kick transport: per-user tunnel** (Cloudflare Tunnel / ngrok) | Local, but the user must configure external tooling | Rejected — violates G1 |
| **Kick transport: public Pusher socket + official REST polling + local store** | 100% local and zero-config; unofficial surface that may change (mitigated, see Constraints) | **Picked** |

Owner decisions backing these picks: distributable from day one; Kick first; no external steps for the end user; full Kick widget pack in MVP; shell choice (Electron) is the architect's call and correctable.

## The design (decided)

### Architecture

```text
┌────────────────────────── Electron app (desktop shell + UI) ──────────────────────────┐
│                                                                                       │
│  Connectors ──► Normalizer ──► Event Store (SQLite) ──► State/Event Bus (local WS)     │
│   (Kick:          (common        (events, sessions,      (localhost:PORT/live)         │
│    Pusher WS +     schema)        derived counters)            │                       │
│    REST poll +                                  ┌──────────────┴──────────────┐        │
│    fallback adapter)                            ▼                             ▼        │
│                                        Widget Compiler                Widget Runtime   │
│                                        (import → bind vars            (bridge.js:      │
│                                         → build HTML)                 resolves swc:)   │
│                                                │                             │        │
│                                                └────────► /w/<id> ◄──────────┘        │
└───────────────────────────────────────────────────────────────────────────────────────┘
                                ▲
                    OBS Browser Source (http://localhost:PORT/w/<id>)
```

- **Connectors** own platform specifics and emit normalized events (`follow`, `sub`, `gift`, `donation`, `redeem`, `host`, `chat`, `poll`, `pin`, `moderation`, `stream_up/down`, `counter.*`). One connector per platform behind a shared interface so Twitch/YouTube/TikTok slot in later without touching widgets.
- **Event Store** (SQLite) records every normalized event plus stream sessions. This is what makes "last N", session counters, peaks and goals possible — the API alone cannot provide them.
- **State/Event Bus** is a local push channel — **Server-Sent Events** (amended 2026-11-26 from "local WebSocket": the channel is unidirectional server→widgets, so SSE is the zero-dependency, auto-reconnecting fit) that streams state updates and events to widgets. Widgets never talk to platform APIs.
- **Widget Compiler** ingests a design, resolves `swc:` bindings, injects the runtime bridge, and emits a self-contained widget served at `http://localhost:PORT/w/<id>`.
- **Widget Runtime** (`bridge.js`, tiny, no dependencies) connects to the bus, applies token bindings, and dispatches DOM events for animations.

### Variable system (the API)

Namespace: `swc:` — never bare names, never `{{data}}`-style shared tokens. Binding syntax (architect's call, correctable):

- `{{swc:var.name}}` tokens anywhere in HTML text and attribute values — resolved at compile time into live bindings.
- `data-swc-anim="follow|sub|donation|..."` marks elements the runtime animates when that event fires.
- `window.swc.on(event, fn)` JS hook for custom animation logic.

Catalog (v1, all Kick):

| Group | Variables |
|---|---|
| Last events | `swc:last_follow.{name,avatar,at}` · `swc:last_sub.{name,months,at,is_gift,gifter}` · `swc:last_gift.{gifter,count,giftees,at}` · `swc:last_donor.{name,amount,gift_name,tier,message,at}` · `swc:last_redeem.{user,reward,cost,user_input,status,at}` · `swc:last_host.{host,viewers,message,at}` · `swc:last_pin.{user,content,duration,at}` · `swc:last_chat.{user,content,color,badges,at}` · `swc:last_ban.{user,moderator,reason,expires_at,permanent,duration,at}` |
| Counters | `swc:count.{followers,subs_active,subs_gifted,subs_canceled,viewers,viewers_peak,kicks_stream,follows_stream,subs_stream,gifts_stream,redeems_stream,chat_messages_stream}` |
| Stream state | `swc:stream.{is_live,title,category,language,started_at,uptime}` |
| Goals | `swc:goal.{followers,kicks,subs}.{current,target,percent,remaining}` |
| Lists | `swc:list.{followers,subs,donors,redeems,bans}[0..N]` (each entry: `name`, `at`, plus `amount` for donors; ban entries: `user`, `reason`, `at`) · `swc:top.{donors_stream,donors_weekly,donors_monthly,gifters_weekly,gifters_monthly}[0..N]` — weekly/monthly use **Kick's own leaderboard boundaries** (server-side events); `*_stream` lists use our stream sessions; display in streamer-local time |
| Live overlays | `swc:poll.{title,options[{label,votes}],remaining}` |
| Event hooks | `swc:on.{follow,sub,gift,donation,redeem,host,pin,poll,chat,stream_live,stream_offline,milestone,keyword}` · `swc:on.milestone` fires on user-configured thresholds in `settings` (goal reached; every N followers/viewers/Kicks) · `swc:on.keyword` fires when chat matches a user-configured rule (`settings`: pattern → label/sound) and carries the matched `swc:last_chat.*` payload · `swc:on.chat` fires per chat message (added 2026-11-26 by amendment T11b — the chat wall needs per-message events) |

### Runtime conventions (frozen 2026-11-26 — T5/T6 seam)

- Counter names the bridge resolves: `swc:count.<x>` → `<x>` · `swc:stream.<x>` → `stream_<x>` · `swc:goal.<g>.<f>` → `goal_<g>_<f>` (`percent`/`remaining` derived) · `swc:poll.<f>` → `poll_<f>`.
- Lists/tops ride the bus as **JSON-array-string counters** (`list_<x>`, `top_<x>`) — the SSE envelope carries primitives only; the bridge also accumulates `swc:list.*` from live events (capped by the table's `[N]`). Widget-unit data feeds (T9/T10) must emit these counters accordingly.
- Animation: designs opt in with `.swc-anim { animation: ... }`; the bridge restarts it via class remove → forced reflow → add.
- Snapshots never fire hooks — no alert replay when OBS reloads a source.
- Bridge injection at serve time: `html.replace("<!--swc:bridge-->", "<script>\n" + BRIDGE_SOURCE + "\n</script>\n<script>window.swc.init(" + JSON.stringify({busUrl, channelId}) + ");</script>")`.
- Built-in widget packages embed images inline (SVG markup or data URI) — compiled widgets stay self-contained documents.

### Widget contract and import flow

A design is a folder: `widget.json` (our manifest: `type`, `size`, declared variables) + `index.html` + `style.css` + `widget.js` (all optional except HTML). Import flow:

1. User selects the widget **type** (e.g. `last-follower`) — this defines the required variable set.
2. The app shows the variable list with insertion guidance ("put `{{swc:last_follow.name}}` where the name should appear").
3. User places tokens in their own HTML/CSS/JS and imports the folder (or edits a built-in design).
4. Compile → preview → the widget appears at its local URL, live.

The manifest is **ours** (no external contract); the design remains fully swappable: re-import a different folder with the same type and nothing else changes.

**Variable governance**: the widget **type** is authoritative for the guided flow — it defines the required variable set the app presents ("el proyecto me diga que variables debo agregar"). A design may bind any catalog variable beyond the required set (supertypes allowed, e.g. an alert that also shows a goal bar). The compiler validates tokens against the **catalog**, not against the type. The MVP type list is the 14 pack types plus `custom` (free variable selection with the full catalog as guidance).

### Kick connector

- **Realtime socket** (primary): resolve the numeric `chatroom id`/`channel id` (cascade above; **v2 website API is the verified primary source** — numeric ids + `followers_count`) → connect Kick's **Centrifugo** realtime feed (the transport Kick moved to in Oct 2026; the old Pusher socket is dead — verified live 2026-11-26) → subscribe all four feeds `chatrooms.{chatroomId}.v2`, `chatroom_{chatroomId}`, `channel.{channelId}`, `channel_{channelId}` (event-name based, cross-feed dedupe) → consume all cataloged events (`FollowEvent`, `FollowersUpdated`, `SubscriptionEvent`, `GiftedSubscriptionsEvent`, `LuckyUsersWhoGotGiftSubscriptionsEvent`, `KicksGifted`, `KicksLeaderboardUpdated`, `GiftsLeaderboardUpdated`, `RewardRedeemedEvent`, `StreamerIsLive`, `StopStreamBroadcast`, `StreamHostEvent`, `PollUpdateEvent`, `ChatMessageEvent`, `PinnedMessageCreatedEvent`, `UserBannedEvent`, `UserUnbannedEvent`, `ChatroomUpdatedEvent`). Unknown event names are kept raw and logged, never dropped.
- **REST polling** (counters, official): `/public/v1/channels` (subscriber counts, title, category), `/public/v1/users/livestreams` (viewer count, ~60 s refresh), `/public/v1/kicks/leaderboard`, `/public/v1/channels/rewards` — every 60–120 s while relevant widgets are active.
- **Fallback adapter** (unofficial, isolated, optional): follower total + chatroom-id lookups. A failure here degrades to "gap", never to a wrong zero.
- **Sessions**: `stream_up`/`stream_down` open/close a session; session counters reset automatically.
- **Lifecycle**: the connector runs whenever the app runs and a channel is added — capture is independent of widgets (G2). While the *app* is closed, events are not captured (no cloud dependency); on startup the app resyncs totals (follower/subscriber counts) and serves the store's last-known events, so widgets render correct current state instantly and "last X" resumes from the next event. Honest guarantee: *never stale while the app runs; totals resync at startup.*

### Auth and channel model (hybrid)

- Any public Kick channel works with **no login** (app token for REST; public Pusher socket).
- Connecting the user's own account (OAuth 2.1 + PKCE, loopback redirect) unlocks extras: own Kicks leaderboard, channel rewards catalog, identity-based widgets, later chat/management actions. Tokens stay on the user's machine.
- **OAuth-dependency matrix** (verified against Kick docs): without login, *every widget in the pack works* — all socket events (follows, subs, gifts, Kicks, redeems, polls, chat, hosts, pins), subscriber/viewer counts and stream state (REST with app token), and top donors weekly/monthly (socket leaderboards). Connecting the account adds only: official KICKs leaderboard (`/public/v1/kicks/leaderboard`, authenticated broadcaster) and the rewards catalog (`/public/v1/channels/rewards`, scope `channel:rewards:read`). Full matrix in the [capture catalog](./kick-capture-catalog.md).

### Storage sketch

`events(id, platform, channel_id, type, actor_id, actor_name, payload_json, session_id, created_at)` · `sessions(id, platform, channel_id, started_at, ended_at)` · `settings(key, value)` (goals, keyword rules, widget configs) · derived counters computed on read or cached in memory.

**Channel model**: everything is keyed by `channel_id` from day one (zero-cost now, cheap later); the UI manages multiple channels; each widget binds to exactly one channel. Architect's call — vetoable while reading.

### OBS integration and resource budget

- One Browser Source per widget at `http://localhost:PORT/w/<id>`; transparent background; standard 1920×1080 scene.
- Budget per widget source: **< 50 MB RAM, ~0% idle CPU** (CSS animations on transform/opacity only; no polling inside widgets; WS push only).
- Widgets render instantly on OBS load from cached state; missed events while OBS is closed are filled from the store ("last follower" is never stale).

## Widget pack (MVP scope — owner chose full Kick pack)

| # | Widget | Key variables | Built-in design |
|---|--------|---------------|-----------------|
| 1 | Pill: last follower | `swc:last_follow.*`, `swc:count.followers` | yes (ported from `LastComponentStream`) |
| 2 | Pill: last subscriber | `swc:last_sub.*` | yes (ported) |
| 3 | Pill: last donor (Kicks) | `swc:last_donor.*` | yes (ported) |
| 4 | Goal bar: followers | `swc:goal.followers.*` | yes (ported) |
| 5 | Goal bar: stream Kicks | `swc:goal.kicks.*` | variant |
| 6 | Alert box (follow / sub / gift / donation / redeem / host) | `swc:on.*`, `swc:last_*` | yes |
| 7 | Last-N lists (followers / subs / donors / redeems) | `swc:list.*` | template |
| 8 | Top donors (stream / weekly / monthly) + top gifters | `swc:top.*` | template |
| 9 | Stream session counters (follows, subs, kicks, gifts) | `swc:count.*_stream` | template |
| 10 | Viewers live + peak + uptime | `swc:count.viewers`, `swc:stream.uptime` | template |
| 11 | Chat overlay (badges, colors, emotes) + keyword alerts | `swc:last_chat.*`, `swc:on.*` | template |
| 12 | Live poll overlay (results in real time) | `swc:poll.*` | template |
| 13 | Pinned-message banner | `swc:last_pin.*` | template |
| 14 | Reward redemption alerts + moderation log | `swc:last_redeem.*`, `swc:on.redeem`, `swc:list.bans`, `swc:last_ban.*` | template |

All data in the [Kick capture catalog](./kick-capture-catalog.md) is stored from day one; this table is only what gets a first-class widget + built-in design. Chat assets (widget 11) are in scope per this approved table: emote images from Kick's emote CDN with local cache and text fallback; badge images mapped from `identity.badges[].type` with text fallback.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Undocumented Pusher socket changes or is blocked | Transport abstraction; raw-event fallback keeps unknown events accessible; REST polling keeps counters alive; official webhook relay is the documented upgrade path |
| Cloudflare blocks unofficial lookups | Embedded Chromium performs them; multiple fallback sources; failures degrade gracefully |
| Electron RAM footprint | Widgets are separate lightweight CEF sources regardless; shell footprint measured and reported in beta |
| Kick terms around unofficial endpoints | Unofficial usage isolated to two read-only lookups (follower total, chatroom id); documented in release notes; both have official-API partial fallbacks |

## What's left to the builder

- Implementation plan and work-unit breakdown (after approval).
- Exact compile pipeline mechanics and binding runtime internals.
- UI/UX of the app (connection wizard, widget designer/preview, variable inserter) — design skills apply.
- Test strategy (connector contract tests with recorded fixtures, compiler golden tests, Playwright for widget runtime).
- Packaging: electron-builder, code signing, auto-update channel.
- Performance measurement against the resource budget.

## Owner's requirements (verbatim, for traceability)

- *"el proyecto me diga que variables debo agregar a mi html css o js, para que cuando la importe compile y sea dinamico"*
- *"la fuente de variables sea propia de nuestra app para evitar colisiones o problemas de fundamentos con otros proyectos"*
- *"el objetivo es que el cliente solo de permisos y acepte para usar el app, no haga cosas externas, que todo lo haga el app"*
- *"lo ideal es que el proyecto pueda abrirse compilarse generar los widgets en documentos html y poder importar estos en programas como obs para mostrarse. consumiendo pocos recursos de carga para el programa"*
- *"cambiar el diseño cada vez que nosotros querramos sin interferir en la programacion automatizada de nuestra aplicacion"*

## Builder-check resolution (2026-11-26)

The independent review raised 10 planning questions. Disposition:

| # | Question | Resolution |
|---|----------|------------|
| 1 | Single vs multi-channel | **My call**: keyed by `channel_id` from day one; multi-channel UI; one channel per widget (see Channel model) |
| 2 | Type vs manifest authority | **From owner requirement**: type is authoritative for guidance; extras allowed; validated against catalog (see Variable governance) |
| 3 | Missing capture catalog | **Resolved**: attached as [kick-capture-catalog.md](./kick-capture-catalog.md) |
| 4 | Which widgets need OAuth | **Resolved by research**: all pack widgets work without login; only official leaderboard + rewards catalog need OAuth (matrix in capture catalog) |
| 5 | `swc:on.milestone` | **My call**: settings-configured thresholds (goal reached; every N followers/viewers/Kicks) |
| 6 | Emote/badge assets scope | **Resolved by approved pack table**: in scope, CDN + cache + text fallback |
| 7 | Keyword alerts | **My call**: settings-level rules (pattern → label/sound), new hook `swc:on.keyword` |
| 8 | Capture lifecycle | **My call**: connector always on while app runs; startup resync; honest staleness guarantee (see Lifecycle) |
| 9 | Timezone of top lists | **Resolved**: weekly/monthly use Kick's own boundaries; `*_stream` uses stream sessions; display streamer-local |
| 10 | Kick app registration owner | **Decided (owner, 2026-11-26)**: product-owned app — the owner registers the Kick developer application (client ID/secret) under their own Kick account (2FA required) when OAuth work begins; end users only connect their accounts |

## Next step

Owner approval of this design → implementation plan (work units, tests first) → build. A pre-existing widget (`D:\projects\LastComponentStream`) supplies the first built-in designs. Owner action decided: register the Kick developer application (client ID/secret) under the owner's Kick account (2FA) when the OAuth work unit starts — the only external action in the whole project, and never one for end users.
