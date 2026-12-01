# Widget design system (v2) — based on lastcomponent

The widget visual language is **independent from the app shell**. Widgets are
served in their own iframe document; no app CSS crosses. Their tokens and
primitives are embedded per package, so this is the only source of widget
styling.

Reference: **`stream-pill-follower`** (the lastcomponent design the owner
approved). Its recipe:

| Part | Value |
| --- | --- |
| Size | 189x50 (outer 213x74 with 12px body padding) |
| Radius | **12px** (`--mk-radius-md`) |
| Surface | `--mk-surface-2` (bubble glass) |
| Border | 1.5px `--mk-glass-border-3` |
| Text | 15px, cream (`--mk-text`), centered, ellipsis |
| Icon | 24px, tinted |
| Badge | cream pill overhanging the top edge |
| Shadow | `--mk-elev-2` |
| Motion | pop/glow/sweep via `mk-*` classes, transform/opacity only |

## Typography (widget-owned)

Every compiled widget carries its own `@font-face` (Poppins, latin woff2,
family **"Makro Widget"**) and the widget server serves the files at
`/fonts/poppins-<weight>.woff2`. The widget HTML does **not** load Google
Fonts and never uses the app shell font; OBS works offline. Custom designs get
the same injected face through the compiler. The family name can be swapped by
replacing the five files and the `--mk-font` token.

## Surface (owner decision)

Small widgets (pills, goals) keep the **pill glass** (`mk-glass-2`): 12px radius,
bubble surface, purple-45 border.

Large widgets use a **light liquid glass**: mostly transparent, one small top
sheen for depth, the reference pill's purple border, and a barely perceptible
lift. `top-donors` is the pilot:

```css
background:
  radial-gradient(60% 24% at 24% 0%, var(--mk-white-16) 0%, transparent 74%),
  var(--mk-abyss-34);
border: 1.5px solid var(--mk-purple);
border-radius: var(--mk-radius-md);
box-shadow:
  inset 0 1px 0 var(--mk-white-16),
  0 3px 8px var(--mk-abyss-34);
backdrop-filter: blur(var(--mk-glass-blur-1));
```

Plus `::after` (1px inner rim light). Lists separate rows with a **straight
hairline that fades at both ends**; never an inset shadow on a rounded row,
which draws visible arcs:

```css
.row + .row {
  background-image: linear-gradient(90deg, transparent 0%, var(--mk-white-16) 10%,
    var(--mk-white-16) 90%, transparent 100%);
  background-size: 100% 1px;
  background-position: top;
  background-repeat: no-repeat;
}
```

**Title pattern (pill family).** Large cards reuse the pill's title language
instead of an inline `h2`: a cream overhang badge centered on the top edge
(`mk-badge mk-badge-cream mk-badge-overhang`) with a 12px icon in
`--mk-on-accent`, the period text centered right below it in `--mk-text-dim`,
and one 10px sparkle (`--mk-tint: var(--mk-orchid)`) at the bottom-right with
`mk-twinkle`. The card needs `overflow: visible` and a 22px top padding so the
badge can overhang.

**Rules learned from this pass:**
- The fill is translucent (abyss-34), never a full-card gradient: the scene must
  show through and the card must merge with the dark background.
- The sheen is small (60% x 24%); a full-card sheen reads as "washed" and kills
  contrast.
- No outer glow: only a 3px dark lift. Color/light stays inside the border.
- **Border uses the palette purple at full opacity** (`--mk-purple`, `#b342e8`).
  The pill's `--mk-glass-border-3` is the same hue at 75%, which composites
  duller over a dark fill; on the large cards it must read as the exact palette
  purple.
- Text must never rely on inheritance for color. `.mk-row-label` sets no color,
  so the card declares `color: var(--mk-text)`; otherwise it renders black.

Palette (identical tokens in every widget): `#fffaca` cream, `#eb99ff` orchid,
`#b342e8` purple, `#5e1d89` deep, `#250d3a` abyss.

OBS note: `backdrop-filter` blurs only what belongs to the page. In a transparent
Browser Source the video is composited by OBS, so the glass must read as glass
from its own translucent layers, not from the blur.

## Icons

**Phosphor Fill** (https://phosphoricons.com, MIT License), vendored offline in
`design/icons/`: 24px grid, solid shapes with `fill: currentColor` and
`stroke: none`. The sprite is inlined in every widget; the compiler embeds it for
custom designs. Animate the lead icons with the canonical `mk-twinkle` (or
`mk-pop`) for the brand accent; never add bespoke keyframes.

## Type and spacing

- Title 15px/600; board hero title 18px/600.
- Subtitle 13px/400 muted; metadata 11px uppercase.
- Rows: 32px height, `gap: 8px`, 12px horizontal padding, `mk-row`.
- Labels truncate (`min-width:0; overflow:hidden; text-overflow:ellipsis`).
- Icons: 16px in rows, 24px only as a lead icon.
- Avatars: 72px alerts, 40px rows, 24px chips.
- Empty state: one row "Sin datos todavía" with the same row height.

## Layout patterns

- **Pill** (last follower/sub/donor): 189x50, badge overhang.
- **Goal**: pill + vertical progress bar (208/232 wide).
- **Alert**: 480x160, one card at a time, 84px avatar, 22px title.
- **Board**: 1 featured card + a wall of compact boards; neutral panel surface.
- **List/strip**: header + rows, separators, no giant empty band.
- **Chat/poll/pin/redeem**: panel + rows, same tokens.

## Rebuild plan

1. **Golden sample:** `stream-pill-follower` is the reference; keep its recipe
   and extract the token/primitive layer as `widgets/_design/` (widget-only).
2. **Pills + goals** (6): apply the recipe; verify 213x74 / 232x74|88.
3. **Alerts** (6): neutral card, 84px avatar, 12px radius, alerts keep their
   tint accents.
4. **Boards/stats** (session-counters, viewers, lists, tops): the clean panel
   rule; grid and empty rows.
5. **Interaction** (chat, poll, pin, redeem): same panel + rows.
6. **Verification per widget:** native-size screenshot, overflow/empty probe,
   OBS check.

## Open decisions

1. Large panels: keep the approved pill glass everywhere (current) vs compact
   the layout (e.g., top-donors as a single top-3 card).
2. Whether to rename the widget tokens to `--w-*` (explicit separation) while
   keeping the same values.
3. Rebuild order: all 20 at once or group by group with a visual check.
