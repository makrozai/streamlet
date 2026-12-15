# Account, identity and data root

Objective: one data root for dev + installed app, a seamless topbar with real
identity (avatar, channel, platform, live state), and the channel derived from
the linked Kick account instead of being typed twice.

Branch: `feat/kick-widget-engine`. Test runner: `npm test` (vitest). Delivery:
local `npm start` for the owner; installer rebuilt after the change.

## Specs

- **S1 — One data root.** `npm start` and the packaged app must use
  `%APPDATA%\stream-widgets-connector` (Electron's dev default is
  `%APPDATA%\Electron`). A one-time migration moves the dev database/designs
  into the target when the target has no channel yet and the legacy folder
  does. A fresh install (no legacy folder) is unaffected. Single-instance lock
  prevents two writers.
- **S2 — Seamless topbar.** The native window controls must not paint a solid
  block over the topbar. Draw minimize/maximize/close ourselves over the same
  gradient, with working hover states and maximize toggle.
- **S3 — Real identity.** The topbar shows the channel/account avatar (image,
  initials only as fallback), the name, a platform badge (Kick), and the live
  state (`EN VIVO` / `offline`) with viewer count when live. No hardcoded
  `MZ`.
- **S4 — Channel from the account.** When a Kick account is linked, the app
  reads its channel (`GET /public/v1/channels` with the user token,
  `channel:read`) and attaches it automatically; the manual channel field is
  hidden/disabled. Without a linked account the manual slug field stays.
- **S5 — Account card.** The Canales screen shows the linked account: avatar,
  name, platform, connected state and live state; if the account exposes no
  channel, it says so.
- **S6 — Real channel data.** The channel avatar/live status comes from the
  verified public channel payload at attach time and from the poller counters
  (`stream_is_live`, `viewers`) at runtime; no fabricated data.

Non-goals: Twitch/YouTube connectors (the platform badge is data-driven but only
Kick exists), Kick follower history backfill (no public endpoint).

## Tasks

- **T1** Data root + migration + single instance — inline, tests for the pure
  migration decision.
- **T2** Channel profile fields + `getState` payload + topbar identity/live —
  inline, tests for parsing and the payload.
- **T3** Custom window controls over the topbar gradient — inline, renderer
  probe for the buttons and IPC.
- **T4** Account channel derivation, auto-attach and account card — inline,
  tests with a stubbed fetch.
- **T5** Docs (README) + installer rebuild.

## Log

- **L1:** Owner request (verbatim, 2026-11-30): "si no afecta el correcto
  funcionamiento si la app esta instalada desde cero si unificalo, ahora veo
  que sale sin datos lo del ultimo seguidor, y todos los pull, en otras apps si
  hay un componente que muestra el ultimo seguidor donador o suscriptor de un
  canal, algo como en stream elements, como hacemos para hacer un correcto
  funcionamiento de esto? por otro lado en la configuracion de canales veo que
  tengo que introducir mi canal de kick y tambien vincular mi cuenta de kick, si
  es la misma data porque no sacar mi canal de kick desde mi cuenta ya vinculada
  al app? porque veo que se muerstra como duplicado asi. arriba del app donde
  esta el logo y a la derecha la cuenta y sirviendo y el puerto y un avatar con
  mz, se muestra todo eso con un degradadoy para los botones de cerrar minimizar
  etc que estan al lado se ve un color solido, podemos hacer todo igual para que
  no se vea cortado ese degradado?. ahora porque muestra MZ asumo que es por mi
  canal, si ya conecte una cuenta trae los datos de esa cuenta correctos,
  muestra la imagen de perfil de la cuenta la informacion necesaria para saber
  que se conecto correctamente, tambien puedes mostrar el logo de kick para
  saber que la cuenta vinculada es de esa plataforma, y si se conecto con otra
  cuenta como twitch youtube tambien saber eso. tambien ahi mismo saber si estoy
  o no en stream."- placeholder
- **L2 (T1):** `electron/user-data.ts` + tests. Every launch now uses
  `<appData>/stream-widgets-connector`; a startup migration copies the legacy
  `Electron` DB (WAL sidecars included), `tokens.json` and `designs/` when the
  target has no channel, backing up any DB it replaces (`swc.db.bak-<ts>`);
  fresh machines are untouched. Single-instance lock avoids two writers.
  `main.ts` sets the path before `whenReady`. Dry-run against a copy of the real
  folders: `replaced`, channels `["makrozai"]`, tokens migrated.
