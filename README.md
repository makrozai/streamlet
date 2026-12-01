# Streamlet

A local-first desktop app for stream overlays. It connects a streaming channel,
captures events and counters in real time, and turns plain HTML/CSS/JS designs
into live [OBS](https://obsproject.com/) Browser Sources.

Kick is the first platform. Twitch, YouTube and TikTok are planned behind
pluggable transports.

- **No tunnel, no public URL, no external service.** The app runs a local server
  and OBS loads `http://localhost:8710/w/<id>`.
- **Zero-config on the viewer side.** Any public Kick channel works without a
  login; connecting your own account only unlocks account-only extras.
- **Bring your own design.** Import a folder of HTML/CSS/JS, bind the variables
  you want, compile, and paste one URL into OBS.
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

Every launch mode uses the same data folder, so your settings and designs
survive reinstalls:

```
%APPDATA%\stream-widgets-connector
```

The folder name is historical (the app used to be called *Stream Widgets
Connector*) and is intentionally kept so existing data is not lost.

## Widgets

One widget instance per type, with an app-owned, stable id used in the OBS URL
(`/w/<id>`). A template is a folder with:

```
index.html          required
style.css           optional
widget.js           optional
widget.json         optional (size, variables, texts, options)
```

The size is measured at compile time; `--widget-width` / `--widget-height` can
override it. Widgets must never render raw `{{swc:...}}` tokens.

**Built-in pack (20):** last follower / subscriber / donor pills, three goals,
six alerts, recent lists, top donors, session counters, viewers + uptime, chat,
poll, pin and redeem moderation.

### Alerts

Alerts are event widgets with a duration (`durationSeconds`, default 5s). Each
one plays a short ding (embedded, replaceable through `soundUrl`) and leaves
with a fade.

Every alert exposes two URLs:

- **Individual:** `http://localhost:8710/w/alert-follow` (and the other five).
- **Grouped:** `http://localhost:8710/alerts` — one OBS source that embeds the
  six and plays them **one at a time in a queue**, so simultaneous events never
  overlap. Add `?demo=1` to preview with sample data.

## Design system

`design/` holds the MakroZai widget system: tokens, glass primitives, motion and
a vendored icon registry.

- Palette: `#fffaca` cream, `#eb99ff` orchid, `#b342e8` purple, `#5e1d89` deep,
  `#250d3a` abyss.
- Surface: light glass — small top sheen over a translucent abyss fill, 1px
  palette-purple border, no outer glow.
- Icons: **Phosphor Fill**, vendored offline and normalized to the 24px grid.
- Font: Poppins, served locally per widget as *Makro Widget* — widgets never use
  the app shell font.
- `design/preview.html` and `design/preview-alerts*.html` are visual references.

## Tests and checks

```bash
npm test           # 853 tests (vitest)
npm run typecheck
npm run build
npm run check:entry
```

`npm test` covers the compiler, runtime bridge, server routes, catalog, widget
packages, design-system conformance (tokens only, canonical primitives) and the
app shell logic.

## Packaging

```bash
npm run dist       # NSIS installer -> release/Streamlet-<version>-setup.exe
```

The installer is unsigned. `build/icon.ico` (16–256 px) is used for the window,
the taskbar, the shortcut and the installer.

## Project layout

```
electron/          main process, preload, IPC, packaging
src/app/           application core (compose, precompile, simulate, options)
src/catalog/       widget types, ids, variables
src/compiler/      template compiler, manifest, embedded design system
src/runtime/       SSE bridge and binding resolution
src/server/        widget server (/w/<id>, /live, /alerts, /fonts)
src/ui/            app shell (HTML/CSS/JS) and fonts
widgets/           the 20 built-in packages
design/            design system, icons and visual previews
tests/             vitest suites
```

## License

Not set yet. Add one before publishing a public release.
