# Streamlet

Live OBS widgets for Kick, all local: connect your Kick account, pick a widget
and drop its URL into OBS. No code, no tunnel, no external service.

## Features

- **Connect your Kick account.** Linking the account over OAuth supplies your
  channel; the app shell stays behind a login gate until it is connected.
- **20 built-in widgets** — alerts (follower, subscriber, gifted sub, donation,
  reward redemption, host/raid), goals (followers, subscribers, stream Kicks),
  chat, poll, recent lists, top donors, session counters, viewers and uptime,
  pin banner and redeem moderation.
- **Visual designer.** Every widget has a fixed, app-owned OBS URL
  (`http://localhost:8710/w/<id>`); the Diseñador screen copies it, opens it in
  the browser and previews the compiled widget live at its native size with
  **Ejemplo** / **Real** data.
- **Personalizado (`custom`).** The 21st Designer entry is for a fully custom
  design at `/w/custom` (under its own **Personalizado** group). It has no
  built-in template: its detail shows a Spanish empty state with the upload
  action and docs until you upload a folder, then the same preview, settings,
  Save and reset flow as the built-ins.
- **Demo data.** Add `?demo=1` to any widget URL (or `/alerts?demo=1`) to bind
  the widget to a reserved demo channel and preview it with sample events.
- **Bring your own design.** Replace a built-in widget's template — or start
  from **Personalizado** — with a folder of plain HTML/CSS/JS: the app
  validates the upload, measures the design, derives the editable text slots
  and recompiles it live at the same URL. See
  [`docs/import-guide.md`](docs/import-guide.md).
- **Local-first.** Everything runs on your machine: the app serves the widgets
  from a local HTTP server and OBS loads `http://localhost:8710/...`. There is
  no public URL, no tunnel and no account on our side.

## Install

