/**
 * Widget runtime bridge — testable TypeScript core (T5, specs S4/S5).
 *
 * This module is the reference implementation of the browser-side bridge
 * (see bridge-source.ts for the dependency-free JavaScript mirror that is
 * inlined into compiled widgets). It is written against small structural
 * DOM/EventSource interfaces so it runs against the real CEF document and
 * against dependency-free test fakes alike — no jsdom, no npm packages.
 *
 * Frozen seams consumed here:
 *  - BindingTable as emitted by src/compiler/compile.ts (type-only import):
 *    tokens stay in the compiled document and are resolved in place through
 *    `data-swc-key` identities; `[N].field` ids are list accessors; asset
 *    targets live in css/js text;
 *  - StreamEvent from src/domain/events.ts (type-only import);
 *  - the bus envelopes (SSE named events `snapshot` / `event`).
 *
 * Value derivation (the bridge resolves binding ids from envelope data):
 *  - `swc:count.<x>`            → counters[<x>]
 *  - `swc:stream.<x>`           → counters["stream_" + <x>], with
 *    `is_live`/`started_at`/`uptime` derived from the last stream events when
 *    no counter is present (uptime ticks from the injectable clock);
 *  - `swc:goal.<g>.<f>`         → counters["goal_" + <g> + "_" + <f>], with
 *    `percent`/`remaining` derived from goal current/target;
 *  - `swc:poll.<f>`             → counters["poll_" + <f>] or the last poll
 *    event's payload;
 *  - `swc:last_<g>.<f>`         → the newest event of the group (actor/at
 *    fields, payload fields otherwise; `moderator` → `banned_by`,
 *    `badges` → `badges_v2`);
 *  - `swc:list.<x>` / `swc:top.<x>` → the `list_<x>` / `top_<x>` counter
 *    (JSON-array tolerant) or, for `swc:list.*`, entries accumulated from
 *    live events (newest first, capped by the table's accessors).
 * Missing sources resolve to `undefined`, which renders as "" (the catalog's
 * "empty when not enriched" convention).
 */

import type { BindingTable } from "../compiler/compile.js";
import type { StreamEvent } from "../domain/events.js";

// ── DOM / EventSource structural interfaces ──────────────────────────────────

/**
 * Minimal structural node interface (Document, Element and Text all satisfy
 * it). `nodeType` follows the DOM constants: 3 = text, 1 = element; any other
 * node with `childNodes` (e.g. 9 = document) is traversed but never written.
 */
export interface DomNodeLike {
  nodeType: number;
  nodeValue?: string | null;
  childNodes?: ArrayLike<DomNodeLike>;
  getAttribute?(name: string): string | null;
  setAttribute?(name: string, value: string): void;
  classList?: { add(name: string): void; remove(name: string): void };
  /** Read to force a synchronous style/layout flush (animation restart). */
  readonly offsetWidth?: number;
}

/** The document-like root handed to createBridge (a Document or an element). */
export type DomRootLike = DomNodeLike;

/** EventSource-like stream handle (browser EventSource satisfies it). */
export interface EventSourceLike {
  addEventListener(type: string, listener: (event: { data: string }) => void): void;
  close(): void;
}

export type EventSourceFactory = (url: string) => EventSourceLike;

// ── Value model ──────────────────────────────────────────────────────────────

/** A resolved binding value before rendering. */
export type RuntimeValue =
  | string
  | number
  | boolean
  | readonly unknown[]
  | Record<string, unknown>
  | undefined;

/** Derivation state maintained from the bus envelopes. */
export interface BridgeState {
  /** Latest `counter_update` values by counter name (frozen bus shape). */
  counters: Record<string, string | number | boolean>;
  /** Newest event per event type (frozen bus shape `last`). */
  last: Record<string, StreamEvent>;
  /** List entries: accumulated from events or seeded from list counters. */
  lists: Record<string, unknown[]>;
  /** Compile-time initial values (fallback for ids with no derived value). */
  initial: Record<string, string | number | readonly string[]>;
}

/** A binding id split into its base catalog id and `[N].field` accessor. */
export interface ParsedBindingId {
  base: string;
  index?: number;
  field?: string;
}

// ── DOM model ────────────────────────────────────────────────────────────────

