
import mongoose from "mongoose";

import User from "../users/user.model.js";
import College from "../colleges/college.model.js";
import Department from "../departments/department.model.js";

import {
  comparePassword,
  hashPassword,
} from "./password.utils.js";

import { generateToken, generateEmailVerificationToken } from "./jwt.utils.js";

import {
  generateEmailOtp,
  hashEmailOtp,
  getOtpExpiry,
  MAX_OTP_ATTEMPTS,
} from "./otp.utils.js";

import { sendVerificationEmail, sendPasswordResetEmail } from "../../utils/email.utils.js";

import {
  generatePasswordResetToken,
  hashPasswordResetToken,
  getPasswordResetExpiry,
  PASSWORD_RESET_TOKEN_PATTERN,
} from "./passwordReset.utils.js";

import {
  AUTH_COOKIE_NAME,
  authCookieOptions,
  clearAuthCookieOptions,
  VERIFY_COOKIE_NAME,
  verifyCookieOptions,
  clearVerifyCookieOptions,
} from "../../config/cookie.config.js";

// Email validation
const isValidEmail = (email) => {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
};

// MongoDB duplicate key error
const isDuplicateKeyError = (error) => error?.code === 11000;

// Generate and Send Email Verification OTP
const sendEmailVerificationOtp = async (user) => {
  const otp = generateEmailOtp();

  user.emailVerificationOtpHash = hashEmailOtp(otp);
  user.emailVerificationOtpExpiresAt = getOtpExpiry();

  // A freshly issued code always starts with a full attempt budget.
  user.emailVerificationOtpAttempts = 0;

  await user.save();

  try {
    await sendVerificationEmail(user.email, user.name, otp);
    return true;
  } catch (error) {
    console.error("Email Verification Sending Error:", error);
    return false;
  }
};

// Register User
export const registerUser = async (req, res) => {
  try {
    const {
      name,
      email,
      password,
      collegeId,
      departmentId,
    } = req.body;

    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof email !== "string" ||
      !email.trim() ||
      typeof password !== "string" ||
      !password ||
      !collegeId
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide all required fields.",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    if (!isValidEmail(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid email address.",
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 8 characters.",
      });
    }

    if (!mongoose.isValidObjectId(collegeId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid college ID.",
      });
    }

    const college = await College.findOne({
      _id: collegeId,
      status: "active",
      isDeleted: { $ne: true },
    });

    if (!college) {
      return res.status(404).json({
        success: false,
        message: "College not found or inactive.",
      });
    }

    const existingUser = await User.findOne({
      email: normalizedEmail,
    });

    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: "Email is already registered.",
      });
    }

    let validDepartmentId = null;

    if (departmentId) {
      if (!mongoose.isValidObjectId(departmentId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid department ID.",
        });
      }

      const department = await Department.findOne({
        _id: departmentId,
        collegeId: college._id,
        status: "active",
      });

      if (!department) {
        return res.status(400).json({
          success: false,
          message: "Invalid department for this college.",
        });
      }

      validDepartmentId = department._id;
    }

    const passwordHash = await hashPassword(password);

    const user = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      passwordHash,
      role: "student",
      collegeId: college._id,
      departmentId: validDepartmentId,
    });

    const emailSent = await sendEmailVerificationOtp(user);

    return res.status(201).json({
      success: true,
      message: emailSent
        ? "Registration successful. Verification OTP sent to your email."
        : "Registration successful, but verification email could not be sent. Please request a new OTP.",
      emailSent,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        collegeId: user.collegeId,
        departmentId: user.departmentId,
        isEmailVerified: user.isEmailVerified,
      },
    });
  } catch (error) {
    console.error("Registration Error:", error);

    if (isDuplicateKeyError(error)) {
      return res.status(409).json({
        success: false,
        message: "Email is already registered.",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to complete registration.",
    });
  }
};

