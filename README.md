# Streamlet

A local-first desktop app for stream overlays. It connects a streaming channel,
captures events and counters in real time, and turns plain HTML/CSS/JS designs
into live [OBS](https://obsproject.com/) Browser Sources.

Kick is the first platform. Twitch, YouTube and TikTok are planned behind
pluggable transports.

- **No tunnel, no public URL, no external service.** The app runs a local server
  and OBS loads `http://localhost:8710/w/<id>` (plus `/alerts` for the queued
  alert group).
- **Zero-config on the viewer side.** Widget URLs are served locally and Kick's
  public channel API needs no login; the app shell itself is account-first, and
  the linked Kick account supplies your channel.
- **Bring your own design.** Pick a widget, upload a folder of HTML/CSS/JS to
  replace its template, edit its text/goal/options and **Guardar**; the app
  validates the upload, measures the design and recompiles it live at the same
  URL.
- **Lightweight in OBS.** Vanilla JS widgets, transform/opacity animations, one
  Server-Sent-Events connection per widget.

## Requirements

- **Node.js 24+** (the app uses the built-in `node:sqlite`, so there is no
  native build step).
- **Windows 10/11** for the shell and the installer.

## Quick start

```bash
npm install
npm start        # builds to dist/ and launches the Electron app
```

The app is **account-first**: a login gate asks you to link your Kick account
and reads the channel from it. The shell stays behind the gate until the account
is connected; disconnecting returns to it. A first-run checklist then walks
through channel, capture and OBS.

Linking the account needs Kick app credentials (`clientId` + `clientSecret`) in
`config/kick-app.local.json` at the repo root (or `kick-app.local.json` in the
per-user data folder when packaged), or `KICK_CLIENT_ID` / `KICK_CLIENT_SECRET`
in the environment. Missing credentials keep the rest of the app working and
show the reason on the Connect button.

Environment / CLI switches:

- `SWC_PORT=<port>` binds the widget server on another port (default `8710`).
- `--smoke` (or `SWC_SMOKE=1`) boots the app, prints `SMOKE_OK` and quits after
  ~2 s — the display-attached packaging check.

Every launch mode (`npm start` and the packaged app) uses the same data folder,
so your settings and designs survive reinstalls:

```
%APPDATA%\stream-widgets-connector
```

It holds `swc.db` (SQLite: settings, events, counters), `tokens.json` (linked
account tokens) and `designs/<id>/` (uploaded template overrides).

`electron/user-data.ts` points the shell at that folder before the window is
created (Electron's dev default is `%APPDATA%\Electron`) and migrates the legacy
dev folder once at startup:

- **Fresh machine** (no legacy database): nothing is migrated.
- **Legacy dev data, no target database yet:** `swc.db` is copied together with
  its SQLite WAL sidecars (`-wal`, `-shm`); `tokens.json` and `designs/` are
  copied when the target does not already have them.
- **Target already has a database:** it is left untouched, unless it stores no
  channel while the legacy one does — then the target database and its sidecars
  are renamed to `swc.db.bak-<timestamp>` first and the legacy data is copied
  over.

A single-instance lock (`app.requestSingleInstanceLock`) keeps one writer on
the database: launching the app again shows and focuses the running window
instead of starting a second instance. `--smoke` runs skip the lock so the
packaging check can boot beside a dev instance.

The folder name is historical (the app used to be called *Stream Widgets
Connector*) and is intentionally kept so existing data is not lost.

## Account and identity

The shell is account-first and the channel comes from the linked account:

- **Login gate.** A full-window gate covers the shell until a Kick account is
  linked; the topbar identity stays hidden while logged out. **Conectar mi
  cuenta** (gate), **Conectar cuenta** / **Reconectar** (account card) and the
  onboarding step all start the same OAuth (PKCE) flow in the default browser,
  and the app polls until the tokens land.
- **Channel from the account.** Once the account is linked, the app reads its
  channel (`GET /public/v1/channels` with the `channel:read` user token) and
  attaches it automatically; the manual channel form is gone. At startup the
  account channel is attached only when no channel is stored, so a linked
  channel boots immediately while the identity refreshes in the background.
- **Disconnect.** **Desconectar** asks for confirmation in the app's own modal,
  clears the stored tokens and returns to the login gate. The channel and the
  widget configs stay saved.
- **Topbar.** Avatar image (initials only as a fallback), the account/channel
  name, an icon-only platform badge (Kick today; `title`/`aria-label` carry the
  platform name, and Twitch/YouTube glyphs already exist for future
  connectors) and the live state (`en vivo · <viewers>` when the poller reports
  a live stream, `offline` otherwise). The pill beside the lamp only reports the
  local server: `sirviendo :<port>` (`sin canal · sirviendo :<port>` without a
  channel, and the lamp marks the server as up).
- **Window controls.** The window is frameless (`frame: false`) and the
  minimize / maximize / close buttons are drawn in the topbar over the same
  gradient, so no native block cuts the gradient. They go through
  `swc:windowMinimize` / `swc:windowToggleMaximize` / `swc:windowClose`; the
  maximize glyph swaps to "restore" and its label follows the state pushed by
  `swc:window-state`. Native resize and snap still work on Windows.

### Canales

- **First-run checklist.** A dismissible card derives three steps from live
  state — account/channel connected, capture socket connected and an OBS URL
  copied — with a progress bar (`n/3`) and a button per step (connect, see the
  capture panel, go to the Designer). Dismiss and reopen persist in settings
  (`onboarding.dismissed`, `onboarding.copied`); **Mostrar guía de inicio**
  brings the card back.
- **Account card.** Avatar, name, platform badge, connected state and live
  state for the linked account, with **Reconectar** / **Desconectar**, the
  token's expiry date and a warning when the token expired. If the account
  exposes no channel it says so instead of showing one.
- **Capture panel.** Socket state, poller heartbeat, the nine event groups and
  the newest captured events, refreshed every 5 seconds, plus the newest
  capture error when there is one.

## Widgets

One widget instance per type, with an app-owned, stable id used in the OBS URL
(`/w/<id>`). The id comes from a fixed map (`widgetIdForType`) and is never
user-editable, so replacing a template or saving a config keeps the same URL.

A template is a folder with:

```
index.html          required
style.css           optional
widget.js           optional
widget.json         optional (advanced overrides: type, size, variables, texts, designSystem)
```

- **No `widget.json` is required.** The app takes the type from the selected
  widget, measures the design's natural size and derives the text slots.
- **Size is measured, not typed.** On upload the design is rendered in a
  sandboxed same-origin iframe (no scripts) and the union of the body's
  top-level boxes is read; set the CSS custom properties `--widget-width` /
  `--widget-height` on `:root` to override the measurement for tricky designs.
  A failed measurement falls back to the built-in size. Built-in packages
  declare their size in their own `widget.json`.
- Widgets must never render raw `{{swc:...}}` tokens — the runtime bridge
  resolves them from live data.

**Built-in pack (20):** three pills, three goals, six per-event alerts, recent
lists, top donors, session counters, viewers + uptime, chat, poll, pin and
redeem moderation. The app lists them in Spanish, grouped and collapsed by
default:

| Widget (app name) | Type id | Fixed id | OBS path |
|---|---|---|---|
| Último seguidor | `pill-last-follower` | `last-follower` | `/w/last-follower` |
| Último suscriptor | `pill-last-subscriber` | `last-subscriber` | `/w/last-subscriber` |
| Último donador (Kicks) | `pill-last-donor` | `last-donor` | `/w/last-donor` |
| Meta de seguidores | `goal-followers` | `goal-followers` | `/w/goal-followers` |
| Meta de suscriptores | `goal-subs` | `goal-subs` | `/w/goal-subs` |
| Meta de Kicks del stream | `goal-stream-kicks` | `goal-kicks` | `/w/goal-kicks` |
| Alerta: nuevo seguidor | `alert-follow` | `alert-follow` | `/w/alert-follow` |
| Alerta: nuevo suscriptor | `alert-sub` | `alert-sub` | `/w/alert-sub` |
| Alerta: subs regalados | `alert-gift` | `alert-gift` | `/w/alert-gift` |
| Alerta: donación (Kicks) | `alert-donation` | `alert-donation` | `/w/alert-donation` |
| Alerta: canje de recompensa | `alert-redeem` | `alert-redeem` | `/w/alert-redeem` |
| Alerta: host / raid | `alert-host` | `alert-host` | `/w/alert-host` |
| Listas recientes | `last-n-lists` | `last-lists` | `/w/last-lists` |
| Top donadores y gifters | `top-donors` | `top-donors` | `/w/top-donors` |
| Contadores de sesión | `session-counters` | `session-counters` | `/w/session-counters` |
| Viewers y uptime | `viewers-uptime` | `viewers` | `/w/viewers` |
| Chat en vivo | `chat-overlay` | `chat` | `/w/chat` |
| Encuesta en vivo | `poll-overlay` | `poll` | `/w/poll` |
| Canjes y moderación | `redeem-moderation` | `redeem-moderation` | `/w/redeem-moderation` |
| Mensaje fijado | `pin-banner` | `pin-banner` | `/w/pin-banner` |

A `custom` type exists in the registry (id `custom`) with no built-in package
and no Designer entry: it needs an uploaded template.

Every built-in is **precompiled at startup** under its fixed id with the saved
instance config, and recompiled when a channel attaches, so the URL and the live
preview exist immediately — there is no manual Compile step.

### Designer

The Diseñador screen is widget-first:

1. **Pick a widget** from the grouped, searchable list (groups remember their
   expanded state; a tile shows the name, size and a `propio` chip when a
   template override exists).
2. **OBS URL** first, with **Copiar** plus **Abrir**, **Abrir en prueba**
   (`?demo=1`) and **Probar widget** (event widgets only: alerts, chat, poll,
   pin, redeem moderation). **Probar** publishes a sample event so the preview
   shows the real animation.
3. **Vista previa** side by side with the settings: the compiled `/w/<id>` in
   an iframe at its native size, scaled to fit (`Ajustar` / `100%`), with
   `Ejemplo` / `Real` data and a `Fondo` toggle. The preview is auto-seeded with
   the demo data so it shows content immediately.
4. **Ajustes del widget**: the design's `data-mk-text` text slots, the goal
   (`Objetivo` + `Modo de conteo`: total or this stream) when the design binds
   `swc:goal.*`, and the per-type display options. **Guardar y recompilar**
   appears only when something changed (Ctrl+S); saving writes
   `widget.<id>.config` and recompiles live at the same URL.
5. **Template**: shows whether the source is the built-in package or an
   override, with **Reemplazar template (carpeta)…**, **Volver al incluido** and
   **Documentación**.
   - Uploading validates the folder and only then persists it to
     `%APPDATA%\stream-widgets-connector\designs\<id>\`; a broken template is
     rejected with the reported issues inline and nothing is persisted.
     Overrides survive config saves and restarts.
   - **Volver al incluido** deletes the override and recompiles the built-in.
   - **Documentación** opens the in-app docs for the selected widget: the files
     to upload, its required tokens, an example `index.html` and how binding
     works.

The left column also shows the grouped alert link (`/alerts`) with **Copiar**
and one **Probar** button per alert.

### Goals and per-widget options

Goals are **per widget**: each goal widget owns its target and counting mode in
the Designer. The global goal inputs were removed from Ajustes; Settings holds
the chat keyword rules (which highlight chat messages and fire
`swc:on.keyword`).

`widget.<id>.config` stores `{ goal?, texts?, options? }`. Display options are
validated/clamped against a per-type schema, injected into the compiled document
as `<script type="application/json" id="swc-config">` (only when non-empty) and
read by the widget's `widget.js`:

| Widget | Option | Default | Notes |
|---|---|---|---|
| Chat (`chat`) | `excludedUsers` | `streamelements, botrix, nightbot, streamlabs` | comma-separated, case-insensitive |
| Chat (`chat`) | `maxMessages` | `30` | clamped 1–100 |
| Chat (`chat`) | `hideCommands` | `true` | hides messages starting with `!` |
| Chat (`chat`) | `showBadges` | `true` | |
| Chat (`chat`) | `showColors` | `true` | user colors |
| Alerts (six `alert-*`) | `durationSeconds` | `5` | clamped 1–30 |
| Pills (three `pill-*`) | `emptyText` | `Sin datos` | shown while no event was captured |

### Alerts

Alerts are per-event widgets (480×160). Each plays a short embedded ding, runs
its entrance animation and leaves with a fade after `durationSeconds`
(default 5s).

Every alert exposes two URLs:

- **Individual:** `http://localhost:8710/w/alert-follow` (and `alert-sub`,
  `alert-gift`, `alert-donation`, `alert-redeem`, `alert-host`).
- **Grouped:** `http://localhost:8710/alerts` — one OBS source that embeds the
  six and plays them **one at a time in a queue**, so simultaneous events never
  overlap.

Add `?demo=1` to any widget URL (or `/alerts?demo=1`) to bind it to the reserved
demo channel and preview with sample data. The Designer preview uses it; the
OBS URL itself stays on the real channel. `/alerts?channel=<id>` binds the group
to a specific channel id.

### Caching

Widget documents and `/bridge.js` are served with
`Cache-Control: no-store, no-cache, must-revalidate` + `Pragma: no-cache`,
because the document embeds the channel binding: a cached copy would pin a stale
(or empty) binding in a browser tab or OBS source. `/fonts/*` is immutable;
`/alerts` is `no-store`.

## Design system

`design/` holds the MakroZai widget system: tokens, glass primitives, motion and
a vendored icon registry. The compiler injects the token layer, primitives,
motion and icon sprite into every design by default; `"designSystem": false` in
`widget.json` opts out (the built-in packages opt out because they inline it).

- Palette: `#fffaca` cream, `#eb99ff` orchid, `#b342e8` purple, `#5e1d89` deep,
  `#250d3a` abyss.
- Surface: light glass — small top sheen over a translucent abyss fill, 1px
  palette-purple border, no outer glow.
- Icons: **Phosphor Fill**, vendored offline and normalized to the 24px grid.
- Font: Poppins, served locally per widget as *Makro Widget* from `/fonts/*` —
  widgets never use the app shell font.
- `design/preview.html` and `design/preview-alerts*.html` are visual references.

The app shell uses a solid dark background (`#0c0416`), darker inputs
(`#06010c`) with visible borders, and Motion for the entrance/detail/modal
animations (skipped when the OS asks for reduced motion).

## Tests and checks

```bash
npm test           # 866 tests (vitest)
npm run typecheck
npm run build
npm run check:entry
```

`npm test` covers the compiler and token catalog, runtime bridge, widget server
routes (`/w/<id>`, `/live`, `/alerts`, cache headers), widget catalog and fixed
ids, widget packages and design-system conformance, per-widget options schema
and injection, template source store, precompile/demo seeding, and the app shell
IPC/guardrails.

`npm run build:design-system` regenerates
`src/compiler/design-system-assets.ts` from `design/` (a drift test pins them).
`npm run check:entry` loads the emitted `dist/` entry graph and constructs a
real database, matching how the app boots.

## Packaging

```bash
npm run dist       # NSIS installer -> release/Streamlet-<version>-setup.exe
```

The installer is unsigned. `build/icon.ico` (16–256 px) is used for the window,
the taskbar, the shortcut and the installer.

## Project layout

```
electron/          main process, preload, IPC, user-data migration, packaging
src/app/           application core (compose, precompile, simulate, demo seed, options)
src/catalog/       widget types, fixed ids, variables
src/compiler/      template compiler, manifest, embedded design system
src/runtime/       SSE bridge and binding resolution
src/server/        widget server (/w/<id>, /live, /alerts, /fonts, /bridge.js)
src/store/         SQLite event store and design-source overrides
src/ui/            app shell (HTML/CSS/JS), widget model and fonts
widgets/           the 20 built-in packages
design/            design system, icons and visual previews
docs/              import guide and design-system manual
tests/             vitest suites
```

## License

Not set yet. Add one before publishing a public release.
