/**
 * KeywordMatcher (T11) — parent-frozen semantics.
 *
 * The matcher wraps a sink in the app's event pipeline (`(input:
 * AddEventInput) => void`, composable beside `store.addEvent`): rules arrive
 * through the constructor from settings (`keyword.rules` JSON:
 * `[{ pattern, label }]`, case-insensitive substring matching), a matching
 * chat input is annotated IN PLACE (`payload.keyword` = the matched text,
 * `payload.rule` = the rule's label) and passed through exactly once, and
 * everything else passes through untouched. A malformed rules string means
 * zero rules plus a surfaced error callback — never a crash.
 */

import { describe, expect, it } from "vitest";
import {
  KeywordMatcher,
  type KeywordRule,
  type KeywordMatcherOptions,
} from "../../src/projection/keyword-matcher.js";
import type { AddEventInput } from "../../src/store/event-store.js";

function captureSink(): { calls: AddEventInput[]; sink: (input: AddEventInput) => void } {
  const calls: AddEventInput[] = [];
  return { calls, sink: (input) => void calls.push(input) };
}

function chat(content: string, extra: Record<string, unknown> = {}): AddEventInput {
  return {
    platform: "kick",
    channelId: "chan-1",
    type: "chat",
    actor: { name: "caro" },
    payload: { id: "m-1", content, ...extra },
    at: "2026-11-26T12:00:00+00:00",
  };
}

function makeMatcher(
  rules: string | readonly KeywordRule[],
  onError?: KeywordMatcherOptions["onError"],
): { matcher: KeywordMatcher; calls: AddEventInput[] } {
  const { calls, sink } = captureSink();
  return { matcher: new KeywordMatcher({ rules, sink, onError }), calls };
}

describe("KeywordMatcher — matching and pass-through", () => {
  it("annotates a matching chat input in place and passes it through exactly once", () => {
    const { matcher, calls } = makeMatcher('[{ "pattern": "hype", "label": "Hype train" }]');
    const input = chat("hype incoming!");

    matcher.addEvent(input);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toBe(input);
    expect(input.payload?.["keyword"]).toBe("hype");
    expect(input.payload?.["rule"]).toBe("Hype train");
  });

  it("keeps the matched text as it appears in the content", () => {
    const { matcher, calls } = makeMatcher([{ pattern: "HYPE", label: "A" }]);
    const input = chat("big HYPE moment");

    matcher.addEvent(input);

    expect(calls).toHaveLength(1);
    expect(input.payload?.["keyword"]).toBe("HYPE");
    expect(input.payload?.["rule"]).toBe("A");
  });

  it("passes non-matching chat through untouched", () => {
    const { matcher, calls } = makeMatcher('[{ "pattern": "hype", "label": "A" }]');
    const input = chat("hello chat");

    matcher.addEvent(input);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toBe(input);
    expect(input.payload).not.toHaveProperty("keyword");
    expect(input.payload).not.toHaveProperty("rule");
  });

  it("passes non-chat inputs through untouched even when their content matches", () => {
    const { matcher, calls } = makeMatcher('[{ "pattern": "hype", "label": "A" }]');
    const input: AddEventInput = {
      platform: "kick",
      channelId: "chan-1",
      type: "follow",
      actor: { name: "caro" },
      payload: { content: "hype" },
    };

    matcher.addEvent(input);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toBe(input);
    expect(input.payload).not.toHaveProperty("keyword");
    expect(input.payload).not.toHaveProperty("rule");
  });

  it("annotates once with the first matching rule when several rules match", () => {
    const { matcher, calls } = makeMatcher([
      { pattern: "hype", label: "Short" },
      { pattern: "hype tr", label: "Long" },
    ]);
    const input = chat("HYPE TR right now");

    matcher.addEvent(input);

    expect(calls).toHaveLength(1);
    expect(input.payload?.["keyword"]).toBe("HYPE");
    expect(input.payload?.["rule"]).toBe("Short");
  });

  it("routes different messages to the rules they match", () => {
    const { matcher, calls } = makeMatcher([
      { pattern: "gg", label: "Good game" },
      { pattern: "clip", label: "Clip it" },
    ]);
    const first = chat("GG everyone!");
    const second = chat("someone clip that");

    matcher.addEvent(first);
    matcher.addEvent(second);

    expect(calls).toEqual([first, second]);
    expect(first.payload?.["rule"]).toBe("Good game");
    expect(second.payload?.["rule"]).toBe("Clip it");
    expect(first.payload?.["keyword"]).toBe("GG");
  });

  it("matches rules case-insensitively as literal substrings", () => {
    const { matcher } = makeMatcher([{ pattern: "LuL", label: "Laughs" }]);
    const upper = chat("LUL wow");
    const lower = chat("lul wow");

    matcher.addEvent(upper);
    matcher.addEvent(lower);

    expect(upper.payload?.["rule"]).toBe("Laughs");
    expect(upper.payload?.["keyword"]).toBe("LUL");
    expect(lower.payload?.["keyword"]).toBe("lul");
  });

  it("does nothing special for chat without a string content", () => {
    const { matcher, calls } = makeMatcher([{ pattern: "hype", label: "A" }]);
    const input: AddEventInput = {
      platform: "kick",
      channelId: "chan-1",
      type: "chat",
      payload: { id: "m-2" },
    };

    matcher.addEvent(input);

    expect(calls).toHaveLength(1);
    expect(input.payload).not.toHaveProperty("keyword");
    expect(input.payload).not.toHaveProperty("rule");
  });
});

