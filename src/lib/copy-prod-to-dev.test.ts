import { describe, expect, it } from "vitest";
import { COPY, devOnly, skipWhy } from "../../scripts/copy-prod-to-dev.mjs";

describe("copying Prod's data to Dev (scripts/copy-prod-to-dev.mjs)", () => {
  it("copies the household's tabs and products, and nothing of ordering, Face ID, sign-in, the helper or checkout", () => {
    for (const t of ["List", "Recipes", "Planned", "Safeway", "Staples"]) { expect(COPY).toContain(t); expect(skipWhy(`tab:${t}`)).toBe(""); expect(skipWhy(`tabv:${t}`)).toBe(""); }
    expect(skipWhy("product2:960001")).toBe("");
    for (const k of ["tab:Checkout", "tab:Checkout passkeys", "tab:Safeway sign-in", "tab:Safeway cart", "tabv:Checkout", "checkout-dry-passed", "checkout-record",
      "helper", "helper-push", "helper-away", "jobs", "job:abc", "job-times", "cap:read:2026-12-04", "feedback", "backup:2026-12-01T00:00:00.000Z:List", "something-new"])
      expect(skipWhy(k), k).not.toBe("");
    expect(skipWhy("something-new")).toMatch(/not decided/);
  });

  it("writes only Dev's keys", () => {
    expect(() => devOnly(["simmer-test:tab:List", "simmer-test:tabv:List"])).not.toThrow();
    for (const keys of [["simmer:tab:List"], ["simmer-test:tab:List", "simmer:tabv:List"], ["simmer-testx:tab:List"], []]) expect(() => devOnly(keys)).toThrow();
  });
});
