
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

// CSRF double-submit cookie. The "__Host-" prefix requires Secure, Path=/ and
// no Domain attribute, so it keeps working with SameSite=None.
export const csrfCookieName = () =>
  isProduction ? "__Host-csrf-token" : "csrf-token";

export const csrfCookieOptions = () => crossSiteSafeOptions();
