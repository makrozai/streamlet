/**
 * Designer live preview: applies an UNSAVED widget config to the compiled
 * document served at `GET /w/<id>?demo=1&preview=<json>`.
 *
 * The Designer iframe reloads with this query string while the user types in
 * "Ajustes del widget"; "Guardar y recompilar" stays the only thing that
 * persists config, recompiles the stored widget and changes the OBS overlay.
 * Nothing here is stored: it is a serve-time transform of the response.
 *
 * Three seams, matching how a compiled widget consumes its config:
 *  - `texts`: `data-mk-text` slots are static text after compile, so the
 *    served document gets the same slot substitution the compiler does
 *    (identical inert escaping, so an override can never add markup or a
 *    `{{swc:...}}` token).
 *  - `options`: the `#swc-config` JSON block the design's `widget.js` reads,
 *    merged over the saved values (injected when the saved widget has none).
 *  - `goal`: the goal target is a demo-channel counter the inlined bridge reads
 *    from SSE, so a tiny pre-bridge script rewrites that counter in snapshot
 *    and `counter_update` frames.
 *
 * Pure and synchronous (the route passes the raw query value in), so the
 * transform is testable without a DOM.
 */

import { BRIDGE_PLACEHOLDER } from "../compiler/compile.js";
import { scanTextSlots } from "../compiler/html-scan.js";

export type PreviewGoalKey = "followers" | "kicks" | "subs";

export interface PreviewGoalConfig {
  key: PreviewGoalKey;
  target: number;
}

/** The unsaved config a preview request carries (every part optional). */
export interface PreviewConfig {
  texts?: Record<string, string>;
  options?: Record<string, string | number | boolean>;
  goal?: PreviewGoalConfig;
}

const GOAL_KEYS: readonly string[] = ["followers", "kicks", "subs"];

/** Upper bound for the query value; a bogus/oversized URL is ignored. */
const MAX_PREVIEW_PARAM = 16_384;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Parses the `preview` query value tolerantly: anything malformed (bad JSON,
 * wrong shapes, unknown goal key, non-positive target) is dropped instead of
 * failing the request, so a broken URL still serves the saved widget.
 */
export function parsePreviewConfig(raw: string | null | undefined): PreviewConfig | undefined {
  if (typeof raw !== "string" || raw.trim() === "" || raw.length > MAX_PREVIEW_PARAM) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed)) return undefined;
  const config: PreviewConfig = {};

  if (isRecord(parsed.texts)) {
    const texts: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed.texts)) {
      const trimmed = key.trim();
      if (trimmed !== "" && typeof value === "string") texts[trimmed] = value;
    }
    if (Object.keys(texts).length > 0) config.texts = texts;
  }

  if (isRecord(parsed.options)) {
    const options: Record<string, string | number | boolean> = {};
    for (const [key, value] of Object.entries(parsed.options)) {
      const trimmed = key.trim();
      if (trimmed === "") continue;
      if (typeof value === "string" || typeof value === "boolean") options[trimmed] = value;
      else if (typeof value === "number" && Number.isFinite(value)) options[trimmed] = value;
    }
    if (Object.keys(options).length > 0) config.options = options;
  }

  if (isRecord(parsed.goal)) {
    const key = parsed.goal.key;
    const target = parsed.goal.target;
    if (
      typeof key === "string" &&
      GOAL_KEYS.includes(key) &&
      typeof target === "number" &&
      Number.isFinite(target) &&
      target > 0
    ) {
      config.goal = { key: key as PreviewGoalKey, target };
    }
  }

  return config.texts !== undefined || config.options !== undefined || config.goal !== undefined
    ? config
    : undefined;
}

/**
 * Applies a parsed preview config to a compiled widget document. Returns the
 * document unchanged when the config is empty.
 */
export function applyPreviewConfig(html: string, config: PreviewConfig | undefined): string {
  if (config === undefined) return html;
  let out = html;
  if (config.texts !== undefined) out = applyPreviewTexts(out, config.texts);
  if (config.options !== undefined) out = applyPreviewOptions(out, config.options);
  if (config.goal !== undefined) out = injectGoalPreview(out, config.goal);
  return out;
}

/**
 * Renders a slot value as inert text. Mirrors `escapeSlotText` in
 * `compiler/compile.ts` (not exported there): markup is escaped and `{` is
 * entity encoded, so a preview override can never introduce a `{{...}}`
 * token or markup.
 */
function escapeSlotText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\{/g, "&#123;");
}

