/**
 * Widget compile pipeline (S5/S6/S7).
 *
 * Input: design files (index.html + optional style.css / widget.js), the
 * parsed widget.json manifest and a variable-resolution config. Output: a
 * self-contained compiled widget (HTML with the resolved binding table,
 * the injected bridge placeholder and inlined/referenced assets) plus a
 * machine-readable binding table (variable id → target elements/positions)
 * that the runtime bridge (T5) consumes.
 *
 * Tokens: `{{swc:var.id}}` resolve in HTML text and attribute values (and,
 * conservatively, in style.css / widget.js text). Unknown `swc:` tokens and
 * `data-swc-anim` events outside the `swc:on.*` hooks fail with a typed
 * {@link CompileError}. Validation is against the CATALOG — never against the
 * widget type: designs may bind any catalog variable beyond the required set.
 * Tokens stay in the output document for the bridge to resolve live; elements
 * carry a stable `data-swc-key` identity.
 *
 * Compile is pure: no network, no filesystem writes beyond the injected
 * {@link OutputWriter}.
 */

import { HOOK_EVENTS, getVariable } from "../catalog/variables.js";
import {
  DESIGN_SYSTEM_MOTION_CSS,
  DESIGN_SYSTEM_PRIMITIVES_CSS,
  DESIGN_SYSTEM_SPRITE,
  DESIGN_SYSTEM_TOKENS_CSS,
} from "./design-system-assets.js";
import { scanHtml, scanTextSlots } from "./html-scan.js";
import type { WidgetManifest, WidgetSize } from "./manifest.js";

/** Marker the server replaces with the runtime bridge script at serve time. */
export const BRIDGE_PLACEHOLDER = "<!--swc:bridge-->";

/** Widget-owned font faces (served at `/fonts/*`; never the app shell font). */
export const WIDGET_FONT_FACE_CSS = `@font-face {
  font-family: "Makro Widget";
  src: url("/fonts/poppins-400.woff2") format("woff2");
  font-weight: 400;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: "Makro Widget";
  src: url("/fonts/poppins-500.woff2") format("woff2");
  font-weight: 500;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: "Makro Widget";
  src: url("/fonts/poppins-600.woff2") format("woff2");
  font-weight: 600;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: "Makro Widget";
  src: url("/fonts/poppins-700.woff2") format("woff2");
  font-weight: 700;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: "Makro Widget";
  src: url("/fonts/poppins-800.woff2") format("woff2");
  font-weight: 800;
  font-style: normal;
  font-display: swap;
}`;

/**
 * Attribute identifying the injected design-system layer: three `<style>`
 * blocks (`tokens`, `primitives`, `motion`) and the `sprite` `<svg>`. Present
 * only when the manifest's `designSystem` is on (the default).
 */
export const DESIGN_SYSTEM_ATTR = "data-swc-design-system";

export interface DesignFiles {
  /** index.html (required). */
  html: string;
  /** style.css (optional). */
  css?: string;
  /** widget.js (optional). */
  js?: string;
}

export type VariableValue = string | number | readonly string[];

export interface VariableResolutionConfig {
  /**
   * Optional initial values embedded into the binding table for instant first
   * render (catalog variable id → value).
   */
  initialValues?: Record<string, VariableValue>;
}

export interface CompileInstanceConfig {
  /**
   * Text overrides per `data-mk-text="<slotKey>"` slot (T17b). Resolved at
   * compile/serve time as STATIC text: the instance value, else the manifest's
   * declared default, else the element's current text stays.
   */
  texts?: Record<string, string>;
  /**
   * Per-widget display options (validated/clamped by `widget-options.ts`).
   * Injected into the document as `<script type="application/json"
   * id="swc-config">` so the design's `widget.js` can read them. Only injected
   * when non-empty, so option-less widgets keep a byte-identical output.
   */
  options?: Record<string, string | number | boolean>;
}

export interface BindingTarget {
  kind: "text" | "attribute" | "asset";
  /** `data-swc-key` of the bound element (text/attribute targets). */
  key?: string;
  /** Attribute name (attribute targets). */
  attribute?: string;
  /** Design file name (asset targets: "index.html", "style.css", "widget.js"). */
  file?: string;
}

export interface AnimationBinding {
  /** `data-swc-key` of the animated element. */
  key: string;
  /** Hook event name (one of the `swc:on.*` hooks). */
  event: string;
}

export interface BindingTable {
  widgetType: string;
  size: WidgetSize;
  /**
   * Variable id → target elements/positions. List variables carry accessors,
   * e.g. "swc:list.donors[0].name".
   */
  bindings: Record<string, BindingTarget[]>;
  /** `data-swc-anim` elements. */
  animations: AnimationBinding[];
  initialValues?: Record<string, VariableValue>;
}

export interface OutputWriter {
  write(path: string, content: string): void;
}

export interface CompileInput {
  design: DesignFiles;
  manifest: WidgetManifest;
  resolution?: VariableResolutionConfig;
  /** Per-instance config (T17b); absent keeps the design's text as-is. */
  instanceConfig?: CompileInstanceConfig;
  writer?: OutputWriter;
}

