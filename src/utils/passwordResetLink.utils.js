// Builds the password-reset URL embedded in the reset email.
//
// FRONTEND_URL is shared with the CORS allowlist and may hold several
// comma-separated origins, so exactly one valid origin is selected here. The
// token is URL-encoded and appended to that single origin; the raw configured
// value is never used as the link base.
//
// Kept free of nodemailer so the URL rules can be tested without a transport.

import { resolveFrontendOrigin } from "./frontendOrigin.utils.js";

export const buildPasswordResetLink = (
  token,
  frontendUrl = process.env.FRONTEND_URL,
  options = {}
) => {
  const origin = resolveFrontendOrigin(frontendUrl, {
    // Local development only: a blank value falls back to localhost.
    allowLocalFallback: process.env.NODE_ENV !== "production",
    ...options,
  });

  return `${origin}/reset-password?token=${encodeURIComponent(token)}`;
};
