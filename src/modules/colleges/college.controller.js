
import mongoose from "mongoose";
import College from "./college.model.js";
import { logAudit } from "../audit/audit.service.js";
import {
  notifyPlatformSuperAdminsOfCollegeCreated,
  notifyPlatformSuperAdminsOfCollegeStatusChanged,
} from "../notifications/platformNotification.producers.js";

// Allowed college statuses
const ALLOWED_STATUSES = ["active", "inactive", "suspended"];

// Handle MongoDB duplicate key errors
const isDuplicateKeyError = (error) => error?.code === 11000;

// Create College
export const createCollege = async (req, res) => {
  try {
    const { name, code, email, phone, address } = req.body;

    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof code !== "string" ||
      !code.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "College name and code are required.",
      });
    }

    const normalizedCode = code.trim().toUpperCase();

    const existingCollege = await College.findOne({
      code: normalizedCode,
    });

    if (existingCollege) {
      return res.status(409).json({
        success: false,
        message: "College code already exists.",
      });
    }

    const optionalFields = { email, phone, address };

    for (const [field, value] of Object.entries(optionalFields)) {
      if (value !== undefined && typeof value !== "string") {
        return res.status(400).json({
          success: false,
          message: `${field} must be a valid string.`,
        });
      }
    }

    const college = await College.create({
      name: name.trim(),
      code: normalizedCode,
      email: email?.trim().toLowerCase() || "",
      phone: phone?.trim() || "",
      address: address?.trim() || "",
    });

    logAudit(req, {
      action: "college.create",
      targetType: "college",
      targetId: college._id,
      targetName: college.name,
      description: `College created with code ${normalizedCode}`,
      metadata: { code: normalizedCode },
    });

    // Secondary effect of a successful creation: the producer never throws, so
    // a notification problem cannot fail or roll back the creation above.
    await notifyPlatformSuperAdminsOfCollegeCreated(college);

    return res.status(201).json({
      success: true,
      message: "College created successfully.",
      college,
    });
  } catch (error) {
    console.error("Create College Error:", error);

    if (isDuplicateKeyError(error)) {
      return res.status(409).json({
        success: false,
        message: "College code already exists.",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to create college.",
    });
  }
};

// Get All Colleges
export const getAllColleges = async (req, res) => {
  try {
    const colleges = await College.find({
      isDeleted: { $ne: true },
    })
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      count: colleges.length,
      colleges,
    });
  } catch (error) {
    console.error("Get Colleges Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch colleges.",
    });
  }
};

// Get College By ID
export const getCollegeById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid college ID.",
      });
    }

    const college = await College.findOne({
      _id: id,
      isDeleted: { $ne: true },
    }).lean();

    if (!college) {
      return res.status(404).json({
        success: false,
        message: "College not found.",
      });
    }

    return res.status(200).json({
      success: true,
      college,
    });
  } catch (error) {
    console.error("Get College Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch college.",
    });
  }
};

// Update College
export const updateCollege = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, code, email, phone, address } = req.body;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid college ID.",
      });
    }

    const updateData = {};

    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim()) {
        return res.status(400).json({
          success: false,
          message: "College name must be a valid non-empty string.",
        });
      }

      updateData.name = name.trim();
    }

    if (code !== undefined) {
      if (typeof code !== "string" || !code.trim()) {
        return res.status(400).json({
          success: false,
          message: "College code must be a valid non-empty string.",
        });
      }

      updateData.code = code.trim().toUpperCase();

      const existingCollege = await College.findOne({
        code: updateData.code,
        _id: { $ne: id },
      });

      if (existingCollege) {
        return res.status(409).json({
          success: false,
          message: "College code already exists.",
        });
      }
    }

    for (const field of ["email", "phone", "address"]) {
      if (req.body[field] !== undefined) {
        if (typeof req.body[field] !== "string") {
          return res.status(400).json({
            success: false,
            message: `${field} must be a valid string.`,
          });
        }

        updateData[field] =
          field === "email"
            ? req.body[field].trim().toLowerCase()
            : req.body[field].trim();
      }
    }

    if (Object.keys(updateData).length === 0) {
      return res.status(400).json({
        success: false,
        message: "No valid update data provided.",
      });
    }

    const college = await College.findOneAndUpdate(
      {
        _id: id,
        isDeleted: { $ne: true },
      },
      {
        $set: updateData,
      },
      {
        new: true,
        runValidators: true,
      }
    );

    if (!college) {
      return res.status(404).json({
        success: false,
        message: "College not found.",
      });
    }

    logAudit(req, {
      action: "college.update",
      targetType: "college",
      targetId: college._id,
      targetName: college.name,
      description: `College details updated (${Object.keys(updateData).join(", ")})`,
      metadata: { changedFields: Object.keys(updateData) },
    });

    return res.status(200).json({
      success: true,
      message: "College updated successfully.",
      college,
    });
  } catch (error) {
    console.error("Update College Error:", error);

    if (isDuplicateKeyError(error)) {
      return res.status(409).json({
        success: false,
        message: "College code already exists.",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to update college.",
    });
  }
};

// Update College Status
export const updateCollegeStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid college ID.",
      });
    }

    if (!ALLOWED_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid college status.",
      });
    }

    // Read-only: the previous status lets the notification describe an actual
    // transition. A missing college is still reported by the update below.
    const currentCollege = await College.findOne({
      _id: id,
      isDeleted: { $ne: true },
    }).select("status");

    const college = await College.findOneAndUpdate(
      {
        _id: id,
        isDeleted: { $ne: true },
      },
      {
        $set: { status },
      },
      {
        new: true,
        runValidators: true,
      }
    );

    if (!college) {
      return res.status(404).json({
        success: false,
        message: "College not found.",
      });
    }

    logAudit(req, {
      action: "college.status_change",
      targetType: "college",
      targetId: college._id,
      targetName: college.name,
      description: `College status changed to ${status}`,
      metadata: { to: status },
    });

    // Secondary effect of a successful status change; only a real transition
    // produces a notification.
    await notifyPlatformSuperAdminsOfCollegeStatusChanged({
      college,
      previousStatus: currentCollege?.status ?? null,
    });

    return res.status(200).json({
      success: true,
      message: "College status updated successfully.",
      college,
    });
  } catch (error) {
    console.error("Update College Status Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update college status.",
    });
  }
};

// Soft Delete College
export const deleteCollege = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid college ID.",
      });
    }

    const college = await College.findOneAndUpdate(
      {
        _id: id,
        isDeleted: { $ne: true },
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
    );

    if (!college) {
      return res.status(404).json({
        success: false,
        message: "College not found.",
      });
    }

    logAudit(req, {
      action: "college.delete",
      targetType: "college",
      targetId: college._id,
      targetName: college.name,
      description: "College soft deleted",
      metadata: { softDelete: true },
    });

    return res.status(200).json({
      success: true,
      message: "College deleted successfully.",
    });
  } catch (error) {
    console.error("Delete College Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to delete college.",
    });
  }
};
