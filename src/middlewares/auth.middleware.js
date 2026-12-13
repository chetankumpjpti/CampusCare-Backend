
import mongoose from "mongoose";
import { verifyToken } from "../modules/auth/jwt.utils.js";
import { VERIFY_COOKIE_NAME } from "../config/cookie.config.js";
import User from "../modules/users/user.model.js";

// Email-verification policy: only student accounts must prove ownership of
// their email address. Staff accounts (college admin, HOD, faculty, auditor,
// platform super admin) are provisioned by an administrator and never run the
// self-service OTP flow, so isEmailVerified is not part of their access rules.
const requiresEmailVerification = (user) =>
  user.role === "student" && !user.isEmailVerified;

// Single response used by every layer that refuses an unverified student. It
// states what to do next and carries no account details.
const EMAIL_NOT_VERIFIED_RESPONSE = {
  success: false,
  code: "EMAIL_NOT_VERIFIED",
  message:
    "Please verify your email address before continuing. Use the 6-digit code sent to your email.",
};

export const authenticateUser = async (req, res, next) => {
  // Step 1: Read JWT from HTTP-only cookie
  const token = req.cookies?.token;

  if (!token) {
    return res.status(401).json({
      success: false,
      message: "Authentication required. Please login.",
    });
  }

  // Step 2: Verify JWT
  let decoded;

  try {
    decoded = verifyToken(token);

    if (
      !decoded?.userId ||
      !mongoose.isValidObjectId(decoded.userId)
    ) {
      return res.status(401).json({
        success: false,
        message: "Invalid authentication token. Please login again.",
      });
    }

    // A pending email-verification token is not a session. Reject any scoped
    // token here so it can never reach a protected route.
    if (decoded.scope) {
      return res.status(401).json({
        success: false,
        message: "Invalid authentication token. Please login again.",
      });
    }
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired token. Please login again.",
    });
  }

  // Step 3: Fetch latest user information from database
  try {
    const user = await User.findOne({
      _id: decoded.userId,
      status: "active",
      isDeleted: { $ne: true },
    }).select(
      "name email role collegeId departmentId status isDeleted isEmailVerified"
    );

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "User not found or account inactive.",
      });
    }

    // Unverified students get no authenticated access to any protected API.
    if (requiresEmailVerification(user)) {
      return res.status(403).json(EMAIL_NOT_VERIFIED_RESPONSE);
    }

    // Step 4: Attach latest database information
    req.user = {
      userId: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
      collegeId: user.collegeId
        ? user.collegeId.toString()
        : null,
      departmentId: user.departmentId
        ? user.departmentId.toString()
        : null,
    };

    // Step 5: Continue to next middleware/controller
    return next();
  } catch (error) {
    console.error("Authentication middleware database error:", error);

    return res.status(500).json({
      success: false,
      message: "Authentication service temporarily unavailable.",
    });
  }
};

// Used only by the email-verification endpoints (/auth/verify-email,
// /auth/resend-verification-otp) and by /auth/csrf-token so those mutations can
// still carry a CSRF token.
//
// It accepts the short-lived pending cookie and, for continuity, an existing
// normal session cookie. It never grants access to any other route because it
// is mounted route by route.
export const authenticateEmailVerification = async (req, res, next) => {
  const pendingToken = req.cookies?.[VERIFY_COOKIE_NAME];
  const token = pendingToken || req.cookies?.token;

  if (!token) {
    return res.status(401).json({
      success: false,
      message: "Authentication required. Please login.",
    });
  }

  let decoded;

  try {
    decoded = verifyToken(token);

    if (
      !decoded?.userId ||
      !mongoose.isValidObjectId(decoded.userId)
    ) {
      return res.status(401).json({
        success: false,
        message: "Invalid authentication token. Please login again.",
      });
    }
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired token. Please login again.",
    });
  }

  try {
    const user = await User.findOne({
      _id: decoded.userId,
      status: "active",
      isDeleted: { $ne: true },
    }).select(
      "name email role collegeId departmentId status isEmailVerified"
    );

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "User not found or account inactive.",
      });
    }

    req.user = {
      userId: user._id.toString(),
      name: user.name,
      email: user.email,
      role: user.role,
      collegeId: user.collegeId ? user.collegeId.toString() : null,
      departmentId: user.departmentId ? user.departmentId.toString() : null,
      isEmailVerified: user.isEmailVerified,
    };
    req.emailVerificationPending = Boolean(pendingToken);

    return next();
  } catch (error) {
    console.error("Email verification middleware database error:", error);

    return res.status(500).json({
      success: false,
      message: "Authentication service temporarily unavailable.",
    });
  }
};
