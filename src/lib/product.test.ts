import { describe, expect, it } from "vitest";
import { resetKv } from "./kv";
import { bigPicture, pictureFor, plain, productId, readProductPage, unitPriceOf } from "./product";
import { loadProduct, pageOf } from "./product-load";

// What Safeway's product page carries, cut down from a real one (O Organics eggs, Nov 30): its data is streamed in
// parts, and one value can be split across two of them.
const data = {
  catalog: { response: { docs: [{
    name: "O Organics Organic Eggs Large Brown - 18 Count", pid: "960096423", id: "960096423", price: 10.99,
    pricePer: 7.33, unitQuantity: "DOZEN", departmentName: "Dairy, Eggs & Cheese", shelfName: "Eggs",
    productDetail: {
      details: [
        { header: "Ingredients", value: "Eggs" },
        { header: "Product Details", value: "USDA Organic. Cage free*. {braces} and \"quotes\"." },
        { header: "Directions", value: "Keep refrigerated.\r\nCook until firm." },
        { header: "productAttributes", value: "Organic" },
        { header: "Manufacturer/Distributor", value: "Better Living Brands LLC" },
      ],
      healthClaimsAndAllergens: [{ id: "1", name: "Organic" }, { id: "4", name: "Vegetarian" }],
      marketingContent: [{ marketCopy: "O Organics features more than 1,500 products.", featureBenefitBullets: ["Non-GMO"] }],
    },
    labels: [{ labelName: "18 ct", accessibilityText: "18 Count" }],
    variantDetails: [{ variantName: "Type", variantValue: "Organic Brown" }, { variantName: "Size", variantValue: "18 CT" }],
  }] } },
  nutritionPanels: [{ nutritionFacts: {
    servingDetails: { servingsPerContainer: "18", servingSizeText: "1", servingSizeUOM: "egg", calories: "70" },
    dailyValue: [
      { nutritionName: "Total Fat", quantity: "5", uom: "g", percentage: "6", subNutritient: [{ nutritionName: "Saturated Fat", quantity: "1.5", uom: "g", percentage: "8" }] },
      { nutritionName: "Protein", quantity: "6", uom: "g", percentage: "12" },
    ],
    nutrient: [{ nutritionName: "Iron", uom: "mg", percentage: "4" }],
  } }],
  reviewrating: { summary: [{ avgRating: "4.8", reviewCount: "362" }] },
  images: { items: [{ image: "960096423-C1N1" }, { image: "960096423-A7N1" }, { image: "bad name<" }] },
};

function page(d: unknown, extra = "") {
  const text = `17:["$","$L35",null,{"isSSR":true,"initialPdpResponse":${JSON.stringify(d)}}]\n`;
  const cut = Math.floor(text.length / 2);
  const push = (s: string) => `<script>self.__next_f.push([1,${JSON.stringify(s)}])</script>`;
  return `<html><head>${extra}</head><body>${push('0:{"a":1}\n')}${push(text.slice(0, cut))}${push(text.slice(cut))}</body></html>`;
}

