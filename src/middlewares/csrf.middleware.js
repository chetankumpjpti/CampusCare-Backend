
import { doubleCsrf } from "csrf-csrf";

const isProduction = process.env.NODE_ENV === "production";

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

  // Bind CSRF token to the logged-in user's JWT
  getSessionIdentifier: (req) => req.cookies?.token || "",

  cookieName: isProduction
    ? "__Host-csrf-token"
    : "csrf-token",

  cookieOptions: {
    httpOnly: true,
    secure: isProduction,
    sameSite: "lax",
    path: "/",
  },
});

export {
  generateCsrfToken,
  doubleCsrfProtection,
};
