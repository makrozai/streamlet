/**
 * Binding application: token resolution in text nodes, attribute values,
 * `[N].field` list accessors and asset (css/js) targets, driven by the pure
 * functions of the bridge core and the DOM model (frozen compiler contract:
 * tokens stay in the document and are resolved in place via data-swc-key).
 */

import { describe, expect, it } from "vitest";

import {
  applyValues,
  collectDom,
  computeValue,
  parseBindingId,
  renderValue,
  resolveTableValues,
  substituteTokens,
  type BridgeState,
  type RuntimeValue,
} from "../../src/runtime/bridge-core.js";
import type { StreamEvent } from "../../src/domain/events.js";
import { asTextNode, el, text, FakeDocument, FakeElement } from "./helpers/fake-dom.js";
import { streamEvent, widgetFixture } from "./fixtures.js";

function state(overrides: Partial<BridgeState> = {}): BridgeState {
  return {
    counters: {},
    last: {},
    lists: {},
    initial: {},
    ...overrides,
  };
}

describe("parseBindingId", () => {
  it("splits plain ids, list accessors and scalar entry accessors", () => {
    expect(parseBindingId("swc:last_follow.name")).toEqual({ base: "swc:last_follow.name" });
    expect(parseBindingId("swc:list.donors[2].amount")).toEqual({
      base: "swc:list.donors",
      index: 2,
      field: "amount",
    });
    expect(parseBindingId("swc:last_gift.giftees[0]")).toEqual({
      base: "swc:last_gift.giftees",
      index: 0,
    });
  });
});

describe("renderValue", () => {
  it("renders scalars with T4 conventions (booleans as true/false strings)", () => {
    expect(renderValue("ana")).toBe("ana");
    expect(renderValue(1280)).toBe("1280");
    expect(renderValue(true)).toBe("true");
    expect(renderValue(false)).toBe("false");
    expect(renderValue(undefined)).toBe("");
    expect(renderValue(Number.NaN)).toBe("");
  });

  it("joins array entries and scalarizes object entries by identity field", () => {
    expect(renderValue(["ana", "beto"])).toBe("ana, beto");
    expect(renderValue([{ name: "ana" }, { user: "troll" }, { label: "x" }, {}])).toBe(
      "ana, troll, x, ",
    );
    expect(renderValue([])).toBe("");
  });
});

describe("substituteTokens", () => {
  const values = new Map<string, RuntimeValue>([
    ["swc:last_follow.name", "ana"],
    ["swc:count.followers", 1280],
  ]);

  it("resolves tokens in place and tolerates inner whitespace", () => {
    expect(substituteTokens("Hi {{swc:last_follow.name}} ({{ swc:count.followers }})!", values)).toBe(
      "Hi ana (1280)!",
    );
  });

  it("leaves non-swc tokens untouched and placeholders unknown swc ids", () => {
    // Acceptance (owner bug fix): a swc: token is NEVER left visible — an id
    // with no value renders the placeholder (empty string).
    expect(substituteTokens("{{other.thing}} {{swc:nope}}", values)).toBe(
      "{{other.thing}} ",
    );
  });
});

