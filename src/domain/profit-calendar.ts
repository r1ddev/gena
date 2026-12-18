export type ProfitGrouping = "day" | "week" | "month";

type ProfitDay = {
  date: string;
  profitCents: number;
  incompleteProfitCount: number;
  averageProfitCents?: number;
  averageWindowDays?: number;
};

export type ProfitCalendarPoint = ProfitDay & { periodEnd: string };

function calendarBounds(date: string, grouping: ProfitGrouping): [string, string] {
  const start = new Date(`${date}T12:00:00Z`);
  if (grouping === "day") return [date, date];
  if (grouping === "week") {
    start.setUTCDate(start.getUTCDate() - (start.getUTCDay() + 6) % 7);
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 6);
    return [start.toISOString().slice(0, 10), end.toISOString().slice(0, 10)];
  }
  start.setUTCDate(1);
  const end = new Date(start);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return [start.toISOString().slice(0, 10), end.toISOString().slice(0, 10)];
}

export function groupProfitCalendar(days: ProfitDay[], grouping: ProfitGrouping): ProfitCalendarPoint[] {
  const periods = new Map<string, ProfitCalendarPoint>();
  for (const day of days) {
    const [date, periodEnd] = calendarBounds(day.date, grouping);
    const current = periods.get(date);
    if (!current) {
      periods.set(date, { date, periodEnd, profitCents: day.profitCents, incompleteProfitCount: day.incompleteProfitCount,
        averageProfitCents: day.averageProfitCents, averageWindowDays: day.averageWindowDays });
      continue;
    }
    periods.set(date, {
      ...current,
      profitCents: current.profitCents + day.profitCents,
      incompleteProfitCount: current.incompleteProfitCount + day.incompleteProfitCount,
      averageProfitCents: current.averageProfitCents == null || day.averageProfitCents == null
        ? undefined : current.averageProfitCents + day.averageProfitCents,
    });
  }
  return [...periods.values()].sort((a, b) => a.date.localeCompare(b.date));
}
