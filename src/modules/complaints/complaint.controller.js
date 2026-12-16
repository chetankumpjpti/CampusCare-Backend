
import Complaint from "./complaint.model.js";
import ComplaintIdempotency from "./complaintIdempotency.model.js";
import { buildTenantFilter } from "../../utils/tenant.utils.js";
import { logAudit } from "../audit/audit.service.js";
import { sendComplaintAcknowledgementEmail } from "../../utils/email.utils.js";
import {
  notifyOfComplaintSubmitted,
  notifyOfComplaintAssigned,
  notifyOfComplaintStatusChanged,
} from "../notifications/complaintNotification.producers.js";
import mongoose from "mongoose";
import User from "../users/user.model.js";
import Department from "../departments/department.model.js";

// Create Complaint
export const createComplaint = async (req, res) => {
  try {
    const { title, description, category } = req.body;

    if (!title || !description || !category) {
      return res.status(400).json({
        success: false,
        message: "Title, description and category are required",
      });
    }

    // --- Idempotency check -------------------------------------------
    // The client may send `x-idempotency-key` (a UUID it generated once
    // per form render.  On a retry with the same key we look up the record
    // in the ComplaintIdempotency collection and return the original
    // complaint without creating a duplicate.  Requests that omit the
    // header are processed normally.
    //
    // Using ?? so that an empty-string header value stays a string and is
    // caught by validation, rather than being coerced to null by ||.
    const rawKey = req.headers["x-idempotency-key"] ?? null;
    const IDEMPOTENCY_KEY_MAX_LENGTH = 128;

    // rawKey is null when the header is absent, a string (possibly empty)
    // when it is present.
    if (rawKey !== null) {
      if (
        typeof rawKey !== "string" ||
        rawKey.trim().length === 0 ||
        rawKey.length > IDEMPOTENCY_KEY_MAX_LENGTH
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid idempotency key.",
        });
      }

      const trimmedKey = rawKey.trim();

      // Look up an existing idempotency record for this student + key.
      const idemRecord = await ComplaintIdempotency.findOne({
        studentId: req.user.userId,
        idempotencyKey: trimmedKey,
      });

      if (idemRecord) {
        const existing = await Complaint.findById(idemRecord.complaintId);
        if (existing) {
          // 200 (not 201) signals "already created — returning the original".
          // The client treats any 2xx as success.
          return res.status(200).json({
            success: true,
            message: "Complaint already submitted (idempotent response).",
            complaint: existing,
          });
        }
        // The idempotency record exists but the complaint was deleted.
        // Fall through and create a new one (the old key is now stale).
      }
    }
    // -----------------------------------------------------------------

    const complaint = await Complaint.create({
      title,
      description,
      category,
      studentId: req.user.userId,
      collegeId: req.tenantId,
      departmentId: req.user.departmentId || null,
    });

    // Record the idempotency key now that the complaint has been created.
    // A race condition where two concurrent requests with the same key both
    // pass the lookup above is handled by the unique index on
    // ComplaintIdempotency: the second insert will throw E11000, but the
    // first complaint is already saved and will be returned on the next retry.
    if (rawKey !== null) {
      await ComplaintIdempotency.create({
        studentId: req.user.userId,
        idempotencyKey: rawKey.trim(),
        complaintId: complaint._id,
      }).catch((err) => {
        // Duplicate key on a concurrent retry is harmless here — the
        // complaint was already created above.  Any other error is logged
        // but must not roll back the successful complaint creation.
        if (err?.code !== 11000) {
          console.error(
            "ComplaintIdempotency record creation failed (non-fatal):",
            err.message
          );
        }
      });
    }

    logAudit(req, {
      action: "complaint.create",
      targetType: "complaint",
      targetId: complaint._id,
      targetName: complaint.title,
      description: "New complaint submitted",
      metadata: { category: complaint.category },
    });

    // Fire-and-forget: dispatch the acknowledgement email after the complaint
    // is already saved and the response is about to be sent.  An SMTP failure
    // must never block the student's request or return a non-201 status.
    // The helper's own catch block logs the error; this .catch() is a
    // belt-and-suspenders guard for any unexpected rejection that escapes it.
    sendComplaintAcknowledgementEmail(
      req.user.email,
      req.user.name,
      complaint
    ).catch((err) => {
      console.error("Complaint Acknowledgement Email Error (unhandled):", err.message);
    });

    // Secondary effect of an already successful submission. The producer
    // catches its own errors, so this can never fail the request.
    await notifyOfComplaintSubmitted(complaint);

    return res.status(201).json({
      success: true,
      message: "Complaint submitted successfully",
      complaint,
    });

  } catch (error) {
    console.error("Create Complaint Error:", error.message);

    if (error.name === "ValidationError") {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};

// Get My Complaints
export const getMyComplaints = async (req, res) => {
  try {
    const complaints = await Complaint.find(
      buildTenantFilter(req, {
        studentId: req.user.userId,
      })
    ).sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: complaints.length,
      complaints,
    });

  } catch (error) {
    console.error("Get My Complaints Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};


// Get Complaint Details
export const getComplaintById = async (req, res) => {
  try {
    const { id } = req.params;

    // Validate Complaint ID
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid complaint ID",
      });
    }

    // Find complaint with tenant and student security
    const complaint = await Complaint.findOne(
      buildTenantFilter(req, {
        _id: id,
        studentId: req.user.userId,
      })
    ).populate("assignedTo", "name");

    if (!complaint) {
      return res.status(404).json({
        success: false,
        message: "Complaint not found",
      });
    }

    return res.status(200).json({
      success: true,
      complaint,
    });

  } catch (error) {
    console.error("Get Complaint Details Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};



 
// Admin - Get All Complaints with Filters and Pagination
export const getAllComplaints = async (req, res) => {
  try {
    const { status, priority, category } = req.query;

    // Pagination values
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 10;

    // Validate Pagination
    if (
      !Number.isInteger(page) ||
      !Number.isInteger(limit) ||
      page < 1 ||
      limit < 1 ||
      limit > 100
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid page or limit value",
      });
    }

    // Allowed Filters
    const allowedStatuses = [
      "pending",
      "in_progress",
      "resolved",
      "rejected",
    ];

    const allowedPriorities = [
      "low",
      "medium",
      "high",
      "urgent",
    ];

    const allowedCategories = [
      "classroom",
      "hostel",
      "library",
      "washroom",
      "electricity",
      "water",
      "other",
    ];

    // Validate Filters
    if (status && !allowedStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid complaint status",
      });
    }

    if (priority && !allowedPriorities.includes(priority)) {
      return res.status(400).json({
        success: false,
        message: "Invalid complaint priority",
      });
    }

    if (category && !allowedCategories.includes(category)) {
      return res.status(400).json({
        success: false,
        message: "Invalid complaint category",
      });
    }

    // Build Filters
    const filters = {};

    if (status) filters.status = status;
    if (priority) filters.priority = priority;
    if (category) filters.category = category;

    const tenantFilter = buildTenantFilter(req, filters);

    // Pagination Calculation
    const skip = (page - 1) * limit;

    // Fetch Complaints and Total Count
    const [complaints, totalComplaints] = await Promise.all([
      Complaint.find(tenantFilter)
        .populate("studentId", "name email")
        .populate("assignedTo", "name")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),

      Complaint.countDocuments(tenantFilter),
    ]);

    const totalPages = Math.ceil(totalComplaints / limit);

    return res.status(200).json({
      success: true,
      pagination: {
        totalComplaints,
        totalPages,
        currentPage: page,
        limit,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
      count: complaints.length,
      complaints,
    });

  } catch (error) {
    console.error("Get All Complaints Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};




// College Admin / HOD - Update Complaint Status
export const updateComplaintStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    // Validate Complaint ID
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid complaint ID",
      });
    }

    // Validate Status
    const allowedStatuses = [
      "pending",
      "in_progress",
      "resolved",
      "rejected",
    ];

    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Invalid complaint status",
      });
    }

    // Capture previous status and the owning department, then update only
    // within the caller's college.
    const existingComplaint = await Complaint.findOne(
      buildTenantFilter(req, { _id: id })
    ).select("status departmentId");

    if (!existingComplaint) {
      return res.status(404).json({
        success: false,
        message: "Complaint not found",
      });
    }

    const updateFilter = buildTenantFilter(req, { _id: id });

    // An HOD may move only complaints of the department they head. The
    // department must live in the same college, and the id is added to the
    // update filter so the write itself stays inside that department.
    if (req.user.role === "hod") {
      const hodDepartment = await Department.findOne({
        _id: existingComplaint.departmentId,
        collegeId: req.tenantId,
        hodId: req.user.userId,
        status: "active",
      }).select("_id");

      if (!hodDepartment) {
        return res.status(403).json({
          success: false,
          message: "You can update complaints only from your department.",
        });
      }

      updateFilter.departmentId = hodDepartment._id;
    }

    const previousStatus = existingComplaint.status;

    const complaint = await Complaint.findOneAndUpdate(
      updateFilter,
      { status },
      { returnDocument: "after", runValidators: true }
    );

    logAudit(req, {
      action: "complaint.status_change",
      targetType: "complaint",
      targetId: complaint._id,
      targetName: complaint.title,
      description: `Complaint status changed from ${previousStatus} to ${status}`,
      metadata: { from: previousStatus, to: status },
    });

    // Only a real transition reaches the student; the producer also skips
    // unchanged statuses and de-duplicates the same transition.
    await notifyOfComplaintStatusChanged({ complaint, previousStatus });

    return res.status(200).json({
      success: true,
      message: "Complaint status updated successfully",
      complaint,
    });

  } catch (error) {
    console.error("Update Complaint Status Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};



 // Admin - Update Complaint Priority
export const updateComplaintPriority = async (req, res) => {
  try {
    const { id } = req.params;
    const { priority } = req.body;

    // Validate Complaint ID
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid complaint ID",
      });
    }

    // Validate Priority
    const allowedPriorities = [
      "low",
      "medium",
      "high",
      "urgent",
    ];

    if (!allowedPriorities.includes(priority)) {
      return res.status(400).json({
        success: false,
        message: "Invalid complaint priority",
      });
    }

    // Capture previous priority, then update only within Admin's college
    const existingComplaint = await Complaint.findOne(
      buildTenantFilter(req, { _id: id })
    ).select("priority title");

    if (!existingComplaint) {
      return res.status(404).json({
        success: false,
        message: "Complaint not found",
      });
    }

    const previousPriority = existingComplaint.priority;

    const complaint = await Complaint.findOneAndUpdate(
      buildTenantFilter(req, { _id: id }),
      { priority },
      { returnDocument: "after", runValidators: true }
    );

    logAudit(req, {
      action: "complaint.priority_change",
      targetType: "complaint",
      targetId: complaint._id,
      targetName: complaint.title,
      description: `Complaint priority changed from ${previousPriority} to ${priority}`,
      metadata: { from: previousPriority, to: priority },
    });

    return res.status(200).json({
      success: true,
      message: "Complaint priority updated successfully",
      complaint,
    });

  } catch (error) {
    console.error("Update Complaint Priority Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};


// Admin - Get Complaint Details
export const getAdminComplaintById = async (req, res) => {
  try {
    const { id } = req.params;

    // Validate Complaint ID
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid complaint ID",
      });
    }

    // Find complaint within Admin's college
    const complaint = await Complaint.findOne(
      buildTenantFilter(req, { _id: id })
    )
      .populate("studentId", "name email")
      .populate("departmentId", "name");

    if (!complaint) {
      return res.status(404).json({
        success: false,
        message: "Complaint not found",
      });
    }

    return res.status(200).json({
      success: true,
      complaint,
    });

  } catch (error) {
    console.error("Admin Complaint Details Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};


// Admin - Get Complaint Statistics
export const getComplaintStats = async (req, res) => {
  try {
    const tenantFilter = buildTenantFilter(req);

    const [
      totalComplaints,
      pending,
      inProgress,
      resolved,
      rejected,
      urgent,
    ] = await Promise.all([
      Complaint.countDocuments(tenantFilter),

      Complaint.countDocuments({
        ...tenantFilter,
        status: "pending",
      }),

      Complaint.countDocuments({
        ...tenantFilter,
        status: "in_progress",
      }),

      Complaint.countDocuments({
        ...tenantFilter,
        status: "resolved",
      }),

      Complaint.countDocuments({
        ...tenantFilter,
        status: "rejected",
      }),

      Complaint.countDocuments({
        ...tenantFilter,
        priority: "urgent",
      }),
    ]);

    return res.status(200).json({
      success: true,
      stats: {
        totalComplaints,
        pending,
        inProgress,
        resolved,
        rejected,
        urgent,
      },
    });

  } catch (error) {
    console.error("Complaint Stats Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};


// Assign Complaint to Faculty (College Admin / HOD)
export const assignComplaint = async (req, res) => {
  try {
    const { id } = req.params;
    const { facultyId } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid complaint ID.",
      });
    }

    if (!mongoose.Types.ObjectId.isValid(facultyId)) {
      return res.status(400).json({
        success: false,
        message: "Valid faculty ID is required.",
      });
    }

    const complaint = await Complaint.findOne({
      _id: id,
      collegeId: req.tenantId,
    });

    if (!complaint) {
      return res.status(404).json({
        success: false,
        message: "Complaint not found.",
      });
    }

    const faculty = await User.findOne({
      _id: facultyId,
      collegeId: req.tenantId,
      role: "faculty",
      status: "active",
      isDeleted: { $ne: true },
    }).select("_id name departmentId");

    if (!faculty || !faculty.departmentId) {
      return res.status(400).json({
        success: false,
        message: "Active faculty with a department is required.",
      });
    }

    const department = await Department.findOne({
      _id: faculty.departmentId,
      collegeId: req.tenantId,
      status: "active",
    });

    if (!department) {
      return res.status(400).json({
        success: false,
        message: "Faculty department is not active or valid.",
      });
    }

    // HOD can assign complaints only within their own department.
    if (req.user.role === "hod") {
      const hodDepartment = await Department.findOne({
        _id: complaint.departmentId,
        collegeId: req.tenantId,
        hodId: req.user.userId,
        status: "active",
      });

      if (!hodDepartment) {
        return res.status(403).json({
          success: false,
          message: "You can assign complaints only from your department.",
        });
      }
    }

    // Faculty and complaint must belong to the same department — but only
    // when a HOD is assigning.  A college_admin may assign any active
    // same-college faculty to any complaint in their college; the admin
    // has visibility across all departments and the faculty's department is
    // updated to match the assignment (line below: complaint.departmentId =
    // faculty.departmentId), so the complaint ends up correctly scoped.
    //
    // For HODs the check is implicit: the HOD guard above already ensures the
    // complaint belongs to the HOD's own department, and the faculty selected
    // from the UI comes from the same department, so the mismatch cannot occur
    // in normal usage. The explicit check below is left for HOD as a safety
    // net but skipped for college_admin to allow cross-department assignment.
    if (
      req.user.role === "hod" &&
      complaint.departmentId &&
      complaint.departmentId.toString() !== faculty.departmentId.toString()
    ) {
      return res.status(400).json({
        success: false,
        message: "Faculty must belong to the complaint department.",
      });
    }

    // Capture previous assignment for audit metadata
    const previousAssignedTo = complaint.assignedTo;

    complaint.departmentId = faculty.departmentId;
    complaint.assignedTo = faculty._id;
    complaint.assignedBy = req.user.userId;
    complaint.assignedAt = new Date();

    await complaint.save();

    logAudit(req, {
      action: "complaint.assign",
      targetType: "complaint",
      targetId: complaint._id,
      targetName: complaint.title,
      description: `Complaint assigned to faculty ${faculty.name}`,
      metadata: {
        facultyId: faculty._id,
        facultyName: faculty.name,
        previousAssigneeId: previousAssignedTo || null,
      },
    });

    // Notify the faculty who actually received the complaint; a repeated
    // assignment to the same faculty produces nothing.
    await notifyOfComplaintAssigned({
      complaint,
      assignedToId: faculty._id,
      previousAssignedToId: previousAssignedTo,
    });

    return res.status(200).json({
      success: true,
      message: "Complaint assigned to faculty successfully.",
      complaint,
    });
  } catch (error) {
    console.error("Assign complaint error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to assign complaint.",
    });
  }
};


// Faculty - Get Assigned Complaints
export const getFacultyAssignedComplaints = async (req, res) => {
  try {
    const complaints = await Complaint.find({
      collegeId: req.tenantId,
      assignedTo: req.user.userId,
    })
      .populate("studentId", "name email")
      .populate("departmentId", "name code")
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      count: complaints.length,
      complaints,
    });
  } catch (error) {
    console.error("Get faculty complaints error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch assigned complaints.",
    });
  }
};



 // Faculty - Update Status and Resolution Remarks
