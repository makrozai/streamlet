# Designer redesign + liquid-glass shell — Design

Date: 2026-11-30
Status: proposed (awaiting owner approval)
Scope: app shell UI (`src/ui`, `electron/`), widget pack, docs. No platform/connector changes.

## Intent and why

The engine works (T1–T21), but the Designer screen is confusing and the shell
looks dated. The owner wants: pick a widget first, see its OBS URL and a live
preview immediately, edit its custom fields and Save to recompile, replace its
template with validation that explains failures, read per-widget docs in-app,
and make the whole UI attractive (EinUI-style liquid glass) with motion.

Add the missing **subscribers goal bar** (`goal-subs`); the catalog already has
`swc:goal.subs.{current,target,percent,remaining}`.

## Goals

- G1 Add a `goal-subs` widget, identical in shape to `goal-followers`.
- G2 Designer is widget-first: a widget list, then a detail view.
- G3 One widget instance per type, with a **fixed, app-owned id** (no user input).
- G4 Every built-in widget is **precompiled** so its URL + preview exist at once.
- G5 Detail view shows, top to bottom: OBS URL + Copy, live preview, custom
  fields + Save (recompile), template upload + validation, per-widget docs.
- G6 Uploading a broken template is **rejected with a clear, specific reason**.
- G7 Per-widget docs are generated from a single source of truth (offline, accurate).
- G8 Whole shell re-skinned to MakroZai liquid glass using **Web Awesome +
  Motion**, self-hosted, no React/bundler.

## Non-goals

- Multiple instances per widget type.
- A drag-and-drop design editor.
- New platforms, new `swc:` tokens, cloud/publish changes.
- React/Next/Tailwind/shadcn in the renderer.

## Anti-goals

- A UI that requires a build step or network at runtime.
- A doc that can drift from the actual catalog/manifest.
- Losing an uploaded template on restart or config save.

## Constraints

- Offline, `sandbox: true`, `contextIsolation: true`, renderer on `file://`.
  Verified in Electron 45: ES module scripts and CSS load from `file://` under
  sandbox (probe: module executed, CSS var resolved), so a vendored web-component
  library works without a custom protocol.
- The compiler stays pure; storage stays in `node:sqlite` settings + userData.
- `swc:` catalog and binding behavior are frozen; `manifest.variables ===
  type.requiredVariables` stays true for packages.
- Existing tests stay green; new behavior gets tests.

## Approaches considered

| Approach | Verdict |
|----------|---------|
| EinUI literal (React + Next + Tailwind + Radix/shadcn) | Rejected: forces a bundler + framework into a deliberately vanilla, sandboxed renderer; network/offline conflict. |
| Pico CSS + Alpine.js + Motion (plain CSS + IIFE) | Viable fallback: zero architecture risk, but fewer ready components; we hand-build dialogs/tabs. |
| **Web Awesome + Motion, self-hosted, MakroZai glass theme** | **Chosen.** 50+ accessible web components, framework-free, offline-vendorable; Motion for springs/layout. No React, no bundler. Theming via `--wa-*` vars + `::part`. |
| Pure vanilla + Motion | Max control, least reuse; rejected as the primary path. |

Decision: **Web Awesome + Motion**, vendored under `src/ui/vendor/` (Web Awesome
`dist-cdn` for no-build use; Motion global build), themed with the existing
`design/` tokens. This is delivered in Phase 2; Phase 1 does the functional
restructure on the current CSS so we do not style twice.

## Decisions (owner)

1. **One widget per type, fixed id.** No user-editable ids.
2. **In-app generated docs** per widget.
3. **Functional first, reskin after.**

## Functional design

### Widget catalog and fixed ids

