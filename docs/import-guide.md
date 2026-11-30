# Import guide: build your own widget design

This guide is the end-user path for S6: **import a design of your own, place
the app's variables, compile, and paste one URL into OBS.** You do not need to
know the app's internals — only the token syntax and the small manifest.

If you just want a working widget, open the app, pick a built-in design and
skip to [Compile and preview](#7-compile-and-preview). The built-in pack
already follows everything below.

## 1. What a design is

A design is a **folder**:

```
my-widget/
├── widget.json     # required: type + size (our manifest)
├── index.html      # required: your markup
├── style.css       # optional
└── widget.js       # optional
```

Plain HTML/CSS/JS only — no framework required, no build step. The app
compiles the folder into one self-contained document served to OBS.

## 2. The five-step import flow

1. **Widget type** — choose the type (e.g. *Pill: last follower*). This is
   what tells the app which variables it should suggest. Pick **Custom** for
   free selection across the whole catalog.
2. **Variables to insert** — the app lists the required `{{swc:…}}` tokens
   with guidance on where each one goes.
3. **Design** — drop your tokens into your HTML/CSS/JS, then **Import design
   folder…** (or **Pick a built-in…** to start from an existing package). The
   **Apply the MakroZai design system** switch defaults to on; leave it on
   unless your design ships its own complete CSS.
4. **Compile and preview** — give the widget an **id** (letters, digits and
   dashes), pick the **channel**, and click **Compile and preview**. Errors
   are shown inline; a green lamp means the preview is live.
5. **Widget configuration** (optional) — set the goal target/counting mode and
   edit each text slot for this instance. Saved in the app and recompiled
   live at the same URL.

## 3. The manifest: `widget.json`

```json
{
  "type": "pill-last-follower",
  "size": { "width": 189, "height": 50 },
  "variables": ["swc:last_follow.name", "swc:last_follow.avatar"],
  "config": {
    "texts": {
      "badgeText": { "label": "Badge label", "default": "LAST FOLLOWER" }
    }
  }
}
```

| Field | Required | Meaning |
|-------|----------|---------|
| `type` | yes | One of the app's widget types: `pill-last-follower`, `pill-last-subscriber`, `pill-last-donor`, `goal-followers`, `goal-stream-kicks`, `alert-box`, `last-n-lists`, `top-donors`, `session-counters`, `viewers-uptime`, `chat-overlay`, `poll-overlay`, `pin-banner`, `redeem-moderation`, `custom`. |
| `size` | yes | `{ width, height }` positive integers, in OBS pixels. Used for the preview and the OBS source size. |
| `variables` | no | Catalog ids your design declares (validated against the catalog). Informational — a design may bind any catalog token, not only the declared ones. |
| `config.goal` | no | Default goal config for a goal-carrying design: `{ "target": 100, "mode": "total" \| "session" }`. |
| `config.texts` | no | Overridable text slots: `slotKey → { "label", "default" }`. See [text slots](#5-overridable-text-slots). |
| `designSystem` | no | `true` (default) injects the MakroZai layer; `false` opts out. See [the design system](#6-the-makrozai-design-system). |

Validation errors are typed and shown inline:

| Code | Cause |
|------|-------|
| `invalid_json` | The file is not valid JSON. |
| `invalid_shape` | Wrong field types (including a non-boolean `designSystem`). |
| `unknown_type` | `type` is not one of the types above. |
| `invalid_size` | `width`/`height` missing or not positive integers. |
| `unknown_variable` | A declared id is outside the `swc:` catalog. |
| `invalid_config` | Malformed `config.goal` or `config.texts`. |

## 4. Binding tokens: `{{swc:…}}`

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
// window.swc is injected by the app; on() returns an unsubscribe function
const off = window.swc.on("donation", (payload) => {
  console.log(payload["swc:last_donor.amount"]);
});
```

- Tokens are validated against the catalog at compile time; raw `{{swc:…}}`
  text never renders visibly — the runtime bridge resolves it from live data
  and the last-known state.

The full catalog lives in [`src/catalog/variables.ts`](../src/catalog/variables.ts);
the app also lists it per type in the **Variables to insert** step.

## 5. Overridable text slots

Mark any text node with `data-mk-text="<slotKey>"` and declare a default in
`config.texts`:

```html
<span class="mk-badge" data-mk-text="badgeText">LAST FOLLOWER</span>
```

```json
"config": {
  "texts": {
    "badgeText": { "label": "Badge label", "default": "LAST FOLLOWER" }
  }
}
```

At compile/serve time each slot resolves to: the **instance value** (set in
the widget configuration panel) → the **manifest default** → the element's
current text. Slots are static text; JS should not write into them at runtime.

## 6. The MakroZai design system

Applied **by default**: the compiler injects the token layer (`--mk-*`),
glass primitives (`mk-glass`, `mk-badge`, `mk-pill`, `mk-row`, …), motion
classes and the icon sprite before your own `style.css`, so you can override
any token. Both markup and CSS may use it immediately.

- Opt out with `"designSystem": false` when your design already ships a
  complete, self-contained stylesheet.
- The token/primitives/motion/icon reference is the manual:
  [`docs/design-system.md`](design-system.md).

## 7. Compile and preview

- **Widget id** becomes the OBS URL path: `http://localhost:8710/w/<id>`. Keep
  it the same when you swap a design and the OBS source keeps working.
- **Channel** binds the widget to exactly one channel's data.
- The **preview** updates live without reloading; the app copies the OBS URL
  for you.
- Re-importing a different folder with the same type and id swaps the visual
  with no other app change.

## 8. Add it to OBS

1. Copy the widget URL (`http://localhost:8710/w/<id>`).
2. In OBS: **Sources → + → Browser**.
3. Paste the URL, set width/height to the design's `size`.
4. Enable a transparent background (the widgets render on transparency), and
   optionally **Shutdown source when not visible**.

Widgets keep working with the app running; totals resync when the app starts
and the last-known state renders instantly on reload.

## 9. Troubleshooting

- **`unknown_variable` on compile** — a declared `variables` entry is not in
  the catalog. Check the exact `swc:` id in the app's variable list.
- **A token shows as literal text** — it is outside the catalog (typo) or was
  escaped; the compiler leaves unknown tokens untouched. Re-check the id.
- **`unknown_type`** — the `type` string must match one of the ids in the
  table above.
- **Blank preview after import** — read the inline issues list; a design that
  binds no tokens still compiles but has nothing dynamic to show.
- **OBS shows the old design** — recompile in the app (the URL stays the
  same); refresh the Browser Source in OBS if needed.

## 10. Minimal complete example

`widget.json`

```json
{
  "type": "pill-last-donor",
  "size": { "width": 260, "height": 56 },
  "variables": ["swc:last_donor.name", "swc:last_donor.amount"],
  "config": {
    "texts": {
      "badgeText": { "label": "Badge label", "default": "LAST DONOR" }
    }
  }
}
```

`index.html`

```html
<!doctype html>
<html>
<head><meta charset="utf-8" /><link rel="stylesheet" href="style.css" /></head>
<body>
  <div class="mk-pill">
    <span class="mk-badge mk-badge-cream mk-badge-overhang" data-mk-text="badgeText">LAST DONOR</span>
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

Compile it, paste `http://localhost:8710/w/my-donor-pill` into OBS, done.
