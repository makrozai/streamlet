---
name: makrozai-design-system
description: "Trigger: MakroZai design system, widget styling, new widget design, refactor widget visuals, design tokens, mk- classes, glass primitives, widget icons. Build OBS widget UI from the MakroZai design system."
license: Apache-2.0
metadata:
  author: "stream-widgets-connector"
  version: "1.0"
---

## Activation Contract

Load before any work that creates or modifies widget markup, styles, icons,
motion, or design tokens in this repo (new widget packages, refactors of the
pack, app preview/designer styling).

## Hard Rules

- Styles come from `design/mk-design-system.css` (tokens) +
  `design/mk-primitives.css` (classes) + `design/mk-motion.css` (motion), in
  that order. Primitives are composed, not restyled.
- No ad-hoc colors: every color is a `--mk-*` token. Raw hex lives only in
  `mk-design-system.css`; `tests/design/` enforces this.
- Icons come only from `design/icons/` (`mk-i-<name>`, 24px grid,
  `currentColor`, sized by `.mk-icon`). No emoji, no hand-drawn inline SVG art.
- Motion comes only from `mk-motion.css` classes; one-shot classes animate
  under `.swc-anim` (bridge-restartable), keyframes use transform/opacity only.
- Widget sizes stay at their spec dimensions (e.g. pill 189x50). Theming =
  overriding `--mk-*` variables, never rewriting primitives.

## Decision Gates

| Need | Use |
|------|-----|
| Widget shell | `.mk-pill` (counters) or `.mk-glass` + level 2/3 (panels) |
| Importance depth | `.mk-glass-1` rows, `-2` default, `-3` one hero/alert per widget |
| Label chip | `.mk-badge` cream default, purple variant, `-overhang` on shells |
| Goal/progress | `.mk-progress-v` / `-h` with unitless `--mk-progress-value` (0-100) |
| Per-event accent | Override `--mk-tint` (see `--mk-tint-*` family), not per-element colors |
| Entrance vs attention | `mk-rise`/`mk-fade` entrance, `mk-pop`+`mk-glow` attention, `mk-flash` milestone |

## Execution Steps

1. Read `docs/design-system.md` sections needed (primitives, icons, motion).
2. Compose the widget from primitives at the right glass level.
3. Bind `{{swc:...}}` tokens in text nodes or token-rendered `data-*`
   attributes; keep formatting outside bridge-owned nodes.
4. Add icons via `mk-i-*` and accents via `--mk-tint` overrides.
5. Add motion classes; wire `data-swc-anim` hooks or static `swc-anim`.
6. Check contrast over a bright background and reduced-motion behavior;
   compare against `design/preview.html`.

## Output Contract

Return: files changed, primitives/tokens/icons used, motion classes and their
restart source (bridge hook or static), and any token or primitive the design
system was missing (propose it; do not fork it inline).

## References

- `docs/design-system.md` — the manual (tokens, theming, glass depth, icon
  rules, motion language, accessibility, logo states, 5-step recipe).
- `design/README.md` — folder map and stylesheet load order.
- `design/preview.html` — visual reference of every primitive, icon, motion.
- `design/icons/registry.json` — icon names, aliases, attribution.