Add `goal-subs` to `WIDGET_TYPES` and a built-in package `widgets/goal-subs/`
(same markup as `goal-followers`, tokens `swc:goal.subs.*`, badge "META DE
SUBS"). Fixed id per type (clean slug, not the `pill-`/type string):

| Type | Fixed widget id | Built-in package |
|------|-----------------|------------------|
| `pill-last-follower` | `last-follower` | `stream-pill-follower` |
| `pill-last-subscriber` | `last-subscriber` | `stream-pill-subscriber` |
| `pill-last-donor` | `last-donor` | `stream-pill-donor` |
| `goal-followers` | `goal-followers` | `goal-followers` |
| `goal-stream-kicks` | `goal-kicks` | `goal-stream-kicks` |
| `goal-subs` (new) | `goal-subs` | `goal-subs` (new) |
| `alert-box` | `alert-box` | `alert-box` |
| `last-n-lists` | `last-lists` | `last-n-lists` |
| `top-donors` | `top-donors` | `top-donors` |
| `session-counters` | `session-counters` | `session-counters` |
| `viewers-uptime` | `viewers` | `viewers-uptime` |
| `chat-overlay` | `chat` | `chat-overlay` |
| `poll-overlay` | `poll` | `poll-overlay` |
| `pin-banner` | `pin-banner` | `pin-banner` |
| `redeem-moderation` | `redeem-moderation` | `redeem-moderation` |
| `custom` | `custom` | none (requires an uploaded template) |

A single tested helper `widgetIdForType(type)` owns this map (bijective over the
types; `custom` maps to `custom`). The URL is `<base>/w/<fixedId>`.

### Design source persistence (new)

Today only the compiled HTML is stored; the source lives in the renderer. With
uploaded templates we must persist the source so config-save and restart
recompile the same design.

- New per-widget source dir: `userData/designs/<fixedId>/{index.html,style.css?,widget.js?,widget.json}`.
- Resolution order for a widget's source: override dir if present, else the
  built-in package (`widgets/<pkg>/`).
- Uploading a template writes the override dir (after validation succeeds).
- A "Reset to built-in" action deletes the override dir.

Tests cover resolution order, atomic write (write to temp then rename), and
reset.

### Precompile lifecycle

- On app start (after `createApp`), and when the Designer opens, compile every
  built-in type once under its fixed id, using the saved instance config
  (`widget.<id>.config`) so text/goal overrides apply. Idempotent.
- A widget is always servable at `/w/<id>` with a live preview; selecting it in
  the Designer never needs a manual Compile step.

### Designer flow (Phase 1, current styling)

Two regions (a left list + right detail, or list → detail on narrow width):

1. **Widget list**: one card per type — name, one-line description, size, and a
   static preview thumbnail (the compiled `/w/<id>` in a small iframe, or a
   screenshot fallback). Selecting a card loads the detail.
2. **Detail**:
   - **OBS URL** in a copyable field with a Copy button (prominent, first).
   - **Live preview** iframe of `/w/<id>` (always visible).
   - **Custom fields**: goal target + counting mode (goal widgets) and every
     `data-mk-text` slot with its declared label; Save writes
     `widget.<id>.config` and recompiles live (same URL).
   - **Template**: shows the source (built-in or override), a "Replace template
     (folder)…" button and a "Reset to built-in" button; on upload, validate and
     persist, then recompile.
   - **Docs**: a button opening the per-widget docs view.

### Validation and errors

Reuse the compiler's typed issues and add a central explanation map
(`src/ui/errors.ts`): each code → `{ title, why, fix }` in plain language, with
the exact field named. Codes: `invalid_json`, `invalid_shape`, `unknown_type`,
`invalid_size`, `unknown_variable`, `invalid_config`, `no_design`, plus token
and `data-swc-anim` issues. The template upload and the detail view render these
inline (not a generic "error"), and the docs view documents the common ones.

### Per-widget docs (single source of truth)

A generator `src/ui/widget-docs.ts` builds, per type, a docs model from
`WIDGET_TYPES` + `variableGuide` + the built-in manifest (`config.texts`,
`config.goal`) + the import-guide rules: what it shows, size, required tokens
with where to place them, the exact files to upload, a `widget.json` example, the
text slots, goal config, and common errors with fixes. The app renders it in a
modal/screen. `custom` gets a generic "bring your own design" doc. A test
asserts every type has docs and that the documented tokens equal the type's
required variables.

## UI library and theming (Phase 2)

- Vendor Web Awesome (`dist-cdn`) and Motion (global) under `src/ui/vendor/`,
  committed; `copy-shell-assets.cjs` copies them into `dist`. Use a local base
  path; no runtime network.
- Theme to MakroZai liquid glass: map `--wa-*` to `design/` tokens, restyle
  `::part` for glass surfaces, add the existing `mk-motion` easing. Components:
  `wa-button`, `wa-card`, `wa-dialog`, `wa-drawer`, `wa-tab-group`, `wa-input`,
  `wa-select`, `wa-switch`, `wa-badge`, `wa-progress-bar`, `wa-tooltip`,
  `wa-callout`. Motion drives one orchestrated entrance and state-change motion
  (not scattered effects).
- Add a strict CSP now that the renderer loads vendored scripts.

## Data model / IPC changes

- `settings`: unchanged shape; `widget.<id>.config` keyed by fixed id.
- `userData/designs/<id>/`: new source overrides.
- IPC:
  - `swc:widgets` → `[{ type, fixedId, name, description, size, url, hasOverride }]`.
  - `swc:widgetDetail({ id })` → `{ source, designSystem, config, textSlots, goal, url }`.
  - `swc:replaceWidgetDesign({ id, files, designSystem })` → validate + persist + compile.
  - `swc:resetWidgetDesign({ id })` → delete override + recompile from built-in.
  - `swc:saveWidgetConfig({ id, config })` → main reads the resolved source and recompiles.
  - Keep `swc:compileDesign` for the legacy/advanced path or retire it.

## Testing strategy

- `goal-subs` compiles, binds `swc:goal.subs.*`, passes design-conformance + bundle-size.
- `widgetIdForType` maps every type; ids are unique and stable.
- Source resolution + atomic write + reset.
- Precompile produces a servable widget for every built-in type.
- `saveWidgetConfig` recompiles from the resolved source (override and built-in).
- Template upload rejects each error code with the mapped explanation.
- Widget docs: every type has docs; documented tokens equal required variables.
- End-to-end (Playwright, when available): open Designer, pick a widget, see URL
  + preview, save a config, upload a broken template and see the reason, upload a
  valid one and see it compile.

## Phasing (work units)

- **Phase 1 — functional (no reskin):**
  1. `goal-subs` widget + type + tests.
  2. Fixed-id map + design-source persistence + precompile + IPC + tests.
  3. Designer list/detail restructure on current CSS (URL, preview, config+Save,
     template upload/reset) + error map + tests.
  4. Per-widget docs generator + in-app docs view + tests.
  5. Docs updates (README/import guide) + differential checks.
- **Phase 2 — reskin:**
  6. Vendor Web Awesome + Motion + CSP + theme tokens.
  7. Rebuild shell (nav, widget list, detail, modals) with Web Awesome + Motion.
  8. Accessibility pass + visual polish.
- **Phase 3 — close:** full docs, OBS visual pass (owner).

## Risks and mitigations

- **Web Awesome theming depth.** Shadow DOM may resist the glass look. Mitigation:
  theme via `--wa-*` + documented `::part`s; if a component cannot be themed,
  compose it from our glass primitives instead.
- **Vendored size.** `dist-cdn` is bundled; keep it out of the installer bloat by
  copying only what is used and measuring the installer size.
- **file:// module loading.** Verified working; if a future Electron change
  breaks it, fall back to a custom `app://` protocol (contained change).
- **Overwriting user templates.** Atomic writes + explicit reset + never silently
  discard a failed upload.

## What's left to the builder

- Exact `::part` theming list per Web Awesome component (iterate visually).
- Whether to keep `swc:compileDesign` or fully retire it.
- The app icon (`.ico`) for the installer — unrelated, still open.

## Revision 2 — owner mockup review (2026-11-30)

The owner reviewed the navigable mockup and confirmed these changes; this
section supersedes the earlier scope where it differs.

- **Per-event alerts.** Replace the single combined `alert-box` with six types
  and packages: `alert-follow`, `alert-sub`, `alert-gift`, `alert-donation`,
  `alert-redeem`, `alert-host` (480×160 each; fixed ids = type). Each carries
  only its event's tokens and text slots (e.g. `alert-sub`: `swc:on.sub`,
  `swc:last_sub.*`; `alert-gift`: `swc:last_gift.*`; `alert-donation`:
  `swc:last_donor.*`; `alert-redeem`: `swc:last_redeem.*`; `alert-host`:
  `swc:last_host.*`). The combined `alert-box` is retired.
