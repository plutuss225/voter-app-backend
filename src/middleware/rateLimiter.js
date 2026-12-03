import rateLimit from 'express-rate-limit';
import { env } from '../config/env.js';

/**
 * Builds a rate limiter for general API traffic.
 */
export function createApiRateLimiter(max = env.rateLimit.apiMax, windowMs = env.rateLimit.windowMs) {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests, please try again later' },
  });
}

/**
 * Builds a stricter rate limiter for authentication endpoints (login, signin, signup, password changes).
 */
export function createAuthRateLimiter(max = env.rateLimit.authMax, windowMs = env.rateLimit.windowMs) {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts, please try again later' },
  });
}
