# UX / UI audit — Stream Widgets Connector

Scope: the current desktop shell (Canales, Diseñador, Ajustes), the topbar and
the widget data flow. Goal: make the app feel trustworthy and predictable for a
streamer who opens it once before going live.

## Implemented in this round

- **Captura card** (Canales): socket state from the connector (connecting /
  connected / reconnecting / stopped), the poller heartbeat (`lastCounterAt`),
  the last event of each group (follows, subs, gifts, donations, redeems,
  hosts, chat, pins, polls) with "hace X", the last 12 captured events
  (type + actor + time), and the newest error. Polled every 5 s from local
  state; no new network calls.
- The panel exposed a real query bug: `recentEvents` took the newest 40 rows and
  filtered counters afterwards, which hid older chat/pin/poll events. The store
  now excludes `counter_update`/`raw` in SQL.
- **Designer simplifier:** search box (filters name/description/type and opens
  the matching groups), remembered collapsed groups, tile chips (size,
  "propio"), the hero reduced to **Abrir** + a **Más** menu (demo/test), and an
  unsaved-changes guard when switching widgets (`force` reloads after save or
  template changes).
- **Preview controls:** `Ejemplo | Real` switch (persisted), `Ajustar | 100%`
  zoom (native size with a scrollable stage), the native size as a chip, and the
  loading spinner/fallback. Real mode binds the widget's channel (no demo).
- **Account lifecycle:** `Reconectar` (re-runs the OAuth flow) and
  `Desconectar` (revokes + clears; channel/widgets stay), plus the access-token
  expiry line and an explicit "token vencido" warning. `App.disconnectAccount`
  + `swc:disconnectAccount`.
- **P2 quick wins:** the empty channel state has an **Agregar canal** CTA;
  `Ctrl+S` saves a dirty widget, `Ctrl+Shift+C` copies its URL, `Esc` closes the
  docs; visible focus rings; the window remembers size/position/maximized in
  the `window.bounds` setting (off-screen coordinates are dropped).
- **First-run checklist:** a dismissible card on Canales with three
  self-completing steps (channel connected, capture socket connected, OBS URL
  copied). Progress bar, persistent dismissal (`onboarding.dismissed`) and the
  "URL copiada" mark when the user copies/opens a widget URL
  (`onboarding.copied`). A "Mostrar guía de inicio" button reopens it.
- **Account-first gate + modal:** the shell stays behind a login gate until the
  Kick account is linked (disconnecting returns to it); the manual channel form
  is gone. Destructive choices (disconnect, discard unsaved settings) use the
  app's own confirm modal, not the native dialog. The widget hero shows
  **Abrir / Abrir en prueba / Probar** directly (no clipped menu); the widget
  list border spans the full height; the chat label is Spanish; pills accept a
  configurable **"Texto sin datos"** option (default "Sin datos").


## What exists today

- **Canales:** add a Kick slug, connected channels list, account card
  (avatar/name/platform/live), account link. With a linked account the channel
  comes from it and the manual field hides.
- **Diseñador:** grouped list of 20 widgets; per widget: URL hero (Copiar,
  Abrir, Ver demo, Probar), scaled live preview, design settings, template
  replace/reset, docs modal.
- **Ajustes:** chat keyword rules.
- **Topbar:** brand, section title, server pill, identity (avatar, name,
  platform icon, live/viewers), custom window controls.
- **Loading:** boot overlay until the first state renders; account skeleton
  while the profile resolves; preview spinner; window appears on
  `ready-to-show`.

## Findings

### P0 — Trust: the user must know the app is listening