// Login Controller
export const loginUser = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (
      typeof email !== "string" ||
      !email.trim() ||
      typeof password !== "string" ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        message: "Email and password are required.",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    if (!isValidEmail(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid email address.",
      });
    }

    const user = await User.findOne({
      email: normalizedEmail,
    }).select("+passwordHash");

    if (!user || user.isDeleted) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password.",
      });
    }

    if (user.status !== "active") {
      return res.status(403).json({
        success: false,
        message: "Your account is not active.",
      });
    }

    const isPasswordValid = await comparePassword(
      password,
      user.passwordHash
    );

    if (!isPasswordValid) {
      return res.status(401).json({
        success: false,
        message: "Invalid email or password.",
      });
    }

    // Email verification policy: students must prove ownership of their email
    // address; staff roles keep their existing behaviour because they are
    // provisioned by an administrator and have no self-service OTP flow.
    if (user.role === "student" && !user.isEmailVerified) {
      // No normal session is created. Only the narrow, short-lived pending
      // cookie is issued so the OTP endpoints remain reachable.
      res.clearCookie(AUTH_COOKIE_NAME, clearAuthCookieOptions());
      res.cookie(
        VERIFY_COOKIE_NAME,
        generateEmailVerificationToken(user),
        verifyCookieOptions()
      );

      // The password was correct, so this must not consume the brute-force
      // budget of the login rate limiter.
      res.locals.emailVerificationRequired = true;

      return res.status(403).json({
        success: false,
        code: "EMAIL_NOT_VERIFIED",
        requiresEmailVerification: true,
        message:
          "Please verify your email address to continue. Enter the 6-digit code we emailed you.",
        email: user.email,
      });
    }

    const token = generateToken(user);

    res.cookie(AUTH_COOKIE_NAME, token, authCookieOptions());

    return res.status(200).json({
      success: true,
      message: "Login successful.",
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        collegeId: user.collegeId,
        departmentId: user.departmentId,
        isEmailVerified: user.isEmailVerified,
      },
    });
  } catch (error) {
    console.error("Login Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to login.",
    });
  }
};

// Get Current Logged-in User
export const getCurrentUser = async (req, res) => {
  try {
    const user = await User.findById(req.user.userId);

    if (!user || user.status !== "active" || user.isDeleted) {
      return res.status(401).json({
        success: false,
        message: "User not found or account inactive.",
      });
    }

    return res.status(200).json({
      success: true,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        collegeId: user.collegeId,
        departmentId: user.departmentId,
        isEmailVerified: user.isEmailVerified,
      },
    });
  } catch (error) {
    console.error("Get Current User Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch current user.",
    });
  }
};

// Records one incorrect OTP submission and disables the code once the budget is
// spent. The counter is incremented in a single document-level update, so
// parallel requests cannot all read the same stale count and slip past the
// limit. The update is conditional on the hash that was just compared, so an
// attempt arriving after the code was rotated or consumed is never counted.
// Returns the new attempt count, or null when the code is no longer active.
const recordFailedOtpAttempt = async (userId, expectedHash) => {
  const updated = await User.findOneAndUpdate(
    {
      _id: userId,
      emailVerificationOtpHash: expectedHash,
      isEmailVerified: { $ne: true },
    },
    [
      {
        $set: {
          emailVerificationOtpAttempts: {
            $add: [
              { $ifNull: ["$emailVerificationOtpAttempts", 0] },
              1,
            ],
          },
          updatedAt: "$$NOW",
        },
      },
      {
        $set: {
          emailVerificationOtpHash: {
            $cond: [
              { $gte: ["$emailVerificationOtpAttempts", MAX_OTP_ATTEMPTS] },
              null,
              "$emailVerificationOtpHash",
            ],
          },
          emailVerificationOtpExpiresAt: {
            $cond: [
              { $gte: ["$emailVerificationOtpAttempts", MAX_OTP_ATTEMPTS] },
              null,
              "$emailVerificationOtpExpiresAt",
            ],
          },
        },
      },
    ],
    {
      returnDocument: "after",
      updatePipeline: true,
      projection: {
        emailVerificationOtpAttempts: 1,
        emailVerificationOtpHash: 1,
      },
    }
  );

  return updated ? updated.emailVerificationOtpAttempts : null;
};