/** One renderable token-carrying region (text node or attribute value). */
export interface RenderBucket {
  read(): string;
  render(values: ReadonlyMap<string, RuntimeValue>): string;
  write(text: string): void;
}

export interface DomModel {
  /** `data-swc-key` value → elements (animation targets). */
  keyed: Map<string, DomNodeLike[]>;
  /** Every token-carrying region found in the document. */
  buckets: RenderBucket[];
}

// ── Bridge API ───────────────────────────────────────────────────────────────

export interface BridgeInitOptions {
  /** SSE endpoint URL (the bus contract's `busUrl`). */
  busUrl: string;
  channelId: string;
}

/**
 * `swc.on` subscriber. Receives the event payload merged with the resolved
 * `swc:last_*` values of the event's group (the design's "carries the matched
 * swc:last_chat.* payload" semantics), plus the raw StreamEvent as second
 * argument for hooks that need actor/timestamp access.
 */
export type BridgeHook = (payload: Record<string, unknown>, event: StreamEvent) => void;

export interface BridgeOptions {
  doc: DomRootLike;
  eventSourceFactory: EventSourceFactory;
  /** Clock injection for deterministic uptime derivation. */
  now?: () => Date;
}

export interface Bridge {
  init(options: BridgeInitOptions): void;
  on(event: string, fn: BridgeHook): () => void;
  destroy(): void;
}

/** Class toggled on `data-swc-anim` elements to (re)start their animation. */
export const ANIM_CLASS = "swc-anim";

/** StreamEvent type → `swc:on.*` hook name (design's Event hooks row). */
export const HOOK_BY_EVENT: Readonly<Record<string, string>> = {
  follow: "follow",
  subscription: "sub",
  gift: "gift",
  donation: "donation",
  redeem: "redeem",
  host: "host",
  pin: "pin",
  poll: "poll",
  chat: "chat",
  stream_up: "stream_live",
  stream_down: "stream_offline",
  milestone: "milestone",
};

/** `swc:last_<group>` group → the StreamEvent type that feeds it. */
const LAST_GROUP_EVENT: Readonly<Record<string, string>> = {
  follow: "follow",
  sub: "subscription",
  gift: "gift",
  donor: "donation",
  redeem: "redeem",
  host: "host",
  pin: "pin",
  ban: "moderation",
  chat: "chat",
};

/** Field order per group (frozen catalog ids) for hook payloads. */
const LAST_GROUP_FIELDS: Readonly<Record<string, readonly string[]>> = {
  follow: ["name", "avatar", "at"],
  sub: ["name", "months", "at", "is_gift", "gifter"],
  gift: ["gifter", "count", "giftees", "at"],
  donor: ["name", "amount", "gift_name", "tier", "message", "at"],
  redeem: ["user", "reward", "cost", "user_input", "status", "at"],
  host: ["host", "viewers", "message", "at"],
  pin: ["user", "content", "duration", "at"],
  ban: ["user", "moderator", "reason", "expires_at", "permanent", "duration", "at"],
  chat: ["user", "content", "color", "badges", "at"],
};

/** Person fields resolved from payload first, actor name second. */
const PERSON_FIELDS = new Set(["name", "user", "host"]);

const GROUP_BY_EVENT_TYPE: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(LAST_GROUP_EVENT).map(([group, type]) => [type, group]),
);

/** Event type → list accumulation ("newest first"). */
interface ListFeed {
  list: string;
  entry: (event: StreamEvent) => Record<string, unknown>;
  when?: (event: StreamEvent) => boolean;
}

const LIST_FEEDS: Readonly<Record<string, ListFeed>> = {
  follow: {
    list: "followers",
    entry: (e) => ({ name: e.actor?.name ?? "", at: e.at }),
  },
  subscription: {
    list: "subs",
    entry: (e) => ({ name: e.actor?.name ?? "", at: e.at }),
  },
  donation: {
    list: "donors",
    entry: (e) => ({ name: e.actor?.name ?? "", at: e.at, amount: e.payload["amount"] ?? "" }),
  },
  redeem: {
    list: "redeems",
    entry: (e) => ({ name: e.actor?.name ?? "", at: e.at }),
  },
  moderation: {
    list: "bans",
    entry: (e) => ({
      user: e.payload["user"] ?? e.actor?.name ?? "",
      reason: e.payload["reason"] ?? "",
      at: e.at,
    }),
    when: (e) => e.payload["action"] !== "unban",
  },
};

