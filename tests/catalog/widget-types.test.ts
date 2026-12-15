import { describe, expect, it } from "vitest";
import { VARIABLE_CATALOG, getVariable } from "../../src/catalog/variables.js";
import {
  WIDGET_TYPES,
  getWidgetGuide,
  getWidgetType,
} from "../../src/catalog/widget-types.js";

/**
 * The "Key variables" column of the design doc's Widget pack table, as
 * patterns expanded against the catalog. Rows whose widget name scopes a
 * wildcard (e.g. "Alert box (follow / sub / gift / donation / redeem / host)")
 * are encoded with that contextual scope.
 */
const PACK_KEY_VARIABLES: Record<string, string[]> = {
  "pill-last-follower": ["swc:last_follow.*", "swc:count.followers"],
  "pill-last-subscriber": ["swc:last_sub.*"],
  "pill-last-donor": ["swc:last_donor.*"],
  "goal-followers": ["swc:goal.followers.*"],
  "goal-subs": ["swc:goal.subs.*"],
  "goal-stream-kicks": ["swc:goal.kicks.*"],
  "alert-follow": ["swc:on.follow", "swc:last_follow.*"],
  "alert-sub": ["swc:on.sub", "swc:last_sub.*"],
  "alert-gift": ["swc:on.gift", "swc:last_gift.*"],
  "alert-donation": ["swc:on.donation", "swc:last_donor.*"],
  "alert-redeem": ["swc:on.redeem", "swc:last_redeem.*"],
  "alert-host": ["swc:on.host", "swc:last_host.*"],
  "last-n-lists": ["swc:list.*"],
  "top-donors": ["swc:top.donors_stream", "swc:top.gifters_weekly"],
  "session-counters": ["swc:count.*_stream"],
  "viewers-uptime": ["swc:count.viewers", "swc:stream.uptime"],
  "chat-overlay": ["swc:last_chat.*", "swc:on.keyword", "swc:on.chat"],
  "poll-overlay": ["swc:poll.*"],
  "pin-banner": ["swc:last_pin.*"],
  "redeem-moderation": ["swc:last_redeem.*", "swc:on.redeem"],
  custom: [],
};

const PACK_TYPE_IDS = [
  "pill-last-follower",
  "pill-last-subscriber",
  "pill-last-donor",
  "goal-followers",
  "goal-subs",
  "goal-stream-kicks",
  "alert-follow",
  "alert-sub",
  "alert-gift",
  "alert-donation",
  "alert-redeem",
  "alert-host",
  "last-n-lists",
  "top-donors",
  "session-counters",
  "viewers-uptime",
  "chat-overlay",
  "poll-overlay",
  "pin-banner",
  "redeem-moderation",
  "custom",
];

function expand(pattern: string): string[] {
  const ids = VARIABLE_CATALOG.map((v) => v.id);
  if (pattern.includes("*")) {
    const [head = "", tail = ""] = pattern.split("*");
    return ids.filter((id) => id.startsWith(head) && id.endsWith(tail));
  }
  return [pattern];
}

describe("widget type registry", () => {
  it("contains the 20 pack types plus custom", () => {
    expect(WIDGET_TYPES.map((t) => t.id).sort()).toEqual([...PACK_TYPE_IDS].sort());
  });

  it("covers the pack table key variables for every type", () => {
    for (const typeId of PACK_TYPE_IDS) {
      const type = getWidgetType(typeId);
      expect(type, `missing type: ${typeId}`).toBeDefined();
      const covered = new Set([
        ...(type?.requiredVariables ?? []),
        ...(type?.optionalVariables ?? []),
      ]);
      for (const pattern of PACK_KEY_VARIABLES[typeId] ?? []) {
        const expanded = expand(pattern);
        expect(expanded.length, `pattern matched nothing: ${pattern}`).toBeGreaterThan(0);
        for (const id of expanded) {
          expect(covered.has(id), `${typeId} does not cover ${id}`).toBe(true);
        }
      }
    }
  });

  it("declares distinct variables that all exist in the catalog", () => {
    for (const type of WIDGET_TYPES) {
      const all = [...type.requiredVariables, ...type.optionalVariables];
      expect(new Set(all).size, `duplicate declarations in ${type.id}`).toBe(all.length);
      for (const id of all) {
        expect(getVariable(id), `${type.id} declares unknown ${id}`).toBeDefined();
      }
    }
  });

  it("requires viewers peak for the viewers-uptime widget", () => {
    const type = getWidgetType("viewers-uptime");
    expect(type?.requiredVariables).toContain("swc:count.viewers_peak");
    expect(type?.requiredVariables).toContain("swc:count.viewers");
    expect(type?.requiredVariables).toContain("swc:stream.uptime");
  });

  it("guides with the required variables in order and insertion text", () => {
    for (const type of WIDGET_TYPES) {
      if (type.requiredVariables.length === 0) continue;
      const guide = getWidgetGuide(type.id);
      expect(guide.map((g) => g.variableId)).toEqual([...type.requiredVariables]);
      for (const entry of guide) {
        expect(entry.guidance.length).toBeGreaterThan(0);
        expect(entry.guidance).toContain(entry.variableId);
        expect(entry.label.length).toBeGreaterThan(0);
      }
    }
  });

  it("guides the example insertion text for swc:last_follow.name", () => {
    const guide = getWidgetGuide("pill-last-follower");
    const entry = guide.find((g) => g.variableId === "swc:last_follow.name");
    expect(entry?.guidance).toMatch(/\{\{swc:last_follow\.name\}\}/);
    expect(entry?.guidance).toBe(
      'Colocá `{{swc:last_follow.name}}` donde va el valor de "Nombre del seguidor".',
    );
  });

  it("writes the Designer insertion guidance in Spanish (audit L13)", () => {
    const event = getWidgetGuide("alert-follow");
    expect(event.find((g) => g.variableId === "swc:on.follow")?.guidance).toBe(
      'Usá `swc:on.follow` marcando un elemento con `data-swc-anim="follow"` o en widget.js con `window.swc.on("follow", fn)`.',
    );

    const list = getWidgetGuide("last-n-lists");
    const followers = list.find((g) => g.variableId === "swc:list.followers");
    expect(followers?.guidance).toContain("Repetí `{{swc:list.followers[0]");
    expect(followers?.guidance).toContain("por fila — [N] es el índice de la fila");
    expect(followers?.guidance).toContain("campos de la entrada: ");

    for (const type of WIDGET_TYPES) {
      for (const entry of getWidgetGuide(type.id)) {
        expect(entry.guidance, `${type.id} ${entry.variableId}`).not.toMatch(
          /Place |Repeat |Handle |entry fields|should appear|per row|where the/i,
        );
      }
    }
  });

  it("guides custom with the full catalog", () => {
    const guide = getWidgetGuide("custom");
    expect(guide.map((g) => g.variableId)).toEqual(VARIABLE_CATALOG.map((v) => v.id));
  });

  it("rejects unknown widget types in the guide", () => {
    expect(() => getWidgetGuide("pill-unknown")).toThrow(/unknown widget type/i);
  });
});
