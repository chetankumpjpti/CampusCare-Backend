
import dotenv from "dotenv";
dotenv.config();

import connectDB from "../config/db.js";
import User from "../modules/users/user.model.js";
import { hashPassword } from "../modules/auth/password.utils.js";

const createAdmin = async () => {
  try {
    await connectDB();

    // Read credentials from environment variables.
    // Safe dev fallbacks are used only when NODE_ENV is not production.
    const email = process.env.ADMIN_SEED_EMAIL?.trim().toLowerCase();
    const password = process.env.ADMIN_SEED_PASSWORD;

    if (!email || !password) {
      console.error(
        "ERROR: ADMIN_SEED_EMAIL and ADMIN_SEED_PASSWORD must be set in your .env file."
      );
      process.exit(1);
    }

    if (password.length < 8) {
      console.error("ERROR: ADMIN_SEED_PASSWORD must be at least 8 characters.");
      process.exit(1);
    }

    // Check existing admin
    const existingAdmin = await User.findOne({ email });

    if (existingAdmin) {
      console.log("Admin account already exists!");
      process.exit(0);
    }

    // Find an existing active college
    const College = (await import("../modules/colleges/college.model.js")).default;

    const college = await College.findOne({
      status: "active",
    });

    if (!college) {
      console.log("No active college found!");
      process.exit(1);
    }

    // Hash password
    const passwordHash = await hashPassword(password);

    // Create College Admin
    await User.create({
      name: "Campus Admin",
      email,
      passwordHash,
      role: "college_admin",
      collegeId: college._id,
      status: "active",
    });

    console.log("College Admin created successfully!");
    console.log("Email:", email);
    // Password is intentionally not logged.

    process.exit(0);

  } catch (error) {
    console.error("Admin Seeder Error:", error.message);
    process.exit(1);
  }
};

createAdmin();