describe("computeValue", () => {
  const last: Record<string, StreamEvent> = {
    follow: streamEvent("follow", { actor: { name: "ana", avatar: "https://img/a.png" } }),
    subscription: streamEvent("subscription", {
      actor: { name: "beto" },
      payload: { months: 7 },
    }),
    gift: streamEvent("gift", {
      actor: { name: "ana" },
      payload: { gifter: "ana", count: 3, giftees: ["l1", "l2", "l3"] },
    }),
    moderation: streamEvent("moderation", {
      actor: { name: "troll" },
      payload: {
        action: "ban",
        user: "troll",
        banned_by: "mod1",
        permanent: false,
        duration: 10,
      },
    }),
    chat: streamEvent("chat", {
      actor: { name: "caro" },
      payload: {
        content: "hello",
        badges_v2: [{ name: "mod", badge_type: "mod", image_url: "https://img/mod.png" }],
      },
    }),
    poll: streamEvent("poll", {
      payload: {
        title: "Game?",
        remaining: 42,
        options: [
          { label: "A", votes: 3 },
          { label: "B", votes: 5 },
        ],
      },
    }),
    stream_up: streamEvent("stream_up", {
      payload: { created_at: "2026-11-26T12:00:00.000Z" },
    }),
  };
  const s = state({
    counters: {
      followers: 1280,
      stream_is_live: true,
      goal_kicks_current: 300,
      goal_kicks_target: 1000,
      list_donors: JSON.stringify([
        { name: "ana", at: "t1", amount: 500 },
        { name: "beto", at: "t2", amount: 50 },
      ]),
    },
    last,
  });

  it("resolves counter and stream bindings from counters", () => {
    expect(computeValue(s, "swc:count.followers")).toBe(1280);
    expect(computeValue(s, "swc:stream.is_live")).toBe(true);
    expect(renderValue(computeValue(s, "swc:stream.is_live"))).toBe("true");
  });

  it("derives swc:last_* values from the newest event per type", () => {
    expect(computeValue(s, "swc:last_follow.name")).toBe("ana");
    expect(computeValue(s, "swc:last_follow.avatar")).toBe("https://img/a.png");
    expect(computeValue(s, "swc:last_follow.at")).toBe("2026-11-26T12:00:00.000Z");
    expect(computeValue(s, "swc:last_sub.months")).toBe(7);
    expect(computeValue(s, "swc:last_sub.gifter")).toBeUndefined();
    expect(computeValue(s, "swc:last_ban.user")).toBe("troll");
    expect(computeValue(s, "swc:last_ban.moderator")).toBe("mod1");
    expect(computeValue(s, "swc:last_ban.permanent")).toBe(false);
    expect(computeValue(s, "swc:last_chat.content")).toBe("hello");
    expect(computeValue(s, "swc:last_chat.badges")).toBeDefined();
  });

  it("applies [N].field accessors to payload lists and counters lists", () => {
    expect(computeValue(s, "swc:last_gift.giftees[0]")).toBe("l1");
    expect(computeValue(s, "swc:last_gift.giftees[2]")).toBe("l3");
    expect(computeValue(s, "swc:last_gift.giftees[3]")).toBeUndefined();
    expect(computeValue(s, "swc:last_chat.badges[0].image_url")).toBe("https://img/mod.png");
    expect(computeValue(s, "swc:poll.options[1].votes")).toBe(5);
    expect(computeValue(s, "swc:list.donors[1].amount")).toBe(50);
    expect(computeValue(s, "swc:list.donors[1].name")).toBe("beto");
    expect(computeValue(s, "swc:list.donors[9].name")).toBeUndefined();
    expect(renderValue(computeValue(s, "swc:list.donors[9].name"))).toBe("");
  });

  it("prefers accumulated list entries when no list counter is present", () => {
    const withAccumulated = state({
      lists: { donors: [{ name: "caro", at: "t3", amount: 5 }] },
    });
    expect(computeValue(withAccumulated, "swc:list.donors[0].name")).toBe("caro");
  });

  it("derives goal percent/remaining from goal current/target counters", () => {
    expect(computeValue(s, "swc:goal.kicks.current")).toBe(300);
    expect(computeValue(s, "swc:goal.kicks.target")).toBe(1000);
    expect(computeValue(s, "swc:goal.kicks.percent")).toBe(30);
    expect(computeValue(s, "swc:goal.kicks.remaining")).toBe(700);
  });

  it("derives stream uptime from stream_started_at with the injected clock", () => {
    const now = new Date("2026-11-26T12:01:40.000Z");
    expect(computeValue(s, "swc:stream.started_at")).toBe("2026-11-26T12:00:00.000Z");
    expect(computeValue(s, "swc:stream.uptime", now)).toBe(100);
  });

  it("falls back to compile-time initial values and returns undefined for hooks", () => {
    const withInitial = state({ initial: { "swc:last_sub.name": "Beto" } });
    expect(computeValue(withInitial, "swc:last_sub.name")).toBe("Beto");
    expect(computeValue(s, "swc:on.follow")).toBeUndefined();
    // Derived values win over initial values.
    expect(computeValue(s, "swc:last_follow.name")).toBe("ana");
  });

  it("resolves whole tables per id", () => {
    const values = resolveTableValues(s, ["swc:count.followers", "swc:last_follow.name"]);
    expect(values.get("swc:count.followers")).toBe(1280);
    expect(values.get("swc:last_follow.name")).toBe("ana");
  });
});

