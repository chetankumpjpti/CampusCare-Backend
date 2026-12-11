
import mongoose from "mongoose";
import Department from "./department.model.js";
import User from "../users/user.model.js";
import { hashPassword } from "../auth/password.utils.js";
import { logAudit } from "../audit/audit.service.js";

// Create Department
export const createDepartment = async (req, res) => {
  try {
    const { name, code, description } = req.body;
    const collegeId = req.tenantId;

    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof code !== "string" ||
      !code.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Department name and code are required.",
      });
    }

    if (
      description !== undefined &&
      typeof description !== "string"
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid department description.",
      });
    }

    const normalizedCode = code.trim().toUpperCase();

    const existingDepartment = await Department.findOne({
      collegeId,
      code: normalizedCode,
    });

    if (existingDepartment) {
      return res.status(409).json({
        success: false,
        message: "Department code already exists in this college.",
      });
    }

    const department = await Department.create({
      name: name.trim(),
      code: normalizedCode,
      description: description?.trim() || "",
      collegeId,
    });

    logAudit(req, {
      action: "department.create",
      targetType: "department",
      targetId: department._id,
      targetName: department.name,
      description: `Department created with code ${normalizedCode}`,
      metadata: { code: normalizedCode },
    });

    return res.status(201).json({
      success: true,
      message: "Department created successfully.",
      department,
    });
  } catch (error) {
    console.error("Create department error:", error);

    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "Department code already exists in this college.",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to create department.",
    });
  }
};


// Get All Departments of Logged-in College (College Admin)
export const getAllDepartments = async (req, res) => {
  try {
    const departments = await Department.find({
      collegeId: req.tenantId,
    })
      .select("name code description status hodId")
      .populate("hodId", "name email")
      .sort({ name: 1 })
      .lean();

    return res.status(200).json({
      success: true,
      count: departments.length,
      departments,
    });
  } catch (error) {
    console.error("Get departments error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch departments.",
    });
  }
};


// Update Department
export const updateDepartment = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid department ID.",
      });
    }

    const { name, code, description } = req.body;

    if (
      name === undefined &&
      code === undefined &&
      description === undefined
    ) {
      return res.status(400).json({
        success: false,
        message: "At least one field is required to update.",
      });
    }

    if (
      name !== undefined &&
      (typeof name !== "string" || !name.trim())
    ) {
      return res.status(400).json({
        success: false,
        message: "Department name must be a valid non-empty string.",
      });
    }

    if (
      code !== undefined &&
      (typeof code !== "string" || !code.trim())
    ) {
      return res.status(400).json({
        success: false,
        message: "Department code must be a valid non-empty string.",
      });
    }

    if (
      description !== undefined &&
      typeof description !== "string"
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid department description.",
      });
    }

    const department = await Department.findOne({
      _id: id,
      collegeId: req.tenantId,
    });

    if (!department) {
      return res.status(404).json({
        success: false,
        message: "Department not found.",
      });
    }

    if (name !== undefined) {
      department.name = name.trim();
    }

    if (code !== undefined) {
      const normalizedCode = code.trim().toUpperCase();

      const duplicate = await Department.findOne({
        collegeId: req.tenantId,
        code: normalizedCode,
        _id: { $ne: id },
      });

      if (duplicate) {
        return res.status(409).json({
          success: false,
          message: "Department code already exists in this college.",
        });
      }

      department.code = normalizedCode;
    }

    if (description !== undefined) {
      department.description = description.trim();
    }

    await department.save();

    logAudit(req, {
      action: "department.update",
      targetType: "department",
      targetId: department._id,
      targetName: department.name,
      description: "Department details updated",
      metadata: {
        name: name !== undefined,
        code: code !== undefined,
        description: description !== undefined,
      },
    });

    return res.status(200).json({
      success: true,
      message: "Department updated successfully.",
      department,
    });
  } catch (error) {
    console.error("Update department error:", error);

    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "Department code already exists in this college.",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to update department.",
    });
  }
};

// Update Department Status
export const updateDepartmentStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid department ID.",
      });
    }

    if (!["active", "inactive"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Status must be active or inactive.",
      });
    }

    // Fetch first to capture previous status
    const department = await Department.findOne({
      _id: id,
      collegeId: req.tenantId,
    });

    if (!department) {
      return res.status(404).json({
        success: false,
        message: "Department not found.",
      });
    }

    const previousStatus = department.status;

    const updatedDepartment = await Department.findOneAndUpdate(
      {
        _id: id,
        collegeId: req.tenantId,
      },
      { $set: { status } },
      {
        new: true,
        runValidators: true,
      }
    );

    logAudit(req, {
      action: "department.status_change",
      targetType: "department",
      targetId: updatedDepartment._id,
      targetName: updatedDepartment.name,
      description: `Department status changed from ${previousStatus} to ${status}`,
      metadata: { from: previousStatus, to: status },
    });

    return res.status(200).json({
      success: true,
      message: "Department status updated successfully.",
      department: updatedDepartment,
    });
  } catch (error) {
    console.error("Update department status error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update department status.",
    });
  }
};

// College Admin - Create HOD for Department
export const createDepartmentHOD = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, email, password } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid department ID.",
      });
    }

    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof email !== "string" ||
      !email.trim() ||
      typeof password !== "string" ||
      password.length < 8
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid name, email and password of at least 8 characters are required.",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    const department = await Department.findOne({
      _id: id,
      collegeId: req.tenantId,
      status: "active",
    });

    if (!department) {
      return res.status(404).json({
        success: false,
        message: "Active department not found.",
      });
    }

    if (department.hodId) {
      return res.status(409).json({
        success: false,
        message: "This department already has an assigned HOD.",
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

    const passwordHash = await hashPassword(password);

    const hod = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      passwordHash,
      role: "hod",
      collegeId: req.tenantId,
      departmentId: department._id,
    });

    department.hodId = hod._id;
    await department.save();

    logAudit(req, {
      action: "department.hod_assign",
      targetType: "department",
      targetId: department._id,
      targetName: department.name,
      description: `HOD ${hod.name} assigned to department`,
      metadata: { hodId: hod._id, hodName: hod.name },
    });

    return res.status(201).json({
      success: true,
      message: "HOD created and assigned successfully.",
      hod: {
        id: hod._id,
        name: hod.name,
        email: hod.email,
        role: hod.role,
        collegeId: hod.collegeId,
        departmentId: hod.departmentId,
      },
    });
  } catch (error) {
    console.error("Create department HOD error:", error);

    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "Email is already registered.",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to create HOD.",
    });
  }
};
