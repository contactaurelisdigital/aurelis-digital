import type { Request, RequestHandler } from 'express';
import { clientIp } from '../auth/session';
import { tooManyRequests } from './http';

type Bucket = { count: number; resetAt: number };

/**
 * In-process fixed-window limiter. Sufficient for a single-instance deployment;
 * swap the store for Redis if Aurelis OS is ever scaled horizontally.
 */
export function rateLimit(options: {
  windowMs: number;
  max: number;
  message: string;
  keyFn?: (req: Request) => string;
}): RequestHandler {
  const buckets = new Map<string, Bucket>();

  const sweep = () => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  };
  const timer = setInterval(sweep, Math.max(options.windowMs, 60_000));
  timer.unref?.();

  return (req, _res, next) => {
    const key = options.keyFn ? options.keyFn(req) : clientIp(req);
    const now = Date.now();
    const bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    bucket.count += 1;
    if (bucket.count > options.max) {
      next(tooManyRequests(options.message));
      return;
    }
    next();
  };
}
