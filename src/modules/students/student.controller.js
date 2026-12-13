
import mongoose from "mongoose";
import User from "../users/user.model.js";
import Department from "../departments/department.model.js";
import { hashPassword } from "../auth/password.utils.js";
import { logAudit } from "../audit/audit.service.js";

import {
  generateEmailOtp,
  hashEmailOtp,
  getOtpExpiry,
} from "../auth/otp.utils.js";

import { sendVerificationEmail } from "../../utils/email.utils.js";

// Send Student Verification OTP
const sendStudentVerificationOtp = async (student) => {
  const otp = generateEmailOtp();

  student.emailVerificationOtpHash = hashEmailOtp(otp);
  student.emailVerificationOtpExpiresAt = getOtpExpiry();

  // Every issued code carries a full attempt budget.
  student.emailVerificationOtpAttempts = 0;

  await student.save();

  try {
    await sendVerificationEmail(student.email, student.name, otp);
    return true;
  } catch (error) {
    console.error("Student Verification Email Error:", error);
    return false;
  }
};

// Get All Students
export const getAllStudents = async (req, res) => {
  try {
    const {
      search = "",
      department = "",
      status = "",
      page = 1,
      limit = 10,
    } = req.query;

    const collegeId = req.tenantId;

    // Validate search
    if (typeof search !== "string" ||
        typeof department !== "string" ||
        typeof status !== "string") {
      return res.status(400).json({
        success: false,
        message: "Invalid search or filter parameters.",
      });
    }

    // Validate pagination
    const parsedPage = Number(page);
    const parsedLimit = Number(limit);

    if (
      !Number.isInteger(parsedPage) ||
      !Number.isInteger(parsedLimit) ||
      parsedPage < 1 ||
      parsedLimit < 1
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid pagination parameters.",
      });
    }

    const currentPage = parsedPage;
    const pageLimit = Math.min(100, parsedLimit);

    // Base tenant filter
    const baseFilter = {
      collegeId,
      role: "student",
      isDeleted: false,
    };

    const filter = { ...baseFilter };

    // Search by name or email
    if (search.trim()) {
      const escapedSearch = search
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

      filter.$or = [
        { name: { $regex: escapedSearch, $options: "i" } },
        { email: { $regex: escapedSearch, $options: "i" } },
      ];
    }

    // Validate department filter
    if (department.trim()) {
      if (!mongoose.Types.ObjectId.isValid(department)) {
        return res.status(400).json({
          success: false,
          message: "Invalid department ID.",
        });
      }

      const departmentExists = await Department.exists({
        _id: department,
        collegeId,
      });

      if (!departmentExists) {
        return res.status(404).json({
          success: false,
          message: "Department not found in your college.",
        });
      }

      filter.departmentId = department;
    }

    // Validate status filter
    if (status.trim()) {
      if (!["active", "inactive", "suspended"].includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid student status filter.",
        });
      }

      filter.status = status;
    }

    // College-wise statistics and filtered count
    const [
      totalStudents,
      totalAllStudents,
      activeStudents,
      inactiveStudents,
      suspendedStudents,
      verifiedStudents,
    ] = await Promise.all([
      User.countDocuments(filter),
      User.countDocuments(baseFilter),
      User.countDocuments({ ...baseFilter, status: "active" }),
      User.countDocuments({ ...baseFilter, status: "inactive" }),
      User.countDocuments({ ...baseFilter, status: "suspended" }),
      User.countDocuments({
        ...baseFilter,
        isEmailVerified: true,
      }),
    ]);

    // Fetch students
    const students = await User.find(filter)
      .select("name email departmentId status isEmailVerified createdAt")
      .populate("departmentId", "name code")
      .sort({ createdAt: -1 })
      .skip((currentPage - 1) * pageLimit)
      .limit(pageLimit)
      .lean();

    return res.status(200).json({
      success: true,
      students,

      stats: {
        totalStudents: totalAllStudents,
        activeStudents,
        inactiveStudents,
        suspendedStudents,
        verifiedStudents,
        unverifiedStudents: totalAllStudents - verifiedStudents,
      },

      pagination: {
        totalStudents,
        totalPages: Math.ceil(totalStudents / pageLimit),
        currentPage,
        limit: pageLimit,
        hasNextPage: currentPage * pageLimit < totalStudents,
        hasPreviousPage: currentPage > 1,
      },
    });
  } catch (error) {
    console.error("Get Students Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch students.",
    });
  }
};

