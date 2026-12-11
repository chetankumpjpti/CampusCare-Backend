
import dotenv from "dotenv";
dotenv.config();

import mongoose from "mongoose";
import User from "../modules/users/user.model.js";
import { hashPassword } from "../modules/auth/password.utils.js";

const resetPassword = async () => {
  try {
    if (!process.env.SUPER_ADMIN_EMAIL || !process.env.SUPER_ADMIN_PASSWORD) {
      throw new Error("Super Admin environment variables are missing.");
    }

    if (process.env.SUPER_ADMIN_PASSWORD.length < 12) {
      throw new Error("Password must be at least 12 characters.");
    }

    await mongoose.connect(process.env.MONGO_URI);

    const email = process.env.SUPER_ADMIN_EMAIL.trim().toLowerCase();

    const user = await User.findOne({
      email,
      role: "platform_super_admin",
    });

    if (!user) {
      throw new Error("Platform Super Admin account not found.");
    }

    user.passwordHash = await hashPassword(
      process.env.SUPER_ADMIN_PASSWORD
    );

    await user.save();

    console.log("Super Admin password reset successfully.");
  } catch (error) {
    console.error("Password reset failed:", error.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
};

resetPassword();
