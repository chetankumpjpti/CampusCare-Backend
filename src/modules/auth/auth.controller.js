
import mongoose from "mongoose";

import User from "../users/user.model.js";
import College from "../colleges/college.model.js";
import Department from "../departments/department.model.js";

import {
  comparePassword,
  hashPassword,
} from "./password.utils.js";

import { generateToken } from "./jwt.utils.js";

import {
  generateEmailOtp,
  hashEmailOtp,
  getOtpExpiry,
} from "./otp.utils.js";

import { sendVerificationEmail } from "../../utils/email.utils.js";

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

    const token = generateToken(user);

    res.cookie("token", token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 24 * 60 * 60 * 1000,
    });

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
      "+emailVerificationOtpHash +emailVerificationOtpExpiresAt"
    );

    if (!user || user.isDeleted || user.status !== "active") {
      return res.status(404).json({
        success: false,
        message: "Active user not found.",
      });
    }

    if (user.isEmailVerified) {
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
        message: "No active verification OTP found.",
      });
    }

    if (user.emailVerificationOtpExpiresAt < new Date()) {
      return res.status(400).json({
        success: false,
        message: "OTP has expired. Please request a new OTP.",
      });
    }

    if (hashEmailOtp(String(otp)) !== user.emailVerificationOtpHash) {
      return res.status(400).json({
        success: false,
        message: "Incorrect OTP.",
      });
    }

    user.isEmailVerified = true;
    user.emailVerificationOtpHash = null;
    user.emailVerificationOtpExpiresAt = null;

    await user.save();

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
  res.clearCookie("token", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  });

  return res.status(200).json({
    success: true,
    message: "Logout successful.",
  });
};
