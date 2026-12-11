
import mongoose from "mongoose";
import Notice from "./notice.model.js";
import User from "../users/user.model.js";
import Notification from "../notifications/notification.model.js";
import Department from "../departments/department.model.js";
import { logAudit } from "../audit/audit.service.js";

const ALLOWED_AUDIENCES = [
  "student",
  "faculty",
  "hod",
  "college_admin",
];

const ALLOWED_CATEGORIES = [
  "academic",
  "examination",
  "event",
  "holiday",
  "general",
  "other",
];

// Get department assigned to logged-in HOD
const getHODDepartment = async (req) => {
  return Department.findOne({
    collegeId: req.tenantId,
    hodId: req.user.userId,
    status: "active",
  });
};

// Create Notice
export const createNotice = async (req, res) => {
  try {
    const {
      title,
      content,
      category = "general",
      targetAudience,
      departmentIds = [],
      expiresAt,
    } = req.body;

    const collegeId = req.tenantId;
    const isHOD = req.user.role === "hod";

    if (
      typeof title !== "string" ||
      !title.trim() ||
      typeof content !== "string" ||
      !content.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Title and content are required.",
      });
    }

    if (!ALLOWED_CATEGORIES.includes(category)) {
      return res.status(400).json({
        success: false,
        message: "Invalid notice category.",
      });
    }

    if (
      !Array.isArray(targetAudience) ||
      targetAudience.length === 0 ||
      targetAudience.some(
        (role) => !ALLOWED_AUDIENCES.includes(role)
      ) ||
      new Set(targetAudience).size !== targetAudience.length
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid target audience.",
      });
    }

    if (isHOD && targetAudience.includes("college_admin")) {
      return res.status(403).json({
        success: false,
        message: "HOD cannot target College Admin.",
      });
    }

    if (!Array.isArray(departmentIds)) {
      return res.status(400).json({
        success: false,
        message: "Department IDs must be an array.",
      });
    }

    if (
      departmentIds.some(
        (id) =>
          typeof id !== "string" ||
          !mongoose.Types.ObjectId.isValid(id)
      )
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid department ID.",
      });
    }

    const uniqueDepartmentIds = [
      ...new Set(departmentIds.map(String)),
    ];

    if (uniqueDepartmentIds.length !== departmentIds.length) {
      return res.status(400).json({
        success: false,
        message: "Duplicate department IDs are not allowed.",
      });
    }

    let finalDepartmentIds = uniqueDepartmentIds;

    if (isHOD) {
      const department = await getHODDepartment(req);

      if (!department) {
        return res.status(403).json({
          success: false,
          message: "No active department is assigned to this HOD.",
        });
      }

      if (
        uniqueDepartmentIds.length > 0 &&
        (
          uniqueDepartmentIds.length !== 1 ||
          uniqueDepartmentIds[0] !== department._id.toString()
        )
      ) {
        return res.status(403).json({
          success: false,
          message: "HOD can create notices only for their own department.",
        });
      }

      finalDepartmentIds = [department._id.toString()];
    } else if (finalDepartmentIds.length > 0) {
      const validDepartments = await Department.countDocuments({
        _id: { $in: finalDepartmentIds },
        collegeId,
        status: "active",
      });

      if (validDepartments !== finalDepartmentIds.length) {
        return res.status(400).json({
          success: false,
          message: "One or more departments are invalid or inactive.",
        });
      }
    }

    let expiryDate = null;

    if (expiresAt !== undefined && expiresAt !== null && expiresAt !== "") {
      expiryDate = new Date(expiresAt);

      if (
        Number.isNaN(expiryDate.getTime()) ||
        expiryDate <= new Date()
      ) {
        return res.status(400).json({
          success: false,
          message: "Expiry date must be a valid future date.",
        });
      }
    }

    const notice = await Notice.create({
      title: title.trim(),
      content: content.trim(),
      category,
      targetAudience,
      departmentIds: finalDepartmentIds,
      expiresAt: expiryDate,
      authorId: req.user.userId,
      collegeId,
      status: "draft",
    });

    logAudit(req, {
      action: "notice.create",
      targetType: "notice",
      targetId: notice._id,
      targetName: notice.title,
      description: `Notice created as draft (category: ${category})`,
      metadata: { category, status: "draft" },
    });

    return res.status(201).json({
      success: true,
      message: "Notice created successfully.",
      notice,
    });
  } catch (error) {
    console.error("Create Notice Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to create notice.",
    });
  }
};

