// The writers against stored rows (review, Nov 19): rows without an id, columns in any order, and blank cells.
import { AsyncResource } from "node:async_hooks";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTabStore, type TabStore } from "./store";

// next/server's after(), as Next runs it: later, in the async context it was called in (that of the change's transaction).
const later: (() => unknown)[] = [];
vi.mock("next/server", () => ({ after: (fn: () => unknown) => { later.push(AsyncResource.bind(fn)); } }));

const data = new Map<string, string>();
const store: TabStore = {
  get: async (k) => data.get(k) ?? null,
  set: async (k, v) => { data.set(k, v); return "OK"; },
  mget: async (...ks) => ks.map((k) => data.get(k) ?? null),
  keys: async (p) => [...data.keys()].filter((k) => k.startsWith(p.replace(/\*$/, ""))),
};
const put = (tab: string, rows: string[][]) => data.set(`simmer:tab:${tab}`, JSON.stringify(rows));
const tab = (tab: string): string[][] => JSON.parse(data.get(`simmer:tab:${tab}`) ?? "[]");
beforeEach(() => { data.clear(); useTabStore(store); });

describe("rows without an id", () => {
  it("a recipe is edited in place and deleted by the id it's shown with", async () => {
    const { deleteRecipe, loadRecipes, saveRecipe } = await import("./recipes");
    put("Recipes", [["id", "name", "ingredients"], ["", "Old soup", "1.5 lb chicken\n- 2 carrots"], ["x-1", "Other", ""]]);
    const [soup] = await loadRecipes();
    expect(soup.ingredients.map((i) => [i.quantity, i.item])).toEqual([["1.5", "chicken"], ["2", "carrots"]]);
    expect((await loadRecipes())[0].id).toBe(soup.id); // the same each time
    await saveRecipe({ ...soup, notes: "good" });
    expect(tab("Recipes")).toHaveLength(3);
    expect((await loadRecipes()).find((r) => r.id === soup.id)?.notes).toBe("good");
    expect(await deleteRecipe(soup.id)).toBe(true);
    expect((await loadRecipes()).map((r) => r.name)).toEqual(["Other"]);
  });
  it("a frozen thing without an id counts down and goes", async () => {
    const { loadFreezer, takeFrozen } = await import("./plan");
    put("Freezer", [["id", "item", "amount", "added", "store"], ["", "salmon", "2", "2026-11-01", ""]]);
    const [salmon] = await loadFreezer();
    await takeFrozen(salmon.id);
    expect(await loadFreezer()).toMatchObject([{ id: salmon.id, item: "salmon", amount: "1" }]);
    expect(tab("Freezer")).toHaveLength(2);
    await takeFrozen(salmon.id);
    expect(await loadFreezer()).toEqual([]);
  });
});

describe("columns by their headers", () => {
  it("remembers where a thing goes in the Ingredients tab's own column order", async () => {
    const { addItem, file, moveItem } = await import("./groceries");
    put("Ingredients", [["store", "name", "section"], ["safeway", "zzq thing", "fresh"]]);
    const it0 = await addItem("zzq thing", "Robin");
    await moveItem(it0.id, { store: "costco", section: "household" });
    // Shop's area columns (Dec 3) join the end, empty until guessed or moved.
    expect(tab("Ingredients")).toEqual([["store", "name", "section", "safeway_area", "trader_joes_area", "costco_area"], ["costco", "zzq thing", "household", "", "", ""]]);
    expect(await file("zzq thing")).toEqual({ store: "costco", section: "household" });
  });
  it("remembers Shop's area for one store by name, keeping its store, section and other areas", async () => {
    const { addItem, fileArea, loadList, moveItem } = await import("./groceries");
    put("Ingredients", [["name", "section", "store", "trader_joes_area"], ["zzq soup", "pantry", "safeway", "Pantry"]]);
    const it0 = await addItem("zzq soup", "Robin");
    await fileArea("zzq soup", "safeway", "snacks & DRINKS");
    expect(tab("Ingredients")).toEqual([["name", "section", "store", "trader_joes_area", "safeway_area", "costco_area"], ["zzq soup", "pantry", "safeway", "Pantry", "Snacks & drinks", ""]]);
    await moveItem(it0.id, { store: "costco" }); // moving its store keeps the areas
    expect((await loadList()).areas["zzq soup"]).toEqual({ safeway: "Snacks & drinks", "trader-joes": "Pantry" });
    await expect(fileArea("zzq soup", "trader-joes", "Meat & seafood")).rejects.toThrow();
  });
  it("a new plan keeps each dinner's day when Planned had no day column", async () => {
    const { loadPlan, savePlan } = await import("./plan");
    put("Planned", [["id", "kind", "recipe", "added", "made"]]);
    await savePlan([{ kind: "regular", recipe: "r1", pinned: false, day: "2099-11-21" }], [], { quick: 1, regular: 1, kids: 0, dessert: 0, side: 0, breakfast: 0, lunchmeal: 0, lunches: {} }, "Robin");
    expect((await loadPlan()).dishes).toMatchObject([{ recipe: "r1", day: "2099-11-21" }]);
  });
  it("what's ticked is written down as bought at a New plan", async () => {
    const { addItem, checkItem, emptyLists } = await import("./groceries");
    const a = await addItem("2 pears", "Robin");
    await checkItem(a.id, true);
    await emptyLists();
    expect(tab("Bought")).toEqual([["item", "quantity", "store", "date_bought", "for"], ["pears", "2", "safeway", new Date().toISOString().slice(0, 10), ""]]);
    expect(tab("List").slice(1)).toEqual([]);
  });
});

