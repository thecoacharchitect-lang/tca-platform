import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const win: any = {};
new Function("window", readFileSync(new URL("../web/creative.js", import.meta.url), "utf8"))(win);
const { choose } = win.TCACreative;

const UAE = ["UAE Burj Khalifa", "UAE Desert safari dunes", "UAE Dhow cruise dinner on Dubai Creek", "UAE Abu Dhabi day trip Sheikh Zayed mosque", "UAE Miracle Garden aerial", "UAE Dubai Marina", "UAE Ramadan lanterns (detail)"];

describe("choosing carousel pictures", () => {
  it("gives each slide the picture of what it says", () => {
    const got = choose(["", "Dhow cruise dinner", "Abu Dhabi day trip", "Miracle Garden visit", "Desert safari evening"], UAE).map((i: number) => UAE[i]);
    expect(got.slice(1)).toEqual([UAE[2], UAE[3], UAE[4], UAE[1]]);
    expect([UAE[0], UAE[5]]).toContain(got[0]);
  });
  it("takes the others in turn and keeps detail shots for the slide that names them", () => {
    for (let start = 0; start < 20; start++) expect(choose(["Short Dubai break"], UAE, start)[0]).not.toBe(6);
    expect(choose(["Ramadan in Dubai"], UAE)).toEqual([6]);
    expect(choose([""], UAE, 0)).not.toEqual(choose([""], UAE, 1));
  });
});
