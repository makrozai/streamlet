# Import guide: build your own widget design

This guide is the end-user path: **replace a widget's template with a design of
your own, place the app's variables, save, and paste one URL into OBS.** You do
not need to know the app's internals — only the token syntax and (optionally)
the small manifest.

If you just want a working widget, open the app, pick a built-in widget in
**Diseñador** and skip to [Save, preview and OBS](#8-save-preview-and-obs). The
built-in pack already follows everything below.

## 1. What a design is

A design is a **folder**:

```
my-widget/
├── index.html      # required: your markup
├── style.css       # optional
├── widget.js       # optional
└── widget.json     # optional: advanced overrides only
```

Plain HTML/CSS/JS only — no framework required, no build step. The app compiles
the folder into one self-contained document served to OBS.

- **No `widget.json` is required.** The type comes from the widget you selected
  in the Designer, the size is measured from your design, and the editable text
  slots come from your `data-mk-text` marks.
- Everything is compiled for a **fixed, app-owned widget id** (for example the
  *Último seguidor* widget is always `/w/last-follower`). You cannot change the
  id; see the fixed-id table in the [README](../README.md#widgets).
- An uploaded design is persisted as an override under
  `%APPDATA%\stream-widgets-connector\designs\<id>\` and survives config saves
  and app restarts. **Volver al incluido** deletes it and recompiles the
  built-in design; for **Personalizado** (`custom`), which has no built-in
  package, resetting removes the uploaded design and returns to the empty
  template state.

## 2. The import flow (Diseñador)

The Designer is widget-first; there is no manual "Compile" step:

1. **Pick the widget** whose data your design will show. Expand a group and
   click a tile. Built-in widgets are already compiled under their fixed id, so
   the OBS URL and the live preview exist as soon as you select one. For a fully
   free design choose **Personalizado** (`custom`, in its own **Personalizado**
   group): it has no built-in template, so its detail starts with a Spanish
   empty state plus the template upload action while its fixed `/w/custom` URL
   (Copiar/Abrir) is already available.
2. **Replace the template** — in *Template*, click
   **Reemplazar template (carpeta)…** and choose your folder. The app validates
   the folder, measures the design and compiles it with the selected widget's
   type and your saved config. Failures are listed inline in the callout and
   **nothing is persisted** (see [validation errors](#3-validation-errors)).
3. **Adjust it** — in *Ajustes del widget*, edit the text slots (`data-mk-text`),
   the goal (`Objetivo` + `Modo de conteo`, for designs that bind
   `swc:goal.*`) and the display options. **Guardar y recompilar** appears only
   after you change something (Ctrl+S also saves); it writes
   `widget.<id>.config` and recompiles live at the same URL.
4. **Read the in-app docs** — the **Documentación** button opens the per-widget
   docs for the selected widget: which files to upload, its required tokens, an
   example `index.html`, an optional schema-correct `widget.json` example, its
   concrete text slots and `swc:goal.*` tokens, and a common-errors table
   generated from the app's validation map. For **Personalizado** it shows a
   generic bring-your-own-design guide: `index.html` required, `style.css`,
   `widget.js` and `widget.json` optional, how the full variable/token catalog
   works, and how to make the custom design compile and appear at `/w/custom`.
5. **Go back to the built-in** — **Volver al incluido** removes your override
   and recompiles the package that shipped with the app.

## 3. Validation errors

Validation is done by the compiler manifest parser and the token compiler, and
surfaced by the Designer's upload/compile/save IPC handlers. The Designer shows
rejected issues under the heading *No se pudo aplicar el cambio.* and does not
save a rejected template.

Every typed validation code maps to a plain-language Spanish **why** (shown
first) and **how to fix** (*Cómo arreglarlo:*). The machine code and the raw
technical message stay available underneath in a monospace debug line, never
as the primary message. An unmapped code falls back to its raw message instead
of inventing an explanation. The map lives in `src/ui/errors.ts` and covers
exactly the codes below:

| Code | Why shown in the app (plain language) | How to fix shown in the app | Raw technical message / trigger |
|---|---|---|---|
| `missing_html` | La carpeta no tiene un `index.html` utilizable, así que no hay nada para compilar. | Elegí la carpeta que contiene directamente `index.html` (no su carpeta padre), asegurate de que el archivo no esté vacío y volvé a subirla. | `no index.html in the design folder`, `The folder has no index.html.`, `The design needs an index.html — the folder picker only counts with one.` |
| `invalid_json` | El archivo `widget.json` no es un JSON válido: tiene un error de sintaxis (una coma, comilla o llave de más o de menos). | Abrí `widget.json` en un editor y corregí la sintaxis, o borrá el archivo si no lo necesitás: la app completa el tipo y el tamaño automáticamente. | `manifest is not valid JSON: <detail>` |
| `invalid_shape` | `widget.json` tiene el formato equivocado: falta un campo obligatorio o un valor es del tipo incorrecto (por ejemplo, «variables» sin ser una lista o «designSystem» sin ser true/false). | Revisá que `widget.json` sea un objeto con «type» de texto, «size» con width y height numéricos, y «variables»/«designSystem» con el tipo correcto; o borralo para usar los valores por defecto. | `manifest must be a JSON object`, `manifest "type" must be a non-empty string`, `manifest "variables" must be an array of catalog variable ids`, `manifest "variables" entries must be non-empty strings`, `manifest "designSystem" must be true or false` |
| `unknown_type` | `widget.json` declara un tipo de widget que la app no conoce. | Usá en «type» el id de un widget existente o el del widget que elegiste en el Diseñador, o borrá `widget.json`: la app fuerza el tipo del widget seleccionado. | `unknown widget type: "<type>"` |
| `invalid_size` | `widget.json` declara un tamaño inválido: «size» debe tener width y height como números enteros positivos. | Corregí «size» a algo como `{ "width": 300, "height": 100 }`, medí tu diseño en la vista previa o borrá `widget.json` para que la app lo mida sola. | `manifest "size" must be { width, height } with positive integers` |
| `unknown_variable` | El diseño o `widget.json` nombra una variable `swc:` que no existe en el catálogo de la app. | Revisá el id exacto en la lista de variables de la documentación del widget (por ejemplo `swc:last_follow.name`) y corregí la referencia; la variable debe estar en el catálogo. | `manifest declares a variable outside the catalog: "<id>"` or `Unknown swc: variable in resolution config: "<id>"` |
| `invalid_config` | La sección «config» de `widget.json` está mal armada: el objetivo (target/mode) o los textos (label/default) tienen un valor inválido. | Corregí `config.goal` a `{ "target": número positivo, "mode": "total" o "session" }` y cada `config.texts.<slot>` a `{ "label": texto no vacío, "default": texto }`; o quitá el bloque config y configurá los textos y la meta desde el Diseñador. | `manifest "config.goal.target" must be a positive number`, `manifest "config.goal.mode" must be "total" or "session"`, `manifest "config.texts.<slot>.label" must be a non-empty string`, etc. |
| `unknown_token` | El template usa una variable `{{swc:…}}` que no existe en el catálogo: el id está mal escrito, el índice `[N]` está mal formado o el campo `.algo` no corresponde a esa variable. | Copiá el token exacto desde la lista de variables de la documentación del widget (por ejemplo `{{swc:last_follow.name}}`) y revisá que el id, el índice y el campo pertenezcan al catálogo. | `Unknown swc: token "<token>"` |
| `unknown_event` | El template usa `data-swc-anim` con un evento que no es un hook `swc:on.*` válido. | Cambiá el valor de `data-swc-anim` por uno de los eventos soportados: follow, sub, gift, donation, redeem, host, pin, poll, chat, stream_live, stream_offline, milestone o keyword. | `Unknown data-swc-anim event "<event>"` |
| `compile` | El diseño no se pudo procesar al compilarlo, por un problema en el HTML, CSS o JS del template. | Revisá que los archivos sean HTML/CSS/JS válidos, sin tokens `{{swc:…}}` ni eventos sueltos mal escritos, y volvé a subir la carpeta. | Generic compile failure message |
| `invalid_id` | El identificador del widget no es válido: solo puede tener letras, números, guion bajo y guion medio. | Elegí el widget desde la lista del Diseñador en lugar de pasar un id manual; el id lo fija la app. | `Widget id: use letters, digits, "_" or "-".` |
| `no_channel` | No hay un canal conectado o elegido para publicar el widget. | Conectá tu cuenta de Kick o agregá un canal en Canales y volvé a intentar. | `Add a channel before compiling a widget.` |
| `missing_design` | No se recibió ningún diseño para compilar. | Elegí la carpeta del template con «Reemplazar template (carpeta)…» y volvé a intentar. | `Import a design first.` |

A rejected upload leaves the previous template and its compiled widget
untouched; only a design that compiles cleanly is written to
`designs/<id>/`.

## 4. Optional `widget.json`

Only ship a `widget.json` when you need to override defaults. It must parse on
its own, so at least `type` and `size` are required **when the file exists**:

```json
{
  "type": "pill-last-follower",
  "size": { "width": 213, "height": 74 },
  "variables": ["swc:last_follow.name", "swc:last_follow.avatar"],
  "config": {
    "texts": {
      "badgeText": { "label": "Badge label", "default": "ÚLTIMO SEGUIDOR" }
    }
  }
}
```

| Field | Required | Meaning |
|-------|----------|---------|
| `type` | yes (in the file) | Validated as one of the app's types, then **forced to the selected widget's type** — the widget you selected owns the type. |
| `size` | yes (in the file) | `{ width, height }` positive integers, in OBS pixels. When present it replaces the measured size. |
| `variables` | no | Catalog ids your design declares (validated against the catalog). Informational — a design may bind any catalog token, and the compiler validates tokens against the catalog, never against the type. |
| `config.goal` | no | `{ "target": 100, "mode": "total" \| "session" }` — validated. The goal the app actually uses comes from the Designer's per-widget settings (`widget.<id>.config.goal`). |
| `config.texts` | no | Overridable text slots: `slotKey → { "label", "default" }`. See [text slots](#6-overridable-text-slots). |
| `designSystem` | no | `true` (default) injects the MakroZai layer; `false` opts out. See [the design system](#7-the-makrozai-design-system). |

Without `widget.json` the app synthesizes one from the selected widget's type,
the measured size and (if measured) the built-in size as fallback.

### How the size is measured

The design is loaded into a sandboxed same-origin iframe (no scripts) and the
union of the body's visible top-level boxes is measured; if they are empty the
body's own box is used. Set the CSS custom properties `--widget-width` /
`--widget-height` on `:root` to force a size for designs that rely on fixed
positioning:

```css
:root { --widget-width: 260px; --widget-height: 56px; }
```

If measurement fails, the built-in widget's size is used. The size is shown
read-only as *Tamaño detectado*; there is no editable size field.

## 5. Binding tokens: `{{swc:…}}`

Place a token wherever its value should appear. Tokens work in **HTML text and
attributes**, in **CSS**, and in **`widget.js` strings**.

```html
<span class="name">{{swc:last_follow.name}}</span>
<img src="{{swc:last_follow.avatar}}" alt="" />
```

```css
.fill { width: calc(var(--pct) * 1%); }
```

- **Lists** are indexed per row. Repeat a row template and change the index:
  `{{swc:list.followers[0].name}}`, `{{swc:list.followers[1].name}}`, … For a
  plain list of strings use `{{swc:last_gift.giftees[0]}}`.
- **Event tokens** (`{{swc:on.*}}`) are hooks, not text — never print them.
  Handle them declaratively or in JS:

```html
<!-- one-shot animation restarts each time the event fires -->
<div class="alert mk-pop swc-anim" data-swc-anim="follow">…</div>
```

```js
// window.swc is injected by the app: init(), on() and destroy().
// on() returns an unsubscribe function.
const off = window.swc.on("donation", (payload) => {
  console.log(payload["swc:last_donor.amount"]);
});
```

- Tokens are validated against the catalog at compile time. An out-of-catalog
  token fails the compile with `unknown_token`; raw `{{swc:…}}` text never
  paints visibly — the runtime bridge renders a placeholder at load and resolves
  live values from the SSE stream and its snapshot.

The full catalog lives in [`src/catalog/variables.ts`](../src/catalog/variables.ts);
the app also lists the widget's required tokens in its **Documentación** modal.

### Display options in `widget.js`

Saved per-widget display options are injected into the compiled document as
`<script type="application/json" id="swc-config">…</script>` when the widget
has any options set (the built-in chat, alert and pill scripts read it). Your
own `widget.js` can read the same block:

```js
const config = document.getElementById("swc-config");
const options = config ? JSON.parse(config.textContent) : {};
```

## 6. Overridable text slots

Mark any text node with `data-mk-text="<slotKey>"`:

```html
<span class="mk-badge" data-mk-text="badgeText">ÚLTIMO SEGUIDOR</span>
```

The Designer lists every `data-mk-text` mark as an editable field. A manifest
declaration is optional; when present it supplies a nicer label and a default:

```json
"config": {
  "texts": {
    "badgeText": { "label": "Badge label", "default": "ÚLTIMO SEGUIDOR" }
  }
}
```

At compile time each slot resolves to: the **instance value** (set in *Ajustes
del widget*) → the **manifest default** → the element's current text. Slot
values are inserted as inert text (markup is escaped and `{` is entity-encoded,
so an override can never introduce a token). Slots are static text; JS should
not write into them at runtime.

## 7. The MakroZai design system

Applied **by default**: the compiler injects the token layer (`--mk-*`),
glass primitives (`mk-glass`, `mk-badge`, `mk-pill`, `mk-row`, …), motion
classes and the icon sprite before your own `style.css`, so you can override
any token. Both markup and CSS may use it immediately.

- Opt out with `"designSystem": false` in `widget.json` when your design
  already ships a complete, self-contained stylesheet. The built-in packages
  declare that opt-out because they inline the system themselves.
- The token/primitives/motion/icon reference is the manual:
  [`docs/design-system.md`](design-system.md).

## 8. Save, preview and OBS

- **Widget id and URL** are fixed: `http://localhost:8710/w/<id>` (for example
  `/w/last-follower`, `/w/goal-subs`, `/w/chat`). Replacing a template or
  saving a config **keeps the same URL**, so the OBS source keeps working.
- **Preview** — the detail view shows the compiled widget in an iframe at its
  native size, scaled to fit (`Ajustar` / `100%`) with a `Fondo` toggle and an
  `Ejemplo` / `Real` data switch. `Ejemplo` uses `?demo=1` (the reserved demo
  channel with seeded sample data); `Real` uses the widget's channel.
  Event widgets also have **Probar widget**, which publishes a sample event.
- **Demo URL** — add `?demo=1` to any widget URL to preview it with sample data
  in a browser tab. `/alerts?demo=1` does the same for the grouped alert page;
  `/alerts?channel=<id>` binds the group to a specific channel id.
- **Channel preview data** — the preview is auto-seeded with sample data so it
  has content immediately, without firing a phantom event on a live overlay.
- **Caching** — widget documents and `/bridge.js` are served with
  `Cache-Control: no-store, no-cache, must-revalidate` + `Pragma: no-cache`, so
  a saved/recompiled widget is picked up by a browser tab or OBS source on the
  next load instead of a stale cached copy. The **Abrir** button also appends a
  cache-buster query; the copied OBS URL stays clean.

### Add it to OBS

1. Copy the widget URL (`http://localhost:8710/w/<id>`).
2. In OBS: **Sources → + → Browser**.
3. Paste the URL and set width/height to the design's *Tamaño detectado*
   (the widget's measured or declared size).
4. Enable a transparent background (the widgets render on transparency), and
   optionally **Shutdown source when not visible**.

Widgets keep working with the app running; totals resync when the app starts
and the last-known state renders instantly on reload.

With **no channel connected**, a widget URL is bound to the demo channel and
shows sample data (the Designer's hero hint says so). With a channel connected
it shows the real channel's **last captured event of each type** (not
session-scoped). Kick exposes no follower-history API, so a pill shows
`Sin datos` (the `emptyText` option) until a matching event has been captured.

## 9. Per-widget docs in the app

The **Documentación** button in the Designer opens a modal generated for the
selected widget. It shows:

- the widget's description and what to upload for it (for **Personalizado**
  this is the generic custom guide: HTML/CSS/JS plus optional `widget.json`,
  how variables/tokens work, and the steps to make your own design work);
- the uploadable files (`index.html` required; `style.css` and `widget.js`
  optional) and a note that `widget.json` is unnecessary because the type comes
  from the widget, the size is measured (or forced with `--widget-width` /
  `--widget-height`) and texts are detected with `data-mk-text`;
- an example `index.html` that binds the first token;
- an optional `widget.json` example for that widget's real manifest schema:
  `type`, `size` and the `config.texts` entries the widget actually declares
  (plus `config.goal` when the widget drives a goal);
- the widget's required tokens to place in your markup;
- a text-slot section listing the widget's concrete `data-mk-text` slots with
  their label, default and `config.texts.<slot>` key (or saying it has none);
- a goal section listing the concrete `swc:goal.*` tokens the type binds and
  the `config.goal` shape, or saying the widget uses no goal tokens;
- a common-errors table generated directly from `src/ui/errors.ts`
  (`ERROR_EXPLANATIONS`): every validation code with its plain-language why and
  how-to-fix, matching [validation errors](#3-validation-errors);
- how binding works (tokens resolve live; `data-mk-text` for editable copy).

## 10. Troubleshooting

Each rejected upload or save shows its Spanish plain-language why and how-to-fix
first, with the code and raw technical message underneath in the monospace debug
line (see [validation errors](#3-validation-errors)).

- **`unknown_token` on upload** — a `{{swc:…}}` token is outside the catalog,
  its `[N]` index is malformed, or a `.field` accessor is not a valid entry
  field. Check the exact `swc:` id in the app's token list / variable catalog.
- **`unknown_event` on upload** — a `data-swc-anim="…"` value is not one of the
  `swc:on.*` hooks (follow, sub, gift, donation, redeem, host, pin, poll, chat,
  stream_live, stream_offline, milestone, keyword).
- **`missing_html`** (`no index.html in the design folder` / `The folder has
  no index.html.`) — pick the folder that directly contains `index.html` (not
  its parent) and make sure the file is not empty.
- **`invalid_shape` / `invalid_json` / `invalid_size` / `unknown_type`** — the
  `widget.json` you shipped is malformed; see [validation errors](#3-validation-errors).
  Delete the file if you only want the defaults.
- **Preview looks empty** — a widget with no bound tokens still compiles but
  has nothing dynamic to show. Switch the preview to `Ejemplo` (or open
  `?demo=1`) to confirm the design renders; pills/counters stay at `Sin datos`
  on a channel that has not captured that event yet.
- **Preview looks clipped** — set `--widget-width` / `--widget-height` on
  `:root` in your `style.css` to the exact size your design needs.
- **OBS shows the old design** — the upload recompiles live at the same URL and
  widget documents are `no-store`, so a reload of the Browser Source picks it
  up; use **Volver al incluido** to return to the built-in package (for
  **Personalizado** it removes your uploaded design and shows the upload empty
  state again).
- **Nothing saved after an error** — a rejected upload is never persisted; fix
  the reported issue and upload again.

## 11. Minimal complete example

No `widget.json` needed: upload this folder to the **Último donador (Kicks)**
widget (fixed id `last-donor`).

`index.html`

```html
<!doctype html>
<html>
<head><meta charset="utf-8" /><link rel="stylesheet" href="style.css" /></head>
<body>
  <div class="mk-pill">
    <span class="mk-badge mk-badge-cream mk-badge-overhang" data-mk-text="badgeText">ÚLTIMO DONADOR</span>
    <span class="mk-pill-icon"><svg class="mk-icon"><use href="#mk-i-star"/></svg></span>
    <span class="mk-pill-text">{{swc:last_donor.name}}</span>
  </div>
</body>
</html>
```

`style.css`

```css
/* The design system is injected by default; only tweak what you need. */
.mk-pill-text { font-weight: var(--mk-weight-bold); }
```

Upload it in the Designer, save if you changed the badge text, and paste
`http://localhost:8710/w/last-donor` into OBS. Add `?demo=1` to preview it with
sample data in a browser tab.
