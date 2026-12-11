
import mongoose from "mongoose";
import User from "./user.model.js";
import Department from "../departments/department.model.js";
import { hashPassword } from "../auth/password.utils.js";
import { logAudit } from "../audit/audit.service.js";

// HOD - Create Faculty in Own Department
export const createDepartmentFaculty = async (req, res) => {
  try {
    const { name, email, password } = req.body;

    if (!name?.trim() || !email?.trim() || !password) {
      return res.status(400).json({
        success: false,
        message: "Name, email and password are required.",
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 8 characters.",
      });
    }

    // Find HOD's own active department
    const department = await Department.findOne({
      collegeId: req.tenantId,
      hodId: req.user.userId,
      status: "active",
    }).select("_id name code");

    if (!department) {
      return res.status(403).json({
        success: false,
        message: "No active department is assigned to this HOD.",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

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

    const faculty = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      passwordHash,
      role: "faculty",
      collegeId: req.tenantId,
      departmentId: department._id,
      status: "active",
    });

    logAudit(req, {
      action: "faculty.create",
      targetType: "faculty",
      targetId: faculty._id,
      targetName: faculty.name,
      description: `Department faculty created in ${department.name}`,
      metadata: { departmentId: department._id, createdByRole: "hod" },
    });

    return res.status(201).json({
      success: true,
      message: "Faculty created successfully.",
      faculty: {
        id: faculty._id,
        name: faculty.name,
        email: faculty.email,
        role: faculty.role,
        departmentId: faculty.departmentId,
        status: faculty.status,
      },
    });
  } catch (error) {
    console.error("Create department faculty error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to create faculty.",
    });
  }
};


// College Admin - Get All Faculty
export const getAllFaculty = async (req, res) => {
  try {
    const {
      search = "",
      department = "",
      status = "",
      page = 1,
      limit = 10,
    } = req.query;

    const currentPage = Number(page);
    const pageLimit = Math.min(Number(limit), 100);

    if (
      !Number.isInteger(currentPage) ||
      !Number.isInteger(pageLimit) ||
      currentPage < 1 ||
      pageLimit < 1
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid pagination parameters.",
      });
    }

    const baseFilter = {
      collegeId: req.tenantId,
      role: "faculty",
      isDeleted: false,
    };

    const filter = { ...baseFilter };

    if (search.trim()) {
      filter.$or = [
        { name: { $regex: search.trim(), $options: "i" } },
        { email: { $regex: search.trim(), $options: "i" } },
      ];
    }

    if (department) {
      if (!mongoose.Types.ObjectId.isValid(department)) {
        return res.status(400).json({
          success: false,
          message: "Invalid department ID.",
        });
      }
      filter.departmentId = department;
    }

    if (status) {
      if (!["active", "inactive", "suspended"].includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid status.",
        });
      }
      filter.status = status;
    }

    const [
      faculty,
      totalFaculty,
      activeFaculty,
      inactiveFaculty,
      suspendedFaculty,
      totalFiltered,
    ] = await Promise.all([
      User.find(filter)
        .select("name email departmentId status createdAt")
        .populate("departmentId", "name code")
        .sort({ createdAt: -1 })
        .skip((currentPage - 1) * pageLimit)
        .limit(pageLimit)
        .lean(),
      User.countDocuments(baseFilter),
      User.countDocuments({ ...baseFilter, status: "active" }),
      User.countDocuments({ ...baseFilter, status: "inactive" }),
      User.countDocuments({ ...baseFilter, status: "suspended" }),
      User.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      faculty,
      stats: {
        totalFaculty,
        activeFaculty,
        inactiveFaculty,
        suspendedFaculty,
      },
      pagination: {
        totalFaculty: totalFiltered,
        totalPages: Math.ceil(totalFiltered / pageLimit),
        currentPage,
        limit: pageLimit,
      },
    });
  } catch (error) {
    console.error("Get Faculty Error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to fetch faculty.",
    });
  }
};

