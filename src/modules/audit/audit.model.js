
import mongoose from "mongoose";

const actionEnum = [
  // Complaint actions
  "complaint.create",
  "complaint.status_change",
  "complaint.priority_change",
  "complaint.assign",
  "complaint.faculty_status_change",

  // User / faculty actions
  "faculty.create",
  "faculty.update",
  "faculty.status_change",

  // Student actions
  "student.create",
  "student.update",
  "student.delete",

  // Department actions
  "department.create",
  "department.update",
  "department.status_change",
  "department.hod_assign",

  // Notice actions
  "notice.create",
  "notice.publish",

  // Platform-level actions (collegeId: null)
  "admin.create",
  "admin.update",
  "admin.status_change",
  "admin.delete",
  "college.create",
  "college.update",
  "college.status_change",
  "college.delete",
];

const targetTypeEnum = [
  "complaint",
  "user",
  "student",
  "faculty",
  "department",
  "notice",
  "admin",
  "college",
];

const auditLogSchema = new mongoose.Schema(
  {
    actorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    actorName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },

    actorRole: {
      type: String,
      required: true,
      trim: true,
      maxlength: 50,
    },

    action: {
      type: String,
      enum: actionEnum,
      required: true,
    },

    targetType: {
      type: String,
      enum: targetTypeEnum,
      required: true,
    },

    targetId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },

    targetName: {
      type: String,
      trim: true,
      maxlength: 200,
      default: "",
    },

    description: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500,
    },

    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },

    // Tenant isolation: trusted server-side value only.
    // Null for platform-level (super admin) actions.
    collegeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "College",
      default: null,
      index: true,
    },

    ipAddress: {
      type: String,
      trim: true,
      maxlength: 45,
      default: "",
    },

    userAgent: {
      type: String,
      trim: true,
      maxlength: 255,
      default: "",
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  }
);

// Tenant-wise audit queries (newest first)
auditLogSchema.index({
  collegeId: 1,
  createdAt: -1,
});

// Actor-wise audit queries
auditLogSchema.index({
  actorId: 1,
  createdAt: -1,
});

// Target-wise audit queries
auditLogSchema.index({
  targetType: 1,
  targetId: 1,
  createdAt: -1,
});

const AuditLog = mongoose.model("AuditLog", auditLogSchema);

export default AuditLog;
