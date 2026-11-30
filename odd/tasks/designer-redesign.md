# Feature: Designer redesign + liquid-glass shell

Objective: ship the approved design in `docs/superpowers/specs/2026-11-30-designer-redesign-design.md` — widget-first Designer, fixed app-owned ids, precompiled previews, config+Save recompile, validated template upload, in-app per-widget docs, the `goal-subs` goal bar, and a Web Awesome + Motion liquid-glass shell. Branch: `feat/kick-widget-engine`. Delivery: `ask-on-risk`. Test runner: `npm test` (vitest) + `npm run typecheck`; packaged smoke via `npm run dist` + `--smoke`.

## Specs

- **S1 — Subscribers goal bar.** Verbatim: "hay barra de meta de seguidores y de kicks falta de meta de suscriptores". Add `goal-subs` (clone of `goal-followers`, tokens `swc:goal.subs.*`, moon icon, badge "META DE SUBS"). Checks: compiles, binds `goal.subs.*`, design-conformance + bundle-size pass.
- **S2 — Fixed app-owned ids.** Verbatim: "este link ahora se genera con un id, no debemos permitir eso, crea un id correcto para cada widget que no se altere por el usuario". One instance per type; `widgetIdForType(type)` maps to a clean slug (e.g. `pill-last-follower`→`last-follower`); URL `<base>/w/<id>`; the id is never user-editable.
- **S3 — Precompiled from the start.** Verbatim: "que este ya compilado todo, asi se vea el preview tambien desde el principio". Every built-in is compiled under its fixed id on start/Designer open; URL + live preview exist immediately; no manual Compile.
- **S4 — Template replace with persistence.** Verbatim: "una seccion para subir el template del widget... si quiero alterar el diseño". Upload (folder) persists to `userData/designs/<id>/`; resolution = override else built-in; survives Save + restart; "Reset to built-in" removes the override.
- **S5 — Config + Save recompiles.** Verbatim: "abajo debe aparecer los campos custom que tiene el widget para poder modificarlo y al yo quere modificarlo debo darle en el boton guardar para que se vuelva a compilar y se vea correctamente en la preview y el enlace". Detail view lists goal + text slots; Save writes `widget.<id>.config` and recompiles live at the same URL.
- **S6 — Validated uploads with reasons.** Verbatim: "debe validarse y brindar error si en caso el diseño nuevo subido del widget este mal construido o de error e informar porque pasa". Each typed issue maps to a plain-language why + fix; broken templates are rejected and never persisted.
- **S7 — In-app per-widget docs.** Verbatim: "que ahi mismo me lleve a la documentacion de ese widget para saber que archivos debo subir exactamente y como hago que mi nuevo diseño funcione correctamente". Docs generated from `WIDGET_TYPES` + `variableGuide` + the built-in manifest + import rules; every type documented; `custom` gets a generic guide.
- **S8 — Liquid-glass shell.** Verbatim: "para toda la ui de nuestra app usemos esta libreria o buscar una similar... con animaciones y que se vea atractiva". Web Awesome (`dist-cdn`) + Motion, self-hosted offline, themed to MakroZai glass; strict CSP; one orchestrated motion moment.

## Tasks

| ID | Scope | Specs | Route | Status | Commit |
|----|-------|-------|-------|--------|--------|
| T1 | `goal-subs` widget package + type + conformance/bundle tests | S1 | inline | done | 4ecee0f |
| T2 | `widgetIdForType` fixed-id map + tests | S2 | inline | done | 67bcdf2 |
| T3 | Design-source persistence (`userData/designs/<id>`), resolution, atomic write, reset + IPC + tests | S4 | inline | partial (store done; IPC wiring in T5) | 3006c71 |
| T4 | Precompile every built-in under its fixed id on start/Designer open + tests | S3 | inline | pending | — |
| T5 | Designer list/detail restructure (URL+Copy, preview, config+Save, template upload/reset) + error map + tests | S5,S6 | inline | pending | — |
| T6 | Per-widget docs generator + in-app docs view + tests | S7 | inline | pending | — |
| T7 | Docs updates (README/import guide) + differential checks | S1-S7 | inline | pending | — |
| T8 | Vendor Web Awesome + Motion + strict CSP + glass theme tokens | S8 | inline | pending | — |
| T9 | Rebuild shell (nav, list, detail, modals) with Web Awesome + Motion | S8 | inline | pending | — |
| T10 | Accessibility + visual polish | S8 | inline | pending | — |
| T11 | Final docs + owner OBS visual pass | S1-S8 | inline | pending | — |