Prebuilt installers for Windows, macOS and Linux are attached to
[GitHub Releases](https://github.com/makrozai/streamlet/releases). Download the
file for your platform from the latest release:

- **Windows 10/11:** `Streamlet-<version>-setup.exe` (NSIS installer).
- **macOS (arm64 or x64):** the `.dmg` disk image or `.zip` archive.
- **Linux (x64):** the `.AppImage` (mark it executable and run it) or the
  `.deb` package.

All three are built by the GitHub Actions `build` workflow
([`.github/workflows/build.yml`](.github/workflows/build.yml)) — start it
manually (`workflow_dispatch`) or push a `v*` tag. The builds are **unsigned**
for now, with these platform caveats:

- **Windows:** code signing through the
  [SignPath Foundation](https://signpath.org/) free OSS program is applied for
  and pending approval, so Windows shows a SmartScreen warning on first run.
- **macOS:** there is no Apple Developer ID yet, so Gatekeeper blocks the
  downloaded app; right-click the app → **Open** the first time.
- **Linux:** packages need no signing.

From source (requires **Node.js 24+**, since the app uses the built-in
`node:sqlite` and has no native build step):

```bash
npm ci
npm start        # builds to dist/ and launches the Electron app
```

### Account credentials

Linking a Kick account needs your own Kick app credentials: `clientId` and
`clientSecret` in `config/kick-app.local.json` at the repo root (gitignored), or
in `kick-app.local.json` in the per-user data folder when packaged, or as
`KICK_CLIENT_ID` / `KICK_CLIENT_SECRET` in the environment. Without them the
rest of the app still runs and the Connect button shows the reason.

### Local data

Every launch mode uses the same data folder, so settings and designs survive
reinstalls:

```
%APPDATA%\stream-widgets-connector
```

It holds `swc.db` (SQLite: settings, events, counters), `tokens.json` (linked
account tokens) and `designs/<id>/` (uploaded template overrides). The folder
name is historical (the app used to be called *Stream Widgets Connector*) and is
kept so existing data is not lost.

## Using it with OBS

1. In OBS, add a source: **Browser** (Browser Source).
2. In the app's **Diseñador** screen select the widget, copy its URL and paste
   it into the source. Individual widgets live at
   `http://localhost:8710/w/<id>` (the ids are listed in [Widgets](#widgets)
   below); `/alerts` is one source that plays the six alerts one at a time in a
   queue, so simultaneous events never overlap.
3. Set **Ancho**/**Alto** to the widget's size (shown in the Designer), tick
   *Desactivar cuando no esté visible* and confirm.
4. To try a widget without live events, add `?demo=1` to its URL — the Designer's
   **Abrir con datos de ejemplo** does that for you, and **Probar** (event
   widgets only) publishes a sample event so the preview plays the real
   animation.

The app has to be running for the URLs to answer. Widget documents are served
with `Cache-Control: no-store` because they embed the channel binding, so a
restart or channel change is picked up without clearing OBS's cache.

Building your own design, placing variables/tokens and the full designer walk
through: [`docs/import-guide.md`](docs/import-guide.md).

## Widgets

One widget instance per type, with an app-owned stable id used in the OBS URL.
The id comes from a fixed map (`widgetIdForType`) and is never user-editable, so
replacing a template or saving a config keeps the same URL.

A template is a folder:

```
index.html          required
style.css           optional
widget.js           optional
widget.json         optional (advanced overrides: type, size, variables, texts, designSystem)
```

- **No `widget.json` is required.** The type comes from the widget you selected,
  the design's natural size is measured, and the editable text slots come from
  its `data-mk-text` marks.
- **Size is measured, not typed.** On upload the design is rendered in a
  sandboxed same-origin iframe and the union of the body's top-level boxes is
  read; set the CSS custom properties `--widget-width` / `--widget-height` on
  `:root` to override the measurement for tricky designs.
- Widgets must never render raw `{{swc:...}}` tokens — the runtime bridge
  resolves them from live data.

**Built-in pack (20):** three pills, three goals, six per-event alerts, recent
lists, top donors, session counters, viewers + uptime, chat, poll, pin and
redeem moderation. The app lists them in Spanish, grouped and collapsed by
default (plus the **Personalizado** group for `custom`):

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

**Personalizado (`custom`)** is the 21st Designer entry and the only type
without a built-in package. Its fixed id is `custom` and its OBS path is
`/w/custom`. Selecting it shows its fixed URL, Copiar/Abrir actions and a
Spanish empty state explaining that it needs an uploaded template, with the
template upload and docs available right there. Once a folder is uploaded it
shows its preview, the text/goal settings declared by that design, Save when
dirty and reset (which removes the uploaded template and returns to the empty
state); the uploaded folder persists under `designs/custom/` and is compiled at
startup like the built-ins.

Every built-in is precompiled at startup under its fixed id with the saved
instance config and recompiled when a channel attaches, so the URL and the live
preview exist immediately — there is no manual Compile step.

### Widget settings

- **Goals are per widget.** Each goal widget owns its target and counting mode
  (total or this stream) in the Designer.
- **Display options** are validated and clamped per type: chat (`excludedUsers`,
  `maxMessages` 1–100, `hideCommands`, `showBadges`, `showColors`), the six
  alerts (`durationSeconds` 1–30) and the three pills (`emptyText`, shown while
  no event was captured).
- **Chat keyword rules** live in the app's Ajustes screen: they highlight chat
  messages and fire `swc:on.keyword`.
- **Alerts** (480×160) play a short embedded ding, run their entrance animation
  and fade out after `durationSeconds` (default 5s).

## Development

```bash
npm ci
npm test            # 1159 tests across 77 files (vitest)
npm run typecheck
npm run build       # tsc + copies the shell assets into dist/
npm run check:entry # loads the emitted dist/ entry graph and boots a real database
npm run dist        # installers -> release/ (Windows setup.exe, macOS .dmg/.zip, Linux AppImage/deb)
```

Environment / CLI switches:

- `SWC_PORT=<port>` binds the widget server on another port (default `8710`).
- `--smoke` (or `SWC_SMOKE=1`) boots the app, prints `SMOKE_OK` and quits after
  ~2 s — the display-attached packaging check.
- `npm run build:design-system` regenerates
  `src/compiler/design-system-assets.ts` from `design/` (a drift test pins them).

`npm test` covers the compiler and token catalog, runtime bridge, widget server
routes (`/w/<id>`, `/live`, `/alerts`, cache headers), widget catalog and fixed
ids, widget packages and design-system conformance, per-widget options schema
and injection, template source store, precompile/demo seeding, the app shell
IPC/guardrails, and the CI workflow's structure.

### Project layout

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
docs/              import guide and design-system manuals
tests/             vitest suites
```

The MakroZai design system used by the built-in widgets (`design/` tokens,
primitives, motion and the vendored Phosphor Fill icon registry) is documented
in [`docs/design-system.md`](docs/design-system.md) and
[`docs/widget-design-system.md`](docs/widget-design-system.md).

## License

GPL-3.0 — see [LICENSE](LICENSE).
