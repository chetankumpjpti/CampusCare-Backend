
import jwt from "jsonwebtoken";

// Validate JWT Secret
const getJwtSecret = () => {
  const secret = process.env.JWT_SECRET;

  if (!secret || secret.length < 32) {
    throw new Error(
      "JWT_SECRET is missing or too weak. Use at least 32 characters."
    );
  }

  return secret;
};

// Generate JWT Token
export const generateToken = (user) => {
  if (!user?._id || !user?.role) {
    throw new Error("Valid user ID and role are required to generate JWT.");
  }

  return jwt.sign(
    {
      userId: user._id.toString(),
      role: user.role,
      collegeId: user.collegeId
        ? user.collegeId.toString()
        : null,
    },
    getJwtSecret(),
    {
      expiresIn: process.env.JWT_EXPIRES_IN || "1d",
      issuer: "campuscare-api",
      audience: "campuscare-client",
      algorithm: "HS256",
    }
  );
};

// Marks a token that may only be used to finish email verification.
// Normal session tokens never carry a scope claim, so authenticateUser can
// reject anything that does.
export const EMAIL_VERIFICATION_SCOPE = "email_verification";

const EMAIL_VERIFICATION_EXPIRY = "15m";

// Pending email-verification token.
// Carries only the user id and a scope claim - no role and no collegeId - so
// it can never be mistaken for, or upgraded into, a normal session.
export const generateEmailVerificationToken = (user) => {
  if (!user?._id) {
    throw new Error(
      "Valid user ID is required to generate an email verification token."
    );
  }

  return jwt.sign(
    {
      userId: user._id.toString(),
      scope: EMAIL_VERIFICATION_SCOPE,
    },
    getJwtSecret(),
    {
      expiresIn: EMAIL_VERIFICATION_EXPIRY,
      issuer: "campuscare-api",
      audience: "campuscare-client",
      algorithm: "HS256",
    }
  );
};

// Verify JWT Token
export const verifyToken = (token) => {
  if (typeof token !== "string" || !token.trim()) {
    throw new Error("Valid JWT token is required.");
  }

  return jwt.verify(token, getJwtSecret(), {
    issuer: "campuscare-api",
    audience: "campuscare-client",
    algorithms: ["HS256"],
  });
};
