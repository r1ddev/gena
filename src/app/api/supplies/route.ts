import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { productLinks, products, supplies, supplyCargoLabels, supplyLines, syncJobs } from "@/db/schema";
import { getAccountingSnapshot } from "@/domain/accounting-repository";
import { reconcileOzonSupplyCosts } from "@/ozon/supply-cost-reconciliation";
import { errorResponse, handleLocalGet, parseBody, requireAuthenticatedMutation } from "../_lib/http";
import { isoDate, positiveInteger } from "../_lib/validation";

const supplySchema = z.object({
  suppliedAt: isoDate,
  marketplace: z.enum(["ozon", "wb", "avito", "other", "unknown"]).optional(),
  ozonSupplyId: z.string().regex(/^\d{12,16}$/, "Укажи ID поставки Ozon из 12–16 цифр.").nullable().optional(),
  note: z.string().trim().max(2000).optional().default(""),
  lines: z.array(z.object({
    productId: z.string().uuid(),
    quantity: positiveInteger,
  })).min(1),
});

function assertUniqueProductLines(lines: { productId: string }[]) {
  if (new Set(lines.map((line) => line.productId)).size !== lines.length) {
    throw new Error("В одной поставке товар должен быть указан одной строкой.");
  }
}

export async function GET(request: Request) {
  return handleLocalGet(request, async (userId) => {
    const [headers, lines, catalog, cargoLabels, syncResults] = await Promise.all([
      db.select().from(supplies).where(eq(supplies.userId, userId)).orderBy(desc(supplies.suppliedAt), desc(supplies.createdAt)),
      db.select().from(supplyLines).where(eq(supplyLines.userId, userId)),
      db.select().from(products).where(eq(products.userId, userId)),
      db.select({ supplyId: supplyCargoLabels.supplyId, ready: sql<boolean>`${supplyCargoLabels.labelPng} IS NOT NULL` }).from(supplyCargoLabels).where(eq(supplyCargoLabels.userId, userId)),
      db.selectDistinctOn([sql`${syncJobs.summary}->>'supplyId'`], {
        supplyId: sql<string>`${syncJobs.summary}->>'supplyId'`, status: syncJobs.status, error: syncJobs.error, summary: syncJobs.summary,
      }).from(syncJobs).where(and(eq(syncJobs.userId, userId), eq(syncJobs.kind, "supply")))
        .orderBy(sql`${syncJobs.summary}->>'supplyId'`, desc(syncJobs.requestedAt)),
    ]);
    const lastSyncBySupply = new Map(syncResults.map((job) => [job.supplyId, job]));
    const activeProductIds = new Set(catalog.filter((product) => !product.archived).map((product) => product.id));
    const visibleLines = lines.filter((line) => activeProductIds.has(line.productId));
    const productById = new Map(catalog.map((product) => [product.id, product]));
    const labelCounts = new Map<string, { total: number; ready: number }>();
    for (const label of cargoLabels) {
      const count = labelCounts.get(label.supplyId) ?? { total: 0, ready: 0 };
      count.total += 1;
      if (label.ready) count.ready += 1;
      labelCounts.set(label.supplyId, count);
    }
    const marketplaceLabels: Record<string, string> = { ozon: "Ozon", wb: "WB", avito: "Авито", other: "Другая площадка", unknown: "Не указана" };
    return { items: headers.flatMap((supply) => {
      const matching = visibleLines.filter((line) => line.supplyId === supply.id);
      if (matching.length === 0) return [];
      return {
        ...supply,
        lastSupplySync: lastSyncBySupply.get(supply.id) ?? null,
        cargoLabelCount: labelCounts.get(supply.id)?.total ?? 0,
        readyCargoLabelCount: labelCounts.get(supply.id)?.ready ?? 0,
        marketplaceLabel: marketplaceLabels[supply.marketplace] ?? marketplaceLabels.unknown,
        lines: matching.map((line) => ({
          ...line,
          sku: productById.get(line.productId)?.sku ?? line.productSkuSnapshot,
          title: productById.get(line.productId)?.title ?? line.productTitleSnapshot,
        })),
        articles: matching.map((line) => {
          const article = productById.get(line.productId)?.sku || line.productSkuSnapshot || "Артикул не указан";
          const quantity = Number(line.quantity).toLocaleString("ru-RU", { maximumFractionDigits: 0 });
          return `${article} × ${quantity}`;
        }).join(", "),
        quantity: matching.reduce((sum, line) => sum + Number(line.quantity), 0),
      };
    }) };
  });
}

export async function POST(request: Request) {
  try {
    const userId = await requireAuthenticatedMutation(request);
    const body = await parseBody(request, supplySchema);
    assertUniqueProductLines(body.lines);
    const currentUnitCosts = await loadCurrentUnitCosts(userId);
    const item = await db.transaction(async (tx) => {
      const productsById = await loadProductSnapshots(tx, userId, body.lines);
      const [header] = await tx.insert(supplies).values({
        userId,
        suppliedAt: body.suppliedAt,
        shippingCost: "0",
        marketplace: body.marketplace ?? "ozon",
        ozonSupplyId: (body.marketplace ?? "ozon") === "ozon" ? body.ozonSupplyId ?? null : null,
        note: body.note,
      }).returning();
      await tx.insert(supplyLines).values(body.lines.map((line) => ({
        userId,
        supplyId: header.id,
        ...line,
        ...productsById.get(line.productId)!,
        ...currentUnitCosts.get(line.productId),
      })));
      return header;
    });
    await reconcileOzonSupplyCosts(userId);
    const [refreshed] = await db.select().from(supplies).where(and(eq(supplies.id, item.id), eq(supplies.userId, userId)));
    return Response.json({ item: refreshed ?? item }, { status: 201 });
  } catch (error) { return errorResponse(error); }
}

