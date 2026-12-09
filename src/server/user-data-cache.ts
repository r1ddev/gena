import { Client } from "pg";
import { pool } from "@/db";

const INVALIDATION_CHANNEL = "gena_user_cache_invalidate";
const MAX_CACHE_ENTRIES = 64;
const GLOBAL_STATE_KEY = "__genaUserDataCacheState";

type CacheEntry = { expiresAt: number; value: unknown };
export type UserDataCacheStatus = "disabled" | "hit" | "in-flight" | "miss";
export type UserDataCacheObserver = (status: UserDataCacheStatus, loaderDurationMs?: number) => void;
type CacheState = {
  entries: Map<string, CacheEntry>;
  inFlight: Map<string, Promise<unknown>>;
  userEpochs: Map<string, number>;
  epoch: number;
  listener: Client | null;
  listenerPromise: Promise<void> | null;
  reconnectTimer: ReturnType<typeof setTimeout> | null;
};

const globalCache = globalThis as typeof globalThis & { [GLOBAL_STATE_KEY]?: CacheState };
const state = globalCache[GLOBAL_STATE_KEY] ??= {
  entries: new Map(),
  inFlight: new Map(),
  userEpochs: new Map(),
  epoch: 0,
  listener: null,
  listenerPromise: null,
  reconnectTimer: null,
};

function invalidateAllLocalData() {
  state.epoch += 1;
  state.entries.clear();
  state.inFlight.clear();
}

export function invalidateUserDataCache(userId: string) {
  state.userEpochs.set(userId, (state.userEpochs.get(userId) ?? 0) + 1);
  const prefix = `${userId}\n`;
  for (const key of state.entries.keys()) if (key.startsWith(prefix)) state.entries.delete(key);
  for (const key of state.inFlight.keys()) if (key.startsWith(prefix)) state.inFlight.delete(key);
}

function scheduleListenerReconnect() {
  if (state.reconnectTimer || process.env.PGAPPNAME === "gena-worker") return;
  state.reconnectTimer = setTimeout(() => {
    state.reconnectTimer = null;
    startInvalidationListener();
  }, 5_000);
  state.reconnectTimer.unref?.();
}

function startInvalidationListener() {
  if (process.env.PGAPPNAME === "gena-worker" || !process.env.DATABASE_URL || state.listener || state.listenerPromise) return;

  const client = new Client({ connectionString: process.env.DATABASE_URL, application_name: "gena-cache-listener" });
  state.listener = client;
  const disconnected = () => {
    if (state.listener !== client) return;
    state.listener = null;
    state.listenerPromise = null;
    invalidateAllLocalData();
    scheduleListenerReconnect();
  };

  client.on("notification", (message) => {
    if (message.channel === INVALIDATION_CHANNEL && message.payload) invalidateUserDataCache(message.payload);
  });
  client.on("error", disconnected);
  client.on("end", disconnected);

  const connection = (async () => {
    await client.connect();
    await client.query(`LISTEN ${INVALIDATION_CHANNEL}`);
    if (state.listener === client) invalidateAllLocalData();
  })();
  state.listenerPromise = connection;
  void connection.then(
    () => { if (state.listenerPromise === connection) state.listenerPromise = null; },
    () => {
      disconnected();
      void client.end().catch(() => undefined);
    },
  );
}

export async function cacheUserData<T>(
  userId: string,
  key: string,
  ttlMs: number,
  load: () => Promise<T>,
  observe?: UserDataCacheObserver,
): Promise<T> {
  if (ttlMs <= 0) {
    const loadStartedAt = performance.now();
    try {
      return await load();
    } finally {
      observe?.("disabled", Math.round(performance.now() - loadStartedAt));
    }
  }
  startInvalidationListener();

  const scopedKey = `${userId}\n${key}`;
  const now = Date.now();
  const cached = state.entries.get(scopedKey);
  if (cached && cached.expiresAt > now) {
    state.entries.delete(scopedKey);
    state.entries.set(scopedKey, cached);
    observe?.("hit");
    return cached.value as T;
  }
  if (cached) state.entries.delete(scopedKey);

  const pending = state.inFlight.get(scopedKey);
  if (pending) {
    observe?.("in-flight");
    return pending as Promise<T>;
  }

  observe?.("miss");
  const epoch = state.epoch;
  const userEpoch = state.userEpochs.get(userId) ?? 0;
  const request = Promise.resolve().then(async () => {
    const loadStartedAt = performance.now();
    try {
      const value = await load();
      if (epoch === state.epoch && userEpoch === (state.userEpochs.get(userId) ?? 0)) {
        while (state.entries.size >= MAX_CACHE_ENTRIES) {
          const oldestKey = state.entries.keys().next().value;
          if (oldestKey === undefined) break;
          state.entries.delete(oldestKey);
        }
        state.entries.set(scopedKey, { value, expiresAt: Date.now() + ttlMs });
      }
      return value;
    } finally {
      observe?.("miss", Math.round(performance.now() - loadStartedAt));
    }
  });
  state.inFlight.set(scopedKey, request);
  try {
    return await request;
  } finally {
    if (state.inFlight.get(scopedKey) === request) state.inFlight.delete(scopedKey);
  }
}

export async function publishUserDataCacheInvalidation(userId: string) {
  invalidateUserDataCache(userId);
  await pool.query("SELECT pg_notify($1, $2)", [INVALIDATION_CHANNEL, userId]);
}
