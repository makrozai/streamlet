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
| T2 | `widgetIdForType` fixed-id map + tests | S2 | inline | pending | — |
| T3 | Design-source persistence (`userData/designs/<id>`), resolution, atomic write, reset + IPC + tests | S4 | inline | pending | — |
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
- **L3 (2026-11-30):** T1 **completed** (`4ecee0f`) - `goal-subs` built-in package (clone of `goal-followers`, tokens `swc:goal.subs.{current,target,percent}`, moon icon, badge "META DE SUBS", size 208x50) + the `goal-subs` type (requires current/target/percent/remaining, optional `count.subs_active`). Updated every test that enumerates the pack: `widget-types` map+list, `designer` type count 15->16, `design-conformance` PACKAGES + GOAL_PACKAGES, `builtin-designs` expectations; README table now 15 packages. **718/718** + typecheck. Next: T2 (fixed-id map).