1. **"Sin datos" has no explanation in place.**
   Impact: reads as a bug (happened twice). The pill shows the last captured
   event; Kick has no follower-history API, so a fresh install starts empty.
   Recommendation: a small info affordance on pills ("La app captura desde que
   corre; mostramos el último evento capturado") and a link to the capture
   panel below.

2. **No capture health anywhere.**
   Impact: if the realtime socket drops, the user cannot tell whether a widget
   is idle or broken.
   Recommendation: a **Captura** card in Canales with: socket state
   (conectado/reconectando), last event time per group (follows/subs/donations/
   chat), last poller tick, and the last error. Cheap: derive from the store +
   the connector's state; no new protocol.

3. **No recent-events view.**
   Impact: the first follow is the only proof that capture works.
   Recommendation: an "Últimos eventos" list (type, user, time) in Canales or a
   collapsible debug panel. Same data the widgets already read.

4. **Demo vs real data is invisible outside the Designer.**
   Impact: the preview shows sample names; an OBS URL can be empty. The labels
   exist, but a user who opens the URL first is confused.
   Recommendation: show a **Datos: ejemplo / real** chip next to the URL, and
   keep "Ver con datos de ejemplo" as the demo tab. Never let an OBS URL show
   sample data.

### P1 — Simplify the flows

5. **The channel entry and the account link used to compete** (fixed: the
   account provides the channel). Keep the manual field as a secondary
   "o ingresá el canal manualmente" disclosure so the primary path is one click.

6. **The Designer hero has four actions** (Copiar, Abrir, Ver demo, Probar).
   Recommendation: one primary **Copiar URL**, a secondary **Abrir**, and the
   demo/test actions behind a small menu or a segmented "Real | Ejemplo" switch.
   "Probar" stays only on event widgets.

7. **20 widgets in a list.** Add a **search box** and keep group-collapse state
   across sessions. Show size and "template propio" as compact chips in the
   tile; today both live only in the detail.

8. **Switching widgets can discard unsaved settings silently.**
   Recommendation: guard with a small confirm ("Tenés cambios sin guardar") or
   auto-save the draft per widget.

9. **Preview controls are implicit.** The scale is automatic; there is no zoom
   or background control. Add a "tamaño real / ajustar" toggle and a
   checkerboard/dark background switch; show the native size as a chip.

10. **Account card has no lifecycle actions.** Add **Reconectar** and
    **Desconectar** (token state), and show the token expiry in human terms.

### P2 — Polish

11. **Empty states should act.** "Todavía no hay canales" → a primary
    **Conectar cuenta** button inside the empty state.
12. **Keyboard:** Ctrl+C copies the selected widget URL, Ctrl+S saves settings,
    Esc closes the docs modal.
13. **Accessibility:** the rail labels are visually hidden (tooltips only);
    ensure focus rings and `aria-current` on the rail, and a visible focus
    outline on tiles.
14. **Window:** remember size/position on quit; the custom controls already
    work.
15. **Microcopy:** prefer "en vivo / offline" (state) over "sirviendo" for the
    stream, and keep "sirviendo :8710" only for the local server (already).

## Recommended next three steps

1. **Captura card + recent events** (P0, highest trust value; pure read of the
   existing store).
2. **Designer search + hero simplification** (P1, biggest daily-use win).
3. **Unsaved-changes guard + keyboard shortcuts** (P1/P2, small and cheap).

## Interview questions (answer in chat; one at a time) — answered 2026-12-16

1. Is this app only for you, or will other streamers install it? (affects
   onboarding, demo data and the level of hand-holding) — **answered**
2. Do you want the capture/debug panel always visible or behind "Avanzado"? —
   **answered**
3. Twitch/YouTube: near-term or after the Kick experience is finished? —
   **answered**
4. For the Designer preview: always sample data, or a "Real | Ejemplo" switch? —
   **answered**

### Answers (2026-12-16)

1. "Yo ahora, otros después" (the owner is the only user today;
   onboarding/demo data for other streamers gets prepared when the app is
   shared).
2. "Oculto en 'Avanzado'" (the capture/debug panel belongs behind an
   "Avanzado" toggle).
3. "Después de pulir Kick" (scope stays Kick-only until the Kick experience
   is finished).
4. "Switch 'Real | Ejemplo'" (the Designer preview should get a Real|Ejemplo
   data switch).

### Derived backlog (not scheduled)

- Onboarding/demo data for external streamers.
- "Avanzado" toggle hiding the capture/debug panel.
- "Real | Ejemplo" data switch for the Designer preview.