// ── Small helpers ────────────────────────────────────────────────────────────

const TOKEN_RE = /\{\{([^{}]*)\}\}/g;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPrimitive(value: unknown): value is string | number | boolean {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function numeric(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

/** Counter/counter values restricted to the frozen primitive envelope shape. */
function primitive(value: unknown): RuntimeValue {
  return isPrimitive(value) ? value : undefined;
}

/** Array from a counter value: an array or a JSON-encoded array string. */
function jsonArray(value: unknown): unknown[] | undefined {
  if (Array.isArray(value)) return value;
  if (typeof value === "string" && value !== "") {
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // Not JSON: not a list source.
    }
  }
  return undefined;
}

function scalarize(entry: unknown): string {
  if (typeof entry === "string") return entry;
  if (typeof entry === "number") return Number.isFinite(entry) ? String(entry) : "";
  if (typeof entry === "boolean") return entry ? "true" : "false";
  if (isRecord(entry)) {
    for (const key of ["name", "user", "label"]) {
      const value = entry[key];
      if (typeof value === "string") return value;
      if (typeof value === "number") return String(value);
    }
  }
  return "";
}

// ── Pure functions ───────────────────────────────────────────────────────────

/** Splits `swc:list.donors[2].amount` into base id + accessor. */
export function parseBindingId(id: string): ParsedBindingId {
  const bracket = id.indexOf("[");
  if (bracket < 0) return { base: id };
  const match = /^\[(\d+)\](?:\.([a-z0-9_]+))?$/.exec(id.slice(bracket));
  if (!match) return { base: id };
  const parsed: ParsedBindingId = { base: id.slice(0, bracket), index: Number(match[1]) };
  if (match[2] !== undefined) parsed.field = match[2];
  return parsed;
}

/** Renders a resolved value to display text (booleans as "true"/"false"). */
export function renderValue(value: RuntimeValue): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value === "boolean") return value ? "true" : "false";
  return Array.isArray(value) ? value.map(scalarize).join(", ") : scalarize(value);
}

/**
 * Substitutes `{{swc:...}}` tokens in a captured template. Non-`swc:` tokens
 * are left untouched. A `swc:` token NEVER stays visible: an id with no
 * resolved value renders the placeholder (empty string), never the raw token.
 */
export function substituteTokens(
  template: string,
  values: ReadonlyMap<string, RuntimeValue>,
): string {
  return template.replace(TOKEN_RE, (match: string, inner: string) => {
    const id = inner.trim();
    if (!id.startsWith("swc:")) return match;
    return renderValue(values.get(id));
  });
}

function lastFieldValue(event: StreamEvent, field: string): RuntimeValue {
  const payload = event.payload;
  switch (field) {
    case "at":
      return event.at;
    case "avatar":
      return event.actor?.avatar;
    case "moderator": {
      const moderator = payload["moderator"] ?? payload["banned_by"];
      return isPrimitive(moderator) ? moderator : undefined;
    }
    case "badges": {
      const badges = payload["badges_v2"] ?? payload["badges"];
      return Array.isArray(badges) ? badges : primitive(badges);
    }
    case "gifter":
      return primitive(payload["gifter"]);
    default: {
      const value = payload[field];
      if (value !== undefined && value !== null) return value as RuntimeValue;
      if (PERSON_FIELDS.has(field)) return event.actor?.name;
      return undefined;
    }
  }
}

function liveValue(state: BridgeState): RuntimeValue {
  const counter = primitive(state.counters["stream_is_live"]);
  if (counter !== undefined) return counter;
  const up = state.last["stream_up"];
  const down = state.last["stream_down"];
  if (!up && !down) return undefined;
  const upMs = up ? Date.parse(up.at) : -Infinity;
  const downMs = down ? Date.parse(down.at) : -Infinity;
  return upMs >= downMs;
}

