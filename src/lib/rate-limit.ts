/**
 * Limiteur de requêtes (sliding window) en mémoire côté serveur
 * pour protéger les endpoints publics et le login administrateur contre l'énumération et le brute-force.
 */

export interface RateLimitConfig {
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

const buckets = new Map<string, number[]>();
let lastPrune = Date.now();

function pruneOldEntries(now: number) {
  if (now - lastPrune < 60_000) return;
  lastPrune = now;
  for (const [key, timestamps] of buckets.entries()) {
    if (timestamps.length === 0 || (timestamps[timestamps.length - 1] ?? 0) < now - 3_600_000) {
      buckets.delete(key);
    }
  }
}

export function checkRateLimit(
  bucketKey: string,
  config: RateLimitConfig,
  now: number = Date.now()
): RateLimitResult {
  pruneOldEntries(now);

  const windowStart = now - config.windowMs;
  const existing = buckets.get(bucketKey) ?? [];
  const recent = existing.filter((ts) => ts > windowStart);

  if (recent.length >= config.limit) {
    const oldest = recent[0] ?? now;
    const retryAfterMs = Math.max(1000, oldest + config.windowMs - now);
    buckets.set(bucketKey, recent);
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
    };
  }

  recent.push(now);
  buckets.set(bucketKey, recent);

  return {
    allowed: true,
    remaining: Math.max(0, config.limit - recent.length),
    retryAfterSeconds: 0,
  };
}

export function resetRateLimitsForTest() {
  buckets.clear();
}

export function getClientIpFromHeaders(headers: Headers): string {
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return '127.0.0.1';
}

export const RATE_LIMITS = {
  PUBLIC_SEARCH: { limit: 25, windowMs: 60_000 }, // 25 recherches / min / IP
  PUBLIC_ATTESTATION: { limit: 10, windowMs: 60_000 }, // 10 attestations / min / IP
  PUBLIC_PROFILE: { limit: 40, windowMs: 60_000 },
  ADMIN_LOGIN: { limit: 8, windowMs: 5 * 60_000 }, // 8 tentatives / 5 min / IP
  PARRAIN_SEARCH: { limit: 30, windowMs: 60_000 },
  PARRAIN_LOGIN: { limit: 10, windowMs: 5 * 60_000 },
} as const;
