
import express from "express";

import {
  registerUser,
  loginUser,
  getCurrentUser,
  logoutUser,
  verifyEmailOtp,
  resendVerificationOtp,
  forgotPassword,
  resetPassword,
} from "./auth.controller.js";

import {
  generateCsrfToken,
  doubleCsrfProtection,
} from "../../middlewares/csrf.middleware.js";

import { authenticateUser, authenticateEmailVerification } from "../../middlewares/auth.middleware.js";
import { loginRateLimiter } from "../../middlewares/loginRateLimit.middleware.js";
import {
  registerRateLimiter,
  resendRateLimiter,
  forgotPasswordRateLimiter,
  resetPasswordRateLimiter,
} from "../../middlewares/verificationRateLimit.middleware.js";
import College from "../colleges/college.model.js";
import Department from "../departments/department.model.js";
import mongoose from "mongoose";

const router = express.Router();

// Public Routes
// Rate limited: 3 attempts per email and 5 per IP per 15 minutes
router.post("/register", registerRateLimiter, registerUser);

// Rate limited: 5 failed attempts per IP + email per 15 minutes (configurable)
router.post("/login", loginRateLimiter, loginUser);

// Password reset. Anonymous by design, so these are rate limited but not CSRF
// protected - a visitor with no session cannot obtain a CSRF token, exactly as
// with /register. Email existence is never revealed by the response.
// Rate limited: 3 per email and 5 per IP per 15 minutes.
router.post("/forgot-password", forgotPasswordRateLimiter, forgotPassword);

// Rate limited: 10 attempts per IP per 15 minutes (each attempt costs bcrypt).
router.post("/reset-password", resetPasswordRateLimiter, resetPassword);

// Public - List active colleges for registration dropdown (name and code only)
router.get("/colleges", async (req, res) => {
  try {
    const colleges = await College.find({
      status: "active",
      isDeleted: { $ne: true },
    })
      .select("name code")
      .sort({ name: 1 })
      .lean();

    return res.status(200).json({ success: true, colleges });
  } catch (error) {
    console.error("Public colleges list error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch colleges.",
    });
  }
});

// Public - List active departments for a college (for registration dropdown)
router.get("/colleges/:collegeId/departments", async (req, res) => {
  try {
    const { collegeId } = req.params;

    if (!mongoose.isValidObjectId(collegeId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid college ID.",
      });
    }

    const departments = await Department.find({
      collegeId,
      status: "active",
    })
      .select("name code")
      .sort({ name: 1 })
      .lean();

    return res.status(200).json({ success: true, departments });
  } catch (error) {
    console.error("Public departments list error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch departments.",
    });
  }
});

// Protected Routes
router.get("/me", authenticateUser, getCurrentUser);

// Verify Email OTP
// Uses the pending verification session, so an unverified student can finish
// verification without holding a normal authentication cookie.
router.post(
  "/verify-email",
  authenticateEmailVerification,
  doubleCsrfProtection,
  verifyEmailOtp
);

// Resend Verification OTP
// Rate limited per account (60 s cooldown, 5/hour) and per IP (20/hour).
// The limiters run after CSRF so a torn request cannot burn the cooldown, and
// before the controller so a throttled request never rotates a live code.
router.post(
  "/resend-verification-otp",
  authenticateEmailVerification,
  doubleCsrfProtection,
  resendRateLimiter,
  resendVerificationOtp
);

// Generate CSRF Token
// Also reachable with the pending verification session, otherwise the OTP
// mutations could not be protected. A token alone grants no access.
router.get(
  "/csrf-token",
  authenticateEmailVerification,
  (req, res) => {
    const csrfToken = generateCsrfToken(req, res);

    return res.status(200).json({
      success: true,
      csrfToken,
    });
  }
);

// Protected Logout
router.post(
  "/logout",
  authenticateUser,
  doubleCsrfProtection,
  logoutUser
);

export default router;
