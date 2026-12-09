import { getAccountingSnapshot } from "@/domain/accounting-repository";
import { isOzonWriteOffStatus } from "@/ozon/return-status";
import { handleLocalGet } from "../_lib/http";

export async function GET(request: Request) {
  return handleLocalGet(request, async (userId) => {
    const snapshot = await getAccountingSnapshot(userId);
    return {
      products: snapshot.products.map(({ id, sellerStock, ozonStock }) => ({ id, sellerStock, ozonStock })),
      productCount: snapshot.products.length,
      preliminaryOrders: snapshot.preliminaryOrders,
      profitBreakdown: snapshot.profitBreakdown,
      cashFlow: snapshot.cashFlow,
      actualCash: snapshot.actualCash,
      dailyTrend: snapshot.dailyTrend,
      recentPostings: snapshot.recentPostings.map(({ id, status, deliveredAt, orderDate, orderNumber, externalId, returnState }) => ({
        id, status, deliveredAt, orderDate, orderNumber, externalId, returnState,
      })),
      pendingReturnActionCount: snapshot.returnRows.filter((row) =>
        !isOzonWriteOffStatus(row.status, row.raw)
        && (row.destination === "unknown" || (row.destination === "seller" && !row.receivedBySellerAt)),
      ).length,
      reconciliationErrorCount: snapshot.reconciliationErrors.length,
      costingIssueCount: snapshot.costingIssues.length,
      profitReconciliationIssueCount: snapshot.profitReconciliationIssues.length,
      unrecognizedFinanceAmount: snapshot.unrecognizedFinanceAmount,
      unresolvedExternalItemCount: snapshot.unresolvedExternalItems.length,
    };
  });
}
