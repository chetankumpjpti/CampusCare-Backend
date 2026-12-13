
// Single source of truth for authentication cookie attributes.
//
// In production the API is served from a different site than the frontends
// (for example *.onrender.com versus *.vercel.app). Those hosts are
// cross-site, so the cookies must be SameSite=None and Secure, otherwise the
// browser neither stores them nor sends them on the follow-up requests.
//
// Local development runs on http://localhost with plain HTTP, where
// SameSite=None + Secure cookies are rejected by the browser, so development
// keeps SameSite=Lax without Secure.

const isProduction = process.env.NODE_ENV === "production";

export const AUTH_COOKIE_NAME = "token";

const AUTH_COOKIE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

// Narrow credential issued when a student signs in with the correct password
// but has not verified their email yet. It is deliberately a different cookie
// from the session cookie: authenticateUser rejects it, and only the OTP
// endpoints and /auth/csrf-token accept it.
export const VERIFY_COOKIE_NAME = "verify_token";

const VERIFY_COOKIE_MAX_AGE_MS = 15 * 60 * 1000;

// Attributes shared by the JWT cookie and the CSRF cookie.
const crossSiteSafeOptions = () => ({
  httpOnly: true,
  secure: isProduction,
  sameSite: isProduction ? "none" : "lax",
  path: "/",
});

// Options used when the JWT cookie is created on login.
export const authCookieOptions = () => ({
  ...crossSiteSafeOptions(),
  maxAge: AUTH_COOKIE_MAX_AGE_MS,
});

// Options used when the JWT cookie is cleared on logout. They must match the
// attributes used on login (except maxAge) or the browser keeps the cookie.
export const clearAuthCookieOptions = () => crossSiteSafeOptions();

// Options for the short-lived pending-email-verification cookie.
export const verifyCookieOptions = () => ({
  ...crossSiteSafeOptions(),
  maxAge: VERIFY_COOKIE_MAX_AGE_MS,
});

export const clearVerifyCookieOptions = () => crossSiteSafeOptions();

// CSRF double-submit cookie. The "__Host-" prefix requires Secure, Path=/ and
// no Domain attribute, so it keeps working with SameSite=None.
export const csrfCookieName = () =>
  isProduction ? "__Host-csrf-token" : "csrf-token";

export const csrfCookieOptions = () => crossSiteSafeOptions();
