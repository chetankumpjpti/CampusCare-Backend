
import { doubleCsrf } from "csrf-csrf";

import {
  csrfCookieName,
  csrfCookieOptions,
  VERIFY_COOKIE_NAME,
} from "../config/cookie.config.js";

// Validate CSRF Secret
const getCsrfSecret = () => {
  const secret = process.env.CSRF_SECRET;

  if (!secret || secret.length < 32) {
    throw new Error(
      "CSRF_SECRET is missing or too weak. Use at least 32 characters."
    );
  }

  return secret;
};

const {
  generateCsrfToken,
  doubleCsrfProtection,
} = doubleCsrf({
  getSecret: getCsrfSecret,

  // Bind CSRF token to the logged-in user's JWT. The pending verification
  // cookie is accepted as well, because the OTP endpoints still require CSRF
  // protection while no normal session exists yet.
  getSessionIdentifier: (req) =>
    req.cookies?.token || req.cookies?.[VERIFY_COOKIE_NAME] || "",

  cookieName: csrfCookieName(),

  cookieOptions: csrfCookieOptions(),
});

export {
  generateCsrfToken,
  doubleCsrfProtection,
};