// Verify Email OTP
export const verifyEmailOtp = async (req, res) => {
  try {
    const { otp } = req.body;

    if (
      (typeof otp !== "string" && typeof otp !== "number") ||
      !/^\d{6}$/.test(String(otp))
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid 6-digit OTP.",
      });
    }

    const user = await User.findById(req.user.userId).select(
      "+emailVerificationOtpHash +emailVerificationOtpExpiresAt +emailVerificationOtpAttempts"
    );

    if (!user || user.isDeleted || user.status !== "active") {
      return res.status(404).json({
        success: false,
        message: "Active user not found.",
      });
    }

    if (user.isEmailVerified) {
      res.clearCookie(VERIFY_COOKIE_NAME, clearVerifyCookieOptions());

      return res.status(200).json({
        success: true,
        message: "Email is already verified.",
        isEmailVerified: true,
      });
    }

    if (
      !user.emailVerificationOtpHash ||
      !user.emailVerificationOtpExpiresAt
    ) {
      return res.status(400).json({
        success: false,
        code: "OTP_NOT_ACTIVE",
        message:
          "No active verification OTP found. Please request a new OTP.",
      });
    }

    if (user.emailVerificationOtpExpiresAt < new Date()) {
      return res.status(400).json({
        success: false,
        code: "OTP_EXPIRED",
        message: "OTP has expired. Please request a new OTP.",
      });
    }

    if (hashEmailOtp(String(otp)) !== user.emailVerificationOtpHash) {
      const failedAttempts = await recordFailedOtpAttempt(
        user._id,
        user.emailVerificationOtpHash
      );

      // No live code matched the compared hash: a parallel request already
      // rotated or consumed it, so there is nothing left to count against.
      if (failedAttempts === null) {
        return res.status(400).json({
          success: false,
          code: "OTP_NOT_ACTIVE",
          message:
            "No active verification OTP found. Please request a new OTP.",
        });
      }

      if (failedAttempts >= MAX_OTP_ATTEMPTS) {
        return res.status(429).json({
          success: false,
          code: "OTP_ATTEMPTS_EXCEEDED",
          message:
            "Too many incorrect codes. This code has been disabled. Please request a new OTP.",
        });
      }

      const remainingAttempts = MAX_OTP_ATTEMPTS - failedAttempts;

      return res.status(400).json({
        success: false,
        code: "OTP_INCORRECT",
        remainingAttempts,
        message: `Incorrect OTP. You have ${remainingAttempts} attempt${
          remainingAttempts === 1 ? "" : "s"
        } left before this code is disabled.`,
      });
    }

    user.isEmailVerified = true;
    user.emailVerificationOtpHash = null;
    user.emailVerificationOtpExpiresAt = null;
    user.emailVerificationOtpAttempts = 0;

    await user.save();

    // Verification is complete: the pending credential is no longer needed and
    // is removed. A normal session still requires signing in again.
    res.clearCookie(VERIFY_COOKIE_NAME, clearVerifyCookieOptions());

    return res.status(200).json({
      success: true,
      message: "Email verified successfully.",
      isEmailVerified: true,
    });
  } catch (error) {
    console.error("Verify Email OTP Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to verify email.",
    });
  }
};

// Resend Email Verification OTP
export const resendVerificationOtp = async (req, res) => {
  try {
    const user = await User.findById(req.user.userId).select(
      "+emailVerificationOtpHash +emailVerificationOtpExpiresAt"
    );

    if (!user || user.isDeleted || user.status !== "active") {
      return res.status(404).json({
        success: false,
        message: "Active user not found.",
      });
    }

    if (user.isEmailVerified) {
      return res.status(400).json({
        success: false,
        message: "Email is already verified.",
      });
    }

    const emailSent = await sendEmailVerificationOtp(user);

    if (!emailSent) {
      return res.status(503).json({
        success: false,
        message: "Verification email could not be sent. Please try again later.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "A new verification OTP has been sent to your email.",
    });
  } catch (error) {
    console.error("Resend Verification OTP Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to resend verification OTP.",
    });
  }
};