export async function PATCH(request: Request) {
  try {
    const userId = await requireAuthenticatedMutation(request);
    const id = new URL(request.url).searchParams.get("id");
    if (!id) throw new Error("Не указан идентификатор поставки.");
    const supplyId = z.string().uuid().parse(id);
    const body = await parseBody(request, supplySchema);
    assertUniqueProductLines(body.lines);
    const currentUnitCosts = await loadCurrentUnitCosts(userId);
    const item = await db.transaction(async (tx) => {
      const productsById = await loadProductSnapshots(tx, userId, body.lines);
      const [previous] = await tx.select().from(supplies).where(and(eq(supplies.id, supplyId), eq(supplies.userId, userId)));
      if (!previous) throw new Error("Поставка не найдена.");
      const previousLines = await tx.select().from(supplyLines).where(and(eq(supplyLines.supplyId, supplyId), eq(supplyLines.userId, userId)));
      const previousCosts = new Map(previousLines.map((line) => [line.productId, {
        purchaseUnitCostSnapshot: line.purchaseUnitCostSnapshot,
        landedUnitCostSnapshot: line.landedUnitCostSnapshot,
      }]));
      const marketplace = body.marketplace ?? previous.marketplace;
      const ozonSupplyId = marketplace === "ozon"
        ? (body.ozonSupplyId === undefined ? previous.ozonSupplyId : body.ozonSupplyId)
        : null;
      if (ozonSupplyId !== previous.ozonSupplyId) {
        await tx.delete(supplyCargoLabels).where(and(eq(supplyCargoLabels.userId, userId), eq(supplyCargoLabels.supplyId, supplyId)));
      }
      const [updated] = await tx.update(supplies).set({
        suppliedAt: body.suppliedAt,
        marketplace: body.marketplace ?? previous.marketplace,
        shippingCost: marketplace === "ozon" && ozonSupplyId === previous.ozonSupplyId ? previous.shippingCost : "0",
        ozonSupplyId,
        ozonOrderId: ozonSupplyId === previous.ozonSupplyId ? previous.ozonOrderId : null,
        note: body.note,
      }).where(and(eq(supplies.id, supplyId), eq(supplies.userId, userId))).returning();
      await tx.delete(supplyLines).where(and(eq(supplyLines.supplyId, supplyId), eq(supplyLines.userId, userId)));
      await tx.insert(supplyLines).values(body.lines.map((line) => ({
        userId,
        supplyId,
        ...line,
        ...productsById.get(line.productId)!,
        ...(previousCosts.get(line.productId) ?? currentUnitCosts.get(line.productId)),
      })));
      return updated;
    });
    await reconcileOzonSupplyCosts(userId);
    const [refreshed] = await db.select().from(supplies).where(and(eq(supplies.id, item.id), eq(supplies.userId, userId)));
    return Response.json({ item: refreshed ?? item });
  } catch (error) { return errorResponse(error); }
}

async function loadCurrentUnitCosts(userId: string) {
  const accounting = await getAccountingSnapshot(userId);
  return new Map(accounting.products.map((product) => [product.productId, {
    purchaseUnitCostSnapshot: product.averagePurchaseCost,
    landedUnitCostSnapshot: product.landedUnitCost,
  }]));
}

async function loadProductSnapshots(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], userId: string, lines: { productId: string }[]) {
  const productIds = lines.map((line) => line.productId);
  const rows = await tx.select({ id: products.id, sku: products.sku, title: products.title, offerId: productLinks.offerId, archived: products.archived })
    .from(products).leftJoin(productLinks, and(eq(productLinks.productId, products.id), eq(productLinks.userId, userId)))
    .where(and(eq(products.userId, userId), inArray(products.id, productIds)));
  if (rows.length !== productIds.length || rows.some((product) => product.archived)) {
    throw new Error("Выберите товары из текущего каталога.");
  }
  return new Map(rows.map((product) => [product.id, {
    productSkuSnapshot: product.offerId || product.sku,
    productTitleSnapshot: product.title,
  }]));
}

export async function DELETE(request: Request) {
  try {
    const userId = await requireAuthenticatedMutation(request);
    const id = new URL(request.url).searchParams.get("id");
    if (!id) throw new Error("Не указан идентификатор поставки.");
    const [deleted] = await db.delete(supplies).where(and(eq(supplies.id, id), eq(supplies.userId, userId))).returning({ id: supplies.id });
    if (!deleted) throw new Error("Запись не найдена.");
    return Response.json({ deleted: deleted.id });
  } catch (error) { return errorResponse(error); }
}
