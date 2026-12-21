import { describe, expect, it } from "vitest";
import { groupProfitCalendar } from "./profit-calendar";

const point = (date: string, profitCents: number, averageProfitCents = profitCents) => ({
  date, profitCents, averageProfitCents, averageWindowDays: 7, incompleteProfitCount: 0,
});

describe("groupProfitCalendar", () => {
  it("keeps daily results separate", () => {
    const result = groupProfitCalendar([point("2025-12-28", 100), point("2025-12-29", -40)], "day");
    expect(result.map(({ date, periodEnd, profitCents }) => [date, periodEnd, profitCents])).toEqual([
      ["2025-12-28", "2025-12-28", 100], ["2025-12-29", "2025-12-29", -40],
    ]);
  });

  it("groups Monday through Sunday across a year boundary", () => {
    const result = groupProfitCalendar([
      point("2025-12-28", 100), point("2025-12-29", 200), point("2026-01-04", -40), point("2026-01-05", 30),
    ], "week");
    expect(result.map(({ date, periodEnd, profitCents }) => [date, periodEnd, profitCents])).toEqual([
      ["2025-12-22", "2025-12-28", 100],
      ["2025-12-29", "2026-01-04", 160],
      ["2026-01-05", "2026-01-11", 30],
    ]);
  });

  it("uses calendar months including leap February and sums only selected days", () => {
    const result = groupProfitCalendar([
      point("2024-02-28", 100, 25), point("2024-02-29", -20, 35), point("2024-03-01", 50, 40),
    ], "month");
    expect(result.map(({ date, periodEnd, profitCents, averageProfitCents }) =>
      [date, periodEnd, profitCents, averageProfitCents])).toEqual([
      ["2024-02-01", "2024-02-29", 80, 60], ["2024-03-01", "2024-03-31", 50, 40],
    ]);
  });

  it("preserves missing smoothing and sums incomplete counts", () => {
    const result = groupProfitCalendar([
      { date: "2025-10-06", profitCents: 10, incompleteProfitCount: 2 },
      { date: "2025-10-07", profitCents: 20, incompleteProfitCount: 3 },
    ], "week");
    expect(result[0]).toMatchObject({ profitCents: 30, incompleteProfitCount: 5 });
    expect(result[0].averageProfitCents).toBeUndefined();
  });
});