// College Admin - Create Faculty
export const createFaculty = async (req, res) => {
  try {
    const { name, email, password, departmentId } = req.body;

    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof email !== "string" ||
      !email.trim() ||
      typeof password !== "string" ||
      password.length < 8 ||
      typeof departmentId !== "string" ||
      !mongoose.Types.ObjectId.isValid(departmentId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Valid name, email, password and department are required.",
      });
    }

    const normalizedEmail = email.trim().toLowerCase();

    const department = await Department.findOne({
      _id: departmentId,
      collegeId: req.tenantId,
      status: "active",
    });

    if (!department) {
      return res.status(404).json({
        success: false,
        message: "Active department not found.",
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

    const faculty = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      passwordHash,
      role: "faculty",
      collegeId: req.tenantId,
      departmentId: department._id,
      status: "active",
    });

    logAudit(req, {
      action: "faculty.create",
      targetType: "faculty",
      targetId: faculty._id,
      targetName: faculty.name,
      description: `Faculty created in department ${department.name}`,
      metadata: { departmentId: department._id },
    });

    return res.status(201).json({
      success: true,
      message: "Faculty created successfully.",
      faculty: {
        id: faculty._id,
        name: faculty.name,
        email: faculty.email,
        role: faculty.role,
        departmentId: faculty.departmentId,
        status: faculty.status,
      },
    });
  } catch (error) {
    console.error("Create Faculty Error:", error);

    return res.status(error.code === 11000 ? 409 : 500).json({
      success: false,
      message:
        error.code === 11000
          ? "Email is already registered."
          : "Unable to create faculty.",
    });
  }
};

// College Admin - Update Faculty
export const updateFaculty = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, email, departmentId, status } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid faculty ID.",
      });
    }

    const faculty = await User.findOne({
      _id: id,
      collegeId: req.tenantId,
      role: "faculty",
      isDeleted: false,
    });

    if (!faculty) {
      return res.status(404).json({
        success: false,
        message: "Faculty not found.",
      });
    }

    // Snapshot for audit metadata
    const previousFaculty = {
      name: faculty.name,
      email: faculty.email,
      departmentId: faculty.departmentId
        ? faculty.departmentId.toString()
        : null,
    };

    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim()) {
        return res.status(400).json({
          success: false,
          message: "Valid name is required.",
        });
      }
      faculty.name = name.trim();
    }

    if (email !== undefined) {
      if (
        typeof email !== "string" ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
      ) {
        return res.status(400).json({
          success: false,
          message: "Valid email is required.",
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
          message: "Email is already registered.",
        });
      }

      faculty.email = normalizedEmail;
    }

    if (departmentId !== undefined) {
      if (!mongoose.Types.ObjectId.isValid(departmentId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid department ID.",
        });
      }

      const department = await Department.findOne({
        _id: departmentId,
        collegeId: req.tenantId,
        status: "active",
      });

      if (!department) {
        return res.status(404).json({
          success: false,
          message: "Active department not found.",
        });
      }

      faculty.departmentId = department._id;
    }

    if (status !== undefined) {
      if (!["active", "inactive", "suspended"].includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid status.",
        });
      }
      faculty.status = status;
    }

    await faculty.save();

    const updatedFaculty = await User.findById(faculty._id)
      .select("name email departmentId status createdAt")
      .populate("departmentId", "name code");

    const changedFields = Object.entries({
      name: previousFaculty.name !== faculty.name,
      email: previousFaculty.email !== faculty.email,
      departmentId:
        previousFaculty.departmentId !==
        (faculty.departmentId ? faculty.departmentId.toString() : null),
    })
      .filter(([, changed]) => changed)
      .map(([field]) => field);

    logAudit(req, {
      action: "faculty.update",
      targetType: "faculty",
      targetId: faculty._id,
      targetName: faculty.name,
      description: `Faculty details updated (${changedFields.join(", ") || "no changes"})`,
      metadata: { changedFields },
    });

    return res.status(200).json({
      success: true,
      message: "Faculty updated successfully.",
      faculty: updatedFaculty,
    });
  } catch (error) {
    console.error("Update Faculty Error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to update faculty.",
    });
  }
};

// College Admin - Update Faculty Status
export const updateFacultyStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid faculty ID.",
      });
    }

    if (!["active", "inactive", "suspended"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid faculty status.",
      });
    }

    const faculty = await User.findOneAndUpdate(
      {
        _id: id,
        collegeId: req.tenantId,
        role: "faculty",
        isDeleted: false,
      },
      { $set: { status } },
      { new: true, runValidators: true }
    )
      .select("name email departmentId status")
      .populate("departmentId", "name code");

    if (!faculty) {
      return res.status(404).json({
        success: false,
        message: "Faculty not found.",
      });
    }

    logAudit(req, {
      action: "faculty.status_change",
      targetType: "faculty",
      targetId: faculty._id,
      targetName: faculty.name,
      description: `Faculty status changed to ${status}`,
      metadata: { to: status },
    });

    return res.status(200).json({
      success: true,
      message: "Faculty status updated successfully.",
      faculty,
    });
  } catch (error) {
    console.error("Update Faculty Status Error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to update faculty status.",
    });
  }
};
