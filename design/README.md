# design/ — MakroZai Design System

The professional design foundation for every MakroZai widget: token layer,
composable primitives, motion set, icon registry, and a visual preview.
Adapted from EinUI "Liquid Glass" (https://ui.eindev.ir/) to vanilla
HTML/CSS/JS served into OBS Browser Sources (transparent backgrounds, low CPU).

| File / folder | Role |
|---------------|------|
| `mk-design-system.css` | Token layer — the only place colors are defined. Theming = overriding variables. |
| `mk-primitives.css` | Composable primitives (glass, badge, stat, row, progress, pill, alert, avatar, icon). |
| `mk-motion.css` | Animation set (pop/sweep/glow/fade/rise/flash/twinkle) on transform/opacity, restartable via `.swc-anim`. |
| `icons/` | Vendored offline **Phosphor Fill** icon registry (MIT): per-icon SVGs + `mk-icons.svg` sprite + `registry.json`, 256px grid, solid `currentColor` shapes; animated by `mk-motion` (twinkle/pop). |
| `preview.html` | Visual reference: every primitive, depth level, icon and motion in one page. |

## Load order

Widgets (and the preview) load the stylesheets in this exact order:

```html
<link rel="stylesheet" href="mk-design-system.css">
<link rel="stylesheet" href="mk-primitives.css">
<link rel="stylesheet" href="mk-motion.css">
```

Compiled widgets inline these files (self-contained rule — no CDN, no network
at runtime) and inline the icon sprite from `icons/mk-icons.svg` before use.

## Rules of the folder

- Raw hex colors live only in `mk-design-system.css`; everything else consumes
  `--mk-*` tokens (enforced by `tests/design/`).
- Primitives never use `::before`/`::after` — those are reserved for motion
  layers (glow, sweep).
- Icons paint with `currentColor` on a 24px viewBox; add icons to
  `icons/registry.json` and both the per-icon file and the sprite symbol.

Full guidance: [`../docs/design-system.md`](../docs/design-system.md).
