import { and, desc, eq, inArray } from "drizzle-orm";
import Decimal from "decimal.js";
import { z } from "zod";
import { db } from "@/db";
import { productLinks, products, purchaseBatches, purchaseReceiptLines, purchaseReceipts, purchases, purchaseStatusEnum } from "@/db/schema";
import { allocatePurchaseAdditionalCosts } from "@/domain/purchase-batch";
import { errorResponse, handleLocalGet, parseBody, requireAuthenticatedMutation } from "../_lib/http";
import { isoDate, nonNegativeDecimal, positiveInteger } from "../_lib/validation";

const purchaseSchema = z.object({
  productId: z.string().uuid(),
  purchasedAt: isoDate,
  orderedQuantity: positiveInteger,
  amountPaid: nonNegativeDecimal,
  note: z.string().trim().max(2000).optional().default(""),
});

const purchaseBatchSchema = z.object({
  purchasedAt: isoDate,
  additionalCost: nonNegativeDecimal,
  lines: z.array(z.object({ productId: z.string().uuid(), orderedQuantity: positiveInteger, amountPaid: nonNegativeDecimal })).min(1),
  note: z.string().trim().max(2000).optional().default(""),
});

const purchaseStatusSchema = z.object({ status: z.enum(purchaseStatusEnum.enumValues) });

export async function GET(request: Request) {
  return handleLocalGet(request, async (userId) => {
    const [purchaseRows, batches, receipts, receiptLines, catalog] = await Promise.all([
      db.select().from(purchases).where(eq(purchases.userId, userId)).orderBy(desc(purchases.purchasedAt), desc(purchases.createdAt)),
      db.select().from(purchaseBatches).where(eq(purchaseBatches.userId, userId)),
      db.select().from(purchaseReceipts).where(eq(purchaseReceipts.userId, userId)),
      db.select().from(purchaseReceiptLines).where(eq(purchaseReceiptLines.userId, userId)),
      db.select().from(products).where(eq(products.userId, userId)),
    ]);
    const activeProductIds = new Set(catalog.filter((product) => !product.archived).map((product) => product.id));
    const additionalCosts = allocatePurchaseAdditionalCosts(purchaseRows, batches);
    const visiblePurchases = purchaseRows.filter((purchase) => activeProductIds.has(purchase.productId));
    const visiblePurchaseIds = new Set(visiblePurchases.map((purchase) => purchase.id));
    const visibleReceipts = receipts.filter((receipt) => visiblePurchaseIds.has(receipt.purchaseId));
    const visibleReceiptIds = new Set(visibleReceipts.map((receipt) => receipt.id));
    const visibleReceiptLines = receiptLines.filter((line) => visibleReceiptIds.has(line.receiptId) && activeProductIds.has(line.productId));
    const productById = new Map(catalog.map((product) => [product.id, product]));
    const linesByReceiptId = new Map<string, typeof receiptLines>();
    for (const line of visibleReceiptLines) linesByReceiptId.set(line.receiptId, [...(linesByReceiptId.get(line.receiptId) ?? []), line]);
    return { items: visiblePurchases.map((purchase) => {
      const purchaseReceiptsForRow = visibleReceipts.filter((receipt) => receipt.purchaseId === purchase.id);
      const received = purchaseReceiptsForRow.reduce((sum, receipt) => sum.plus((linesByReceiptId.get(receipt.id) ?? []).reduce((lineSum, line) => lineSum.plus(line.quantity), new Decimal(0))), new Decimal(0));
      const ordered = new Decimal(purchase.orderedQuantity);
      const product = productById.get(purchase.productId);
      return {
        ...purchase,
        allocatedAdditionalCost: additionalCosts.get(purchase.id)?.allocated ?? "0.00",
        batchAdditionalCost: additionalCosts.get(purchase.id)?.total ?? "0.00",
        amountIncludingAdditionalCost: new Decimal(purchase.amountPaid).plus(additionalCosts.get(purchase.id)?.allocated ?? 0).toFixed(2),
        sku: product?.sku ?? purchase.productSkuSnapshot,
        title: product?.title ?? (purchase.productTitleSnapshot || "Товар удалён"),
        receipts: purchaseReceiptsForRow.map((receipt) => ({
          ...receipt,
          lines: (linesByReceiptId.get(receipt.id) ?? []).map((line) => {
            const actualProduct = productById.get(line.productId);
            return { ...line, sku: actualProduct?.sku ?? line.productSkuSnapshot, title: actualProduct?.title ?? (line.productTitleSnapshot || "Товар удалён") };
          }),
        })),
        receivedQuantity: received.toFixed(3),
        expectedQuantity: purchase.status === "completed" ? "0.000" : Decimal.max(0, ordered.minus(received)).toFixed(3),
        receiptStatus: purchase.status === "completed" ? "Завершена" : received.isZero() ? "Не начата" : "В процессе",
      };
    }) };
  });
}

