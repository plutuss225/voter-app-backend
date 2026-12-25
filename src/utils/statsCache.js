const cache = new Map();
const DEFAULT_TTL_MS = 30_000;

export function getCachedValue(key) {
  const entry = cache.get(key);
  if (!entry) return undefined;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return undefined;
  }
  return entry.value;
}

export function setCachedValue(key, value, ttlMs = DEFAULT_TTL_MS) {
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
  return value;
}

export function invalidatePartyStatsCache(partyCode) {
  if (!partyCode) {
    cache.clear();
    return;
  }
  const prefix = `${String(partyCode).trim().toUpperCase()}:`;
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) {
      cache.delete(key);
    }
  }
}
