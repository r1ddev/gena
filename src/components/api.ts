export type JsonRecord = Record<string, unknown>;

type RequestJsonOptions = { cacheTtlMs?: number };
type JsonCacheEntry = { expiresAt: number; value: unknown };

const DEFAULT_JSON_CACHE_TTL_MS = 30_000;
const MAX_JSON_CACHE_ENTRIES = 200;
const CACHE_INVALIDATION_CHANNEL = "gena-api-cache-v1";
const responseCache = new Map<string, JsonCacheEntry>();
const inFlightGets = new Map<string, Promise<unknown>>();
let cacheGeneration = 0;
let invalidationChannel: BroadcastChannel | null = null;

function clearLocalRequestCache() {
  cacheGeneration += 1;
  responseCache.clear();
  inFlightGets.clear();
}

function getInvalidationChannel() {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;
  if (invalidationChannel) return invalidationChannel;

  try {
    invalidationChannel = new BroadcastChannel(CACHE_INVALIDATION_CHANNEL);
    invalidationChannel.addEventListener("message", (event: MessageEvent<unknown>) => {
      if (event.data === "invalidate") clearLocalRequestCache();
    });
  } catch {
    invalidationChannel = null;
  }
  return invalidationChannel;
}

export function invalidateRequestCache() {
  clearLocalRequestCache();
  try { getInvalidationChannel()?.postMessage("invalidate"); }
  catch { /* The local cache is already cleared. */ }
}

function cacheKey(url: string, init?: RequestInit) {
  return `${url}\n${init?.credentials ?? "same-origin"}`;
}

function readCachedResponse(key: string) {
  const cached = responseCache.get(key);
  if (!cached) return { hit: false as const, value: undefined };
  if (cached.expiresAt <= Date.now()) {
    responseCache.delete(key);
    return { hit: false as const, value: undefined };
  }
  responseCache.delete(key);
  responseCache.set(key, cached);
  return { hit: true as const, value: cached.value };
}

function writeCachedResponse(key: string, value: unknown, ttlMs: number) {
  responseCache.delete(key);
  while (responseCache.size >= MAX_JSON_CACHE_ENTRIES) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey === undefined) break;
    responseCache.delete(oldestKey);
  }
  responseCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

export function localToday(): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "00";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export async function requestJson<T = unknown>(url: string, init?: RequestInit, options: RequestJsonOptions = {}): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const ttlMs = method === "GET" ? Math.max(0, options.cacheTtlMs ?? DEFAULT_JSON_CACHE_TTL_MS) : 0;
  const key = ttlMs > 0 ? cacheKey(url, init) : null;

  if (init?.signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError");
  if (key) {
    getInvalidationChannel();
    const cached = readCachedResponse(key);
    if (cached.hit) return cached.value as T;
    if (!init?.signal) {
      const pending = inFlightGets.get(key);
      if (pending) return pending as Promise<T>;
    }
  }

  const generation = cacheGeneration;
  const request = (async () => {
    const response = await fetch(url, {
      ...init,
      headers: { ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }), ...init?.headers },
      cache: "no-store",
    });
    if (response.ok && method !== "GET") invalidateRequestCache();

    const text = await response.text();
    let body: unknown = null;
    if (text) {
      try { body = JSON.parse(text) as unknown; }
      catch { body = text; }
    }
    if (!response.ok) {
      const record = asRecord(body);
      const message = stringValue(record?.message) ?? stringValue(record?.error) ?? (typeof body === "string" ? body : null);
      throw new Error(message || `Не удалось выполнить запрос (${response.status})`);
    }
    if (key && generation === cacheGeneration) writeCachedResponse(key, body, ttlMs);
    return body as T;
  })();

  if (key && !init?.signal) {
    inFlightGets.set(key, request);
    try { return await request; }
    finally { if (inFlightGets.get(key) === request) inFlightGets.delete(key); }
  }
  return request;
}

export function asRecord(value: unknown): JsonRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : null;
}

export function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

export function findRows(value: unknown, depth = 0): JsonRecord[] {
  if (depth > 4 || value == null) return [];
  if (Array.isArray(value)) return value.map(asRecord).filter((row): row is JsonRecord => row !== null);
  const record = asRecord(value);
  if (!record) return [];
  for (const key of ["items", "rows", "results", "products", "records", "data"]) {
    const nested = record[key];
    if (Array.isArray(nested)) return findRows(nested, depth + 1);
  }
  for (const key of ["data", "result", "payload"]) {
    const nested = record[key];
    if (nested && typeof nested === "object") {
      const rows = findRows(nested, depth + 1);
      if (rows.length) return rows;
    }
  }
  return [];
}

export function valueAt(record: JsonRecord, path: string): unknown {
  return path.split(".").reduce<unknown>((value, key) => asRecord(value)?.[key], record);
}

export function displayValue(value: unknown, kind?: "money" | "quantity" | "percent" | "date" | "status"): string {
  if (value == null || value === "") return "—";
  if (typeof value === "boolean") return value ? "Да" : "Нет";
  if (typeof value === "number" || (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim()))) {
    const number = Number(value);
    if (Number.isFinite(number) && (kind === "money" || kind === "quantity")) {
      return new Intl.NumberFormat("ru-RU", { minimumFractionDigits: kind === "money" ? 2 : 0, maximumFractionDigits: kind === "money" ? 2 : 3 }).format(number) + (kind === "money" ? " ₽" : "");
    }
    if (Number.isFinite(number) && kind === "percent") {
      return `${new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 4, maximumFractionDigits: 4 }).format(number)}%`;
    }
  }
  if (typeof value === "string" && kind === "date") {
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "short", year: "numeric" }).format(date);
  }
  if (Array.isArray(value)) {
    return value.map((item) => {
      const row = asRecord(item);
      if (!row) return String(item);
      const title = String(row.title ?? row.name ?? row.sku ?? "");
      const internalSku = stringValue(row.sku);
      const offerId = stringValue(row.offerId);
      const ozonSku = stringValue(row.ozonSku);
      const article = internalSku ?? offerId ?? ozonSku;
      const articleLabel = article ? ` · Артикул ${article}` : "";
      const secondaryIdentifiers = [
        offerId && offerId !== article ? `Артикул продавца ${offerId}` : null,
        ozonSku && ozonSku !== article && ozonSku !== offerId ? `SKU Ozon ${ozonSku}` : null,
      ].filter((identifier): identifier is string => identifier !== null);
      const otherIdentifiers = secondaryIdentifiers.length ? ` · ${secondaryIdentifiers.join(" · ")}` : "";
      return title ? `${title}${articleLabel}${otherIdentifiers}${row.quantity != null ? ` × ${displayValue(row.quantity, "quantity")}` : ""}` : JSON.stringify(item);
    }).join("; ") || "—";
  }
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

export function getId(row: JsonRecord): string | null {
  const id = row.id ?? row.uuid ?? row.productId ?? row.externalId;
  return typeof id === "string" || typeof id === "number" ? String(id) : null;
}