describe("guesses made after the answer (review, Nov 19)", () => {
  it("are written even though after() runs in the add's own context, and a name is asked once", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    const gemini = await import("./gemini");
    const spy = vi.spyOn(gemini, "generateJson").mockImplementation((async () => ({
      data: { items: [{ name: "zzq sprocket", store: "costco", section: "household" }] }, model: "m", sources: [],
    })) as never);
    try {
      const { addItem, file, loadList } = await import("./groceries");
      later.length = 0;
      await addItem("zzq sprocket", "Robin");
      expect(later).toHaveLength(1);
      await Promise.all(later.splice(0).map((f) => f()));
      expect(spy).toHaveBeenCalledTimes(1);
      expect(await file("zzq sprocket")).toEqual({ store: "costco", section: "household" });
      expect((await loadList()).items.find((x) => x.item === "zzq sprocket")).toMatchObject({ store: "costco", section: "household" });
      await addItem("zzq sprocket", "Sam");
      await Promise.all(later.splice(0).map((f) => f()));
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
      delete process.env.GEMINI_API_KEY;
    }
  });
  it("guess Shop's areas once for things already filed, in the read's own answer (Sam, Dec 3), leaving their store, section and line alone", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    const gemini = await import("./gemini");
    const spy = vi.spyOn(gemini, "generateJson").mockImplementation((async () => ({
      data: { items: [{ name: "zzq jam", store: "costco", section: "freezer", safeway_area: "Pantry", trader_joes_area: "Snacks", costco_area: "Aisle 9" }] }, model: "m", sources: [],
    })) as never);
    try {
      const { loadList } = await import("./groceries");
      put("Ingredients", [["name", "section", "store"], ["zzq jam", "fresh", "safeway"]]);
      put("List", [["id", "item", "quantity", "store", "section", "checked", "check"], ["j1", "zzq jam", "", "safeway", "fresh", "no", ""]]);
      later.length = 0;
      expect((await loadList()).areas["zzq jam"]).toEqual({ safeway: "Pantry", "trader-joes": "Snacks", costco: "Other" });
      expect(later).toHaveLength(0);
      expect(spy).toHaveBeenCalledTimes(1);
      const l = await loadList();
      expect(l.areas["zzq jam"]).toEqual({ safeway: "Pantry", "trader-joes": "Snacks", costco: "Other" });
      expect(l.items[0]).toMatchObject({ store: "safeway", section: "fresh" });
      expect(tab("Ingredients")[1].slice(0, 3)).toEqual(["zzq jam", "fresh", "safeway"]);
      await Promise.all(later.splice(0).map((f) => f()));
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
      delete process.env.GEMINI_API_KEY;
    }
  });
  it("a new thing added in a change that answers with the list comes back in its store, section and area, asked once", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    const gemini = await import("./gemini");
    const spy = vi.spyOn(gemini, "generateJson").mockImplementation((async () => ({
      data: { items: [{ name: "zzq hummus tub", store: "safeway", section: "fresh", safeway_area: "Deli", trader_joes_area: "Dairy & cheese", costco_area: "Dairy" }] }, model: "m", sources: [],
    })) as never);
    try {
      const { addItem, loadList } = await import("./groceries");
      const { transact } = await import("./store");
      later.length = 0;
      // As the list route does: the change and the list it answers with, one transaction.
      const l = await transact(async () => { await addItem("zzq hummus tub", "Robin", "", { store: "safeway" }); return loadList(); });
      expect(l.areas["zzq hummus tub"]).toEqual({ safeway: "Deli", "trader-joes": "Dairy & cheese", costco: "Dairy" });
      expect(l.items.filter((x) => x.item === "zzq hummus tub")).toHaveLength(1);
      await Promise.all(later.splice(0).map((f) => f()));
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
      delete process.env.GEMINI_API_KEY;
    }
  });
  it("returns refilled store/section/areas inside one CAS transaction without calling Gemini twice on CAS retry", async () => {
    process.env.GEMINI_API_KEY = "test-key";
    const gemini = await import("./gemini");
    const spy = vi.spyOn(gemini, "generateJson").mockImplementation((async () => ({
      data: { items: [{ name: "zzq cashew cluster", store: "trader-joes", section: "pantry", safeway_area: "Snacks & drinks", trader_joes_area: "Snacks", costco_area: "Dairy" }] },
      model: "m",
      sources: [],
    })) as never);
    let casCalls = 0;
    const casStore: TabStore = {
      ...store,
      eval: async (_script, keys, args) => {
        casCalls++;
        if (casCalls === 1) return 0; // force one CAS retry
        const n = keys.length / 2;
        for (let i = 0; i < n; i++) {
          if (args[n + i] === "!") continue;
          data.set(keys[2 * i], String(args[n + i]));
          data.set(keys[2 * i + 1], String(Number(data.get(keys[2 * i + 1]) ?? 0) + 1));
        }
        return 1;
      },
    };
    useTabStore(casStore);
    try {
      const { addItem, loadList } = await import("./groceries");
      const { transact } = await import("./store");
      later.length = 0;
      const l = await transact(async () => { await addItem("zzq cashew cluster", "Robin"); return loadList(); });
      expect(casCalls).toBe(2);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(l.areas["zzq cashew cluster"]).toEqual({ safeway: "Snacks & drinks", "trader-joes": "Snacks", costco: "Dairy" });
      expect(l.items.find((x) => x.item === "zzq cashew cluster")).toMatchObject({ store: "trader-joes", section: "pantry" });
      expect(tab("Ingredients").some((r) => r.includes("zzq cashew cluster"))).toBe(true);
    } finally {
      useTabStore(store);
      spy.mockRestore();
      delete process.env.GEMINI_API_KEY;
    }
  });
});
