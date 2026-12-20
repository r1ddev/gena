import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { appSettings, supplies, syncJobs } from "@/db/schema";
import { errorResponse, handleLocalGet, parseBody, requireAuthenticatedMutation } from "../../_lib/http";

const uuid = z.string().uuid();

export async function GET(request: Request) {
  return handleLocalGet(request, async (userId) => {
    const requestedId = new URL(request.url).searchParams.get("jobId");
    if (!requestedId) {
      const active = await db.select({ id: syncJobs.id, status: syncJobs.status, summary: syncJobs.summary }).from(syncJobs)
        .where(and(eq(syncJobs.userId, userId), eq(syncJobs.kind, "supply"), inArray(syncJobs.status, ["queued", "running"])));
      return { items: active };
    }
    const jobId = uuid.parse(requestedId);
    const [job] = await db.select({ id: syncJobs.id, status: syncJobs.status, summary: syncJobs.summary, error: syncJobs.error })
      .from(syncJobs).where(and(eq(syncJobs.userId, userId), eq(syncJobs.id, jobId), eq(syncJobs.kind, "supply"))).limit(1);
    if (!job) throw new Error("Задача синхронизации не найдена.");
    return { item: job };
  });
}

export async function POST(request: Request) {
  try {
    const userId = await requireAuthenticatedMutation(request);
    const { supplyId } = await parseBody(request, z.object({ supplyId: uuid }));
    const item = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${userId}))`);
      const [supply] = await tx.select({ marketplace: supplies.marketplace }).from(supplies)
        .where(and(eq(supplies.userId, userId), eq(supplies.id, supplyId))).limit(1);
      if (!supply) throw new Error("Поставка не найдена.");
      if (supply.marketplace !== "ozon") throw new Error("Выбери Ozon в поле «Площадка».");
      const [settings] = await tx.select({ clientId: appSettings.ozonClientId, key: appSettings.ozonApiKeyEncrypted })
        .from(appSettings).where(eq(appSettings.userId, userId)).limit(1);
      if (!settings?.clientId || !settings.key) throw new Error("Укажи Client ID и API-ключ Ozon в настройках.");
      const [active] = await tx.select({ id: syncJobs.id, status: syncJobs.status }).from(syncJobs).where(and(
        eq(syncJobs.userId, userId), eq(syncJobs.kind, "supply"), inArray(syncJobs.status, ["queued", "running"]),
        sql`${syncJobs.summary}->>'supplyId' = ${supplyId}`,
      )).limit(1);
      if (active) return active;
      const [created] = await tx.insert(syncJobs).values({
        userId, kind: "supply", status: "queued", summary: { supplyId, progress: "Ожидает запуска" },
      }).returning({ id: syncJobs.id, status: syncJobs.status });
      return created;
    });
    return Response.json({ item }, { status: 202 });
  } catch (error) { return errorResponse(error); }
}
