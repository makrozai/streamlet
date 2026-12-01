import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ALERTS = [
  "alert-follow",
  "alert-sub",
  "alert-gift",
  "alert-donation",
  "alert-redeem",
  "alert-host",
];

describe("alert entrance in controlled (group) mode", () => {
  for (const dir of ALERTS) {
    it(`${dir} restarts the entrance animation when it is shown`, () => {
      const js = readFileSync(`widgets/${dir}/widget.js`, "utf8");
      expect(js).toContain("restartEntrance");
      expect(js).toContain("swc-anim");
      expect(js).toContain("restartEntrance(panel)");
    });
  }
});