export async function POST(request: Request) {
  try {
    const userId = await requireAuthenticatedMutation(request);
    const body = await parseBody(request, z.union([purchaseSchema, purchaseBatchSchema]));
    if ("lines" in body) {
      const item = await db.transaction(async (tx) => {
        const productIds = [...new Set(body.lines.map((line) => line.productId))];
        const productRows = await tx.select({ id: products.id, sku: products.sku, title: products.title, offerId: productLinks.offerId, archived: products.archived })
          .from(products).leftJoin(productLinks, and(eq(productLinks.productId, products.id), eq(productLinks.userId, userId)))
          .where(and(inArray(products.id, productIds), eq(products.userId, userId)));
        if (productRows.length !== productIds.length || productRows.some((product) => product.archived)) throw new Error("Выберите товары из текущего каталога.");
        const totalProductCost = body.lines.reduce((total, line) => total.plus(line.amountPaid), new Decimal(0));
        if (new Decimal(body.additionalCost).greaterThan(0) && totalProductCost.isZero()) throw new Error("Добавьте стоимость хотя бы одного товара, чтобы распределить доставку и таможню пропорционально.");
        const productById = new Map(productRows.map((product) => [product.id, product]));
        const [batch] = await tx.insert(purchaseBatches).values({ userId, additionalCost: body.additionalCost }).returning();
        const items = await tx.insert(purchases).values(body.lines.map((line) => {
          const product = productById.get(line.productId)!;
          return {
            userId,
            batchId: batch.id,
            productId: product.id,
            purchasedAt: body.purchasedAt,
            orderedQuantity: line.orderedQuantity,
            amountPaid: line.amountPaid,
            note: body.note,
            productSkuSnapshot: product.offerId || product.sku,
            productTitleSnapshot: product.title,
          };
        })).returning();
        return { batch, items };
      });
      return Response.json({ item }, { status: 201 });
    }
    const [product] = await db.select({ id: products.id, sku: products.sku, title: products.title, offerId: productLinks.offerId, archived: products.archived })
      .from(products).leftJoin(productLinks, and(eq(productLinks.productId, products.id), eq(productLinks.userId, userId))).where(and(eq(products.id, body.productId), eq(products.userId, userId))).limit(1);
    if (!product || product.archived) throw new Error("Выберите товар из текущего каталога.");
    const [item] = await db.insert(purchases).values({
      userId,
      ...body,
      productSkuSnapshot: product.offerId || product.sku,
      productTitleSnapshot: product.title,
    }).returning();
    return Response.json({ item }, { status: 201 });
  } catch (error) { return errorResponse(error); }
}

