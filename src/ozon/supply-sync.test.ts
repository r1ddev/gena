import { describe, expect, it } from "vitest";
import { selectSupplyAccruals, supplyAccrualStart } from "./supply-sync";

describe("single supply synchronization", () => {
  it("selects only non-item charges for the requested supply", () => {
    const rows = [
      { accrued_category: "NON_ITEM", unit_number: "2000072717579" },
      { accrued_category: "NON_ITEM", unit_number: "2000072717580" },
      { accrued_category: "ITEM", unit_number: "2000072717579" },
    ];
    expect(selectSupplyAccruals(rows, "2000072717579")).toEqual([rows[0]]);
  });

  it("starts from the recent overlap after a successful sync", () => {
    expect(supplyAccrualStart("2025-12-07", new Date("2026-12-19T10:00:00Z"), new Date("2026-12-20T10:00:00Z")).toISOString())
      .toBe("2026-12-17T10:00:00.000Z");
  });

  it("starts at the supply date when there is no previous sync", () => {
    expect(supplyAccrualStart("2025-12-07", null, new Date("2026-12-20T10:00:00Z")).toISOString())
      .toBe("2025-12-07T00:00:00.000Z");
  });

  it("keeps the start within the supply and current dates", () => {
    const now = new Date("2026-12-20T10:00:00Z");
    expect(supplyAccrualStart("2026-12-19", new Date("2026-12-19T12:00:00Z"), now).toISOString()).toBe("2026-12-19T00:00:00.000Z");
    expect(supplyAccrualStart("2026-12-21", null, now).toISOString()).toBe(now.toISOString());
  });
});
