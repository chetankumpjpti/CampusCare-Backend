
import dotenv from "dotenv";
dotenv.config();

import mongoose from "mongoose";
import connectDB from "../config/db.js";
import User from "../modules/users/user.model.js";
import { hashPassword } from "../modules/auth/password.utils.js";

const createSuperAdmin = async () => {
  try {
    const { SUPER_ADMIN_NAME, SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD } =
      process.env;

    if (!SUPER_ADMIN_NAME || !SUPER_ADMIN_EMAIL || !SUPER_ADMIN_PASSWORD) {
      throw new Error("Super Admin environment variables are missing.");
    }

    if (SUPER_ADMIN_PASSWORD.length < 12) {
      throw new Error("Super Admin password must be at least 12 characters.");
    }

    await connectDB();

    const email = SUPER_ADMIN_EMAIL.trim().toLowerCase();

    const existingUser = await User.findOne({ email });

    if (existingUser) {
      throw new Error("An account with this email already exists.");
    }

    const passwordHash = await hashPassword(SUPER_ADMIN_PASSWORD);

    const superAdmin = await User.create({
      name: SUPER_ADMIN_NAME.trim(),
      email,
      passwordHash,
      role: "platform_super_admin",
    });

    console.log("Platform Super Admin created successfully.");
    console.log("Email:", superAdmin.email);
    console.log("Role:", superAdmin.role);
  } catch (error) {
    console.error("Super Admin creation failed:", error.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
};

createSuperAdmin();