// Get Student Details
export const getStudentById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid student ID.",
      });
    }

    const student = await User.findOne({
      _id: id,
      collegeId: req.tenantId,
      role: "student",
      isDeleted: false,
    })
      .select("name email departmentId status isEmailVerified createdAt")
      .populate("departmentId", "name code");

    if (!student) {
      return res.status(404).json({
        success: false,
        message: "Student not found.",
      });
    }

    return res.status(200).json({
      success: true,
      student,
    });
  } catch (error) {
    console.error("Get Student Details Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch student details.",
    });
  }
};

// Update Student
export const updateStudent = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, email, departmentId, status } = req.body;

    const collegeId = req.tenantId;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid student ID.",
      });
    }

    const student = await User.findOne({
      _id: id,
      collegeId,
      role: "student",
      isDeleted: false,
    });

    if (!student) {
      return res.status(404).json({
        success: false,
        message: "Student not found.",
      });
    }

    let emailChanged = false;

    // Validate name
    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim()) {
        return res.status(400).json({
          success: false,
          message: "Student name is required.",
        });
      }

      student.name = name.trim();
    }

    // Validate email
    if (email !== undefined) {
      if (
        typeof email !== "string" ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
      ) {
        return res.status(400).json({
          success: false,
          message: "Please provide a valid email address.",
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

      if (student.email !== normalizedEmail) {
        student.email = normalizedEmail;
        student.isEmailVerified = false;
        student.emailVerificationOtpHash = null;
        student.emailVerificationOtpExpiresAt = null;
        student.emailVerificationOtpAttempts = 0;

        emailChanged = true;
      }
    }

    // Validate department
    if (departmentId !== undefined) {
      if (departmentId === null || departmentId === "") {
        student.departmentId = null;
      } else {
        if (
          typeof departmentId !== "string" ||
          !mongoose.Types.ObjectId.isValid(departmentId)
        ) {
          return res.status(400).json({
            success: false,
            message: "Invalid department ID.",
          });
        }

        const department = await Department.findOne({
          _id: departmentId,
          collegeId,
          status: "active",
        });

        if (!department) {
          return res.status(404).json({
            success: false,
            message: "Department not found or inactive in your college.",
          });
        }

        student.departmentId = department._id;
      }
    }

    // Validate account status
    if (status !== undefined) {
      const allowedStatuses = ["active", "inactive", "suspended"];

      if (!allowedStatuses.includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid student account status.",
        });
      }

      student.status = status;
    }

    await student.save();

    logAudit(req, {
      action: "student.update",
      targetType: "student",
      targetId: student._id,
      targetName: student.name,
      description: `Student record updated${emailChanged ? " (email changed)" : ""}`,
      metadata: {
        name: name !== undefined,
        email: emailChanged,
        departmentId: departmentId !== undefined,
        status: status !== undefined,
      },
    });

    // Send new OTP if email was changed
    let emailSent = null;

    if (emailChanged) {
      emailSent = await sendStudentVerificationOtp(student);
    }

    const updatedStudent = await User.findOne({
      _id: student._id,
      collegeId,
      role: "student",
      isDeleted: false,
    })
      .select("name email departmentId status isEmailVerified createdAt")
      .populate("departmentId", "name code");

    return res.status(200).json({
      success: true,
      message: emailChanged
        ? emailSent
          ? "Student updated successfully. New verification OTP sent."
          : "Student updated, but verification email could not be sent."
        : "Student updated successfully.",
      emailVerificationEmailSent: emailSent,
      student: updatedStudent,
    });
  } catch (error) {
    console.error("Update Student Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update student.",
    });
  }
};

