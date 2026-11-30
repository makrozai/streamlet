# MakroZai Design System — Manual

The design foundation every MakroZai widget is built from and refactored onto.
It adapts the **EinUI "Liquid Glass" system** (https://ui.eindev.ir/) to our
stack: vanilla HTML/CSS/JS widgets served into OBS Browser Sources —
transparent backgrounds, low CPU, no runtime network.

**How EinUI translated into MakroZai:** EinUI's *CSS-variable theming* ("tune
with variables instead of rewriting components") becomes our `--mk-*` token
layer rooted in the official brand palette; its *multi-layer glass depth*
becomes the three-level glass scale on our bubble-glass relief; its *motion
language* (pop/sweep/glow/morph) becomes the `mk-motion.css` set on
transform/opacity, restartable via the `.swc-anim` bridge mechanic; its
*consistent component vocabulary* (card, badge, progress, stat, timeline)
becomes the primitive classes; and its *dark-by-design, accessible-contrast*
posture becomes the text/scrim rules below. We deliberately did **not** copy
its React/Tailwind code.

Quick links: token source [`../design/mk-design-system.css`](../design/mk-design-system.css) ·
primitives [`../design/mk-primitives.css`](../design/mk-primitives.css) ·
motion [`../design/mk-motion.css`](../design/mk-motion.css) ·
icons [`../design/icons/`](../design/icons/) ·
visual preview [`../design/preview.html`](../design/preview.html)

---

## 1. Load order and minimal widget

```html
<link rel="stylesheet" href="mk-design-system.css">
<link rel="stylesheet" href="mk-primitives.css">
<link rel="stylesheet" href="mk-motion.css">
```

Compiled widgets **inline** these three files and the icon sprite
(`icons/mk-icons.svg`) — self-contained rule: no CDN, no fonts fetched at
runtime beyond the documented Poppins exception (Poppins is loaded by the
widget's own font link; T15 may vendor it).

### The design system is applied by default

Every design compiled by the app receives the token layer, the primitives, the
motion classes and the icon sprite automatically — injected as
`<style data-swc-design-system="tokens|primitives|motion">` before the design's
own `style.css` (so a design may override any `--mk-*` token) plus
`<svg data-swc-design-system="sprite">` at the top of the body.

- A design that brings its own complete CSS opts out with
  `"designSystem": false` in `widget.json`.
- The built-in pack (14 packages) declares that opt-out because each package
  already inlines the system.
- The designer panel exposes the same switch ("Apply the MakroZai design
  system", on by default); it applies on the next compile.
- Sources of the injected layer: `design/mk-design-system.css`,
  `design/mk-primitives.css`, `design/mk-motion.css`,
  `design/icons/mk-icons.svg` → regenerated into
  `src/compiler/design-system-assets.ts` with
  `npm run build:design-system` (a drift test pins them).

Minimal widget body:

```html
<div class="mk-pill">
  <span class="mk-badge mk-badge-cream mk-badge-overhang">ULTIMO SEGUIDOR</span>
  <span class="mk-pill-icon"><svg class="mk-icon"><use href="#mk-i-paw"/></svg></span>
  <span class="mk-pill-text">{{swc:last_follow.name}}</span>
</div>
```

## 2. Token reference

All tokens live in `mk-design-system.css`. **Raw hex colors exist only there.**
Theming = overriding variables (section 3); never edit primitives to re-skin.

### 2.1 Brand ladder — official swatches (canonical)

Source of truth: `LastComponentStream/marca/colores.jpeg`.

| Token | Value | Role |
|-------|-------|------|
| `--mk-cream` | `#fffaca` | Warm white: primary text on dark glass, cream badges, light logo field |
| `--mk-orchid` | `#eb99ff` | Light purple: the accent, glows, highlights |
| `--mk-purple` | `#b342e8` | Brand purple: fills, gradient mids, borders |
| `--mk-deep` | `#5e1d89` | Deep purple: gradient depths, pressed/inner states |
| `--mk-abyss` | `#250d3a` | Deepest purple: dark surfaces, text on light fills |

### 2.2 Derived neutrals and alpha steps

| Token | Value | Role |
|-------|-------|------|
| `--mk-white` | `#ffffff` | Pure white (specular dots, rare) |
| `--mk-cream-72` | `rgba(255, 250, 202, 0.72)` | Muted text step |
| `--mk-cream-48` | `rgba(255, 250, 202, 0.48)` | Dim text step |
| `--mk-white-32` | `rgba(255, 255, 255, 0.32)` | Strong sheen/highlight step |
| `--mk-white-16` | `rgba(255, 255, 255, 0.16)` | Soft sheen step |
| `--mk-abyss-55` | `rgba(37, 13, 58, 0.55)` | Light glass tint / soft shadow |
| `--mk-abyss-72` | `rgba(37, 13, 58, 0.72)` | Mid glass tint |
| `--mk-abyss-92` | `rgba(37, 13, 58, 0.92)` | Heavy glass tint |
| `--mk-purple-22` | `rgba(179, 66, 232, 0.22)` | Hairline border step |
| `--mk-purple-45` | `rgba(179, 66, 232, 0.45)` | Mid border step |
| `--mk-purple-75` | `rgba(179, 66, 232, 0.75)` | Strong border step |
| `--mk-orchid-20` | `rgba(235, 153, 255, 0.2)` | Gentle glow/tint step |
| `--mk-orchid-55` | `rgba(235, 153, 255, 0.55)` | Glow step |
| `--mk-orchid-85` | `rgba(235, 153, 255, 0.85)` | Strong glow step |

### 2.3 Semantic layer — what widgets reference

| Token | Value | Role |
|-------|-------|------|
| `--mk-accent` | `var(--mk-orchid)` | Primary accent: icons, highlights, glows |
| `--mk-accent-strong` | `var(--mk-purple)` | Fill mids, gradient ends |
| `--mk-accent-deep` | `var(--mk-deep)` | Gradient depths |
| `--mk-text` | `var(--mk-cream)` | Primary text on glass/dark |
| `--mk-text-muted` | `var(--mk-cream-72)` | Secondary text |
| `--mk-text-dim` | `var(--mk-cream-48)` | Tertiary text |
| `--mk-on-accent` | `var(--mk-abyss)` | Text/icons on cream or orchid fills |
| `--mk-tint` | `var(--mk-accent)` | Per-instance accent slot (alert modes, per-widget themes) |

### 2.4 Event tint family (pack accents)

The example widgets' per-event accents, kept as brand-adjacent tokens. Set
`--mk-tint` to one of these per event mode.

| Token | Value | Role |
|-------|-------|------|
| `--mk-tint-follow` | `#c88ae2` | Follow (lavender anchor) |
| `--mk-tint-sub` | `#7ce7d4` | Subscription (mint) |
| `--mk-tint-gift` | `#ff8ac2` | Gift (pink) |
| `--mk-tint-donation` | `#ffc857` | Donation (gold) |
| `--mk-tint-redeem` | `#9d7bff` | Redeem (violet) |
| `--mk-tint-host` | `#6eb6ff` | Host / raid (blue) |
| `--mk-tint-silver` | `#cfd6ea` | Medal rank 2 (silver; the rank number stays so color is never the only signal) |
| `--mk-tint-bronze` | `#d98a5f` | Medal rank 3 (bronze; same color-plus-number rule) |

### 2.5 Glass surfaces and ingredients

| Token | Value | Role |
|-------|-------|------|
| `--mk-surface-base` | `var(--mk-abyss)` | Page/chrome base (widget stages stay transparent) |
| `--mk-surface-1` | `linear-gradient(180deg, var(--mk-white-16) 0%, var(--mk-abyss-55) 100%)` | Level-1 glass stack (subtle slab) |
| `--mk-surface-2` | bubble stack: top dome sheen + bottom glow + tinted base | Level-2 glass stack (default widget surface) |
| `--mk-surface-3` | `linear-gradient(135deg, var(--mk-abyss-92) 0%, var(--mk-abyss-72) 100%)` | Level-3 glass stack (deep prism) |
| `--mk-glass-border-1` | `var(--mk-purple-22)` | Hairline glass border |
| `--mk-glass-border-2` | `var(--mk-purple-45)` | Standard glass border |
| `--mk-glass-border-3` | `var(--mk-purple-75)` | Strong glass border (pills) |
| `--mk-glass-highlight` | `var(--mk-white-32)` | Inset bubble highlight |
| `--mk-glass-sheen` | `var(--mk-white-16)` | Sweep/sheen layer |
| `--mk-glass-blur-1` | `6px` | Backdrop blur, level 1 |
| `--mk-glass-blur-2` | `10px` | Backdrop blur, level 2 |
| `--mk-glass-blur-3` | `16px` | Backdrop blur, level 3 |
| `--mk-glow` | `var(--mk-orchid-55)` | Glow layer color |
| `--mk-glow-strong` | `var(--mk-orchid-85)` | Glow highlight color |

### 2.6 Radii

| Token | Value | Role |
|-------|-------|------|
| `--mk-radius-xs` | `6px` | Chips, micro elements |
| `--mk-radius-sm` | `9px` | Badges, list rows |
| `--mk-radius-md` | `12px` | Pills, level-1 cards |
| `--mk-radius-lg` | `18px` | Level-2 cards |
| `--mk-radius-xl` | `22px` | Level-3 alert slabs |
| `--mk-radius-full` | `9999px` | Circles, capsules, progress tracks |

### 2.7 Spacing (4px base)

| Token | Value | Role |
|-------|-------|------|
| `--mk-space-1` | `4px` | Tight gap |
| `--mk-space-2` | `8px` | Inline gap |
| `--mk-space-3` | `12px` | Row padding |
| `--mk-space-4` | `16px` | Block padding |
| `--mk-space-5` | `20px` | Panel gap |
| `--mk-space-6` | `24px` | Panel padding |
| `--mk-space-8` | `32px` | Section gap |
| `--mk-space-10` | `40px` | Stage padding |

### 2.8 Typography (Poppins is the brand face)

| Token | Value | Role |
|-------|-------|------|
| `--mk-font` | `'Poppins', system-ui, -apple-system, sans-serif` | Family stack |
| `--mk-weight-regular` | `400` | Pill text, body |
| `--mk-weight-medium` | `500` | Emphasized body |
| `--mk-weight-semibold` | `600` | Badges, labels |
| `--mk-weight-bold` | `700` | Stat values, monograms |
| `--mk-weight-extrabold` | `800` | Display numbers |
| `--mk-font-size-xs` | `11px` | Badge, stat label |
| `--mk-font-size-sm` | `13px` | Row text, alert sub |
| `--mk-font-size-md` | `15px` | Pill text |
| `--mk-font-size-lg` | `18px` | Section titles |
| `--mk-font-size-xl` | `22px` | Alert titles |
| `--mk-font-size-2xl` | `28px` | Stat values |
| `--mk-font-size-3xl` | `36px` | Hero numbers |
| `--mk-leading-tight` | `1.2` | Numbers, single-line text |
| `--mk-leading-normal` | `1.4` | Multi-line text |

### 2.9 Sizes

| Token | Value | Role |
|-------|-------|------|
| `--mk-size-icon` | `24px` | Icon grid (the one icon size) |
| `--mk-size-icon-sm` | `16px` | Small icon size |
| `--mk-size-pill-w` | `189px` | Pill width (frozen widget size) |
| `--mk-size-pill-h` | `50px` | Pill height (frozen widget size) |

### 2.10 Elevation (bubble relief lives in inset shadows)

| Token | Value | Role |
|-------|-------|------|
| `--mk-elev-1` | `inset 0 1px 1px var(--mk-white-16)` | Level-1 relief |
| `--mk-elev-2` | highlight inset + orchid inner glow + dark inner depth | Bubble relief (pills, level-2 cards) |
| `--mk-elev-3` | `inset 0 1px 1px var(--mk-white-16), 0 24px 48px var(--mk-abyss-55)` | Floating slab (alerts) |
| `--mk-text-shadow` | `0 1px 2px var(--mk-abyss-55)` | Text legibility on glass |

### 2.11 Motion

| Token | Value | Role |
|-------|-------|------|
| `--mk-dur-instant` | `90ms` | Micro feedback |
| `--mk-dur-fast` | `140ms` | Quick feedback, flash |
| `--mk-dur-base` | `240ms` | Entrances (fade, rise) |
| `--mk-dur-slow` | `420ms` | Attention (pop, glow) |
| `--mk-dur-slower` | `700ms` | Sweep passes |
| `--mk-dur-loop` | `3000ms` | Ambient loops (twinkle) |
| `--mk-ease-out` | `cubic-bezier(0.22, 1, 0.36, 1)` | Standard deceleration |
| `--mk-ease-spring` | `cubic-bezier(0.175, 0.885, 0.32, 1.275)` | Playful overshoot (pop) |
| `--mk-ease-in-out` | `cubic-bezier(0.45, 0, 0.55, 1)` | Symmetric (flash) |

### 2.12 Legacy mapping (example widgets → tokens)

| Legacy value | Use instead |
|--------------|-------------|
| `#c88ae2` (lavender accent) | `--mk-tint-follow` / `--mk-glass-border-3` |
| `#e879f9` glow highlights | `--mk-glow` |
| `#fef2da` (badge cream) | `--mk-cream` |
| `#e99aff` (badge purple) | `--mk-orchid` |
| `#16121c` / `#190a28` (badge text) | `--mk-on-accent` |
| `#ffffff` (widget text) | `--mk-text` |
| `rgba(200, 138, 226, 0.75)` (pill border) | `--mk-glass-border-3` |

## 3. Theming = overriding variables

Never rewrite a primitive to change its look. Override `--mk-*` at the level
that owns the change:

| Scope | How | When |
|-------|-----|------|
| Global | Override in `:root` after the token file | Whole-brand refresh, seasonal themes |
| One widget | Override on the widget shell element | Per-widget skin (e.g. a "noir" alert box) |
| One instance | Inline `style="--mk-tint: var(--mk-tint-gift)"` | Per-event accents, per-row tints |

```css
/* A calmer glass: reduce border and tint together. */
.mk-alert { --mk-glass-border-1: var(--mk-purple-22); }
/* Per-event accent (the alert-box pattern). */
.alert[data-mode="sub"]  { --mk-tint: var(--mk-tint-sub); }
.alert[data-mode="gift"] { --mk-tint: var(--mk-tint-gift); }
```

Rule of thumb (from EinUI): after changing transparency, re-check text and
border contrast — blur cannot create separation on its own.

## 4. Glass depth rules

| Level | Class | Use for | Character |
|-------|-------|---------|-----------|
| 1 | `.mk-glass` + `.mk-glass-1` | List rows, chips, nested interiors | Subtle slab, hairline border |
| 2 | `.mk-glass` + `.mk-glass-2` | Pills, standard widget cards | Bubble glass: dome sheen, inner relief |
| 3 | `.mk-glass` + `.mk-glass-3` | Alert shells, hero panels (one per widget) | Deep prism, floating shadow |

- **One dominant level per widget.** Levels encode importance; mixing them
  randomly is exactly the incoherence this system removes.
- The surface stacks are self-tinted (they darken/lighten with their own
  layers), so glass reads over any game footage — never put naked text on
  transparent background; put it on a level.
- CPU: each glass element costs one `backdrop-filter` pass. Prefer one glass
  level per widget region; do not nest glass in glass (rows inside a card use
  level 1 *without* stacking blur — reuse the card's blur by nesting on it).
- Pseudo-elements are reserved: `::before` = glow layer, `::after` = sweep
  layer (mk-motion.css). Primitives never use them.

## 5. Primitives — how to treat each

| Primitive | Do | Don't |
|-----------|----|-------|
| `.mk-glass` + level | Compose as the widget shell; add padding via spacing tokens | Don't add colors, shadows or pseudo-elements on top |
| `.mk-badge` (+ `-cream`/`-purple`, `-overhang`) | Short uppercase labels; overhang on pills/cards | Don't use for sentences; don't add shadows or letter-spacing |
| `.mk-stat` (+ `-value`/`-label`) | Big number + short label | Don't put in row flow with `.mk-row`; don't animate width |
| `.mk-row` (+ `-lead`/`-label`/`-value`) | List entries (last-N, tops) | Don't use as a layout container for arbitrary blocks |
| `.mk-progress` (+ `-v`/`-h`, `.mk-progress-fill`) | Goal bars; set --mk-progress-value (0–100, unitless) | Don't set fill width/height directly — the fill scales with transform |
| `.mk-pill` (+ `-icon`/`-text`) | The 189×50 counter pill (frozen size) | Don't change its dimensions; don't add hover states (static on stream) |
| `.mk-alert` (+ `-spine`/`-body`/`-title`/`-sub`) | Alert shell; tint per event via `--mk-tint` | Don't stack more than one visible alert; don't put spine colors inline |
| `.mk-avatar` / `.mk-monogram` | Avatar image or initials fallback (compose both: `mk-avatar mk-monogram`) | Don't add per-widget avatar styles |
| `.mk-icon` (+ `-sm`) | Wrap registry icons on the 24px grid | Don't add emoji or ad-hoc SVG art |

Progress value is a **unitless 0–100 number** (matching `swc:goal.*.percent`):

```html
<div class="mk-progress mk-progress-v" style="--mk-progress-value: {{swc:goal.followers.percent}}">
  <div class="mk-progress-fill"></div>
</div>
```

## 6. Iconography

**Choice (T18): hand-authored, offline, vendored in `design/icons/`.** The
shapes are hand-authored reinterpretations in the **Font Awesome Free visual
style** (solid weight, chunky silhouettes) — no Font Awesome artwork is
vendored, so no third-party license attaches to the shipped files. If exact
Font Awesome Free SVGs are ever swapped into `design/icons/`, keep this
attribution line in the product docs:

> Icons: Font Awesome Free (https://fontawesome.com), © Fonticons, Inc., CC BY 4.0.

Rules:

- **One grid:** every icon is `viewBox="0 0 24 24"` (a single 24px grid).
- **One weight:** solid fill shapes, no outline/stroke variants, no mixing
  icon families and never emoji as icons.
- **Fill rule:** icons paint `fill="currentColor"` — they inherit `--mk-tint`
  via `.mk-icon`. Never hardcode an icon color.
- **Sizes:** `.mk-icon` (24px, the grid) or `.mk-icon-sm` (16px); never
  stretch an icon outside the grid.
- **Usage:** inline the sprite once per document (see `design/preview.html`),
  then `<svg class="mk-icon"><use href="#mk-i-NAME"/></svg>`. Decorative icons
  are `aria-hidden`; informative icons need a text label next to them.

| Icon id | Meaning | Use for |
|---------|---------|---------|
| `mk-i-paw` | Follow | Last follower, follow alerts, goal-followers |
| `mk-i-moon` | Sub / subscriber | Last subscriber, sub alerts, subs lists |
| `mk-i-star` | Donor / top supporter | Last donor, donor lists, donation alerts |
| `mk-i-gift` | Gift | Gifted subs, gifter lists |
| `mk-i-bolt` | Kicks / energy | Kicks counters, goal-stream-kicks |
| `mk-i-gem` | Gem / premium accent | Free accent, not tied to an event |
| `mk-i-sparkle` | Sparkle / accent | Twinkle accents on pills and goal bars |
| `mk-i-heart` | Support / like | Donation/support variants |
| `mk-i-ticket` | Redeem | Redeem alerts, reward ledger |
| `mk-i-megaphone` | Host / raid | Host alerts |
| `mk-i-shield` | Moderation | Mod actions, moderation log |
| `mk-i-user` | User | Names, viewer mentions |
| `mk-i-user-slash` | Ban | Bans, timeouts |
| `mk-i-chat` | Chat | Chat overlay |
| `mk-i-poll` | Poll | Poll overlay |
| `mk-i-pin` | Pinned | Pin banner |
| `mk-i-medal` | Top / leaderboard | Top donors/gifters podium |
| `mk-i-flame` | Hype / streak | Session highlights |
| `mk-i-eye` | Viewers | Viewers counter |
| `mk-i-clock` | Uptime | Uptime counter |

Adding an icon: hand-author the 24px solid shape, register it in
`icons/registry.json`, add the per-icon SVG **and** the `mk-i-*` symbol in
`icons/mk-icons.svg` (tests enforce both).

## 7. Motion language

**What animates:** entrances (fade/rise), attention (pop/glow), milestones
(flash), polish (sweep), ambience (twinkle). **What never animates:** layout
properties (width/height/top/left) — transform/opacity only, so OBS stays at
~0% idle CPU.

| Class | Plays | Duration | When to use |
|-------|-------|----------|-------------|
| `.mk-fade` | opacity | `--mk-dur-base` | Quiet entrances, text swaps |
| `.mk-rise` | opacity + translateY | `--mk-dur-base` | Cards entering a stack |
| `.mk-pop` | scale (spring) | `--mk-dur-slow` | Alert cards, counters hitting a milestone |
| `.mk-flash` | opacity flicker | `--mk-dur-base` | Goal reached, new top donor |
| `.mk-glow` | `::before` glow bloom | `--mk-dur-slow` | Attention layer under pop |
| `.mk-sweep` | `::after` sheen pass | `--mk-dur-slower` | Reveal polish on slabs |
| `.mk-twinkle` | scale/opacity loop | `--mk-dur-loop` | Sparkle accents only (sparingly) |

**Restart contract — the `.swc-anim` mechanic.** One-shot classes are inert
until the element carries `swc-anim`. The widget runtime bridge restarts the
animation by removing the class, forcing a reflow, and adding it back
(`data-swc-anim="<hook>"` elements get this automatically per hook). For a
static entrance with no bridge, put `swc-anim` in the markup's class list.

**Composition:** one element-motion class per element (pop/rise/fade/flash
share the element's `animation` slot) — nest elements to combine. Layer
motions (glow, sweep) compose with any single element motion and with each
other. Durations/easings come from motion tokens; never hardcode timing.

**Reduced motion:** `mk-motion.css` neutralizes the whole set under
`prefers-reduced-motion: reduce` — content appears immediately. Do not add
un-guarded animations elsewhere.

## 8. Accessibility on stream backgrounds

- **Contrast:** text sits on glass levels whose stacks are self-tinted; use
  `--mk-text` (cream) on glass and `--mk-on-accent` (abyss) on cream/orchid
  fills. After any transparency change, re-check contrast — the stream behind
  is unknown and can be bright.
- **Scrim rule:** small text (`--mk-font-size-sm` and below) over a busy area
  must sit on level-2/3 glass, never on transparent background.
- **Text shadow:** `--mk-text-shadow` is part of legibility on glass; keep it.
- **Don't rely on color alone:** pair tint differences with labels, rank
  numbers, or icons (event tints are decorative reinforcement).
- **Icons:** decorative = `aria-hidden`; informative = adjacent text label.
- **Motion:** reduced-motion is handled centrally (section 7); keep it that way.
- **Focus/interaction:** widgets are display-only on stream (no hover states on
  pills — static by design). Interactive surfaces (the app UI) keep visible
  keyboard focus.

## 9. Logo state guide (`marca/logo/*.png`)

The mark is the cat-mask silhouette with negative-space eyes, forehead diamond
and nose dot. Six states = field × mark pairing; the mark always contrasts its
own field.

| State | Field | Mark | Use for |
|-------|-------|------|---------|
| `1.png` | cream | deep purple | Light/warm surfaces: merch, docs, light web pages |
| `2.png` | orchid | deep purple | Soft brand surfaces: playful banners, pastel cards |
| `3.png` | brand purple | deep purple | Brand-color fields: purple thumbnails, banners |
| `4.png` | deepest purple | cream | **Primary dark state:** app chrome, OBS overlays, dark stream assets (max contrast) |
| `5.png` | deepest purple | orchid | Dark surfaces wanting the accent glow (alerts, highlights) |
| `6.png` | deepest purple | brand purple | Dark surfaces wanting a quiet/tonal mark (watermarks) |

Rules: pick the state whose **field** matches your background family; never
recolor the mark; never place a cutout state (`1`–`3`) on arbitrary footage —
their negative-space eyes swallow the background. On stream, prefer `4`/`5`
with their own field chip, or the monogram primitive for tiny sizes.

## 10. How to build a new widget in 5 steps

1. **Scaffold** the package (`widget.json`, `index.html`, `style.css`) with the
   frozen widget size; load the three stylesheets in order (or inline at
   compile time).
2. **Compose primitives** — pick the glass level, then build from
   `.mk-pill` / `.mk-alert` / `.mk-stat` / `.mk-row` / `.mk-progress` /
   `.mk-badge` / `.mk-avatar`. No ad-hoc styles beyond layout and sizing.
3. **Bind data** — put `{{swc:...}}` tokens in text nodes or token-rendered
   `data-*` attributes; progress via `--mk-progress-value` (unitless 0–100);
   keep formatting outside bridge-owned nodes (the bridge rewrites token
   buckets per render).
4. **Icons and accent** — registry icons through `.mk-icon`; per-event or
   per-widget accents by overriding `--mk-tint` (never per-element colors).
5. **Motion and checks** — add motion classes (restartable via `data-swc-anim`
   or static `swc-anim`), verify contrast over a bright scene, confirm reduced
   motion, and diff against `design/preview.html` for visual coherence.

## 11. Enforcement

`tests/design/` locks the system: every documented token is defined and vice
versa; raw hex lives only in `mk-design-system.css`; primitives are
color-free and pseudo-free; every icon is on the 24px grid with `currentColor`;
motion is transform/opacity-only with reduced-motion guards. If a test breaks,
the design system is drifting — fix the drift, not the test.
