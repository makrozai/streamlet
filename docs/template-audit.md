# Template audit + redesign spec

Scope: the 20 built-in widget packages in `widgets/`. Goal: one coherent
visual language based on the approved line, with the **last-follower pill** as
the reference for shape and density.

## What the design system says today

| Token | Value | Used by |
| --- | --- | --- |
| `--mk-radius-sm` | 9px | rows, badges |
| `--mk-radius-md` | **12px** | **pills** (reference), level-1 glass |
| `--mk-radius-lg` | 18px | `.mk-glass-2` cards, lists, chat, poll |
| `--mk-radius-xl` | 22px | `.mk-glass-3` alerts, hero panels |
| `--mk-size-icon` | 24px | icons (pills, alerts, rows) |
| `--mk-size-icon-sm` | 16px | small icons |
| `--mk-font-size-md` | 15px | pill text |
| `--mk-font-size-xl` | 22px | alert titles |
| `--mk-font-size-2xl` | 28px | stat numbers |
| `--mk-font-size-3xl` | 36px | session counters numbers |

The pill (the reference the owner likes) is 189x50, radius **12**, 24px icon,
15px text.

## Findings

0. **Root cause of the "huge icons" (fixed).** The primitive rule
   `.mk-icon svg, svg.mk-icon { width: 100%; height: 100% }` overrode the
   `.mk-icon` / `.mk-icon-sm` size whenever the `<svg>` was the icon itself
   (top-donors headers, alerts, etc.), so a 16px icon became 412x150. Split the
   rule: the inner-`svg` case keeps 100%, `svg.mk-icon` keeps its token size.
   Verified: the five `top-donors` icons now compute **16x16**.
1. **Cards are rounder than the reference (fixed).** `.mk-glass-2` and
   `.mk-glass-3` now use `--mk-radius-md` (12px), the pill radius, instead of
   18/22.
2. **The preview was magnifying small widgets up to 2x.** A 213x74 pill was
   rendered at ~2x in the Designer, so its 24px icon appeared ~47px and the text
   felt oversized. Fixed: the fit scale now caps at 1 (never magnifies); large
   widgets still scale down.
3. **`top-donors` was a 5-board wall and lost its glass cards.** Redesigned to
   **two compact cards (540×250)**: donors this stream + gifters this week, with
   the pill glass, 5 ranked rows each and the local font. The monthly/weekly
   donor boards are gone; the type now requires only `top.donors_stream` and
   `top.gifters_weekly`.
4. **The preview canvas looked like app chrome.** The stage used a checkerboard
   by default; the widget looked like it was rendered "inside the app". The
   default is now a clean dark canvas, with a **Fondo: Oscuro / Damero / Claro**
   toggle (persisted) so transparency can still be inspected.
5. **The widget design system is not the app shell's CSS.** Widgets are served in
   their own iframe document; no app CSS crosses. They currently embed the same
   brand tokens (`mk-*`) as the templates were generated from, which is a shared
   source, not runtime leakage. To make the boundary explicit we will move the
   widget tokens/primitives to a widget-only design layer
   (`widgets/_design/` or `--w-*`) before the template rebuild.
3. **Pills/goals carry 12px transparent body padding** around a 189/208 inner
   box. That is correct for the badge overhang but makes the *frame* 213/232
   wide; in the preview it reads as extra empty space around a small widget.
4. **Alerts** are 480x160 with an 84px avatar and 22px radius. The type scale is
   right, but the card shape should match the pills (12px) and the avatar can
   drop to 72px for a tighter composition.
5. **Lists/tops/chat** are large panels using 18px radii and 8-20px padding.
   They need a consistent inner grid: header row, row height, separators, and no
   giant empty bands. **top-donors is the first rebuilt one: two compact
   540×250 cards**; lists/chat follow the same compact pattern.
6. **Counters (session/viewers)** use 28-36px numbers. On a 210px-tall strip
   that is fine; on the 230px viewers panel the 36px hero can overpower the
   labels. Standardize: hero 28px, value 22px, label 11px.
7. **Icon sizes are correct by token** (24/16), so "huge icons" in the app were
   the preview magnification, not the packages. OBS at real size should already
   look right; verify on the real size.
8. **Chat wall** rows use `overflow: hidden`; the probe flagged row truncation
   (expected for long messages) but the row height/padding should be pinned so a
   long message never changes the wall rhythm.
9. **Empty/short data**: pills show "Sin datos" (configurable); lists/tops show
   headers with no rows. Add a consistent empty row ("Sin datos todavía") with
   the same height as a normal row.
10. **No shared layout primitive for cards/rows.** Each package re-derives
    padding, gaps and header styles; that is where misalignments creep in.

## Proposed spec (v2 templates)

Base on the pill, not on the hero panels:

- **Radii:** cards `12px` (`--mk-radius-md`); rows/nested `9px`
  (`--mk-radius-sm`); circles for avatars/pills. No 18/22 on cards.
- **Card surface:** `mk-glass-2` (bubble glass) with a 1.5px border; alert
  cards use `mk-glass-3` only for depth, radius 12.
- **Density:** outer padding 12px; card padding 12-14px; row height 32px;
  header row 36px; gap 8px.
- **Type:** title 15px/600; subtitle 13px/400 muted; label 11px uppercase;
  hero number 28px/700; row value 13px/600. No 36px numbers except a single
  hero if the widget is designed for it.
- **Icons:** 16px inside rows/chips, 24px only as the widget's primary icon
  (pill lead, alert avatar mark). Never scale an icon with the text.
- **Avatars:** 72px alerts, 40px rows, 24px chips.
- **Alignment:** every row is `display:flex; align-items:center; gap`; text is
  `min-width:0; overflow:hidden; text-overflow:ellipsis`; no absolute
  positioning except the pill badge and decorative sparkles.
- **Empty state:** one row per list ("Sin datos todavía"), disabled color,
  same height; pills keep the configurable `emptyText`.
- **Sizes:** keep the measured OBS sizes (pills 213x74, goals 232x74/88,
  viewers 230x333, poll 360x461, pin 480x204, redeem 420x450, lists 1320x320,
  tops 1080x560, chat 420x720, counters 1280x210, alerts 480x160) until a
  visual pass says otherwise.

## Rebuild plan

1. **Reference pass (1 widget):** rebuild `stream-pill-follower` exactly to the
   spec (it already is the reference) and use it as the golden sample.
2. **Core pack (first):** pills (3), goals (3), alerts (6) — the most used; keep
   their event hooks and sizes.
3. **Stats (next):** session-counters, viewers, lists, tops.
4. **Interaction (last):** chat, poll, pin, redeem.
5. **Verification per widget:** native-size screenshot, overflow/empty-state
   probe, and a manual OBS check; update the size in `widget.json` only if the
   content changes.
6. **Preview:** never magnify (done); add "100%" for a pixel-accurate check.

## Questions for the owner

1. Is the "horrible" look mainly in the **Designer preview** (which was 2x) or
   also in **OBS at the real size**? (The preview fix may solve a big part.)
2. Should cards use **12px** (pill) for everything, or a softer 14px?
3. Rebuild all 20, or prioritize the **6 widgets in your first setup**?
4. For the app name: **ZaiKit** (personal brand) or a neutral name like
   **OverlayKit**?
