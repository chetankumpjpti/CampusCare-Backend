
import mongoose from "mongoose";
import { verifyToken } from "../modules/auth/jwt.utils.js";
import User from "../modules/users/user.model.js";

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
    }).select("name email role collegeId departmentId status isDeleted");

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "User not found or account inactive.",
      });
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