- **L3 (T2/T3):** `KickChannelIds`/`AppChannelInfo` now carry the public
  `avatarUrl`, `displayName`, `live` and `viewers` (v2 payload + poller
  counters). The topbar renders the avatar image (initials only as fallback),
  the channel name, a platform badge (Kick) and `en vivo`/`offline` with
  viewers; the status pill shows `slug · EN VIVO · N viewers · :port`. The
  native title-bar overlay was removed: `frame: false` + drawn minimize/
  maximize/close buttons over a full-width topbar gradient (IPC
  `swc:window*`, maximize glyph swaps). Probe: name/avatar/platform/live/
  controls render with 0 console errors.
- **L4 (T4/S5):** `account-profile.ts` (pure parse of `users` + `channels`) and
  `App.refreshAccountProfile()` (user token, 8s cap, cached) feed
  `getState.account` and a new `swc:refreshAccount`. `beginConnect` now waits
  for the tokens, attaches the account's channel, recompiles the widgets and
  nudges the renderer (`swc:state-changed`). Startup attaches the account
  channel only when no channel is persisted (fast boot; identity refreshes in
  the background). The account card shows avatar/name/platform/live; the manual
  slug field and connect button hide once the account provides the channel.
  Verified with the real token: `makrozai`, avatar URL, channel
  `makrozai`/`3543923`/`live:false`. Probe: connected card + hidden form, 0
  errors.
- **L5:** Last follower/donor/subscriber stay "the newest captured event ever"
  (no session filter). Kick exposes no follower-history endpoint (docs lack it;
  `/api/v2/.../followers` 404; `/public/v1/channels/followers` 401), so
  pre-install history cannot be backfilled; the pills show "Sin datos" until
  the first captured event. README documents it.
- **L6 (polish):** Platform badges are now **icon-only** (colored square + the
  Kick K / Twitch glitch / YouTube play glyph), with `title`/`aria-label`
  instead of a text label. The topbar no longer repeats identity: it shows
  avatar + name + icon + live/viewers, and the server pill only says
  `sirviendo :port` (lamp = server up). Loading: `show:false` +
  `ready-to-show`, a boot overlay until the first state + widget list render,
  skeleton cards for the account while the linked profile resolves (no
  "Sin cuenta" flash; the main process pushes `swc:state-changed` when it
  lands), and a spinner over the preview iframe with a 3.5s fallback. Probes:
  connected + pending-account scenarios, 0 console errors. Audit and backlog in
  `docs/ux-audit.md`.