export const updateFacultyComplaintStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, resolutionRemarks } = req.body;

    // Validate Complaint ID
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid complaint ID.",
      });
    }

    // Validate Status
    if (!["in_progress", "resolved"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Faculty can set status to in_progress or resolved.",
      });
    }

    // Resolution remarks required when resolving
    if (status === "resolved") {
      if (
        typeof resolutionRemarks !== "string" ||
        !resolutionRemarks.trim()
      ) {
        return res.status(400).json({
          success: false,
          message: "Resolution remarks are required to resolve a complaint.",
        });
      }

      if (resolutionRemarks.trim().length > 1000) {
        return res.status(400).json({
          success: false,
          message: "Resolution remarks cannot exceed 1000 characters.",
        });
      }
    }

    // Find only Faculty's own assigned complaint
    const complaint = await Complaint.findOne({
      _id: id,
      collegeId: req.tenantId,
      assignedTo: req.user.userId,
    });

    if (!complaint) {
      return res.status(404).json({
        success: false,
        message: "Assigned complaint not found.",
      });
    }

    if (complaint.status === "rejected") {
      return res.status(400).json({
        success: false,
        message: "Rejected complaints cannot be updated.",
      });
    }

    if (complaint.status === "resolved") {
      return res.status(400).json({
        success: false,
        message: "Resolved complaints cannot be updated again.",
      });
    }

    // Capture previous status for audit metadata
    const previousStatus = complaint.status;

    // Update status and remarks
    complaint.status = status;

    if (status === "resolved") {
      complaint.resolutionRemarks = resolutionRemarks.trim();
    }

    await complaint.save();

    logAudit(req, {
      action: "complaint.faculty_status_change",
      targetType: "complaint",
      targetId: complaint._id,
      targetName: complaint.title,
      description: `Assigned complaint status changed from ${previousStatus} to ${status}`,
      metadata: { from: previousStatus, to: status },
    });

    await notifyOfComplaintStatusChanged({ complaint, previousStatus });

    return res.status(200).json({
      success: true,
      message:
        status === "resolved"
          ? "Complaint resolved successfully with remarks."
          : "Complaint status updated successfully.",
      complaint,
    });
  } catch (error) {
    console.error("Faculty complaint status error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to update complaint status.",
    });
  }
};



 
// HOD - Get Complaints of Own Department
export const getHODComplaints = async (req, res) => {
  try {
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

    const complaints = await Complaint.find({
      collegeId: req.tenantId,
      departmentId: department._id,
    })
      .populate("studentId", "name email")
      .populate("assignedTo", "name email")
      .populate("departmentId", "name code")
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      department,
      count: complaints.length,
      complaints,
    });
  } catch (error) {
    console.error("Get HOD complaints error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch department complaints.",
    });
  }
};


// HOD - Get Faculty Members of Own Department
export const getHODFaculty = async (req, res) => {
  try {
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

    const faculty = await User.find({
      collegeId: req.tenantId,
      departmentId: department._id,
      role: "faculty",
      status: "active",
      isDeleted: { $ne: true },
    })
      .select("name email role status departmentId createdAt")
      .sort({ name: 1 })
      .lean();

    return res.status(200).json({
      success: true,
      department,
      count: faculty.length,
      faculty,
    });
  } catch (error) {
    console.error("Get HOD faculty error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch department faculty.",
    });
  }
};