export async function PATCH(request: Request) {
  try {
    const userId = await requireAuthenticatedMutation(request);
    const id = new URL(request.url).searchParams.get("id");
    if (!id || !z.string().uuid().safeParse(id).success) throw new Error("Не указан корректный идентификатор закупки.");
    const body = await parseBody(request, z.union([purchaseSchema, purchaseStatusSchema]));
    if ("status" in body) {
      const [existing] = await db.select({ productArchived: products.archived }).from(purchases)
        .innerJoin(products, and(eq(products.id, purchases.productId), eq(products.userId, userId))).where(and(eq(purchases.id, id), eq(purchases.userId, userId))).limit(1);
      if (!existing) throw new Error("Закупка не найдена.");
      if (existing.productArchived) throw new Error("Эта закупка связана с товаром вне текущего каталога.");
      const [item] = await db.update(purchases).set({ status: body.status }).where(and(eq(purchases.id, id), eq(purchases.userId, userId))).returning();
      if (!item) throw new Error("Закупка не найдена.");
      return Response.json({ item });
    }

    const [product] = await db.select({ id: products.id, sku: products.sku, title: products.title, offerId: productLinks.offerId, archived: products.archived })
      .from(products).leftJoin(productLinks, and(eq(productLinks.productId, products.id), eq(productLinks.userId, userId))).where(and(eq(products.id, body.productId), eq(products.userId, userId))).limit(1);
    if (!product || product.archived) throw new Error("Выберите товар из текущего каталога.");
    const [existingPurchase] = await db.select({ batchId: purchases.batchId }).from(purchases)
      .where(and(eq(purchases.id, id), eq(purchases.userId, userId))).limit(1);
    if (!existingPurchase) throw new Error("Закупка не найдена.");
    if (existingPurchase.batchId) {
      const [batch] = await db.select({ additionalCost: purchaseBatches.additionalCost }).from(purchaseBatches)
        .where(and(eq(purchaseBatches.id, existingPurchase.batchId), eq(purchaseBatches.userId, userId))).limit(1);
      if (Number(batch?.additionalCost ?? 0) > 0) {
        const batchLines = await db.select({ id: purchases.id, amountPaid: purchases.amountPaid }).from(purchases)
          .where(and(eq(purchases.batchId, existingPurchase.batchId), eq(purchases.userId, userId)));
        const totalProductCost = batchLines.reduce((total, line) => total.plus(line.id === id ? body.amountPaid : line.amountPaid), new Decimal(0));
        if (totalProductCost.isZero()) throw new Error("В этой закупке нельзя обнулить стоимость всех товаров: тогда доставку и таможню не к чему распределить.");
      }
    }
    const [item] = await db.update(purchases).set({
      ...body,
      productSkuSnapshot: product.offerId || product.sku,
      productTitleSnapshot: product.title,
    }).where(and(eq(purchases.id, id), eq(purchases.userId, userId))).returning();
    if (!item) throw new Error("Закупка не найдена.");
    return Response.json({ item });
  } catch (error) { return errorResponse(error); }
}

export async function DELETE(request: Request) {
  try {
    const userId = await requireAuthenticatedMutation(request);
    const id = new URL(request.url).searchParams.get("id");
    if (!id) throw new Error("Не указан идентификатор закупки.");
    const deleted = await db.transaction(async (tx) => {
      const [existing] = await tx.select({ id: purchases.id, batchId: purchases.batchId }).from(purchases)
        .where(and(eq(purchases.id, id), eq(purchases.userId, userId))).limit(1);
      if (!existing) return null;
      if (existing.batchId) {
        const [batch] = await tx.select({ additionalCost: purchaseBatches.additionalCost }).from(purchaseBatches)
          .where(and(eq(purchaseBatches.id, existing.batchId), eq(purchaseBatches.userId, userId))).limit(1);
        if (Number(batch?.additionalCost ?? 0) > 0) {
          const remainingLines = await tx.select({ id: purchases.id, amountPaid: purchases.amountPaid }).from(purchases)
            .where(and(eq(purchases.userId, userId), eq(purchases.batchId, existing.batchId)));
          const linesAfterDelete = remainingLines.filter((line) => line.id !== existing.id);
          const remainingCost = linesAfterDelete.reduce((total, line) => total.plus(line.amountPaid), new Decimal(0));
          if (linesAfterDelete.length > 0 && remainingCost.isZero()) throw new Error("Нельзя удалить последнюю позицию со стоимостью: общие расходы некуда распределить.");
        }
      }
      await tx.delete(purchases).where(and(eq(purchases.id, existing.id), eq(purchases.userId, userId)));
      if (existing.batchId) {
        const [remaining] = await tx.select({ id: purchases.id }).from(purchases)
          .where(and(eq(purchases.userId, userId), eq(purchases.batchId, existing.batchId))).limit(1);
        if (!remaining) await tx.delete(purchaseBatches).where(and(eq(purchaseBatches.id, existing.batchId), eq(purchaseBatches.userId, userId)));
      }
      return existing;
    });
    if (!deleted) throw new Error("Запись не найдена.");
    return Response.json({ deleted: deleted.id });
  } catch (error) { return errorResponse(error); }
}
