export function selectSupplyAccruals<T extends Record<string, unknown>>(rows: T[], ozonSupplyId: string): T[] {
  return rows.filter((row) =>
    String(row.accrued_category ?? "").toUpperCase() === "NON_ITEM"
    && String(row.unit_number ?? "") === ozonSupplyId,
  );
}

export function supplyAccrualStart(suppliedAt: string, lastSyncAt: Date | null, now: Date): Date {
  const supplied = new Date(`${suppliedAt}T00:00:00.000Z`).getTime();
  const recent = lastSyncAt ? lastSyncAt.getTime() - 2 * 86_400_000 : supplied;
  return new Date(Math.min(now.getTime(), Math.max(supplied, recent)));
}