export interface CompileResult {
  /** Self-contained widget document. */
  html: string;
  bindingTable: BindingTable;
  /** Design assets bundled into the HTML (inlined, referenced by data-swc-asset). */
  assets: string[];
}

export type CompileErrorCode = "unknown_token" | "unknown_event" | "unknown_variable";

export class CompileError extends Error {
  readonly code: CompileErrorCode;
  readonly token?: string;
  readonly event?: string;

  constructor(
    code: CompileErrorCode,
    message: string,
    extra?: { token?: string; event?: string },
  ) {
    super(message);
    this.name = "CompileError";
    this.code = code;
    this.token = extra?.token;
    this.event = extra?.event;
  }
}

/**
 * Validates a `{{...}}` token body and returns its normalized id
 * (catalog id, optionally with a `[N]` index and `.field` accessor for
 * list variables). Throws a typed error for anything outside the catalog.
 */
function resolveTokenId(inner: string): string {
  const s = inner.trim();
  let base = s;
  let indexed = false;
  let field: string | undefined;

  const bracket = s.indexOf("[");
  if (bracket >= 0) {
    base = s.slice(0, bracket);
    const m = /^\[(\d+)\](?:\.([a-z0-9_]+))?$/.exec(s.slice(bracket));
    if (!m) {
      throw new CompileError("unknown_token", `Unknown swc: token "${s}"`, { token: s });
    }
    indexed = true;
    field = m[2];
  }

  const variable = getVariable(base);
  if (!variable) {
    throw new CompileError("unknown_token", `Unknown swc: token "${s}"`, { token: s });
  }
  if (variable.type !== "list" && indexed) {
    throw new CompileError("unknown_token", `Unknown swc: token "${s}"`, { token: s });
  }
  if (field !== undefined) {
    const fields = variable.entryFields;
    if (!fields || !fields.includes(field)) {
      throw new CompileError("unknown_token", `Unknown swc: token "${s}"`, { token: s });
    }
  }
  return s;
}

function addBinding(
  bindings: Record<string, BindingTarget[]>,
  id: string,
  target: BindingTarget,
): void {
  const list = bindings[id];
  if (list) list.push(target);
  else bindings[id] = [target];
}

function escapeScriptJson(json: string): string {
  return json.replace(/<\//g, "<\\/");
}

/**
 * Renders a slot value as inert text: markup is escaped and `{` is entity
 * encoded, so an override can never introduce a `{{...}}` token (the compile
 * pin: every token left in the output is a binding-table target) nor markup.
 */
function escapeSlotText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\{/g, "&#123;");
}

/**
 * Substitutes every `data-mk-text` slot whose value resolves (instance value,
 * else the manifest's declared default) into the design HTML. Runs BEFORE the
 * token scan so the binding table reflects exactly what the document carries;
 * slots without a resolved value keep their current text untouched.
 */
function resolveTextSlots(
  html: string,
  manifest: WidgetManifest,
  instanceConfig: CompileInstanceConfig | undefined,
): string {
  const replacements: Array<{ start: number; end: number; text: string }> = [];
  for (const slot of scanTextSlots(html)) {
    const value =
      instanceConfig?.texts?.[slot.key] ?? manifest.config?.texts?.[slot.key]?.default;
    if (value === undefined) continue;
    replacements.push({
      start: slot.contentStart,
      end: slot.contentEnd,
      text: escapeSlotText(value),
    });
  }
  replacements.sort((a, b) => b.start - a.start);
  let out = html;
  for (const replacement of replacements) {
    out = out.slice(0, replacement.start) + replacement.text + out.slice(replacement.end);
  }
  return out;
}

