/**
 * KeywordMatcher (T11, specs S3/S10) — the server-side feed that marks chat
 * events matching a user-configured keyword rule.
 *
 * The frozen bridge semantics treat the payload markers as the match signal
 * (`swc:on.keyword` fires for chat events whose payload carries `keyword` /
 * `rule`); this matcher is the "server marks the match on the chat payload"
 * piece. It wraps a sink in the app's event pipeline (`(input:
 * AddEventInput) => void` — composable beside `store.addEvent`) and forwards
 * every input exactly once:
 *
 * - Rules come from settings (`keyword.rules` JSON: `[{ pattern, label }]`)
 *   and arrive through the constructor — no store coupling here (a later unit
 *   wires settings). Matching is case-insensitive substring; the first
 *   matching rule wins.
 * - A chat input whose `payload.content` matches a rule is annotated IN PLACE
 *   (`payload.keyword` = the matched text as it appears in the content;
 *   `payload.rule` = the rule's label) and passed through once. Non-chat
 *   inputs and non-matching chat pass through untouched.
 * - A malformed rules string (or rules that do not match the schema) means
 *   zero rules plus a surfaced error callback — never a crash. An empty rules
 *   string or list is absence of configuration, not an error.
 *
 * Pure and synchronous: no clock, no I/O.
 */

import type { AddEventInput } from "../store/event-store.js";

/** One settings rule: case-insensitive substring `pattern` with a `label`. */
export interface KeywordRule {
  pattern: string;
  label: string;
}

/** Settings value: the `keyword.rules` JSON string or parsed rules. */
export type KeywordRulesInput = string | readonly KeywordRule[];

/** Surfaces malformed-rules errors (the constructor never throws). */
export type KeywordErrorCallback = (error: Error) => void;

export interface KeywordMatcherOptions {
  /** `[{ pattern, label }]` JSON string or already-parsed rules. */
  rules: KeywordRulesInput;
  /** Wrapped sink — receives every forwarded `AddEventInput`. */
  sink: (input: AddEventInput) => void;
  /** Called once per malformed rules input with a descriptive error. */
  onError?: KeywordErrorCallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validates the `[{ pattern, label }]` schema; null when malformed. */
function validateRules(value: unknown): KeywordRule[] | null {
  if (!Array.isArray(value)) return null;
  const rules: KeywordRule[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) return null;
    const pattern = entry["pattern"];
    const label = entry["label"];
    if (typeof pattern !== "string" || pattern === "") return null;
    if (typeof label !== "string") return null;
    rules.push({ pattern, label });
  }
  return rules;
}

function report(onError: KeywordErrorCallback | undefined, error: Error): void {
  if (!onError) return;
  try {
    onError(error);
  } catch {
    // A broken error callback must never take the pipeline down.
  }
}

/** Parses rules with the "malformed = zero rules + surfaced error" policy. */
function parseRules(input: KeywordRulesInput, onError?: KeywordErrorCallback): KeywordRule[] {
  let raw: unknown = input;
  if (typeof input === "string") {
    if (input.trim() === "") return [];
    try {
      raw = JSON.parse(input);
    } catch (error) {
      report(onError, error instanceof Error ? error : new Error(String(error)));
      return [];
    }
  }
  const rules = validateRules(raw);
  if (rules === null) {
    report(onError, new Error('keyword rules must match "[{ pattern, label }]"'));
    return [];
  }
  return rules;
}

export class KeywordMatcher {
  readonly #sink: (input: AddEventInput) => void;
  readonly #rules: KeywordRule[];

  constructor(options: KeywordMatcherOptions) {
    this.#sink = options.sink;
    this.#rules = parseRules(options.rules, options.onError);
  }

  /** Sink-shaped handler: composable with `(input: AddEventInput) => void`. */
  addEvent(input: AddEventInput): void {
    const payload = input.payload;
    if (input.type !== "chat" || payload === undefined) {
      this.#sink(input);
      return;
    }
    const content = payload["content"];
    if (typeof content !== "string") {
      this.#sink(input);
      return;
    }
    const match = this.#match(content);
    if (match === undefined) {
      this.#sink(input);
      return;
    }
    payload["keyword"] = match.text;
    payload["rule"] = match.label;
    this.#sink(input);
  }

  /** First rule whose pattern occurs in the content (case-insensitive). */
  #match(content: string): { text: string; label: string } | undefined {
    const haystack = content.toLowerCase();
    for (const rule of this.#rules) {
      const at = haystack.indexOf(rule.pattern.toLowerCase());
      if (at < 0) continue;
      return {
        text: content.slice(at, at + rule.pattern.length),
        label: rule.label,
      };
    }
    return undefined;
  }
}