function streamValue(state: BridgeState, field: string, now: Date): RuntimeValue {
  const counters = state.counters;
  const startedRaw =
    counters["stream_started_at"] ??
    state.last["stream_up"]?.payload["created_at"] ??
    state.last["stream_up"]?.at;
  switch (field) {
    case "is_live":
      return liveValue(state);
    case "started_at":
      return primitive(startedRaw);
    case "uptime": {
      if (liveValue(state) === false) return 0;
      const startedMs = typeof startedRaw === "string" ? Date.parse(startedRaw) : NaN;
      if (Number.isFinite(startedMs)) {
        return Math.max(0, Math.floor((now.getTime() - startedMs) / 1000));
      }
      return primitive(counters["stream_uptime"]);
    }
    default:
      return primitive(counters["stream_" + field]);
  }
}

function goalValue(state: BridgeState, rest: string): RuntimeValue {
  const dot = rest.indexOf(".");
  if (dot < 0) return undefined;
  const goal = rest.slice(0, dot);
  const field = rest.slice(dot + 1);
  const direct = primitive(state.counters[`goal_${goal}_${field}`]);
  if (direct !== undefined) return direct;
  const current = numeric(state.counters[`goal_${goal}_current`]);
  const target = numeric(state.counters[`goal_${goal}_target`]);
  if (current === undefined || target === undefined) return undefined;
  if (field === "percent") return target > 0 ? Math.round((current / target) * 100) : 0;
  if (field === "remaining") return Math.max(target - current, 0);
  return undefined;
}

function pollValue(state: BridgeState, field: string): RuntimeValue {
  const counterValue = state.counters["poll_" + field];
  if (counterValue !== undefined) {
    const list = jsonArray(counterValue);
    return list !== undefined ? list : primitive(counterValue);
  }
  const payload = state.last["poll"]?.payload;
  const value = payload?.[field];
  if (Array.isArray(value)) return value;
  return isPrimitive(value) ? value : undefined;
}

function lastValue(state: BridgeState, rest: string): RuntimeValue {
  const dot = rest.indexOf(".");
  if (dot < 0) return undefined;
  const eventType = LAST_GROUP_EVENT[rest.slice(0, dot)];
  if (!eventType) return undefined;
  const event = state.last[eventType];
  if (!event) return undefined;
  return lastFieldValue(event, rest.slice(dot + 1));
}

function listValue(state: BridgeState, counterName: string, localKey: string): RuntimeValue {
  const fromCounter = jsonArray(state.counters[counterName]);
  if (fromCounter !== undefined) return fromCounter;
  return state.lists[localKey];
}

function resolveBase(state: BridgeState, base: string, now: Date): RuntimeValue {
  let value: RuntimeValue;
  if (base.startsWith("swc:count.")) {
    value = primitive(state.counters[base.slice("swc:count.".length)]);
  } else if (base.startsWith("swc:stream.")) {
    value = streamValue(state, base.slice("swc:stream.".length), now);
  } else if (base.startsWith("swc:goal.")) {
    value = goalValue(state, base.slice("swc:goal.".length));
  } else if (base.startsWith("swc:poll.")) {
    value = pollValue(state, base.slice("swc:poll.".length));
  } else if (base.startsWith("swc:last_")) {
    value = lastValue(state, base.slice("swc:last_".length));
  } else if (base.startsWith("swc:list.")) {
    const name = base.slice("swc:list.".length);
    value = listValue(state, "list_" + name, name);
  } else if (base.startsWith("swc:top.")) {
    const name = base.slice("swc:top.".length);
    value = listValue(state, "top_" + name, name);
  } else {
    value = undefined;
  }
  if (value !== undefined) return value;
  // Compile-time initial values fill ids with no derived source.
  return state.initial[base];
}

/** Resolves one binding id against the derivation state. */
export function computeValue(
  state: BridgeState,
  id: string,
  now: Date = new Date(),
): RuntimeValue {
  const { base, index, field } = parseBindingId(id);
  const raw = resolveBase(state, base, now);
  if (index === undefined) return raw;
  const list = Array.isArray(raw) ? raw : undefined;
  const entry = list?.[index];
  if (entry === undefined || entry === null) return undefined;
  if (field === undefined) return entry as RuntimeValue;
  if (!isRecord(entry)) return undefined;
  const value = entry[field];
  return value === undefined || value === null ? undefined : (value as RuntimeValue);
}

/** Resolves every id of a binding table (undefined when no source). */
export function resolveTableValues(
  state: BridgeState,
  ids: Iterable<string>,
  now?: Date,
): Map<string, RuntimeValue> {
  const values = new Map<string, RuntimeValue>();
  for (const id of ids) values.set(id, computeValue(state, id, now));
  return values;
}

