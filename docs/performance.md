# Performance and the OBS resource budget

Spec S9 / goal G7: widgets must run inside OBS **consuming few resources** —
the design budget is **< 50 MB RAM and ~0% idle CPU per Browser Source**, on a
standard 1920×1080 scene.

This document records how the widgets meet that budget, the numbers we can
measure deterministically in CI, and how to measure the rest in OBS.

## Why the widgets are light

- **Framework-free:** vanilla HTML/CSS/JS. No runtime library is parsed or
  executed per widget.
- **No polling inside widgets.** Data arrives over one **Server-Sent Events**
  push connection per widget; idle CPU stays at zero between events.
- **GPU-composited motion:** animations use `transform` and `opacity` only
  (see `design/mk-motion.css`), so they are painted by the compositor, not the
  main thread.
- **Instant render from cache:** on OBS (re)load the widget receives a
  `snapshot` first, so it paints the current state immediately and never
  replays missed alerts.
- **Shared, inlined assets:** the icon sprite is a hidden `<svg>` inlined once
  per document; icons are `<use>` references, not repeated path art.

## Measured document sizes

The compiled widgets are self-contained documents (design system inlined,
sprite inlined). Current sizes, from a clean compile of the built-in pack:

| Package | Compiled HTML |
|---------|--------------:|
| `last-n-lists` | 30.3 KB |
| `top-donors` | 30.2 KB |
| `alert-box` | 28.5 KB |
| `redeem-moderation` | 28.4 KB |
| `poll-overlay` | 22.7 KB |
| `chat-overlay` | 17.9 KB |
| `goal-stream-kicks` | 17.6 KB |
| `pin-banner` | 16.7 KB |
| `session-counters` | 16.6 KB |
| `goal-followers` | 16.3 KB |
| `viewers-uptime` | 16.2 KB |
| `stream-pill-subscriber` | 14.6 KB |
| `stream-pill-follower` | 14.6 KB |
| `stream-pill-donor` | 14.6 KB |

A document this size parses in a few milliseconds in CEF; the budget's RAM/CPU
cost is dominated by the CEF process itself (~50 MB per Browser Source), not by
our markup.

## The CI guard

`tests/widgets/bundle-size.test.ts` compiles every built-in package and fails
if any document exceeds **64 KB**. That is roughly 2× the current maximum and
exists to catch accidental bloat (base64 fonts, embedded images, duplicated
sprite data) that would never show up in a functional test. The ceiling is a
proxy for "no accidental weight", not the OBS budget itself.

## Measuring in OBS

1. Add the widget as a Browser Source and let it run for a few minutes.
2. **Idle CPU:** OBS **Stats** dock → CPU usage should be flat while no events
   fire; a steady climb indicates a widget that polls.
3. **RAM:** Task Manager → `obs64.exe` working set; subtract the baseline
   (OBS with no sources) to estimate the per-source cost.
4. **Update traffic:** the widget keeps one EventSource connection open; there
   is no repeated HTTP traffic between events.

Record the numbers here per release so a regression is visible.

## Known trade-offs

- **Poppins is fetched at runtime.** Each widget links Google Fonts for the
  brand face (manual §2.8). CEF caches it per profile, so it is one request per
  widget on first load and then cached; if the fetch fails the widget falls back
  to the system font stack. Vendoring the font (serving woff2 from the local
  server) is a future improvement for a fully offline widget, not required by
  the RAM/CPU budget.
- **One SSE connection per widget.** Each Browser Source opens its own push
  connection to the local bus. This is intentional (OBS sources are isolated
  processes); the server is loopback-only and the payloads are small.
