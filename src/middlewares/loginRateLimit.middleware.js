
import { createHash } from "node:crypto";

import { ipKeyGenerator, rateLimit } from "express-rate-limit";

// Brute-force protection for POST /api/auth/login.
//
// Only *failed* attempts are counted (skipSuccessfulRequests), so a user who
// eventually logs in correctly never keeps a residual penalty.
//
// Two limiters are chained:
//   1. IP + normalised email — one account can only exhaust its own budget, so
//      failed attempts by one person never block unrelated users (even when
//      they share an IP, e.g. behind campus NAT).
//   2. IP only — a much higher cap that stops someone from rotating the email
//      address to spray passwords across many accounts from one client.
//
// Both share the same generic message so a 429 never reveals whether the
// submitted email address exists.

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_WINDOW_MINUTES = 15;
const DEFAULT_IP_MAX_ATTEMPTS = 50;

// Unset, blank or malformed values fall back to the safe default so the
// protection is always active without any extra configuration.
const readInt = (value, fallback, minimum) => {
  const parsed = Number.parseInt(value ?? "", 10);

  if (!Number.isInteger(parsed) || parsed < minimum) {
    return fallback;
  }

  return parsed;
};

const maxAttempts = readInt(
  process.env.LOGIN_RATE_LIMIT_MAX_ATTEMPTS,
  DEFAULT_MAX_ATTEMPTS,
  1
);

const windowMs =
  readInt(
    process.env.LOGIN_RATE_LIMIT_WINDOW_MINUTES,
    DEFAULT_WINDOW_MINUTES,
    1
  ) * 60 * 1000;

const ipMaxAttempts = readInt(
  process.env.LOGIN_RATE_LIMIT_IP_MAX_ATTEMPTS,
  DEFAULT_IP_MAX_ATTEMPTS,
  0
);

// Normalise exactly like the login controller does, then hash so raw email
// addresses are never kept in the limiter's in-memory store.
const emailKey = (email) =>
  createHash("sha256")
    .update(String(email ?? "").trim().toLowerCase())
    .digest("hex")
    .slice(0, 32);

// 429 response shared by both limiters.
const buildHandler = () => (req, res) => {
  // express-rate-limit already sets Retry-After for these responses; setting it
  // here keeps the guarantee even if the standard headers are turned off later.
  const resetTime = req.rateLimit?.resetTime;
  const retryAfterSeconds =
    resetTime instanceof Date
      ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
      : Math.ceil(windowMs / 1000);

  res.setHeader("Retry-After", String(retryAfterSeconds));

  return res.status(429).json({
    success: false,
    message: "Too many failed login attempts. Please try again later.",
  });
};

const commonOptions = {
  windowMs,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  // Count failures only: a 2xx/3xx response removes the attempt again.
  skipSuccessfulRequests: true,
  // A correct password on an unverified student account is not a failed
  // attempt, so it must not consume the brute-force budget.
  requestWasSuccessful: (req, res) =>
    res.statusCode < 400 || res.locals?.emailVerificationRequired === true,
  handler: buildHandler(),
};

const loginEmailLimiter = rateLimit({
  ...commonOptions,
  limit: maxAttempts,
  keyGenerator: (req) =>
    `login:${ipKeyGenerator(req.ip || "")}:${emailKey(req.body?.email)}`,
});

const loginIpLimiter = rateLimit({
  ...commonOptions,
  limit: ipMaxAttempts,
  keyGenerator: (req) => `login-ip:${ipKeyGenerator(req.ip || "")}`,
});

// LOGIN_RATE_LIMIT_IP_MAX_ATTEMPTS=0 disables the second (per-IP) limiter.
export const loginRateLimiter =
  ipMaxAttempts > 0 ? [loginEmailLimiter, loginIpLimiter] : [loginEmailLimiter];

export const loginRateLimitConfig = {
  maxAttempts,
  windowMs,
  ipMaxAttempts,
};
