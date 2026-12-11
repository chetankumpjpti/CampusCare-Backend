
import AuditLog from "./audit.model.js";

// Allowed enum values duplicated here to avoid importing the model
// internals in the hot path. Kept in sync with audit.model.js.
const ALLOWED_ACTIONS = new Set([
  "complaint.create",
  "complaint.status_change",
  "complaint.priority_change",
  "complaint.assign",
  "complaint.faculty_status_change",
  "faculty.create",
  "faculty.update",
  "faculty.status_change",
  "student.create",
  "student.update",
  "student.delete",
  "department.create",
  "department.update",
  "department.status_change",
  "department.hod_assign",
  "notice.create",
  "notice.publish",
  "admin.create",
  "admin.update",
  "admin.status_change",
  "admin.delete",
  "college.create",
  "college.update",
  "college.status_change",
  "college.delete",
]);

const ALLOWED_TARGET_TYPES = new Set([
  "complaint",
  "user",
  "student",
  "faculty",
  "department",
  "notice",
  "admin",
  "college",
]);

// Safe string snapshot with length cap
const snapshot = (value, maxLength) => {
  if (value === null || value === undefined) return "";
  return String(value).slice(0, maxLength);
};

/**
 * Fire-and-forget audit log writer.
 *
 * MUST be called only after the business operation has succeeded.
 * Never awaited by callers; failures are caught and logged, never
 * propagated to the original operation's response.
 *
 * collegeId is derived ONLY from trusted request context:
 *   req.tenantId (set by requireCollegeTenant) or req.user.collegeId.
 *   Never from req.body or req.query.
 */
export const logAudit = (req, entry) => {
  try {
    if (!req?.user) return;

    const {
      action,
      targetType,
      targetId = null,
      targetName = "",
      description,
      metadata = {},
    } = entry;

    if (!ALLOWED_ACTIONS.has(action)) return;
    if (!ALLOWED_TARGET_TYPES.has(targetType)) return;
    if (!description) return;

    // Trusted tenant derivation only
    const tenantId =
      req.tenantId || req.user?.collegeId || null;

    const document = {
      actorId: req.user.userId,
      actorName: snapshot(req.user.name, 100),
      actorRole: snapshot(req.user.role, 50),
      action,
      targetType,
      targetId: targetId || null,
      targetName: snapshot(targetName, 200),
      description: snapshot(description, 500),
      metadata: metadata && typeof metadata === "object" ? metadata : {},
      collegeId: tenantId,
      ipAddress: snapshot(req.ip, 45),
      userAgent: snapshot(req.headers?.["user-agent"], 255),
    };

    AuditLog.insertOne(document).catch((error) => {
      console.error("Audit log write failed:", error.message);
    });
  } catch (error) {
    console.error("Audit log error:", error.message);
  }
};

/**
 * College Admin - Get Audit Logs (tenant-scoped, paginated).
 *
 * Strictly filters by req.tenantId so platform-level logs
 * (collegeId: null) and other colleges' logs are never visible.
 */
export const getAuditLogs = async (req, res) => {
  try {
    const { action, targetType } = req.query;

    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 20;

    // Validate pagination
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

    // Validate filters
    if (action && !ALLOWED_ACTIONS.has(action)) {
      return res.status(400).json({
        success: false,
        message: "Invalid action filter",
      });
    }

    if (targetType && !ALLOWED_TARGET_TYPES.has(targetType)) {
      return res.status(400).json({
        success: false,
        message: "Invalid target type filter",
      });
    }

    // Build tenant-scoped filter
    const filter = { collegeId: req.tenantId };

    if (action) filter.action = action;
    if (targetType) filter.targetType = targetType;

    const skip = (page - 1) * limit;

    const [logs, totalLogs] = await Promise.all([
      AuditLog.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit),
      AuditLog.countDocuments(filter),
    ]);

    const totalPages = Math.ceil(totalLogs / limit);

    return res.status(200).json({
      success: true,
      pagination: {
        totalLogs,
        totalPages,
        currentPage: page,
        limit,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
      count: logs.length,
      logs,
    });
  } catch (error) {
    console.error("Get Audit Logs Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Internal server error",
    });
  }
};