export function compileWidget(input: CompileInput): CompileResult {
  const { design, manifest, resolution, instanceConfig, writer } = input;

  // 0. T17b: resolve `data-mk-text` slots into static text first, so the scan
  //    and the binding table reflect exactly what the document carries.
  const sourceHtml = resolveTextSlots(design.html, manifest, instanceConfig);

  // 1. Scan the design HTML and validate its tokens and animation hooks.
  const scan = scanHtml(sourceHtml);
  const bindings: Record<string, BindingTarget[]> = {};
  for (const token of scan.tokens) {
    const id = resolveTokenId(token.inner);
    if (token.site.kind === "text") {
      addBinding(bindings, id, { kind: "text", key: token.site.key });
    } else if (token.site.kind === "attribute") {
      addBinding(bindings, id, {
        kind: "attribute",
        key: token.site.key,
        attribute: token.site.attribute,
      });
    } else {
      addBinding(bindings, id, { kind: "asset", file: token.site.file });
    }
  }

  // 2. style.css / widget.js text tokens bind as asset targets (conservative
  //    extension of "HTML text and attribute values": the import flow tells
  //    users to place tokens in their HTML/CSS/JS).
  for (const [file, content] of [
    ["style.css", design.css],
    ["widget.js", design.js],
  ] as const) {
    if (!content) continue;
    for (const m of content.matchAll(/\{\{([^{}]*)\}\}/g)) {
      const inner = (m[1] ?? "").trim();
      if (!inner.startsWith("swc:")) continue;
      const id = resolveTokenId(inner);
      addBinding(bindings, id, { kind: "asset", file });
    }
  }

  // 3. Animation hooks: event names must exist in the swc:on.* hooks.
  const animations: AnimationBinding[] = [];
  for (const anim of scan.anims) {
    if (!HOOK_EVENTS.includes(anim.value)) {
      throw new CompileError(
        "unknown_event",
        `Unknown data-swc-anim event "${anim.value}"`,
        { event: anim.value },
      );
    }
    animations.push({ key: anim.key, event: anim.value });
  }

  // 4. Resolution config: initial values validate against the catalog.
  let initialValues: Record<string, VariableValue> | undefined;
  if (resolution?.initialValues) {
    initialValues = {};
    for (const [id, value] of Object.entries(resolution.initialValues)) {
      if (!getVariable(id)) {
        throw new CompileError(
          "unknown_variable",
          `Unknown swc: variable in resolution config: "${id}"`,
          { token: id },
        );
      }
      initialValues[id] = value;
    }
  }

  const bindingTable: BindingTable = {
    widgetType: manifest.type,
    size: manifest.size,
    bindings,
    animations,
    ...(initialValues ? { initialValues } : {}),
  };

  // 5. Assemble the self-contained document. All insertions are computed
  //    against the slot-resolved HTML and applied in one stable pass.
  const insertions = [...scan.insertions];
  const assets: string[] = [];
  const lower = sourceHtml.toLowerCase();
  const headIdx = lower.indexOf("</head>");
  const bodyIdx = lower.indexOf("</body>");
  const headAt = headIdx >= 0 ? headIdx : bodyIdx >= 0 ? bodyIdx : sourceHtml.length;
  const endAt = bodyIdx >= 0 ? bodyIdx : sourceHtml.length;

  // Widget-owned typography: the widget imports its own font from the widget
  // server (`/fonts/*`), never the app shell's. Injected for every design,
  // built-in or custom, so `--mk-font` always resolves offline.
  insertions.push({
    at: headAt,
    text: `<style data-swc-widget-font>\n${WIDGET_FONT_FACE_CSS}\n</style>\n`,
  });

  // Design system by default (manifest `designSystem`, absent = on): the token
  // layer, then primitives, then motion — all BEFORE the design's own
  // style.css so a design can override any `--mk-*` token — plus the registry
  // sprite at the top of the body. `false` opts out byte-identically.
  if (manifest.designSystem !== false) {
    insertions.push({
      at: headAt,
      text: `<style ${DESIGN_SYSTEM_ATTR}="tokens">\n${DESIGN_SYSTEM_TOKENS_CSS}\n</style>\n`,
    });
    insertions.push({
      at: headAt,
      text: `<style ${DESIGN_SYSTEM_ATTR}="primitives">\n${DESIGN_SYSTEM_PRIMITIVES_CSS}\n</style>\n`,
    });
    insertions.push({
      at: headAt,
      text: `<style ${DESIGN_SYSTEM_ATTR}="motion">\n${DESIGN_SYSTEM_MOTION_CSS}\n</style>\n`,
    });
    const sprite = DESIGN_SYSTEM_SPRITE.replace(
      /^<svg\b/,
      `<svg ${DESIGN_SYSTEM_ATTR}="sprite"`,
    );
    const bodyOpen = /<body\b[^>]*>/i.exec(sourceHtml);
    insertions.push({
      at: bodyOpen ? bodyOpen.index + bodyOpen[0].length : headAt,
      text: `\n${sprite}\n`,
    });
  }

  if (design.css) {
    assets.push("style.css");
    insertions.push({
      at: headAt,
      text: `<style data-swc-asset="style.css">\n${design.css}\n</style>\n`,
    });
  }  insertions.push({
    at: endAt,
    text: `<script type="application/json" id="swc-binding-table">${escapeScriptJson(
      JSON.stringify(bindingTable),
    )}</script>\n`,
  });
  const optionValues = instanceConfig?.options;
  if (optionValues && Object.keys(optionValues).length > 0) {
    insertions.push({
      at: endAt,
      text: `<script type="application/json" id="swc-config">${escapeScriptJson(
        JSON.stringify(optionValues),
      )}</script>\n`,
    });
  }
  insertions.push({ at: endAt, text: `${BRIDGE_PLACEHOLDER}\n` });
  if (design.js) {
    assets.push("widget.js");
    insertions.push({
      at: endAt,
      text: `<script data-swc-asset="widget.js">\n${design.js}\n</script>\n`,
    });
  }

  insertions.sort((a, b) => a.at - b.at);
  let html = "";
  let cursor = 0;
  for (const ins of insertions) {
    html += sourceHtml.slice(cursor, ins.at) + ins.text;
    cursor = ins.at;
  }
  html += sourceHtml.slice(cursor);

  if (writer) {
    writer.write("widget.html", html);
    writer.write("binding-table.json", JSON.stringify(bindingTable, null, 2));
  }

  return { html, bindingTable, assets };
}