describe("KeywordMatcher — rules parsing", () => {
  const malformed: Array<[string, string]> = [
    ["broken JSON", "{ not json"],
    ["root is not an array", '{"pattern": "hype", "label": "A"}'],
    ["entry is not an object", '["hype"]'],
    ["entry without pattern", '[{ "label": "A" }]'],
    ["entry with empty pattern", '[{ "pattern": "", "label": "A" }]'],
    ["entry with non-string pattern", '[{ "pattern": 5, "label": "A" }]'],
    ["entry with non-string label", '[{ "pattern": "hype", "label": 7 }]'],
  ];

  for (const [name, rules] of malformed) {
    it(`treats ${name} as zero rules and surfaces the error without crashing`, () => {
      const errors: Error[] = [];
      expect(() => {
        const matcher = new KeywordMatcher({
          rules,
          sink: () => undefined,
          onError: (error) => void errors.push(error),
        });
        matcher.addEvent(chat("hype"));
      }).not.toThrow();

      expect(errors).toHaveLength(1);
      expect(errors[0]).toBeInstanceOf(Error);

      const { calls } = captureSink();
      const matcher = new KeywordMatcher({ rules, sink: calls.push.bind(calls) });
      const input = chat("hype");
      matcher.addEvent(input);

      expect(calls).toHaveLength(1);
      expect(input.payload).not.toHaveProperty("keyword");
      expect(input.payload).not.toHaveProperty("rule");
    });
  }

  it("treats an empty rules string and an empty list as no rules without an error", () => {
    for (const rules of ["", "   ", "[]"] as const) {
      const errors: Error[] = [];
      const { matcher, calls } = makeMatcher(rules, (error) => void errors.push(error));
      const input = chat("hype");

      matcher.addEvent(input);

      expect(errors).toHaveLength(0);
      expect(calls).toHaveLength(1);
      expect(input.payload).not.toHaveProperty("keyword");
    }
  });

  it("accepts already-parsed rule arrays with the same semantics", () => {
    const { matcher, calls } = makeMatcher([{ pattern: "gg", label: "Good game" }]);
    const input = chat("gg wp");

    matcher.addEvent(input);

    expect(calls).toHaveLength(1);
    expect(input.payload?.["keyword"]).toBe("gg");
    expect(input.payload?.["rule"]).toBe("Good game");
  });

  it("survives a throwing error callback", () => {
    expect(() => {
      const matcher = new KeywordMatcher({
        rules: "{ not json",
        sink: () => undefined,
        onError: () => {
          throw new Error("boom");
        },
      });
      matcher.addEvent(chat("hype"));
    }).not.toThrow();
  });
});