describe("binding application (collectDom + applyValues)", () => {
  it("resolves text tokens in place and preserves static siblings", () => {
    const root = el("p", { "data-swc-key": "k" }, [
      text("Hi {{swc:last_follow.name}}, you have {{swc:count.followers}} "),
      el("b", {}, [text("!")]),
    ]);
    const doc = new FakeDocument(root);
    const model = collectDom(doc, {
      widgetType: "custom",
      size: { width: 1, height: 1 },
      bindings: {
        "swc:last_follow.name": [{ kind: "text", key: "k" }],
        "swc:count.followers": [{ kind: "text", key: "k" }],
      },
      animations: [],
    });

    applyValues(
      model,
      new Map<string, RuntimeValue>([
        ["swc:last_follow.name", "ana"],
        ["swc:count.followers", 1280],
      ]),
    );

    const parent = root;
    const first = asTextNode(parent.childNodes[0]);
    expect(first.nodeValue).toBe("Hi ana, you have 1280 ");
    const nested = parent.childNodes[1];
    expect(nested).toBeInstanceOf(FakeElement);
    expect(asTextNode((nested as FakeElement).childNodes[0]).nodeValue).toBe("!");
  });

  it("re-renders from the captured template (idempotent, write-on-change)", () => {
    const root = el("p", { "data-swc-key": "k" }, [text("{{swc:last_follow.name}}")]);
    const doc = new FakeDocument(root);
    const model = collectDom(doc, {
      widgetType: "custom",
      size: { width: 1, height: 1 },
      bindings: { "swc:last_follow.name": [{ kind: "text", key: "k" }] },
      animations: [],
    });

    const values = new Map<string, RuntimeValue>([["swc:last_follow.name", "ana"]]);
    applyValues(model, values);
    applyValues(model, values);
    const node = asTextNode(root.childNodes[0]);
    expect(node.nodeValue).toBe("ana");
    expect(node.writes).toBe(1);

    // A new value re-renders from the original template, not from the output.
    applyValues(model, new Map<string, RuntimeValue>([["swc:last_follow.name", "beto"]]));
    expect(node.nodeValue).toBe("beto");
  });

  it("resolves attribute targets (tokens stay in attribute values)", () => {
    const fixture = widgetFixture();
    const model = collectDom(fixture.doc, fixture.table);
    applyValues(
      model,
      new Map<string, RuntimeValue>([["swc:last_follow.avatar", "https://img/a.png"]]),
    );
    const img = fixture.byKey("avatar");
    expect(img.getAttribute("src")).toBe("https://img/a.png");
  });

  it("renders [N].field list accessors into their elements", () => {
    const fixture = widgetFixture();
    const model = collectDom(fixture.doc, fixture.table);
    applyValues(
      model,
      new Map<string, RuntimeValue>([
        ["swc:list.donors[0].name", "ana"],
        ["swc:list.donors[0].amount", 500],
      ]),
    );
    expect(fixture.textOf("donor0")).toBe("ana (500)");
  });

  it("substitutes asset targets in css/js (data-swc-asset and inline raw text)", () => {
    const root = el("html", {}, [
      el("head", {}, [
        el("style", { "data-swc-asset": "style.css" }, [
          text('.x { background: url("{{swc:last_follow.avatar}}"); }'),
        ]),
        el("style", {}, [text(".inline { color: {{swc:last_follow.avatar}}; }")]),
      ]),
      el("body", {}, [
        el("script", { "data-swc-asset": "widget.js" }, [text('const n = "{{swc:last_follow.name}}";')]),
      ]),
    ]);
    const doc = new FakeDocument(root);
    const model = collectDom(doc, {
      widgetType: "custom",
      size: { width: 1, height: 1 },
      bindings: {
        "swc:last_follow.avatar": [
          { kind: "asset", file: "style.css" },
          { kind: "asset", file: "index.html" },
        ],
        "swc:last_follow.name": [{ kind: "asset", file: "widget.js" }],
      },
      animations: [],
    });

    applyValues(
      model,
      new Map<string, RuntimeValue>([
        ["swc:last_follow.avatar", "https://img/a.png"],
        ["swc:last_follow.name", "ana"],
      ]),
    );

    const styles = collectTexts(root);
    expect(styles[0]).toBe('.x { background: url("https://img/a.png"); }');
    expect(styles[1]).toBe(".inline { color: https://img/a.png; }");
    expect(styles[2]).toBe('const n = "ana";');
  });

  it("skips missing elements silently and leaves non-swc tokens untouched", () => {
    const fixture = widgetFixture({
      extraBindings: {
        "swc:last_sub.name": [{ kind: "text", key: "ghost" }],
        "swc:last_host.host": [{ kind: "attribute", key: "ghost", attribute: "title" }],
      },
    });
    const model = collectDom(fixture.doc, fixture.table);
    expect(() =>
      applyValues(
        model,
        new Map<string, RuntimeValue>([
          ["swc:last_sub.name", "beto"],
          ["swc:last_host.host", "hank"],
          ["swc:last_follow.name", "ana"],
        ]),
      ),
    ).not.toThrow();
    expect(fixture.textOf("name")).toBe("ana");
  });

  it("never touches the embedded swc-binding-table script", () => {
    const root = el("html", {}, [
      el("body", {}, [
        el("script", { id: "swc-binding-table" }, [
          text('{"initialValues":{"swc:last_follow.name":"{{swc:last_follow.name}}"}}'),
        ]),
      ]),
    ]);
    const doc = new FakeDocument(root);
    const model = collectDom(doc, {
      widgetType: "custom",
      size: { width: 1, height: 1 },
      bindings: {},
      animations: [],
    });
    applyValues(model, new Map<string, RuntimeValue>([["swc:last_follow.name", "ana"]]));
    expect(collectTexts(root)[0]).toBe(
      '{"initialValues":{"swc:last_follow.name":"{{swc:last_follow.name}}"}}',
    );
    expect(model.buckets).toHaveLength(0);
  });
});

function collectTexts(root: FakeElement): string[] {
  const out: string[] = [];
  const walk = (node: FakeElement): void => {
    for (const child of node.childNodes) {
      if (child instanceof FakeElement) walk(child);
      else out.push(child.nodeValue ?? "");
    }
  };
  walk(root);
  return out;
}
