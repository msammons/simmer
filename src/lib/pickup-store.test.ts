import { afterEach, describe, expect, it } from "vitest";
import { resetTabs, writeTab } from "./store";
import { saveSettings } from "./checkout";
import { pickupStore } from "./pickup-store";

afterEach(() => resetTabs());

describe("the store the helper switches Safeway to Pickup at (Dec 1)", () => {
  it("none anywhere: none, so the helper never switches", async () => {
    expect(await pickupStore()).toBe("");
  });

  it("checkout hasn't learned one (Dev's clone leaves Checkout out): the Pickup store tab", async () => {
    await writeTab("Pickup store", [["store"], ["  100 Main  St, Town  "]]);
    expect(await pickupStore()).toBe("100 Main St, Town");
  });

  it("the store checkout learned always wins", async () => {
    await writeTab("Pickup store", [["store"], ["100 Main St"]]);
    await saveSettings({ on: false, limitCents: 0, store: "200 Oak Ave", card: "" });
    expect(await pickupStore()).toBe("200 Oak Ave");
  });
});
