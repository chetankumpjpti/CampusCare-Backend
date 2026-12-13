
import crypto from "crypto";

// Password reset links are single-use and short-lived. Only the SHA-256 hash of
// the token is stored, so a database read never yields a usable link.
export const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000;

// 32 random bytes = 256 bits of entropy, hex encoded.
export const generatePasswordResetToken = () => {
  return crypto.randomBytes(32).toString("hex");
};

export const hashPasswordResetToken = (token) => {
  return crypto
    .createHash("sha256")
    .update(String(token))
    .digest("hex");
};

export const getPasswordResetExpiry = () => {
  return new Date(Date.now() + PASSWORD_RESET_TTL_MS);
};

// Cheap shape check before any database work: a token we never issued cannot
// match a stored hash anyway, but rejecting it early keeps garbage out of the
// lookup and out of the logs.
export const PASSWORD_RESET_TOKEN_PATTERN = /^[a-f0-9]{64}$/;
