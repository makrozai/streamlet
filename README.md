# Stream Widgets Connector

A local-first desktop app that connects a streaming channel, captures every
event and counter in real time, and turns HTML/CSS/JS designs into live
[OBS](https://obsproject.com/) Browser Sources through an app-owned variable
system.

Kick is the first platform; Twitch, YouTube and TikTok follow later behind
pluggable transports.

- **No tunnel, no public URL, no external service.** The app runs a tiny local
  server and OBS loads `http://localhost:8710/w/<id>`.
- **Zero-config for the viewer-facing side.** Any public Kick channel works
  with no login; connecting your own account only unlocks account-only extras.
- **Bring your own design.** Import a folder of plain HTML/CSS/JS, point the
  app at the variables you want, compile, and paste one URL into OBS.
- **Lightweight in OBS.** Vanilla JS widgets, transform/opacity animations,
  and one Server-Sent-Events push connection per widget.

## Requirements

- **Node.js 24+** for development and tests (the app uses the built-in
  `node:sqlite`, so there is no native build step).
- **Windows 10/11** (the shell and packaging target Windows first).

## Quick start

```bash
npm install
npm start          # builds to dist/ (prestart) and launches the Electron app
```

The app boots from the emitted graph in `dist/` and opens the desktop shell.
It is **account-first**: the login gate asks you to link your Kick account and
reads your channel from it (no manual slug, no duplicated channel entry). The
shell stays behind the gate until the account is connected; disconnecting
returns to it. A first-run checklist then walks through the channel, capture and
OBS steps.

Every launch mode (development and the packaged app) uses one data folder:
`%APPDATA%\stream-widgets-connector`. A one-time migration moves an older
development folder (`%APPDATA%\Electron`) into it, keeping a `.bak` copy of any
database it replaces; a fresh install has nothing to migrate.

## Connect your Kick account (required)

Connecting the account is **required**: the app reads your Kick channel
(`GET /public/v1/channels`) and captures live events. The login gate covers the
shell until the account is linked; the channel, widgets and OBS URLs are then
derived from it (there is no manual channel form). The account also enables the
official Kicks leaderboard and the rewards catalog.

1. Create a Kick developer app (owner/product registration) with:
   - **Redirect URI:** `http://localhost:8710/oauth/callback` (exact match)
   - **Scopes:** `user:read channel:read events:subscribe kicks:read channel:rewards:read`
2. Put the credentials in `config/kick-app.local.json` (gitignored, never
   commit it):

   ```json
   {
     "clientId": "…",
     "clientSecret": "…",
     "redirectUri": "http://localhost:8710/oauth/callback"
   }
   ```

   `redirectUri` is optional and defaults to the registered URI. You can
   override any field with `KICK_CLIENT_ID`, `KICK_CLIENT_SECRET`,
   `KICK_REDIRECT_URI`.
3. In the app, click **Connect account** and finish the browser sign-in.

Tokens are stored locally in the app's per-user data directory and never leave
your machine. The local server binds to `127.0.0.1` only.

## Use a widget in OBS

1. In the app, import a design (or pick a built-in), choose its widget type,
   compile, and copy the OBS URL.
2. In OBS: **Sources → + → Browser**, paste the URL, set the width/height to
   the design's size (shown in the app), and enable **Shutdown source when not
   visible** / **Refresh browser when scene becomes active** as you prefer.
3. The widget updates live - no page reloads - and renders the last-known
   state instantly whenever OBS reloads the source.

The "last follower / subscriber / donor" pills show the **newest captured
event of that type across the whole local history** (not just the current
session). Kick's public API does not expose a follower list, so events from
before the app first ran cannot be backfilled; the pill says "Sin datos" until
the first captured event. OBS sources never keep a stale document: widget
responses are served with `Cache-Control: no-store`.

See [`docs/import-guide.md`](docs/import-guide.md) for building your own
design, the `swc:` tokens, text slots and goal configuration.

## Built-in widget pack

20 ready-to-use packages live in `widgets/`:

| Package | Type | Size |
|---------|------|------|
| `stream-pill-follower` | Pill: last follower | 189×50 |
| `stream-pill-subscriber` | Pill: last subscriber | 189×50 |
| `stream-pill-donor` | Pill: last donor (Kicks) | 189×50 |
| `goal-followers` | Goal bar: followers | 208×50 |
| `goal-subs` | Goal bar: subscribers | 208×50 |
| `goal-stream-kicks` | Goal bar: stream Kicks | 208×64 |
| `alert-follow` | Alert: new follower | 480×160 |
| `alert-sub` | Alert: new subscriber | 480×160 |
| `alert-gift` | Alert: gifted subs | 480×160 |
| `alert-donation` | Alert: donation (Kicks) | 480×160 |
| `alert-redeem` | Alert: reward redeemed | 480×160 |
| `alert-host` | Alert: host / raid | 480×160 |
| `last-n-lists` | Recent followers / subs / donors / redeems / bans | 1320×320 |
| `top-donors` | Top donors (stream / weekly / monthly) + top gifters | 1080×560 |
| `session-counters` | Follows, subs, kicks, gifts, redeems, chat this stream | 1280×210 |
| `viewers-uptime` | Viewers live + peak + uptime | 230×150 |
| `chat-overlay` | Chat with badges, colors and keyword alerts | 420×720 |
| `poll-overlay` | Live poll results | 360×280 |
| `pin-banner` | Most recent pinned message | 480×112 |
| `redeem-moderation` | Redemption alerts + moderation log | 420×376 |

## The `swc:` variable system

Widgets bind data through an app-owned catalog of `swc:` tokens (for example
`{{swc:last_follow.name}}`). The catalog is a frozen contract defined in
[`src/catalog/variables.ts`](src/catalog/variables.ts); the app lists the
required tokens and insertion guidance for the chosen widget type. Raw tokens
never render as visible text — the runtime bridge resolves them.

## The MakroZai design system

A professional, offline design system (tokens, glass primitives, motion, a
vendored icon sprite) is applied by default to imported designs. The manual is
[`docs/design-system.md`](docs/design-system.md); the sources live in
`design/`.

## Architecture map

```
electron/        Electron main, preload bridge, startup/smoke, IPC wiring
src/app/         Composition root (createApp): store + connectors + server
src/auth/        Kick OAuth (PKCE + loopback redirect) and token store
src/catalog/     The frozen swc: variable catalog and widget-type registry
src/compiler/    Import/compile pipeline: manifest, token binding, injection
src/kick/        Kick Centrifugo transport, REST polling, sessions, ids
src/projection/  Projectors: goals, lists/tops, keyword matcher
src/bus/         SSE bus (one push connection per widget)
src/server/      Widget server (`/w/<id>`, `/events`, `/oauth/callback`)
src/store/       SQLite event/session/settings store (node:sqlite)
src/runtime/     Widget runtime bridge (token bindings, hooks, animation)
src/ui/          Desktop shell UI + pure designer/wizard/settings logic
design/          Design-system sources: tokens, primitives, motion, icons
widgets/         The 14 built-in widget packages
docs/            Design system manual, import guide, specs
tests/           Vitest suites (compiler, app, widgets, design, auth, …)
```

## Development

```bash
npm run build              # emit dist/ (tsc + copy shell assets)
npm start                  # build + launch Electron
npm test                   # vitest run (full suite)
npm run typecheck          # tsc --noEmit
npm run check:entry        # probe the emitted entry graph (Electron load path)
npm run build:design-system  # regenerate the embedded design-system assets
npm run pack               # package an unpacked Windows app (release/win-unpacked)
npm run dist               # build the Windows NSIS installer (release/)
```

Packaging uses `electron-builder.yml` (Windows x64 NSIS). A packaged install
reads `kick-app.local.json` from the per-user data directory; a local build
never auto-updates (the `publish` provider is opt-in).

**Smoke test:** `npm start -- --smoke` (or `SWC_SMOKE=1 npm start`) boots the
window, prints `SMOKE_OK`, and exits 0 after ~2 s — a fast "does it boot"
check.

## Privacy and security

- The widget/event server binds to `127.0.0.1` only; nothing is exposed to the
  network.
- OAuth tokens are stored per user locally and never logged or committed.
  `config/kick-app.local.json` is gitignored.
- Elevated actions (publishing, destructive changes) are your decision; the app
  is local-first by design.

## Troubleshooting

- **"Failed to load credentials"** — `config/kick-app.local.json` is missing or
  malformed. Public widgets still work; only account-only extras need it.
- **OBS shows a blank source** — confirm the widget is compiled and its URL
  ends in `/w/<id>`; check the app's **Compile** result for token errors.
- **Port 8710 in use** — the widget server and the OAuth redirect share it;
  stop the other process or change the port and the registered redirect URI
  together.

## Status

MVP, Kick-first. See [`docs/superpowers/specs/`](docs/superpowers/specs/) for
the design and the capture catalog, and
[`odd/tasks/kick-widget-engine.md`](odd/tasks/kick-widget-engine.md) for the
build log.