- **L7 (capture panel, P0 #2/#3):** `KickConnector` now exposes a real
  `state` (idle/connecting/connected/disconnected/stopped) fed by the transport
  `onOpen`/`onClose`; `EventStore.recentEvents(channelId, limit, excludeTypes)`;
  `App.captureState()` returns per-channel socket state, the newest event per
  group, the poller heartbeat (`counter_update`), the last 12 non-counter
  events and the newest error (a 20-entry ring in `createApp`). New
  `swc:capture` IPC + a **Captura** card in Canales (socket, poller, 9 groups,
  recent events, error), refreshed every 5 s. Found/fixed a real query bug:
  filtering counters after `LIMIT 40` hid older chat/pins. Verified against the
  live channel: socket connected, poller fresh, chat event listed, no
  follow/sub/donation captured (matching the pills). **848/848** + typecheck +
  build + check:entry + capture probe.
- **L8 (designer simplifier, P1 #4/#5/#8):** Search box filters the 20 widgets
  by name/description/type and auto-opens matching groups; collapsed groups are
  remembered in `localStorage` (first run: all collapsed). Tiles show size and
  a `propio` chip (`widgetList` now carries `size`). The hero keeps **Abrir**
  and moves demo/test into a **Más** menu (`<details>`), closing on action or
  outside click. Switching widgets with unsaved settings asks before discarding
  (save/template paths force a reload). Probe: search `meta` → 1 tile, count
  `1/3`, group opened, chips rendered, 0 errors. **848/848** + typecheck + build
  + check:entry.
- **L9 (preview + account + P2):** Preview gained `Ejemplo | Real` (persisted;
  real binds the widget channel without `?demo=1`), `Ajustar | 100%` (native
  size with a scrollable stage), a native-size chip and the existing spinner.
  Account: `AccountAuth.tokenExpiresAt()`, `AccountProfile.tokenValid/
  tokenExpiresAt` merged into the cache (`withTokenState`), `App.disconnectAccount`
  + `swc:disconnectAccount`, **Reconectar/Desconectar** buttons and a token
  warning. P2: empty-state CTA, `Ctrl+S`/`Ctrl+Shift+C`, focus rings, and
  `window.bounds` persistence (validated against the displays, restored on
  launch). Probe: demo/real src, native wrap 480px, reconnect/disconnect
  visible, token warning, 0 errors. **849/849** + typecheck + build + check:entry.
- **L10 (first-run checklist):** A dismissible card on Canales derives three
  steps from live state — **canal conectado**, **socket conectado** (capture
  state) and **URL para OBS copiada/abierta** — with a progress bar and step
  actions (conectar cuenta / ver captura / ir al Diseñador). Flags persist in
  settings (`onboarding.dismissed`, `onboarding.copied`) through the new
  `swc:onboarding` IPC and `getState.onboarding`; a "Mostrar guía de inicio"
  button reopens it. Probe: 2/3 with progress 67%, dismiss hides + persists,
  reopen works, 0 errors. **850/850** + typecheck + build + check:entry.
- **L11 (owner round):** (a) Removed the clipped **Más** menu: the hero shows
  **Abrir / Abrir en prueba / Probar** directly. (b) Pills gained the
  `emptyText` option (default "Sin datos"): the package `widget.js` turns it into
  `--pill-empty` and the CSS `::before` uses it; verified with `"-"`. (c) The app
  is **account-first**: a login gate covers the shell until the Kick account is
  linked (disconnect returns to it), the topbar identity hides while logged out,
  and the manual channel form is gone (the channel comes from the account).
  (d) Native `window.confirm` replaced by the app's own confirm modal for
  disconnect and unsaved changes. (e) The widget-list border now spans the full
  height (`#screen-designer` is a flex column). (f) Chat label is "Chat en vivo".
  The scripts moved to the end of `<body>` (the boot ran before the gate/modal
  markup existed). Probes: connected/logged-out, modal, full-height list, demo
  label, pill placeholder, 0 errors. **851/851** + typecheck + build + check:entry.
- **L12 (template root cause):** the "todos desalineados / íconos enormes" screenshot was a design-system bug: `.mk-icon svg, svg.mk-icon { width:100%; height:100% }` overrode the 16/24px token whenever the `<svg>` was the icon itself (top-donors headers, alerts), rendering 412x150 icons. Split the rule (inner SVG 100%, direct `svg.mk-icon` keeps its token size) in the canonical primitives and all 20 packages; cards switched to the pill radius (`--mk-radius-md` 12px). Regenerated the embedded design system. Verified top-donors icons at 16x16. **851/851** + typecheck + build + check:entry + packaged smoke (SWC_PORT, fresh APPDATA). Installer 18:22.
- **L13 (clean preview + missing glass):** `top-donors` regained its card surfaces (`featured mk-glass-3`, boards `mk-glass-2`); verified glass backgrounds, 12px radius and 16px icons with 11 demo rows. The preview stage now defaults to a **clean dark canvas** with a persisted **Fondo: Oscuro/Damero/Claro** toggle (the checkerboard was the app's canvas, not widget CSS). Documented that widgets run in an isolated iframe document; the shared `mk-*` tokens are a shared source, and the next step is a widget-only design layer. **851/851** + typecheck + build + check:entry + packaged smoke.
- **L14 (T5 docs):** README now documents the account-identity feature against
  the code: the shared data root (`<appData>/stream-widgets-connector`), the
  one-time legacy migration (WAL sidecars, `tokens.json`, `designs/`, backup
  `swc.db.bak-<timestamp>` when a DB is replaced, fresh installs untouched) and
  the single-instance lock (`--smoke` exempt) from `electron/user-data.ts` +
  `electron/main.ts`; a new **Account and identity** section covers the login
  gate, channel derived from the linked account (manual form gone), disconnect
  returning to the gate, the topbar identity/pill (`sirviendo :port`) and the
  drawn window controls (`swc:window*`, maximize glyph swap); a **Canales**
  subsection covers the first-run checklist, the account card and the capture
  panel. Also corrected the top bullet that implied the shell worked without a
  login. Installer rebuild is out of scope for this pass (no code changed since
  the last build). Files touched: `README.md`,
  `odd/tasks/account-identity.md` (this log). T5 is documentation only, so the
  test-first policy does not apply; verification is `npm test` (866 tests).
  Committed as `c760bcc`.





