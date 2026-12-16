'use strict';

/**
 * Small in-memory fixed-window rate limiter.
 *
 * Suitable for a single-instance deployment (e.g. one Render free web
 * service). If SkillSwap ever runs multiple instances, move this to a
 * shared store (Redis/Postgres) — the limits here are per-process.
 */
function rateLimit({ windowMs, max, keyFn, message }) {
  const hits = new Map(); // key -> { count, resetAt }

  return function limiter(req, res, next) {
    if (!max || max === Infinity) return next();
    const now = Date.now();
    const key = keyFn ? keyFn(req) : (req.ip || req.socket.remoteAddress || 'unknown');

    // Opportunistic cleanup so the map cannot grow unbounded.
    if (hits.size > 10000) {
      for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    }

    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;

    res.set('RateLimit-Limit', String(max));
    res.set('RateLimit-Remaining', String(Math.max(0, max - entry.count)));
    res.set('RateLimit-Reset', String(Math.ceil((entry.resetAt - now) / 1000)));

    if (entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.resetAt - now) / 1000)));
      return res.status(429).json({
        error: message || 'Too many requests. Please wait a little and try again.',
      });
    }
    return next();
  };
}

module.exports = { rateLimit };