// Create Student by College Admin
export const createStudent = async (req, res) => {
  try {
    const { name, email, password, departmentId } = req.body;

    const collegeId = req.tenantId;

    if (
      typeof name !== "string" ||
      !name.trim() ||
      typeof email !== "string" ||
      !email.trim() ||
      typeof password !== "string" ||
      !password
    ) {
      return res.status(400).json({
        success: false,
        message: "Name, email and password are required.",
      });
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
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

    let validatedDepartmentId = null;

    if (departmentId) {
      if (
        typeof departmentId !== "string" ||
        !mongoose.Types.ObjectId.isValid(departmentId)
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid department ID.",
        });
      }

      const department = await Department.findOne({
        _id: departmentId,
        collegeId,
        status: "active",
      });

      if (!department) {
        return res.status(400).json({
          success: false,
          message: "Invalid or inactive department.",
        });
      }

      validatedDepartmentId = department._id;
    }

    const passwordHash = await hashPassword(password);

    const student = await User.create({
      name: name.trim(),
      email: normalizedEmail,
      passwordHash,
      role: "student",
      collegeId,
      departmentId: validatedDepartmentId,
    });

    const emailSent = await sendStudentVerificationOtp(student);

    logAudit(req, {
      action: "student.create",
      targetType: "student",
      targetId: student._id,
      targetName: student.name,
      description: "Student account created",
      metadata: {
        departmentId: validatedDepartmentId || null,
      },
    });

    return res.status(201).json({
      success: true,
      message: emailSent
        ? "Student created successfully. Verification OTP sent to student email."
        : "Student created successfully, but verification email could not be sent. Please retry email verification.",
      emailVerificationEmailSent: emailSent,
      student: {
        id: student._id,
        name: student.name,
        email: student.email,
        role: student.role,
        collegeId: student.collegeId,
        departmentId: student.departmentId,
        status: student.status,
        isEmailVerified: student.isEmailVerified,
      },
    });
  } catch (error) {
    console.error("Create Student Error:", error);

    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "Email is already registered.",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to create student.",
    });
  }
};

// Soft Delete Student
export const deleteStudent = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid student ID.",
      });
    }

    const student = await User.findOne({
      _id: id,
      collegeId: req.tenantId,
      role: "student",
      isDeleted: false,
    });

    if (!student) {
      return res.status(404).json({
        success: false,
        message: "Student not found.",
      });
    }

    student.isDeleted = true;
    await student.save();

    logAudit(req, {
      action: "student.delete",
      targetType: "student",
      targetId: student._id,
      targetName: student.name,
      description: "Student soft deleted",
      metadata: { softDelete: true },
    });

    return res.status(200).json({
      success: true,
      message: "Student deleted successfully.",
    });
  } catch (error) {
    console.error("Delete Student Error:", error);

    return res.status(500).json({
      success: false,
      message: "Internal server error.",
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

    const collegeId = req.tenantId;

    const currentPage = Number(page);
    const pageLimit = Number(limit);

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
      collegeId,
      role: "faculty",
      isDeleted: false,
    };

    const filter = { ...baseFilter };

    if (search.trim()) {
      const escapedSearch = search
        .trim()
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

      filter.$or = [
        { name: { $regex: escapedSearch, $options: "i" } },
        { email: { $regex: escapedSearch, $options: "i" } },
      ];
    }

    if (department.trim()) {
      if (!mongoose.Types.ObjectId.isValid(department)) {
        return res.status(400).json({
          success: false,
          message: "Invalid department ID.",
        });
      }

      filter.departmentId = department;
    }

    if (status.trim()) {
      if (!["active", "inactive", "suspended"].includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid faculty status.",
        });
      }

      filter.status = status;
    }

    const [
      totalFaculty,
      activeFaculty,
      inactiveFaculty,
      suspendedFaculty,
      totalFiltered,
    ] = await Promise.all([
      User.countDocuments(baseFilter),
      User.countDocuments({ ...baseFilter, status: "active" }),
      User.countDocuments({ ...baseFilter, status: "inactive" }),
      User.countDocuments({ ...baseFilter, status: "suspended" }),
      User.countDocuments(filter),
    ]);

    const faculty = await User.find(filter)
      .select("name email departmentId status createdAt")
      .populate("departmentId", "name code")
      .sort({ createdAt: -1 })
      .skip((currentPage - 1) * Math.min(pageLimit, 100))
      .limit(Math.min(pageLimit, 100))
      .lean();

    const safeLimit = Math.min(pageLimit, 100);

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
        totalPages: Math.ceil(totalFiltered / safeLimit),
        currentPage,
        limit: safeLimit,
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

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid email address.",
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
        message: "Active department not found in your college.",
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

    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "Email is already registered.",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Unable to create faculty.",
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

    if (name !== undefined) {
      if (typeof name !== "string" || !name.trim()) {
        return res.status(400).json({
          success: false,
          message: "Valid faculty name is required.",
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
          message: "Please provide a valid email address.",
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
      if (
        typeof departmentId !== "string" ||
        !mongoose.Types.ObjectId.isValid(departmentId)
      ) {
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
          message: "Invalid faculty status.",
        });
      }

      faculty.status = status;
    }

    await faculty.save();

    const updatedFaculty = await User.findById(faculty._id)
      .select("name email departmentId status createdAt")
      .populate("departmentId", "name code");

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
