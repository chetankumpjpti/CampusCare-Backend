import { createHash } from "node:crypto";

import { ipKeyGenerator, rateLimit } from "express-rate-limit";

// Abuse protection for the auth mutations that are reachable without a full
// session. Same dependency, store and response shape as
// loginRateLimit.middleware.js.
//
// Registration — POST /api/auth/register
//   • 3 attempts per normalised email / 15 minutes (mounted first: strictest)
//   • 5 attempts per client IP / 15 minutes
//   Every attempt counts, including ones the controller later rejects, so
//   address probing cannot outrun the budget. The 429 body is identical for
//   every address and every outcome, so a limit never reveals whether an email
//   is already registered.
//
// Resend — POST /api/auth/resend-verification-otp
//   • 1 delivered code per account / 60 seconds (cooldown, mounted first)
//   • 5 requests per account / hour
//   • 20 requests per client IP / hour
//   The cooldown only counts a resend the controller delivered (2xx). A failed
//   SMTP send returns 503 and gives its hit back, so a delivery failure never
//   blocks an immediate retry. While a request is still in flight its hit
//   stands, so concurrent requests serialise behind the one being served. The
//   hourly budgets count every attempt that survives the cooldown, delivered
//   or not, so failures cannot be used to multiply sends beyond the cap. A
//   throttled request never reaches the controller's code rotation, so a
//   legitimately issued code survives the cooldown.
//
// Password reset — POST /api/auth/forgot-password, /api/auth/reset-password
//   • 3 forgot-password requests per normalised email / 15 minutes
//   • 5 forgot-password requests per client IP / 15 minutes
//   • 10 reset attempts per client IP / 15 minutes
//   The 429 body is identical for every address, so a limit never reveals
//   whether an email is registered. Reset attempts are bounded because every
//   accepted request costs a bcrypt hash.
//
// Storage: express-rate-limit's in-memory store. Counters are keyed by a hashed
// email, the authenticated account id or the client IP; the store swaps its map
// on every window tick through an unref'd timer, so expired entries are dropped
// and memory stays bounded. Increments are synchronous within the event loop,
// which makes each counter race-free inside one process.

const QUARTER_HOUR_MS = 15 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;
const RESEND_COOLDOWN_SECONDS = 60;

const REGISTER_EMAIL_MAX_ATTEMPTS = 3;
const REGISTER_IP_MAX_ATTEMPTS = 5;
const RESEND_ACCOUNT_MAX_REQUESTS = 5;
const RESEND_IP_MAX_REQUESTS = 20;
const FORGOT_EMAIL_MAX_REQUESTS = 3;
const FORGOT_IP_MAX_REQUESTS = 5;
const RESET_IP_MAX_REQUESTS = 10;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Mirrors the controller: trim, then lowercase.
const normalizeEmail = (value) => String(value ?? "").trim().toLowerCase();

// Hash before storing so raw addresses never sit in the limiter's map.
const emailKey = (email) =>
  createHash("sha256").update(normalizeEmail(email)).digest("hex").slice(0, 32);

const clientIpKey = (req) => ipKeyGenerator(req.ip || "");

const accountKey = (req) =>
  req.user?.userId
    ? `acct:${req.user.userId}`
    : `acct-ip:${clientIpKey(req)}`;

// Retry-After is derived from the limiter's own reset time; the window length
// is only a fallback. Nothing about the limiter's internals is exposed.
const buildTooManyHandler = (message, fallbackWindowMs) => (req, res) => {
  const resetTime = req.rateLimit?.resetTime;
  const retryAfterSeconds =
    resetTime instanceof Date
      ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))
      : Math.max(1, Math.ceil(fallbackWindowMs / 1000));

  res.setHeader("Retry-After", String(retryAfterSeconds));

  return res.status(429).json({
    success: false,
    message,
  });
};

const commonOptions = {
  standardHeaders: "draft-7",
  legacyHeaders: false,
};

// --- Registration ---------------------------------------------------------

const registerEmailLimiter = rateLimit({
  ...commonOptions,
  windowMs: QUARTER_HOUR_MS,
  limit: REGISTER_EMAIL_MAX_ATTEMPTS,
  // Unusable addresses are rejected by the controller; they are still IP
  // limited, but must not collapse into one shared email bucket.
  skip: (req) => !EMAIL_PATTERN.test(normalizeEmail(req.body?.email)),
  keyGenerator: (req) => `register-email:${emailKey(req.body?.email)}`,
  handler: buildTooManyHandler(
    "Too many registration attempts. Please try again later.",
    QUARTER_HOUR_MS
  ),
});

const registerIpLimiter = rateLimit({
  ...commonOptions,
  windowMs: QUARTER_HOUR_MS,
  limit: REGISTER_IP_MAX_ATTEMPTS,
  keyGenerator: (req) => `register-ip:${clientIpKey(req)}`,
  handler: buildTooManyHandler(
    "Too many registration attempts. Please try again later.",
    QUARTER_HOUR_MS
  ),
});