- **Template = HTML/CSS/JS only.** The user uploads `index.html` (+ optional
  `style.css`, `widget.js`); **no `widget.json` required**. The app supplies the
  type (selected widget), the text slots (from `data-mk-text`, label = element
  text), the goal (from `swc:goal.*` tokens) and the design-system flag. An
  optional `widget.json` may still override defaults for advanced use.
- **Size is intrinsic.** Measure the design (render in a same-origin iframe
  without running its `widget.js`, read `scrollWidth`/`scrollHeight`) and show
  it read-only as the OBS recommendation. Honor optional
  `--widget-width`/`--widget-height` CSS vars when present. No editable size.
- **`config.options` (new).** Per-widget display options in
  `widget.<id>.config.options`, validated against a per-type option schema,
  injected into the compiled widget (e.g. `window.swc.config`) and read by
  `widget.js`. Chat: `excludedUsers` (default `streamelements, botrix,
  nightbot, streamlabs`), `maxMessages`, `showBadges`, `showColors`,
  `hideCommands`. Alerts: `durationSeconds`.
- **Goals are per widget.** Remove the global goal targets from Settings; each
  goal widget owns its target + mode (already supported by the per-instance
  goal config). Global Settings keeps keyword rules (they highlight chat and
  fire `swc:on.keyword`) and app preferences.
- **Layout.** Widgets are grouped (Pills, Metas, Alertas, Listas y rankings,
  Estadísticas, Chat e interacción, Moderación y fijados) and **collapsed by
  default**; the list shows only the widget name; **preview + settings side by
  side**; glass cards only for the URL hero and the preview; icons for actions
  (copy, upload, reset, docs, save, close); everything in **Spanish**.
- **Theme.** Solid dark background `#0c0416` (no gradient), higher glass/text
  contrast; editable inputs use a darker fill (`#06010c`) with a visible border
  so they never blend into the background.
