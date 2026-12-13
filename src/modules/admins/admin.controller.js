
import mongoose from "mongoose";

import User from "../users/user.model.js";
import College from "../colleges/college.model.js";
import { hashPassword } from "../auth/password.utils.js";
import { logAudit } from "../audit/audit.service.js";
import { notifyPlatformSuperAdminsOfCollegeAdminCreated } from "../notifications/platformNotification.producers.js";

// Create College Admin
export const createAdmin = async (req, res) => {
  try {
    const { name, email, password, collegeId } = req.body;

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
        message: "Name, email, password and college are required.",
      });
    }

    if (!mongoose.isValidObjectId(collegeId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid college ID.",
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 8 characters long.",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    const existingAdmin = await User.findOne({
      email: normalizedEmail,
    });

    if (existingAdmin) {
      return res.status(409).json({
        success: false,
        message: "This email is already registered.",
      });
    }

    const college = await College.findOne({
      _id: collegeId,
      status: "active",
    });

    if (!college) {
      return res.status(404).json({
        success: false,
        message: "Active college not found.",
      });
    }

    const passwordHash = await hashPassword(password);

    const admin = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      passwordHash,
      role: "college_admin",
      collegeId: college._id,
      status: "active",
    });

    logAudit(req, {
      action: "admin.create",
      targetType: "admin",
      targetId: admin._id,
      targetName: admin.name,
      description: `College Admin created for ${college.name}`,
      metadata: { collegeId: college._id },
    });

    // Secondary effect of a successful creation: the producer never throws, so
    // a notification problem cannot fail or roll back the admin account above.
    await notifyPlatformSuperAdminsOfCollegeAdminCreated({ admin, college });

    return res.status(201).json({
      success: true,
      message: "College Admin created successfully.",
      admin: {
        _id: admin._id,
        name: admin.name,
        email: admin.email,
        role: admin.role,
        collegeId: admin.collegeId,
        status: admin.status,
        createdAt: admin.createdAt,
      },
    });
  } catch (error) {
    console.error("Create Admin Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to create College Admin.",
    });
  }
};

// Get All College Admins
export const getAllAdmins = async (req, res) => {
  try {
    const admins = await User.find({
      role: "college_admin",
      isDeleted: false,
    })
      .select("-passwordHash")
      .populate("collegeId", "name code status")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: admins.length,
      admins,
    });
  } catch (error) {
    console.error("Get Admins Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch College Admins.",
    });
  }
};

// Get College Admin By ID
export const getAdminById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid admin ID.",
      });
    }

    const admin = await User.findOne({
      _id: id,
      role: "college_admin",
      isDeleted: false,
    })
      .select("-passwordHash")
      .populate("collegeId", "name code status");

    if (!admin) {
      return res.status(404).json({
        success: false,
        message: "College Admin not found.",
      });
    }

    return res.status(200).json({
      success: true,
      admin,
    });
  } catch (error) {
    console.error("Get Admin Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch College Admin.",
    });
  }
};

// Update College Admin
export const updateAdmin = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, email, collegeId } = req.body;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid admin ID.",
      });
    }

    const admin = await User.findOne({
      _id: id,
      role: "college_admin",
      isDeleted: false,
    });

    if (!admin) {
      return res.status(404).json({
        success: false,
        message: "College Admin not found.",
      });
    }

    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim()) {
        return res.status(400).json({
          success: false,
          message: "Name must be a valid non-empty string.",
        });
      }

      admin.name = name.trim();
    }

    if (email !== undefined) {
      if (typeof email !== "string" || !email.trim()) {
        return res.status(400).json({
          success: false,
          message: "Email must be a valid non-empty string.",
        });
      }

      const normalizedEmail = email.trim().toLowerCase();

      const existingUser = await User.findOne({
        email: normalizedEmail,
        _id: { $ne: id },
      });

      if (existingUser) {
        return res.status(409).json({
          success: false,
          message: "This email is already registered.",
        });
      }

      if (admin.email !== normalizedEmail) {
        admin.email = normalizedEmail;
        admin.isEmailVerified = false;
        admin.emailOtpHash = undefined;
        admin.emailOtpExpiry = undefined;
      }
    }

    if (collegeId !== undefined) {
      if (!mongoose.isValidObjectId(collegeId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid college ID.",
        });
      }

      const college = await College.findOne({
        _id: collegeId,
        status: "active",
      });

      if (!college) {
        return res.status(404).json({
          success: false,
          message: "Active college not found.",
        });
      }

      admin.collegeId = college._id;
    }

    await admin.save();
    await admin.populate("collegeId", "name code status");

    logAudit(req, {
      action: "admin.update",
      targetType: "admin",
      targetId: admin._id,
      targetName: admin.name,
      description: "College Admin details updated",
      metadata: {
        name: name !== undefined,
        email: email !== undefined,
        collegeId: collegeId !== undefined,
      },
    });

    return res.status(200).json({
      success: true,
      message: "College Admin updated successfully.",
      admin: {
        _id: admin._id,
        name: admin.name,
        email: admin.email,
        role: admin.role,
        collegeId: admin.collegeId,
        status: admin.status,
        isEmailVerified: admin.isEmailVerified,
        updatedAt: admin.updatedAt,
      },
    });
  } catch (error) {
    console.error("Update Admin Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update College Admin.",
    });
  }
};

// Update College Admin Status
export const updateAdminStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid admin ID.",
      });
    }

    if (!["active", "inactive", "suspended"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid status value.",
      });
    }

    const admin = await User.findOne({
      _id: id,
      role: "college_admin",
      isDeleted: false,
    });

    if (!admin) {
      return res.status(404).json({
        success: false,
        message: "College Admin not found.",
      });
    }

    admin.status = status;
    await admin.save();

    logAudit(req, {
      action: "admin.status_change",
      targetType: "admin",
      targetId: admin._id,
      targetName: admin.name,
      description: `College Admin status changed to ${status}`,
      metadata: { to: status },
    });

    return res.status(200).json({
      success: true,
      message: "Admin status updated successfully.",
      admin: {
        _id: admin._id,
        name: admin.name,
        email: admin.email,
        role: admin.role,
        collegeId: admin.collegeId,
        status: admin.status,
      },
    });
  } catch (error) {
    console.error("Update Admin Status Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update Admin status.",
    });
  }
};

// Soft Delete College Admin
export const deleteAdmin = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid admin ID.",
      });
    }

    const admin = await User.findOneAndUpdate(
      {
        _id: id,
        role: "college_admin",
        isDeleted: false,
      },
      {
        $set: {
          isDeleted: true,
          status: "inactive",
        },
      },
      {
        new: true,
        runValidators: true,
      }
    ).select("-passwordHash");

    if (!admin) {
      return res.status(404).json({
        success: false,
        message: "College Admin not found.",
      });
    }

    logAudit(req, {
      action: "admin.delete",
      targetType: "admin",
      targetId: admin._id,
      targetName: admin.name,
      description: "College Admin soft deleted",
      metadata: { softDelete: true },
    });

    return res.status(200).json({
      success: true,
      message: "College Admin deleted successfully.",
    });
  } catch (error) {
    console.error("Delete Admin Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to delete College Admin.",
    });
  }
};