export const registerRateLimiter = [
  registerEmailLimiter,
  registerIpLimiter,
];

// --- Resend verification OTP ---------------------------------------------

const resendCooldownLimiter = rateLimit({
  ...commonOptions,
  windowMs: RESEND_COOLDOWN_SECONDS * 1000,
  limit: 1,
  // Only a delivered code starts the cooldown. The hit is placed before the
  // controller runs (that is what keeps concurrent requests serialised) and is
  // returned after the response finishes unless it was a 2xx, so a 503 from a
  // failed SMTP send leaves the account free to retry straight away.
  skipFailedRequests: true,
  requestWasSuccessful: (req, res) => res.statusCode < 400,
  keyGenerator: (req) => `resend-cooldown:${accountKey(req)}`,
  handler: buildTooManyHandler(
    "A verification code was requested recently. Please wait a moment before requesting another one.",
    RESEND_COOLDOWN_SECONDS * 1000
  ),
});

const resendAccountLimiter = rateLimit({
  ...commonOptions,
  windowMs: ONE_HOUR_MS,
  limit: RESEND_ACCOUNT_MAX_REQUESTS,
  keyGenerator: (req) => `resend-account:${accountKey(req)}`,
  handler: buildTooManyHandler(
    "Too many verification code requests. Please try again later.",
    ONE_HOUR_MS
  ),
});

const resendIpLimiter = rateLimit({
  ...commonOptions,
  windowMs: ONE_HOUR_MS,
  limit: RESEND_IP_MAX_REQUESTS,
  keyGenerator: (req) => `resend-ip:${clientIpKey(req)}`,
  handler: buildTooManyHandler(
    "Too many verification code requests. Please try again later.",
    ONE_HOUR_MS
  ),
});

// Order matters: the cooldown short-circuits first, so requests it rejects are
// never counted against the hourly budgets (a throttled tap does not burn an
// hour of retries) and never reach the controller. A request blocked by an
// hourly budget likewise rotates nothing and so does not start the cooldown.
export const resendRateLimiter = [
  resendCooldownLimiter,
  resendAccountLimiter,
  resendIpLimiter,
];

// --- Password reset -------------------------------------------------------

const forgotEmailLimiter = rateLimit({
  ...commonOptions,
  windowMs: QUARTER_HOUR_MS,
  limit: FORGOT_EMAIL_MAX_REQUESTS,
  // Unusable addresses are rejected by the controller; they are still IP
  // limited, but must not collapse into one shared email bucket.
  skip: (req) => !EMAIL_PATTERN.test(normalizeEmail(req.body?.email)),
  keyGenerator: (req) => `forgot-email:${emailKey(req.body?.email)}`,
  handler: buildTooManyHandler(
    "Too many password reset requests. Please try again later.",
    QUARTER_HOUR_MS
  ),
});

const forgotIpLimiter = rateLimit({
  ...commonOptions,
  windowMs: QUARTER_HOUR_MS,
  limit: FORGOT_IP_MAX_REQUESTS,
  keyGenerator: (req) => `forgot-ip:${clientIpKey(req)}`,
  handler: buildTooManyHandler(
    "Too many password reset requests. Please try again later.",
    QUARTER_HOUR_MS
  ),
});

const resetIpLimiter = rateLimit({
  ...commonOptions,
  windowMs: QUARTER_HOUR_MS,
  limit: RESET_IP_MAX_REQUESTS,
  keyGenerator: (req) => `reset-ip:${clientIpKey(req)}`,
  handler: buildTooManyHandler(
    "Too many password reset attempts. Please try again later.",
    QUARTER_HOUR_MS
  ),
});

// Both endpoints are anonymous by design, so CSRF does not apply to them: a
// visitor with no session cannot obtain a CSRF token, exactly as with /register.
export const forgotPasswordRateLimiter = [
  forgotEmailLimiter,
  forgotIpLimiter,
];

export const resetPasswordRateLimiter = [resetIpLimiter];

export const verificationRateLimitConfig = {
  registerIpMaxAttempts: REGISTER_IP_MAX_ATTEMPTS,
  registerEmailMaxAttempts: REGISTER_EMAIL_MAX_ATTEMPTS,
  registerWindowMs: QUARTER_HOUR_MS,
  resendCooldownSeconds: RESEND_COOLDOWN_SECONDS,
  resendAccountMaxRequests: RESEND_ACCOUNT_MAX_REQUESTS,
  resendIpMaxRequests: RESEND_IP_MAX_REQUESTS,
  forgotEmailMaxRequests: FORGOT_EMAIL_MAX_REQUESTS,
  forgotIpMaxRequests: FORGOT_IP_MAX_REQUESTS,
  resetIpMaxRequests: RESET_IP_MAX_REQUESTS,
  passwordResetWindowMs: QUARTER_HOUR_MS,
};
