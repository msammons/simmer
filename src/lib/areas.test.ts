import { describe, expect, it } from "vitest";
import { allAreas, AREAS, areaOf, asArea, byArea, OTHER, splitSize } from "./areas";

describe("splitSize", () => {
  it("takes Safeway's size off the end of the name", () => {
    expect(splitSize("Philadelphia Original Cream Cheese Spread - 16 Oz")).toEqual({ name: "Philadelphia Original Cream Cheese Spread", size: "16 oz" });
    expect(splitSize("C&H Premium Pure Cane Granulated Sugar Bag - 4 Lb")).toEqual({ name: "C&H Premium Pure Cane Granulated Sugar Bag", size: "4 lb" });
    expect(splitSize("Blue Diamond Original Almond Milk - 48 Fl. Oz.")).toEqual({ name: "Blue Diamond Original Almond Milk", size: "48 fl oz" });
    expect(splitSize("Mission Super Soft Flour Tortillas Soft Taco Size - 20 Count")).toEqual({ name: "Mission Super Soft Flour Tortillas Soft Taco Size", size: "20 count" });
    expect(splitSize("Lucerne Thin Sliced Colby Jack Cheese 6.84 Oz - 6.84 OZ").size).toBe("6.84 oz");
    expect(splitSize("Lucerne 2% Reduced Fat Milk - 1 Gallon")).toEqual({ name: "Lucerne 2% Reduced Fat Milk", size: "1 gallon" });
    expect(splitSize("Lucerne Large Eggs - 18 Count").size).toBe("18 count");
    expect(splitSize("Heavy Cream - 1 Pint").size).toBe("1 pint");
  });
  it("reads a pack of smaller ones", () => {
    expect(splitSize("GoGo squeeZ Applesauce Apple Strawberry - 12-3.2 Oz")).toEqual({ name: "GoGo squeeZ Applesauce Apple Strawberry", size: "12 × 3.2 oz" });
  });
  it("leaves names without a size at the end as they are", () => {
    expect(splitSize("Garlic")).toEqual({ name: "Garlic", size: "" });
    expect(splitSize("Daves Killer Bread Organic Thin Sliced 100% Whole Wheat - 20.5")).toEqual({ name: "Daves Killer Bread Organic Thin Sliced 100% Whole Wheat - 20.5", size: "" });
    expect(splitSize("Half-and-half 16 oz")).toEqual({ name: "Half-and-half 16 oz", size: "" });
    expect(splitSize("- 16 Oz")).toEqual({ name: "- 16 Oz", size: "" });
  });
});

describe("areas", () => {
  it("has Other last in every store", () => {
    for (const list of Object.values(AREAS)) expect(list.at(-1)).toBe(OTHER);
  });
  it("reads an area in the store's own spelling, and only the store's", () => {
    expect(asArea("safeway", " meat & SEAFOOD ")).toBe("Meat & seafood");
    expect(asArea("trader-joes", "Meat & seafood")).toBeUndefined();
    expect(asArea("trader-joes", "Household")).toBeUndefined();
    expect(asArea("costco", "")).toBeUndefined();
  });
  it("uses what's remembered, then the section while it's guessed, else Other", () => {
    expect(areaOf("safeway", "fresh", { safeway: "Dairy & eggs" })).toBe("Dairy & eggs");
    expect(areaOf("safeway", "freezer", {})).toBe("Frozen");
    expect(areaOf("safeway", "fresh")).toBe(OTHER);
    expect(areaOf("trader-joes", "household")).toBe(OTHER); // no Household at Trader Joe's
    expect(areaOf("costco", "pantry", { costco: "nowhere" })).toBe("Pantry");
  });
  it("knows when every store's area is there", () => {
    expect(allAreas({ safeway: "Produce", "trader-joes": "Produce", costco: "Produce" })).toBe(true);
    expect(allAreas({ safeway: "Produce", costco: "Produce" })).toBe(false);
    expect(allAreas(undefined)).toBe(false);
  });
  it("groups rows in the store's order, hides empty areas, keeps order inside", () => {
    const rows = [{ n: "chips", a: "Snacks & drinks" }, { n: "milk", a: "Dairy & eggs" }, { n: "apples", a: "Produce" }, { n: "eggs", a: "dairy & eggs" }, { n: "?", a: "Aisle 9" }];
    expect(byArea("safeway", rows, (r) => r.a).map((g) => [g.area, g.rows.map((r) => r.n)])).toEqual([
      ["Produce", ["apples"]], ["Dairy & eggs", ["milk", "eggs"]], ["Snacks & drinks", ["chips"]], [OTHER, ["?"]],
    ]);
    expect(byArea("costco", [], () => "Produce")).toEqual([]);
  });
});
