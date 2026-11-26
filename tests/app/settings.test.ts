import { describe, expect, it } from "vitest";
import { goalSettings } from "../../src/ui/settings.js";

describe("settings screen logic", () => {
  it("maps valid goal targets and the milestone interval to the projector's keys", () => {
    const result = goalSettings({
      followers: "100",
      kicks: 50,
      subs: "",
      followersEvery: "250",
    });
    expect(result.settings).toEqual({
      "goal.followers.target": "100",
      "goal.kicks.target": "50",
      "goal.milestones.followers_every": "250",
    });
    expect(result.issues).toEqual([]);
  });

  it("omits empty targets (no invented goals) without issues", () => {
    const result = goalSettings({});
    expect(result.settings).toEqual({});
    expect(result.issues).toEqual([]);
  });

  it("reports invalid values inline and never persists them", () => {
    const result = goalSettings({ followers: "abc", kicks: "-5", followersEvery: "0" });
    expect(result.settings).toEqual({});
    expect(result.issues.map((issue) => issue.field).sort()).toEqual([
      "followers",
      "followersEvery",
      "kicks",
    ]);
    for (const issue of result.issues) expect(issue.message).not.toBe("");
  });

  it("floors the milestone interval to a whole number", () => {
    const result = goalSettings({ followersEvery: 100.9 });
    expect(result.settings["goal.milestones.followers_every"]).toBe("100");
    expect(result.issues).toEqual([]);
  });
});
