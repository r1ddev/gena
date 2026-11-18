import Decimal from "decimal.js";

export type PurchaseBatchLine = { id: string; batchId: string | null; amountPaid: string | number };
export type PurchaseBatch = { id: string; additionalCost: string | number };

export function allocatePurchaseAdditionalCosts(lines: PurchaseBatchLine[], batches: PurchaseBatch[]) {
  const batchById = new Map(batches.map((batch) => [batch.id, batch]));
  const linesByBatch = new Map<string, PurchaseBatchLine[]>();
  for (const line of lines) {
    if (!line.batchId) continue;
    linesByBatch.set(line.batchId, [...(linesByBatch.get(line.batchId) ?? []), line]);
  }

  const result = new Map<string, { allocated: string; total: string }>();
  for (const [batchId, batchLines] of linesByBatch) {
    const additionalCents = new Decimal(batchById.get(batchId)?.additionalCost ?? 0).times(100).toDecimalPlaces(0);
    const totalMerchandiseCost = batchLines.reduce((total, line) => total.plus(line.amountPaid), new Decimal(0));
    if (additionalCents.gt(0) && totalMerchandiseCost.isZero()) throw new Error("У закупки с общими расходами нет стоимости товаров для распределения.");
    const shares = batchLines.map((line) => {
      const exactCents = totalMerchandiseCost.isZero()
        ? new Decimal(0)
        : additionalCents.times(line.amountPaid).div(totalMerchandiseCost);
      const cents = exactCents.toDecimalPlaces(0, Decimal.ROUND_FLOOR);
      return { id: line.id, cents, remainder: exactCents.minus(cents) };
    });
    let remainingCents = additionalCents.minus(shares.reduce((total, share) => total.plus(share.cents), new Decimal(0))).toNumber();
    const remainderOrder = [...shares].sort((left, right) => right.remainder.comparedTo(left.remainder) || left.id.localeCompare(right.id));
    for (let index = 0; index < remainingCents; index += 1) {
      const share = remainderOrder[index % remainderOrder.length];
      if (share) share.cents = share.cents.plus(1);
    }
    if (!shares.reduce((totalShare, share) => totalShare.plus(share.cents), new Decimal(0)).equals(additionalCents)) throw new Error("Доли дополнительных расходов не совпали с общей суммой.");
    const total = additionalCents.div(100).toFixed(2);
    for (const share of shares) result.set(share.id, { allocated: share.cents.div(100).toFixed(2), total });
  }
  return result;
}