describe("readProductPage", () => {
  it("reads the name, size, variety, sections, nutrition and pictures", () => {
    const p = readProductPage(page(data), "960096423")!;
    expect(p.name).toBe("O Organics Organic Eggs Large Brown - 18 Count");
    expect(p.size).toBe("18 Count");
    expect(p.price).toBe("$10.99");
    expect(p.variants).toEqual([{ name: "Type", value: "Organic Brown" }]); // the size is said once
    expect(p.tags).toEqual(["Organic", "Vegetarian"]);
    expect(p.unitPrice).toBe("$7.33 / dozen");
    expect(p.aisle).toBe("Dairy, Eggs & Cheese › Eggs");
    expect(p.rating).toEqual({ stars: 4.8, count: 362 });
    expect(p.sections.map((s) => s.title)).toEqual(["Description", "Ingredients", "Product details", "Directions"]);
    expect(p.sections[0].text).toBe("O Organics features more than 1,500 products.\nNon-GMO");
    expect(p.sections[2].text).toBe('USDA Organic. Cage free*. {braces} and "quotes".');
    expect(p.sections[3].text).toBe("Keep refrigerated.\nCook until firm.");
    expect(p.nutrition).toEqual({
      servings: "18", serving: "1 egg", calories: "70",
      lines: [
        { name: "Total Fat", amount: "5g", dv: "6%", depth: 0 },
        { name: "Saturated Fat", amount: "1.5g", dv: "8%", depth: 1 },
        { name: "Protein", amount: "6g", dv: "12%", depth: 0 },
        { name: "Iron", amount: "", dv: "4%", depth: 0 },
      ],
    });
    expect(p.pictures).toEqual(["960096423-C1N1", "960096423-A7N1"]);
  });

  it("falls back to the page's summary when its data won't read", () => {
    const summary = `<script type="application/ld+json">${JSON.stringify({ "@type": "Product", name: "Chobani Greek Yogurt Strawberry - 5.3 Oz", description: "Blended &amp; creamy", offers: { price: "1.50" } })}</script>`;
    const p = readProductPage(`<html><head>${summary}</head><body>nothing streamed</body></html>`, "123456")!;
    expect(p).toMatchObject({ name: "Chobani Greek Yogurt Strawberry - 5.3 Oz", price: "$1.50", pictures: ["123456"], nutrition: null });
    expect(p.sections).toEqual([{ title: "Description", text: "Blended & creamy" }]);
  });

  it("answers null for a page that isn't a product, or a bad id", () => {
    expect(readProductPage("<html>Sorry, not found</html>", "123456")).toBeNull();
    expect(readProductPage(page(data), "../etc")).toBeNull();
    expect(readProductPage(page({ catalog: { response: { docs: [] } } }), "123456")).toBeNull();
  });

  it("keeps a product with no nutrition or pictures", () => {
    const bare = { catalog: { response: { docs: [{ name: "Paper towels", pid: "555555" }] } } };
    expect(readProductPage(page(bare), "555555")).toMatchObject({ name: "Paper towels", nutrition: null, pictures: ["555555"], sections: [], variants: [], size: "", unitPrice: "", aisle: "", rating: null });
  });
});

describe("unitPriceOf", () => {
  it("says the price by the unit, or nothing", () => {
    expect(unitPriceOf(0.31, "OZ")).toBe("$0.31 / oz");
    expect(unitPriceOf("2.5", "EACH")).toBe("$2.50 / each");
    expect(unitPriceOf(0, "OZ")).toBe("");
    expect(unitPriceOf(1.2, "")).toBe("");
  });
});

describe("pictures", () => {
  it("makes Safeway's small picture big", () => {
    expect(bigPicture("https://images.albertsons-media.com/is/image/ABS/960096423?$grid-product-card-desktop$&defaultImage=Not_Available"))
      .toBe("https://images.albertsons-media.com/is/image/ABS/960096423?wid=1200&hei=1200&fmt=jpg&qlt=85&defaultImage=Not_Available");
    expect(bigPicture("//images.albertsons-media.com/is/image/ABS/960096423-C1N1?$ng-ecom-pdp-tn$", 160)).toBe(pictureFor("960096423-C1N1", 160));
  });
  it("leaves any other picture as it is", () => {
    expect(bigPicture("https://example.com/x.png")).toBe("https://example.com/x.png");
    expect(bigPicture(undefined)).toBe("");
  });
});

describe("loadProduct", () => {
  const fake = (body: string, status = 200) => {
    const asked: string[] = [];
    const f = (async (url: string) => { asked.push(url); return new Response(body, { status }); }) as unknown as typeof fetch;
    return { f, asked };
  };

  it("reads Safeway's page once, then answers from what it kept", async () => {
    resetKv();
    const { f, asked } = fake(page(data));
    expect((await loadProduct("960096423", f))?.size).toBe("18 Count");
    expect((await loadProduct("960096423", f))?.size).toBe("18 Count");
    expect(asked).toEqual([pageOf("960096423")]);
    expect(asked[0]).toBe("https://www.safeway.com/shop/product-details.960096423.html");
  });

  it("remembers a page that didn't come back, and never asks for a bad id", async () => {
    resetKv();
    const { f, asked } = fake("Access denied", 403);
    expect(await loadProduct("123456", f)).toBeNull();
    expect(await loadProduct("123456", f)).toBeNull();
    expect(await loadProduct("12/../x", f)).toBeNull();
    expect(asked.length).toBe(1);
  });

  it("answers null when Safeway can't be reached", async () => {
    resetKv();
    const f = (async () => { throw new TypeError("fetch failed"); }) as unknown as typeof fetch;
    expect(await loadProduct("777777", f)).toBeNull();
  });
});

describe("plain and productId", () => {
  it("tidies text", () => {
    expect(plain("A<br>B &amp; <b>C</b>\r\n  D  ")).toBe("A\nB & C\nD");
    expect(plain("$undefined")).toBe("");
  });
  it("takes digits only", () => {
    expect(productId("960096423")).toBe("960096423");
    expect(productId("96009a")).toBe("");
    expect(productId(42)).toBe("");
  });
});
