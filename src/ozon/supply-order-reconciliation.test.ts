import { describe, expect, it } from "vitest";
import { buildOzonSupplyOrderLinks, matchesOzonSupplyToLocalRecord } from "./supply-order-reconciliation";

describe("buildOzonSupplyOrderLinks", () => {
  it("maps supply IDs to the distinct order ID used by Seller links", () => {
    expect([...buildOzonSupplyOrderLinks([{ order_id: 138283555, supplies: [{ supply_id: "2000072717579" }] }])])
      .toEqual([["2000072717579", "138283555"]]);
  });

  it("skips missing or ambiguous order IDs", () => {
    expect([...buildOzonSupplyOrderLinks([
      { order_id: 1, supplies: [{ supply_id: "2000072717579" }] },
      { order_id: 2, supplies: [{ supply_id: "2000072717579" }, { supply_id: "2000072717580" }] },
      { supplies: [{ supply_id: "2000072717581" }] },
    ])]).toEqual([["2000072717580", "2"]]);
  });
});

describe("matchesOzonSupplyToLocalRecord", () => {
  it("matches a four digit supply reference when the Ozon SKU also matches", () => {
    expect(matchesOzonSupplyToLocalRecord({
      note: "7579",
      localSkus: ["3204354909"],
      orderNumber: "2000072717579",
      supplyId: "2000072717579",
      ozonSkus: [3204354909],
    })).toBe(true);
  });

  it("does not match by the four digit reference when the SKU differs", () => {
    expect(matchesOzonSupplyToLocalRecord({
      note: "7579",
      localSkus: ["3204354909"],
      orderNumber: "2000072717579",
      supplyId: "2000072717579",
      ozonSkus: [4141561644],
    })).toBe(false);
  });

  it("matches a full Ozon supply ID exactly", () => {
    expect(matchesOzonSupplyToLocalRecord({
      note: "Ozon ID 2000072717579",
      localSkus: ["3204354909"],
      orderNumber: "2000072717579",
      supplyId: "2000072717579",
      ozonSkus: ["3204354909"],
    })).toBe(true);
  });
});
