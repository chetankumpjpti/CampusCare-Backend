
import express from "express";

import {
  registerUser,
  loginUser,
  getCurrentUser,
  logoutUser,
  verifyEmailOtp,
  resendVerificationOtp,
} from "./auth.controller.js";

import {
  generateCsrfToken,
  doubleCsrfProtection,
} from "../../middlewares/csrf.middleware.js";

import { authenticateUser } from "../../middlewares/auth.middleware.js";
import College from "../colleges/college.model.js";
import Department from "../departments/department.model.js";
import mongoose from "mongoose";

const router = express.Router();

// Public Routes
router.post("/register", registerUser);
router.post("/login", loginUser);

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
router.post(
  "/verify-email",
  authenticateUser,
  doubleCsrfProtection,
  verifyEmailOtp
);

// Resend Verification OTP
router.post(
  "/resend-verification-otp",
  authenticateUser,
  doubleCsrfProtection,
  resendVerificationOtp
);

// Generate CSRF Token
router.get(
  "/csrf-token",
  authenticateUser,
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