function applyPreviewTexts(html: string, texts: Record<string, string>): string {
  const replacements: Array<{ start: number; end: number; text: string }> = [];
  for (const slot of scanTextSlots(html)) {
    if (!Object.prototype.hasOwnProperty.call(texts, slot.key)) continue;
    replacements.push({
      start: slot.contentStart,
      end: slot.contentEnd,
      text: escapeSlotText(texts[slot.key] ?? ""),
    });
  }
  replacements.sort((a, b) => b.start - a.start);
  let out = html;
  for (const replacement of replacements) {
    out =
      out.slice(0, replacement.start) + replacement.text + out.slice(replacement.end);
  }
  return out;
}

const CONFIG_BLOCK_RE = /<script\b[^>]*\bid=["']swc-config["'][^>]*>([\s\S]*?)<\/script>/i;

/** Same `</` escaping the compiler applies to the JSON config block. */
function escapeScriptJson(json: string): string {
  return json.replace(/<\//g, "<\\/");
}

function configBlock(options: Record<string, unknown>): string {
  return `<script type="application/json" id="swc-config">${escapeScriptJson(
    JSON.stringify(options),
  )}</script>`;
}

function insertBeforeBodyEnd(html: string, text: string): string {
  const idx = html.toLowerCase().lastIndexOf("</body>");
  if (idx < 0) return html + text;
  return html.slice(0, idx) + text + html.slice(idx);
}

function applyPreviewOptions(
  html: string,
  options: Record<string, string | number | boolean>,
): string {
  const match = CONFIG_BLOCK_RE.exec(html);
  if (match !== null) {
    const existing = isRecordJson(match[1]) ?? {};
    const merged = { ...existing, ...options };
    const start = match.index;
    const end = start + match[0].length;
    return html.slice(0, start) + configBlock(merged) + html.slice(end);
  }
  return insertBeforeBodyEnd(html, `${configBlock(options)}\n`);
}

function isRecordJson(text: string | undefined): Record<string, unknown> | undefined {
  if (typeof text !== "string") return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Pre-bridge script: rewrites the demo channel's `goal_<key>_target` counter in
 * the SSE frames the bridge consumes, so the widget renders the unsaved target
 * (target, percent and remaining all derive from that counter). It runs before
 * the bridge is injected and leaves every other frame byte-identical.
 */
function injectGoalPreview(html: string, goal: PreviewGoalConfig): string {
  const script = `<script data-swc-preview-goal>\n${goalPreviewScript(goal)}\n</script>\n`;
  const placeholder = html.indexOf(BRIDGE_PLACEHOLDER);
  if (placeholder >= 0) return html.slice(0, placeholder) + script + html.slice(placeholder);
  const head = html.toLowerCase().indexOf("</head>");
  if (head >= 0) return html.slice(0, head) + script + html.slice(head);
  return script + html;
}

function goalPreviewScript(goal: PreviewGoalConfig): string {
  const targets = JSON.stringify({ [goal.key]: goal.target });
  return `(function () {
  var TARGETS = ${targets};
  var Native = window.EventSource;
  if (typeof Native !== "function") return;
  function rewrite(raw) {
    try {
      var data = JSON.parse(raw);
      if (!data || typeof data !== "object") return raw;
      if (data.kind === "snapshot" && data.counters && typeof data.counters === "object") {
        for (var g in TARGETS) {
          if (Object.prototype.hasOwnProperty.call(TARGETS, g)) {
            data.counters["goal_" + g + "_target"] = TARGETS[g];
          }
        }
      } else if (data.kind === "event" && data.event && data.event.type === "counter_update") {
        var payload = data.event.payload || {};
        for (var k in TARGETS) {
          if (Object.prototype.hasOwnProperty.call(TARGETS, k) && payload.counter === "goal_" + k + "_target") {
            payload.value = TARGETS[k];
          }
        }
      }
      return JSON.stringify(data);
    } catch (error) {
      return raw;
    }
  }
  function PreviewEventSource(url, options) {
    var source = new Native(url, options);
    var add = source.addEventListener.bind(source);
    source.addEventListener = function (type, listener, opts) {
      if (type !== "event" || typeof listener !== "function") return add(type, listener, opts);
      return add(type, function (event) {
        var next = rewrite(event.data);
        var forwarded = next === event.data
          ? event
          : new MessageEvent("event", {
              data: next,
              origin: event.origin,
              lastEventId: event.lastEventId,
            });
        return listener.call(this, forwarded);
      }, opts);
    };
    return source;
  }
  PreviewEventSource.prototype = Native.prototype;
  PreviewEventSource.CONNECTING = Native.CONNECTING;
  PreviewEventSource.OPEN = Native.OPEN;
  PreviewEventSource.CLOSED = Native.CLOSED;
  window.EventSource = PreviewEventSource;
})();`;
}
