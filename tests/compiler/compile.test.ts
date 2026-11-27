import { describe, expect, it } from "vitest";
import {
  BRIDGE_PLACEHOLDER,
  CompileError,
  compileWidget,
  type CompileErrorCode,
  type CompileInput,
  type CompileInstanceConfig,
  type VariableResolutionConfig,
} from "../../src/compiler/compile.js";

function compile(
  html: string,
  opts: {
    type?: string;
    css?: string;
    js?: string;
    resolution?: VariableResolutionConfig;
  } = {},
) {
  const input: CompileInput = {
    design: { html, css: opts.css, js: opts.js },
    manifest: {
      type: opts.type ?? "custom",
      size: { width: 400, height: 120 },
    },
    resolution: opts.resolution,
  };
  return compileWidget(input);
}

function expectCompileError(
  run: () => unknown,
  code: CompileErrorCode,
): CompileError {
  try {
    run();
  } catch (err) {
    expect(err).toBeInstanceOf(CompileError);
    const e = err as CompileError;
    expect(e.code).toBe(code);
    return e;
  }
  throw new Error(`expected compile to fail with ${code}`);
}

describe("compile pipeline", () => {
  it("resolves tokens in HTML text and attribute values into the binding table", () => {
    const out = compile(
      `<div class="pill">
  <img src="{{swc:last_follow.avatar}}" alt="">
  <span>{{swc:last_follow.name}}</span>
</div>`,
    );
    const targets = out.bindingTable.bindings;
    expect(Object.keys(targets).sort()).toEqual([
      "swc:last_follow.avatar",
      "swc:last_follow.name",
    ]);
    const avatar = targets["swc:last_follow.avatar"] ?? [];
    expect(avatar).toHaveLength(1);
    expect(avatar[0]?.kind).toBe("attribute");
    expect(avatar[0]?.attribute).toBe("src");
    expect(avatar[0]?.key).toBeTruthy();
    const name = targets["swc:last_follow.name"] ?? [];
    expect(name).toHaveLength(1);
    expect(name[0]?.kind).toBe("text");
    expect(name[0]?.key).toBeTruthy();
    // The tokens stay in the document; the runtime bridge resolves them live.
    expect(out.html).toContain("{{swc:last_follow.name}}");
    expect(out.html).toContain("{{swc:last_follow.avatar}}");
    // Elements get a stable identity the bridge can target.
    expect(out.html).toContain(`data-swc-key="${name[0]?.key}"`);
    expect(out.html).toContain(`data-swc-key="${avatar[0]?.key}"`);
  });

  it("keeps duplicate tokens and trims token whitespace", () => {
    const out = compile(
      `<p>{{swc:last_follow.name}}</p><p>{{ swc:last_follow.name }}</p>`,
    );
    const targets = out.bindingTable.bindings["swc:last_follow.name"] ?? [];
    expect(targets).toHaveLength(2);
    expect(targets.every((t) => t.kind === "text")).toBe(true);
    expect(Object.keys(out.bindingTable.bindings)).toEqual(["swc:last_follow.name"]);
  });

  it("rejects unknown tokens with a typed error listing the token", () => {
    const fromText = expectCompileError(
      () => compile(`<p>{{swc:nope}}</p>`),
      "unknown_token",
    );
    expect(fromText.token).toBe("swc:nope");
    expect(fromText.message).toContain("swc:nope");

    const fromAttr = expectCompileError(
      () => compile(`<img src="{{swc:nope_here}}" alt="">`),
      "unknown_token",
    );
    expect(fromAttr.token).toBe("swc:nope_here");
    expect(fromAttr.message).toContain("swc:nope_here");
  });

  it("validates list accessors against the catalog entry fields", () => {
    const out = compile(
      `<li>{{swc:list.donors[2].amount}}</li><li>{{swc:list.donors[0].name}}</li>`,
    );
    expect(Object.keys(out.bindingTable.bindings).sort()).toEqual([
      "swc:list.donors[0].name",
      "swc:list.donors[2].amount",
    ]);

    expectCompileError(
      () => compile(`<li>{{swc:list.donors[2].nope}}</li>`),
      "unknown_token",
    );
    expectCompileError(
      () => compile(`<li>{{swc:last_follow.name[0]}}</li>`),
      "unknown_token",
    );
    expectCompileError(() => compile(`<li>{{swc:list.donors.x}}</li>`), "unknown_token");
  });

  it("ignores tokens outside the swc: namespace", () => {
    const out = compile(`<p>{{other.thing}}</p>`);
    expect(out.bindingTable.bindings).toEqual({});
    expect(out.html).toContain("{{other.thing}}");
  });

  it("allows catalog variables beyond the type's required set", () => {
    const out = compile(
      `<p>{{swc:last_follow.name}}</p><p>{{swc:count.viewers}}</p><p>{{swc:stream.uptime}}</p>`,
      { type: "pill-last-follower" },
    );
    // Governance: validation is against the catalog, never against the type.
    expect(Object.keys(out.bindingTable.bindings).sort()).toEqual([
      "swc:count.viewers",
      "swc:last_follow.name",
      "swc:stream.uptime",
    ]);
    expect(out.bindingTable.widgetType).toBe("pill-last-follower");
  });

  it("collects data-swc-anim elements into the binding table", () => {
    const out = compile(
      `<div><b data-swc-anim="follow">NEW</b><i data-swc-anim="milestone">!!</i></div>`,
    );
    expect(out.bindingTable.animations).toHaveLength(2);
    const follow = out.bindingTable.animations.find((a) => a.event === "follow");
    expect(follow?.key).toBeTruthy();
    expect(out.html).toContain(`data-swc-key="${follow?.key}"`);
    expect(out.bindingTable.animations.map((a) => a.event)).toEqual([
      "follow",
      "milestone",
    ]);
  });

  it("rejects data-swc-anim events outside the swc:on.* hooks", () => {
    const e = expectCompileError(
      () => compile(`<b data-swc-anim="chatx">x</b>`),
      "unknown_event",
    );
    expect(e.event).toBe("chatx");
    expect(e.message).toContain("chatx");
  });

  it("produces the same binding table modulo DOM shape for two designs (golden)", () => {
    const designA = compile(
      `<div class="pill">
  <img src="{{swc:last_follow.avatar}}" alt="">
  <span class="name">{{swc:last_follow.name}}</span>
  <span class="count">{{swc:count.followers}}</span>
  <b data-swc-anim="follow">NEW</b>
</div>`,
      { type: "pill-last-follower" },
    );
    const designB = compile(
      `<section id="f">
  <header><em data-icon="{{swc:last_follow.avatar}}">x</em></header>
  <p>{{swc:count.followers}}</p>
  <p><i>{{swc:last_follow.name}}</i></p>
  <u data-swc-anim="follow">!</u>
</section>`,
      { type: "pill-last-follower" },
    );

    const normalize = (out: typeof designA) => ({
      bindings: Object.fromEntries(
        Object.entries(out.bindingTable.bindings).map(([id, targets]) => [
          id,
          targets.map((t) => t.kind).sort(),
        ]),
      ),
      animations: out.bindingTable.animations.map((a) => a.event).sort(),
    });

    // Golden: the binding contract of the shared tokens, independent of DOM shape.
    const golden = {
      bindings: {
        "swc:last_follow.avatar": ["attribute"],
        "swc:last_follow.name": ["text"],
        "swc:count.followers": ["text"],
      },
      animations: ["follow"],
    };
    expect(normalize(designA)).toEqual(golden);
    expect(normalize(designB)).toEqual(golden);
    // The raw tables still differ where the DOM differs (element keys).
    const keyOf = (out: typeof designA, id: string) =>
      out.bindingTable.bindings[id]?.[0]?.key;
    expect(keyOf(designA, "swc:last_follow.name")).not.toBe(
      keyOf(designB, "swc:last_follow.name"),
    );
  });

  it("emits a self-contained widget with bridge placeholder and inlined assets", () => {
    const out = compile(`<p>{{swc:last_follow.name}}</p>`, {
      css: ".pill { color: red; }",
      js: "console.log('design');",
    });
    expect(out.html).toContain('<style data-swc-asset="style.css">');
    expect(out.html).toContain(".pill { color: red; }");
    expect(out.html).toContain('<script data-swc-asset="widget.js">');
    expect(out.html).toContain("console.log('design');");
    expect(out.html).toContain(BRIDGE_PLACEHOLDER);
    expect(out.html).toContain('id="swc-binding-table"');
    expect(out.assets).toEqual(["style.css", "widget.js"]);
  });

  it("writes compiled output only through the injected writer", () => {
    const writes: Array<{ path: string; content: string }> = [];
    const out = compileWidget({
      design: { html: `<p>{{swc:last_follow.name}}</p>` },
      manifest: { type: "custom", size: { width: 400, height: 120 } },
      writer: {
        write(path: string, content: string) {
          writes.push({ path, content });
        },
      },
    });
    expect(writes.map((w) => w.path)).toEqual(["widget.html", "binding-table.json"]);
    expect(writes[0]?.content).toBe(out.html);
    expect(JSON.parse(writes[1]?.content ?? "{}")).toEqual(out.bindingTable);
  });

  it("validates tokens in style.css and widget.js and records asset targets", () => {
    const out = compile(`<p>{{swc:last_follow.name}}</p>`, {
      css: `div { background-image: url("{{swc:last_follow.avatar}}"); }`,
      js: `const name = "{{swc:last_sub.name}}";`,
    });
    expect(out.bindingTable.bindings["swc:last_follow.avatar"]).toEqual([
      { kind: "asset", file: "style.css" },
    ]);
    expect(out.bindingTable.bindings["swc:last_sub.name"]).toEqual([
      { kind: "asset", file: "widget.js" },
    ]);

    expectCompileError(
      () => compile(`<p>x</p>`, { js: `const x = "{{swc:nope}}";` }),
      "unknown_token",
    );
  });

  it("keeps every output token covered by the binding table (the bridge clears them)", () => {
    // The bridge owns placeholder-rendering at load; that is only possible if
    // every token left in the compiled output is a binding-table target.
    const out = compile(`<p>{{swc:last_follow.name}}</p>`, {
      css: `div { background: url("{{swc:last_follow.avatar}}"); }`,
      js: `const n = "{{swc:last_sub.name}}";`,
    });
    const inOutput = [...out.html.matchAll(/\{\{\s*(swc:[^{}]*?)\s*\}\}/g)].map((m) =>
      (m[1] ?? "").trim(),
    );
    expect(inOutput.length).toBeGreaterThan(0);
    for (const id of inOutput) {
      expect(Object.keys(out.bindingTable.bindings), `uncovered token ${id}`).toContain(id);
    }
  });

  it("embeds resolution config initial values and validates their ids", () => {
    const out = compile(`<p>{{swc:last_follow.name}}</p>`, {
      type: "pill-last-follower",
      resolution: {
        initialValues: {
          "swc:last_follow.name": "Ana",
          "swc:count.followers": 1280,
          "swc:last_gift.giftees": ["ana", "beto"],
        },
      },
    });
    expect(out.bindingTable.initialValues).toEqual({
      "swc:last_follow.name": "Ana",
      "swc:count.followers": 1280,
      "swc:last_gift.giftees": ["ana", "beto"],
    });

    expectCompileError(
      () =>
        compile(`<p>x</p>`, {
          resolution: { initialValues: { "swc:totally.unknown": 1 } },
        }),
      "unknown_variable",
    );
  });
});

