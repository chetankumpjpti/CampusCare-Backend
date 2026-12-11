
import dotenv from "dotenv";
dotenv.config();

import mongoose from "mongoose";
import User from "../modules/users/user.model.js";
import { comparePassword } from "../modules/auth/password.utils.js";

const check = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);

    const user = await User.findOne({
      email: process.env.SUPER_ADMIN_EMAIL.trim().toLowerCase(),
    }).select("+passwordHash");

    if (!user) {
      console.log("Super Admin account not found.");
      return;
    }

    const passwordMatches = await comparePassword(
      process.env.SUPER_ADMIN_PASSWORD,
      user.passwordHash
    );

    console.log({
      accountFound: true,
      role: user.role,
      status: user.status,
      passwordMatches,
    });
  } catch (error) {
    console.error("Verification error:", error.message);
  } finally {
    await mongoose.disconnect();
  }
};

check();
