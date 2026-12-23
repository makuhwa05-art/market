import type express from 'express';

interface RateBucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, RateBucket>();

// Clean up expired rate-limit entries every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of buckets.entries()) {
    if (v.resetAt <= now) {
      buckets.delete(k);
    }
  }
}, 5 * 60 * 1000).unref();

export function getClientIp(req: express.Request): string {
  // Rely on Express's trust-proxy-validated req.ip rather than trusting raw client-supplied X-Forwarded-For entries
  if (typeof req.ip === 'string' && req.ip.trim()) {
    return req.ip.trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
  message?: string;
  keyGenerator?: (req: express.Request) => string;
}): express.RequestHandler {
  return (req, res, next) => {
    const now = Date.now();
    const ip = getClientIp(req);
    const key = options.keyGenerator
      ? `${options.keyPrefix}:${options.keyGenerator(req)}`
      : `${options.keyPrefix}:${ip}`;
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    existing.count += 1;
    if (existing.count > options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error:
          options.message ||
          `Too many requests. Please wait ${retryAfterSec} seconds and try again.`,
      });
      return;
    }

    next();
  };
}

interface LoginFailureState {
  failures: number;
  lockedUntil: number;
  lastAttemptAt: number;
}

const loginFailures = new Map<string, LoginFailureState>();
const MAX_LOGIN_FAILURES = 8;
const LOCK_DURATION_MS = 10 * 60 * 1000;

export function checkLoginLockout(key: string): { locked: boolean; retryAfterSec: number } {
  const state = loginFailures.get(key);
  if (!state) return { locked: false, retryAfterSec: 0 };
  const now = Date.now();
  if (state.lockedUntil > now) {
    return {
      locked: true,
      retryAfterSec: Math.max(1, Math.ceil((state.lockedUntil - now) / 1000)),
    };
  }
  if (now - state.lastAttemptAt > LOCK_DURATION_MS) {
    loginFailures.delete(key);
  }
  return { locked: false, retryAfterSec: 0 };
}

export function recordFailedLoginAttempt(key: string): void {
  const now = Date.now();
  const prev = loginFailures.get(key);
  if (!prev || now - prev.lastAttemptAt > LOCK_DURATION_MS) {
    loginFailures.set(key, { failures: 1, lockedUntil: 0, lastAttemptAt: now });
    return;
  }
  const failures = prev.failures + 1;
  loginFailures.set(key, {
    failures,
    lockedUntil: failures >= MAX_LOGIN_FAILURES ? now + LOCK_DURATION_MS : 0,
    lastAttemptAt: now,
  });
}

export function clearFailedLoginAttempts(key: string): void {
  loginFailures.delete(key);
}

export function hasValidImageMagicBytes(dataUrl: string): boolean {
  const match = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) return false;
  const mime = match[1].toLowerCase();
  const b64 = match[2];
  try {
    const header = Buffer.from(b64.slice(0, 32), 'base64');
    if (header.length < 4) return false;
    if (mime === 'png') {
      return header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47;
    }
    if (mime === 'jpeg' || mime === 'jpg') {
      return header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    }
    if (mime === 'webp') {
      return (
        header.length >= 12 &&
        header.subarray(0, 4).toString('ascii') === 'RIFF' &&
        header.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    }
    return false;
  } catch {
    return false;
  }
}