/** Hook names fired by one stream event (empty when the event fires none).
 * `swc:on.chat` fires per chat message; a keyword-marked chat fires BOTH
 * `swc:on.chat` and `swc:on.keyword`, in that order. */
export function hooksForEvent(event: StreamEvent): string[] {
  const names: string[] = [];
  const mapped = HOOK_BY_EVENT[event.type];
  if (mapped !== undefined) names.push(mapped);
  if (event.type === "chat") {
    // `swc:on.keyword` fires when chat matches a user-configured rule; the
    // server marks the match on the chat payload (`keyword` or `rule`).
    const marker = event.payload["keyword"] ?? event.payload["rule"];
    if (typeof marker === "string" && marker !== "") names.push("keyword");
  }
  return names;
}

// ── DOM model ────────────────────────────────────────────────────────────────

/** Walks the document-like root and captures render buckets + keyed elements. */
export function collectDom(root: DomRootLike, table: BindingTable): DomModel {
  const keyed = new Map<string, DomNodeLike[]>();
  const buckets: RenderBucket[] = [];

  const walk = (node: DomNodeLike, skip: boolean): void => {
    if (node.nodeType === 3) {
      if (skip) return;
      const template = node.nodeValue ?? "";
      if (!/\{\{[^{}]*\}\}/.test(template)) return;
      buckets.push({
        read: () => node.nodeValue ?? "",
        render: (values) => substituteTokens(template, values),
        write: (text) => {
          node.nodeValue = text;
        },
      });
      return;
    }
    let childSkip = skip;
    if (node.nodeType === 1 && node.getAttribute) {
      const key = node.getAttribute("data-swc-key");
      if (key !== null && key.trim() !== "") {
        const elements = keyed.get(key.trim()) ?? [];
        elements.push(node);
        keyed.set(key.trim(), elements);
      }
      // The embedded binding table is machine content: never substitute in it.
      if (node.getAttribute("id") === "swc-binding-table") childSkip = true;
    }
    const children = node.childNodes;
    if (!children) return;
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      if (child) walk(child, childSkip);
    }
  };
  walk(root, false);

  // Attribute templates come from the table's attribute targets (the minimal
  // DOM interface cannot enumerate attributes).
  for (const targets of Object.values(table.bindings)) {
    for (const target of targets) {
      if (target.kind !== "attribute" || !target.key || !target.attribute) continue;
      const attribute = target.attribute;
      for (const element of keyed.get(target.key) ?? []) {
        if (!element.getAttribute || !element.setAttribute) continue;
        const template = element.getAttribute(attribute);
        if (template === null) continue;
        buckets.push({
          read: () => element.getAttribute?.(attribute) ?? "",
          render: (values) => substituteTokens(template, values),
          write: (text) => element.setAttribute?.(attribute, text),
        });
      }
    }
  }

  return { keyed, buckets };
}

/** Re-renders every bucket from the value map (writes only on change). */
export function applyValues(
  model: DomModel,
  values: ReadonlyMap<string, RuntimeValue>,
): void {
  for (const bucket of model.buckets) {
    const text = bucket.render(values);
    if (bucket.read() !== text) bucket.write(text);
  }
}

// ── Bridge ───────────────────────────────────────────────────────────────────

function textContentOf(node: DomNodeLike): string {
  let out = "";
  const walk = (current: DomNodeLike): void => {
    if (current.nodeType === 3) {
      out += current.nodeValue ?? "";
      return;
    }
    const children = current.childNodes;
    if (!children) return;
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      if (child) walk(child);
    }
  };
  walk(node);
  return out;
}

function findBindingTableScript(root: DomRootLike): DomNodeLike | undefined {
  let found: DomNodeLike | undefined;
  const walk = (node: DomNodeLike): void => {
    if (found) return;
    if (node.nodeType === 1 && node.getAttribute?.("id") === "swc-binding-table") {
      found = node;
      return;
    }
    const children = node.childNodes;
    if (!children) return;
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      if (child) walk(child);
    }
  };
  walk(root);
  return found;
}