// Logout User
export const logoutUser = (req, res) => {
  res.clearCookie(AUTH_COOKIE_NAME, clearAuthCookieOptions());

  return res.status(200).json({
    success: true,
    message: "Logout successful.",
  });
};

// Forgot / Reset Password
//
// Anti-enumeration rules:
//   • every well-formed request gets the same 200 body
//   • only a usable account gets a token and an email
//   • the token is never returned by the API and never logged
const FORGOT_PASSWORD_RESPONSE = {
  success: true,
  message:
    "If an account exists with that email, we have sent password reset instructions.",
};

const INVALID_RESET_TOKEN_MESSAGE =
  "This password reset link is invalid or has expired. Please request a new one.";

// Forgot Password: issue a single-use reset token and email the link
export const forgotPassword = async (req, res) => {
  try {
    const email =
      typeof req.body?.email === "string"
        ? req.body.email.trim().toLowerCase()
        : "";

    // Malformed input is rejected before any lookup, so it cannot be used to
    // probe which addresses exist.
    if (!isValidEmail(email)) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid email address.",
      });
    }

    const user = await User.findOne({ email });

    if (user && !user.isDeleted && user.status === "active") {
      const token = generatePasswordResetToken();

      user.passwordResetTokenHash = hashPasswordResetToken(token);
      user.passwordResetExpiresAt = getPasswordResetExpiry();

      // Only the reset fields change: verification state, role, status and the
      // password itself are untouched until the reset endpoint is used.
      await user.save();

      try {
        await sendPasswordResetEmail(user.email, user.name, token);
      } catch (error) {
        // A delivery failure must not become an account-existence signal, so
        // the response stays identical. The stored token still expires.
        console.error("Password Reset Sending Error:", error.message);
      }
    }

    return res.status(200).json(FORGOT_PASSWORD_RESPONSE);
  } catch (error) {
    console.error("Forgot Password Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to process the request. Please try again later.",
    });
  }
};

// Reset Password: validate a reset token and replace the password
//
export const resetPassword = async (req, res) => {
  try {
    const token =
      typeof req.body?.token === "string" ? req.body.token.trim() : "";
    const { password } = req.body ?? {};

    if (!PASSWORD_RESET_TOKEN_PATTERN.test(token)) {
      return res.status(400).json({
        success: false,
        message: INVALID_RESET_TOKEN_MESSAGE,
      });
    }

    if (typeof password !== "string" || password.length < 8) {
      return res.status(400).json({
        success: false,
        code: "WEAK_PASSWORD",
        message: "Password must be at least 8 characters.",
      });
    }

    // Same bcrypt configuration as registration.
    const passwordHash = await hashPassword(password);
    const tokenHash = hashPasswordResetToken(token);

    // One atomic update does four things: matches the unexpired token, sets the
    // new password, and clears the token pair, all on a single document. Two
    // simultaneous requests with the same token cannot both match, so the token
    // is consumed exactly once. Hashed before the update so a failure here
    // leaves the token unused.
    const user = await User.findOneAndUpdate(
      {
        passwordResetTokenHash: tokenHash,
        passwordResetExpiresAt: { $gt: new Date() },
        isDeleted: { $ne: true },
        status: "active",
      },
      {
        $set: {
          passwordHash,
          passwordResetTokenHash: null,
          passwordResetExpiresAt: null,
        },
      },
      { returnDocument: "after", projection: { _id: 1 } }
    );

    if (!user) {
      return res.status(400).json({
        success: false,
        message: INVALID_RESET_TOKEN_MESSAGE,
      });
    }

    return res.status(200).json({
      success: true,
      message:
        "Your password has been reset. You can now sign in with your new password.",
    });
  } catch (error) {
    console.error("Reset Password Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to reset the password. Please try again later.",
    });
  }
};