Route evidence: inline — sequential single-session work, no Writer trigger (no parallel independent units in one turn, context under backstop). Long installs/builds may use per-action delegation per routing rules.

## Log

- **L1 (2026-11-30):** Owner requested the redesign (verbatim): "primero hay barra de meta de seguidores y de kicks falta de meta de suscriptores. segundo, todos los widgets estan bien sin embargo la interfaz es muy complicada, quiero que en la seccion de designer, al abrir primero tenga que seleccionar un widget con el que quiero trabajar... en la interfaz me debera aparecer principalmente el link para copiar en el navegador, este link ahora se genera con un id, no debemos permitir eso, crea un id correcto para cada widget que no se altere por el usuario. que este ya compilado todo, asi se vea el preview tambien desde el principio. abajo debe aparecer los campos custom que tiene el widget para poder modificarlo y al yo quere modificarlo debo darle en el boton guardar para que se vuelva a compilar y se vea correctamente en la preview y el enlace. que haya tambien dentro una seccion para subir el template del widget, es decir si quiero alterar el diseño y tambien necesito que hagas una documentacion completa de todo. quiero que ahi mismo me lleve a la documentacion de ese widget para saber que archivos debo subir exactamente y como hago que mi nuevo diseño funcione correctamente con el widget. esto debe validarse y brindar error si en caso el diseño nuevo subido del widget este mal construido o de error e informar porque pasa. la interfaz debe ser intuitiva, pueden ser varias vistas para un proceso, pueden tener modales etc. puedes investigar skills para mejorar la usabilidad de toda la interfaz. tambien para el diseño de nuestra interfaz esta horrible quiero que para toda la ui de nuestra app usemos esta libreria o buscar una similar https://ui.eindev.ir/ con animaciones y que se vea atractiva."
- **L2 (2026-11-30):** Research: EinUI is React+Next+Tailwind+Radix (would force a framework into the vanilla sandboxed renderer). Probed Electron 45: ES modules + CSS load from `file://` under sandbox (so a vendored web-component lib works without a custom protocol). Chosen **Web Awesome (Shoelace's successor) + Motion**, self-hosted; Pico+Alpine considered as fallback; EinUI-literal and DaisyUI rejected for architecture cost. Owner decisions: (1) one widget per type, fixed id; (2) in-app generated docs; (3) functional first, reskin after. Design doc approved (`docs/superpowers/specs/2026-11-30-designer-redesign-design.md`).

## Revision 2 — final scope (2026-11-30)

Owner approved the navigable mockup (`docs/mockups/designer-mockup.html`) after
several iterations; the spec's "Revision 2" section records the final decisions.
Updated work units (replace the earlier T5–T11 scope):

| ID | Scope | Specs |
|----|-------|-------|
| T4 | Precompile every built-in under its fixed id on start/Designer open | S3 |
| T5 | Designer list/detail: grouped+collapsed list, URL+copy, real previews, settings (per-widget texts + goal), Save-when-dirty, template upload/reset, docs | S2,S5,S6 |
| T6 | Per-widget docs generator + in-app docs view | S7 |
| T7 | Docs updates (README/import guide) + differential checks | S1–S7 |
| T8 | `config.options` engine: schema/validation + compile injection + chat widget.js (excludedUsers, maxMessages, showBadges, showColors, hideCommands) + alert durationSeconds | S5,S6 |
| T9 | Six per-event alert packages/types (retire `alert-box`); goals per widget (remove global goal settings; Settings = keyword rules + prefs) | S1,S5 |
| T10 | Manifest-less compile (type + measured size + derived texts/goal) + auto-size measurement + optional `--widget-width/--widget-height` | S4,S5 |
| T11 | Vendor Web Awesome + Motion + strict CSP + glass tokens | S8 |
| T12 | Rebuild shell: solid dark theme, glass, grouped list, grouped settings, modals, motion | S8 |
| T13 | Accessibility + polish + owner OBS pass | S8 |

- **L3 (2026-11-30):** Mockup approved. Final decisions (see spec Revision 2): six per-event alerts (retire combined); template = HTML/CSS/JS only, no required `widget.json`; size auto-measured (+ optional CSS override); `config.options` for display options (chat exclusions/max/badges/colors/hide commands; alert duration); goals per widget (remove global); grouped+collapsed widget list showing only names; preview+settings side by side; glass only on URL+preview; icons; Spanish UI; solid dark `#0c0416` background with darker inputs (`#06010c`) + visible borders. Implementation proceeds T4 → T13.
- **L4 (2026-11-30):** T8 (part 1) — `config.options` schema landed. `WidgetInstanceConfig.options`, parse/serialize in `widget-config.ts`, and `src/ui/widget-options.ts`: per-type option defs (chat `excludedUsers`/`maxMessages`/`hideCommands`/`showBadges`/`showColors`; alerts `durationSeconds`), `normalizeWidgetOptions` (clamp/drop invalid), `resolveWidgetOptions` (defaults merged). 8 new tests; **736/736** + typecheck. Next: inject resolved options into the compiled widget (`window.swc.config`) + chat `widget.js` filtering, then T4 precompile, T5 Designer, T9 alerts/goals, T10 manifest-less/auto-size, T11/T12 reskin.
- **L5 (2026-11-30):** T8 (part 2) — options injection + chat filtering. `compileWidget` injects `<script type="application/json" id="swc-config">` (escaped) before the design's `widget.js` when `instanceConfig.options` is non-empty; option-less widgets stay byte-identical (`designSystem:false` guarantee intact). Chat `widget.js` reads `#swc-config` and filters: `excludedUsers` (default streamelements/botrix/nightbot/streamlabs, case-insensitive), `hideCommands` (leading `!`), `maxMessages` (clamped 1–100), `showBadges`, `showColors`. 5 new tests; **741/741** + typecheck + `node --check`. Next: T4 precompile.
- **L6 (2026-11-30):** T4 **completed** — precompile. `WIDGET_PACKAGE_BY_TYPE`/`builtInPackageFor` map every non-custom type to its package (pinned by a test that reads each `widget.json`). `precompileBuiltIns` resolves each id's source (override else built-in) via `DesignSourceStore`, compiles with the saved instance config, and `widgets.put`s under the fixed id; per-type errors never block the rest; idempotent. Wired into `electron/main.ts` after channels restore (first channel's `channelId`). 13 new tests; **749/749** + typecheck + build + check:entry + packaged smoke (`SMOKE_OK`). Next: T5 Designer list/detail.
- **L7 (2026-11-30):** T5 (part 1) — Designer data layer. `src/ui/widget-model.ts` `buildWidgetDetail` (url, size, source, designSystem, text slots, goal, options with defaults merged). `widgetTypeForId` reverse map (round-trip tested). IPC `swc:widgetList` (every non-custom type with fixed id/name/description/hasOverride) and `swc:widgetDetail(id)` (resolves override/built-in, parses the saved config, builds the detail); `registerIpc` gains an optional `sourceStore` and `main.ts` passes it. 7 new tests; **759/759** + typecheck + build + check:entry. Next: T5 (part 2) — save-config-by-id / replace / reset handlers + the new UI.
- **L3 (2026-11-30):** T1 **completed** (`4ecee0f`) - `goal-subs` built-in package (clone of `goal-followers`, tokens `swc:goal.subs.{current,target,percent}`, moon icon, badge "META DE SUBS", size 208x50) + the `goal-subs` type (requires current/target/percent/remaining, optional `count.subs_active`). Updated every test that enumerates the pack: `widget-types` map+list, `designer` type count 15->16, `design-conformance` PACKAGES + GOAL_PACKAGES, `builtin-designs` expectations; README table now 15 packages. **718/718** + typecheck. Next: T2 (fixed-id map).
- **L4 (2026-11-30):** T2 **completed** (`67bcdf2`) - `src/catalog/widget-ids.ts` with `WIDGET_ID_BY_TYPE` (18 entries), `widgetIdForType` (throws on unknown) and `fixedWidgets()`. Clean slugs (`last-follower`, `last-subscriber`, `last-donor`, `goal-kicks`, `viewers`, `chat`, `poll`, …; `custom`→`custom`), URL `/w/<id>`, never user-editable. Tests assert bijection with `WIDGET_TYPES`, uniqueness, url-safe slugs, the agreed slugs and throw-on-unknown. Next: T3 (design-source persistence).
- **L5 (2026-11-30):** T3 **partial** (`3006c71`) - `src/store/design-source-store.ts` (`DesignSourceStore`): resolve override `userData/designs/<id>/` else built-in package, atomic write (staged dir then swap), reset, url-safe-id guard (no traversal), `hasOverride`. `DesignFiles` = html + manifest (+ optional css/js). 5/5 tests + typecheck. IPC wiring (`swc:widgetDetail`, `swc:replaceWidgetDesign`, `swc:resetWidgetDesign`) is deferred to T5, where the Designer consumes it. Next: T4 precompile + T5 Designer, then T6 docs.