describe("data-mk-text instance text slots (T17b)", () => {
  function compileSlots(
    html: string,
    opts: {
      config?: NonNullable<CompileInput["manifest"]["config"]>;
      instanceConfig?: CompileInstanceConfig;
    } = {},
  ) {
    return compileWidget({
      design: { html },
      manifest: {
        type: "custom",
        size: { width: 400, height: 120 },
        ...(opts.config ? { config: opts.config } : {}),
      },
      ...(opts.instanceConfig ? { instanceConfig: opts.instanceConfig } : {}),
    });
  }

  const SLOTS_HTML =
    '<p data-mk-text="badge">FALLBACK</p><p data-mk-text="cta">WATCH</p><p data-mk-text="tag">TAG</p>';

  it("resolves instance value > declared default > the element's current text", () => {
    const out = compileSlots(SLOTS_HTML, {
      config: {
        texts: {
          badge: { label: "Badge text", default: "DEFAULT-BADGE" },
          cta: { label: "CTA", default: "DEFAULT-CTA" },
        },
      },
      instanceConfig: { texts: { badge: "OVERRIDE" } },
    });
    expect(out.html).toContain('<p data-mk-text="badge">OVERRIDE</p>');
    expect(out.html).toContain('<p data-mk-text="cta">DEFAULT-CTA</p>');
    expect(out.html).toContain('<p data-mk-text="tag">TAG</p>');
  });

  it("substitutes static text only: values never become tokens or markup", () => {
    const out = compileSlots('<p data-mk-text="badge">FALLBACK</p>', {
      config: { texts: { badge: { label: "Badge", default: "plain" } } },
      instanceConfig: { texts: { badge: "{{swc:last_follow.name}} <b>x</b>" } },
    });
    // Braces are entity-encoded and markup escaped: literal text in the output.
    expect(out.html).toContain(
      '<p data-mk-text="badge">&#123;&#123;swc:last_follow.name}} &lt;b&gt;x&lt;/b&gt;</p>',
    );
    expect(out.html).not.toContain("{{swc:last_follow.name}}");
    expect(out.bindingTable.bindings["swc:last_follow.name"]).toBeUndefined();
  });

  it("keeps the output free of tokens the substitution introduced (bridge pin)", () => {
    const out = compileSlots('<p data-mk-text="badge">FALLBACK {{swc:count.followers}}</p>', {
      config: { texts: { badge: { label: "Badge", default: "{{swc:not_a_thing}}" } } },
      instanceConfig: { texts: { badge: "{{also not a token}}" } },
    });
    for (const id of [...out.html.matchAll(/\{\{\s*(swc:[^{}]*?)\s*\}\}/g)].map((m) =>
      (m[1] ?? "").trim(),
    )) {
      expect(Object.keys(out.bindingTable.bindings), `uncovered token ${id}`).toContain(id);
    }
    // The replaced slot text is gone with its token — no ghost binding stays.
    expect(out.html).not.toContain("{{swc:count.followers}}");
    expect(out.bindingTable.bindings["swc:count.followers"]).toBeUndefined();
  });

  it("leaves the design untouched when no slot value resolves", () => {
    const plain = compileSlots(SLOTS_HTML, {});
    const empty = compileSlots(SLOTS_HTML, { instanceConfig: { texts: {} } });
    expect(empty.html).toBe(plain.html);
    expect(plain.html).toContain('<p data-mk-text="badge">FALLBACK</p>');
    expect(plain.html).toContain('<p data-mk-text="cta">WATCH</p>');
  });

  it("replaces every element sharing a slot key and accepts empty overrides", () => {
    const out = compileSlots(
      '<span data-mk-text="badge">A</span><span data-mk-text="badge">B</span>' +
        '<span data-mk-text="cta">C</span>',
      { instanceConfig: { texts: { badge: "NOW", cta: "" } } },
    );
    expect(out.html).toContain('<span data-mk-text="badge">NOW</span><span data-mk-text="badge">NOW</span>');
    expect(out.html).toContain('<span data-mk-text="cta"></span>');
  });

  it("replaces the whole inner content of a slot element (text-leaf expectation)", () => {
    const out = compileSlots('<div data-mk-text="rich"><span>inner</span> tail</div>', {
      instanceConfig: { texts: { rich: "plain" } },
    });
    expect(out.html).toContain('<div data-mk-text="rich">plain</div>');
  });

  it("keeps the compiled document self-contained with slot resolution active", () => {
    const out = compileSlots(SLOTS_HTML, {
      config: { texts: { badge: { label: "Badge", default: "X" } } },
      instanceConfig: { texts: { badge: "Y" } },
    });
    expect(out.html).toContain('id="swc-binding-table"');
    expect(out.html).toContain(BRIDGE_PLACEHOLDER);
    expect(out.html).not.toMatch(/<(?:script|link)[^>]+(?:src|href)=/i);
  });
});