/** Reads the compiler's embedded `swc-binding-table` JSON from the DOM. */
function readBindingTable(root: DomRootLike): BindingTable {
  const script = findBindingTableScript(root);
  const text = script ? textContentOf(script).trim() : "";
  if (text === "") throw new Error("swc: binding table not found in the document");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("swc: binding table is not valid JSON");
  }
  if (!isRecord(parsed) || !isRecord(parsed["bindings"]) || !Array.isArray(parsed["animations"])) {
    throw new Error("swc: binding table has an unexpected shape");
  }
  return parsed as unknown as BindingTable;
}

function buildStreamUrl(busUrl: string, channelId: string): string {
  const separator = busUrl.includes("?") ? "&" : "?";
  return `${busUrl}${separator}channel=${encodeURIComponent(channelId)}`;
}

/** Creates the bridge: `swc.init` / `swc.on` / `swc.destroy` semantics. */
export function createBridge(options: BridgeOptions): Bridge {
  const root = options.doc;
  const now = options.now ?? ((): Date => new Date());
  const hooks = new Map<string, Set<BridgeHook>>();

  let source: EventSourceLike | undefined;
  let ticker: ReturnType<typeof setInterval> | undefined;
  let model: DomModel | undefined;
  let table: BindingTable | undefined;
  let state: BridgeState | undefined;
  let channelId = "";

  function render(): void {
    if (!model || !state || !table) return;
    const values = resolveTableValues(state, Object.keys(table.bindings), now());
    applyValues(model, values);
  }

  function stopStream(): void {
    if (source) {
      source.close();
      source = undefined;
    }
    if (ticker !== undefined) {
      clearInterval(ticker);
      ticker = undefined;
    }
  }

  function restartAnims(hookName: string): void {
    if (!model || !table) return;
    for (const anim of table.animations) {
      if (anim.event !== hookName) continue;
      for (const element of model.keyed.get(anim.key) ?? []) {
        const classList = element.classList;
        if (!classList) continue;
        // Animation restart mechanic (builder's choice): CSS animations only
        // start when the animated style actually changes. Removing the class
        // drops the running animation; reading offsetWidth forces a synchronous
        // style+layout flush so the browser cannot coalesce the class removal
        // and re-addition into one style change; re-adding the class then
        // restarts the design's @keyframes from frame 0. Designs opt in with
        // `.swc-anim { animation: ... }`.
        classList.remove(ANIM_CLASS);
        void element.offsetWidth;
        classList.add(ANIM_CLASS);
      }
    }
  }

  function feedList(event: StreamEvent): void {
    if (!state || !table) return;
    const feed = LIST_FEEDS[event.type];
    if (!feed || (feed.when && !feed.when(event))) return;
    // Keep at most what the table consumes (plus nothing when unbound).
    let cap = 0;
    const prefix = `swc:list.${feed.list}[`;
    for (const id of Object.keys(table.bindings)) {
      if (!id.startsWith(prefix)) continue;
      const index = parseBindingId(id).index;
      if (index !== undefined && index + 1 > cap) cap = index + 1;
    }
    if (cap === 0) return;
    const entries = state.lists[feed.list] ?? [];
    entries.unshift(feed.entry(event));
    entries.length = Math.min(entries.length, cap);
    state.lists[feed.list] = entries;
  }

  function handleSnapshot(envelope: Record<string, unknown>): void {
    if (!state) return;
    const counters = isRecord(envelope["counters"]) ? envelope["counters"] : {};
    const last = isRecord(envelope["last"]) ? envelope["last"] : {};
    // The snapshot is a full state image: replace counters and last wholesale.
    const nextCounters: Record<string, string | number | boolean> = {};
    for (const [name, value] of Object.entries(counters)) {
      if (isPrimitive(value)) nextCounters[name] = value;
    }
    const nextLast: Record<string, StreamEvent> = {};
    for (const [type, event] of Object.entries(last)) {
      if (isStreamEvent(event)) nextLast[type] = event;
    }
    state.counters = nextCounters;
    state.last = nextLast;
    // List counters (JSON arrays) are authoritative: they replace local state.
    for (const [name, value] of Object.entries(nextCounters)) {
      const match = /^(list|top)_(.+)$/.exec(name);
      if (!match) continue;
      const entries = jsonArray(value);
      if (entries) state.lists[match[2] ?? ""] = entries;
    }
    // Idempotent full re-apply to every binding (snapshots never fire hooks:
    // a reconnect must not replay alert animations).
    render();
  }

  function handleEvent(event: StreamEvent): void {
    if (!state) return;
    if (event.type === "counter_update") {
      const name = event.payload["counter"];
      const value = event.payload["value"];
      if (typeof name === "string" && name !== "" && isPrimitive(value)) {
        state.counters[name] = value;
      }
    } else {
      state.last[event.type] = event;
      feedList(event);
    }
    render();

    for (const hookName of hooksForEvent(event)) {
      restartAnims(hookName);
      const derived: Record<string, unknown> = {};
      const group = GROUP_BY_EVENT_TYPE[event.type];
      for (const field of LAST_GROUP_FIELDS[group ?? ""] ?? []) {
        const value = computeValue(state, `swc:last_${group}.${field}`);
        if (value !== undefined) derived[field] = value;
      }
      const payload: Record<string, unknown> = { ...event.payload, ...derived };
      for (const fn of hooks.get(hookName) ?? []) {
        try {
          fn(payload, event);
        } catch {
          // One broken design callback never blocks the other subscribers.
        }
      }
    }
  }

  function onStreamMessage(kind: "snapshot" | "event", data: string): void {
    let envelope: unknown;
    try {
      envelope = JSON.parse(data);
    } catch {
      return; // malformed frame: skip silently
    }
    if (!isRecord(envelope) || envelope["channelId"] !== channelId) return;
    if (envelope["kind"] !== kind) return;
    if (kind === "snapshot") {
      handleSnapshot(envelope);
    } else {
      const event = envelope["event"];
      if (isStreamEvent(event)) handleEvent(event);
    }
  }

  /** Loads table + model + state once; templates capture the original tokens. */
  function loadModel(): boolean {
    if (model && table && state) return true;
    try {
      const loaded = readBindingTable(root);
      table = loaded;
      model = collectDom(root, loaded);
      state = {
        counters: {},
        last: {},
        lists: {},
        initial: { ...(loaded.initialValues ?? {}) },
      };
      return true;
    } catch {
      // Best-effort at load: init() surfaces the precise table error later.
      return false;
    }
  }

  function init(initOptions: BridgeInitOptions): void {
    stopStream();
    if (!model || !table || !state) {
      // Throws with the precise error when the table is missing/unparseable.
      table = readBindingTable(root);
      model = collectDom(root, table);
      state = {
        counters: {},
        last: {},
        lists: {},
        initial: { ...(table.initialValues ?? {}) },
      };
    }
    channelId = initOptions.channelId;
    render();

    // Uptime is derived from the injectable clock; tick only while bound
    // (~0% idle budget: no timer at all when no widget shows uptime).
    if (Object.keys(table.bindings).includes("swc:stream.uptime")) {
      ticker = setInterval(() => render(), 1000);
    }

    source = options.eventSourceFactory(buildStreamUrl(initOptions.busUrl, initOptions.channelId));
    source.addEventListener("snapshot", (message) => onStreamMessage("snapshot", message.data));
    source.addEventListener("event", (message) => onStreamMessage("event", message.data));
  }

  function on(event: string, fn: BridgeHook): () => void {
    const name = event.startsWith("swc:on.") ? event.slice("swc:on.".length) : event;
    const subscribers = hooks.get(name) ?? new Set<BridgeHook>();
    subscribers.add(fn);
    hooks.set(name, subscribers);
    return () => {
      subscribers.delete(fn);
    };
  }

  function destroy(): void {
    stopStream();
    hooks.clear();
    model = undefined;
    table = undefined;
    state = undefined;
    channelId = "";
  }

  // Placeholder render at LOAD: the token-laden compiled DOM must never paint
  // raw `{{swc:...}}` text — not before init(), not without it (late or
  // missing wiring). Every binding target renders the placeholder (or its
  // initialValues) the moment the bridge script executes.
  if (loadModel()) render();

  return { init, on, destroy };
}

/** Narrowing helper for StreamEvent-shaped envelope payloads. */
function isStreamEvent(value: unknown): value is StreamEvent {
  return (
    isRecord(value) &&
    typeof value["type"] === "string" &&
    typeof value["at"] === "string" &&
    isRecord(value["payload"])
  );
}