// Get Published Notices for Logged-in User
export const getNotices = async (req, res) => {
  try {
    const noticeFilter = {
      collegeId: req.tenantId,
      status: "published",
      targetAudience: req.user.role,
      $or: [
        { expiresAt: null },
        { expiresAt: { $gt: new Date() } },
      ],
    };

    if (req.user.departmentId) {
      noticeFilter.$and = [
        {
          $or: [
            { departmentIds: { $size: 0 } },
            { departmentIds: req.user.departmentId },
          ],
        },
      ];
    } else {
      noticeFilter.departmentIds = { $size: 0 };
    }

    const notices = await Notice.find(noticeFilter)
      .populate("authorId", "name email")
      .populate("departmentIds", "name code")
      .sort({ publishedAt: -1 });

    return res.status(200).json({
      success: true,
      count: notices.length,
      notices,
    });
  } catch (error) {
    console.error("Get Notices Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch notices.",
    });
  }
};

// Get All Notices for College Admin
export const getAllNotices = async (req, res) => {
  try {
    const notices = await Notice.find({
      collegeId: req.tenantId,
    })
      .populate("authorId", "name email")
      .populate("departmentIds", "name code")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: notices.length,
      notices,
    });
  } catch (error) {
    console.error("Get All Notices Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch notices.",
    });
  }
};

// Get HOD Department Notices
export const getHODNotices = async (req, res) => {
  try {
    const department = await getHODDepartment(req);

    if (!department) {
      return res.status(403).json({
        success: false,
        message: "No active department is assigned to this HOD.",
      });
    }

    const notices = await Notice.find({
      collegeId: req.tenantId,
      departmentIds: department._id,
    })
      .populate("authorId", "name email")
      .populate("departmentIds", "name code")
      .sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      department: {
        id: department._id,
        name: department.name,
        code: department.code,
      },
      count: notices.length,
      notices,
    });
  } catch (error) {
    console.error("Get HOD Notices Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to fetch department notices.",
    });
  }
};

// Publish Notice
export const publishNotice = async (req, res) => {
  try {
    const { id } = req.params;
    const collegeId = req.tenantId;
    const isHOD = req.user.role === "hod";

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid notice ID.",
      });
    }

    const noticeFilter = {
      _id: id,
      collegeId,
      status: "draft",
    };

    if (isHOD) {
      const department = await getHODDepartment(req);

      if (!department) {
        return res.status(403).json({
          success: false,
          message: "No active department is assigned to this HOD.",
        });
      }

      noticeFilter.departmentIds = department._id;
      noticeFilter.authorId = req.user.userId;
    }

    const notice = await Notice.findOne(noticeFilter);

    if (!notice) {
      return res.status(404).json({
        success: false,
        message: "Draft notice not found or access denied.",
      });
    }

    if (notice.departmentIds.length > 0) {
      const validDepartments = await Department.countDocuments({
        _id: { $in: notice.departmentIds },
        collegeId,
        status: "active",
      });

      if (validDepartments !== notice.departmentIds.length) {
        return res.status(400).json({
          success: false,
          message: "One or more departments are invalid or inactive.",
        });
      }
    }

    const recipientFilter = {
      collegeId,
      role: { $in: notice.targetAudience },
      status: "active",
      isDeleted: false,
    };

    if (notice.departmentIds.length > 0) {
      recipientFilter.departmentId = {
        $in: notice.departmentIds,
      };
    }

    const recipients = await User.find(recipientFilter).select("_id");

    const publishedNotice = await Notice.findOneAndUpdate(
      {
        ...noticeFilter,
        status: "draft",
      },
      {
        $set: {
          status: "published",
          publishedAt: new Date(),
        },
      },
      {
        new: true,
        runValidators: true,
      }
    );

    if (!publishedNotice) {
      return res.status(409).json({
        success: false,
        message: "Notice has already been published or updated.",
      });
    }

    if (recipients.length > 0) {
      await Notification.insertMany(
        recipients.map((user) => ({
          recipientId: user._id,
          noticeId: publishedNotice._id,
          title: publishedNotice.title,
          message: publishedNotice.content,
          type: "notice",
          collegeId,
        }))
      );
    }

    logAudit(req, {
      action: "notice.publish",
      targetType: "notice",
      targetId: publishedNotice._id,
      targetName: publishedNotice.title,
      description: `Notice published (${recipients.length} recipients notified)`,
      metadata: { recipientCount: recipients.length },
    });

    return res.status(200).json({
      success: true,
      message: "Notice published successfully.",
      notificationCount: recipients.length,
      notice: publishedNotice,
    });
  } catch (error) {
    console.error("Publish Notice Error:", error);

    return res.status(500).json({
      success: false,
      message: "Failed to publish notice.",
    });
  }
};
