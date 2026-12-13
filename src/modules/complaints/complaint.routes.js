
import express from "express";

import {
  createComplaint,
  getMyComplaints,
  getComplaintById,
  getAllComplaints,
  updateComplaintStatus,
  updateComplaintPriority,
  getAdminComplaintById,
  getComplaintStats,
  assignComplaint,
  getFacultyAssignedComplaints,
  updateFacultyComplaintStatus,
  getHODComplaints,
  getHODFaculty,
} from "./complaint.controller.js";

import { authenticateUser } from "../../middlewares/auth.middleware.js";
import { authorizeRoles } from "../../middlewares/role.middleware.js";
import { requireCollegeTenant } from "../../middlewares/tenant.middleware.js";
import { doubleCsrfProtection } from "../../middlewares/csrf.middleware.js";

const router = express.Router();

// Student - Create Complaint
router.post(
  "/",
  authenticateUser,
  authorizeRoles("student"),
  requireCollegeTenant,
  doubleCsrfProtection,
  createComplaint
);

// Student - Get Own Complaints
router.get(
  "/my",
  authenticateUser,
  authorizeRoles("student"),
  requireCollegeTenant,
  getMyComplaints
);

// College Admin - Get All Complaints
router.get(
  "/admin",
  authenticateUser,
  authorizeRoles("college_admin"),
  requireCollegeTenant,
  getAllComplaints
);

// College Admin - Complaint Statistics
router.get(
  "/admin/stats",
  authenticateUser,
  authorizeRoles("college_admin"),
  requireCollegeTenant,
  getComplaintStats
);

// College Admin / HOD - Assign Complaint
router.post(
  "/admin/:id/assign",
  authenticateUser,
  authorizeRoles("college_admin", "hod"),
  requireCollegeTenant,
  doubleCsrfProtection,
  assignComplaint
);

// College Admin / HOD - Update Complaint Status
router.patch(
  "/admin/:id/status",
  authenticateUser,
  authorizeRoles("college_admin", "hod"),
  requireCollegeTenant,
  doubleCsrfProtection,
  updateComplaintStatus
);

// College Admin - Update Complaint Priority
router.patch(
  "/admin/:id/priority",
  authenticateUser,
  authorizeRoles("college_admin"),
  requireCollegeTenant,
  doubleCsrfProtection,
  updateComplaintPriority
);

// College Admin - Get Complaint Details
router.get(
  "/admin/:id",
  authenticateUser,
  authorizeRoles("college_admin"),
  requireCollegeTenant,
  getAdminComplaintById
);

// Faculty - Get Assigned Complaints
router.get(
  "/faculty/assigned",
  authenticateUser,
  authorizeRoles("faculty"),
  requireCollegeTenant,
  getFacultyAssignedComplaints
);

// Faculty - Update Assigned Complaint Status
router.patch(
  "/faculty/:id/status",
  authenticateUser,
  authorizeRoles("faculty"),
  requireCollegeTenant,
  doubleCsrfProtection,
  updateFacultyComplaintStatus
);

// HOD - Get Department Complaints
router.get(
  "/hod/department",
  authenticateUser,
  authorizeRoles("hod"),
  requireCollegeTenant,
  getHODComplaints
);

// HOD - Get Faculty Members of Own Department
router.get(
  "/hod/faculty",
  authenticateUser,
  authorizeRoles("hod"),
  requireCollegeTenant,
  getHODFaculty
);

// Student - Get Particular Complaint
router.get(
  "/:id",
  authenticateUser,
  authorizeRoles("student"),
  requireCollegeTenant,
  getComplaintById
);

export default router;
