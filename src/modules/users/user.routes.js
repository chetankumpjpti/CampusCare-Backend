
import express from "express";

import {
  createDepartmentFaculty,
  getAllFaculty,
  createFaculty,
  updateFaculty,
  updateFacultyStatus,
} from "./user.controller.js";

import { authenticateUser } from "../../middlewares/auth.middleware.js";
import { authorizeRoles } from "../../middlewares/role.middleware.js";
import { requireCollegeTenant } from "../../middlewares/tenant.middleware.js";
import { doubleCsrfProtection } from "../../middlewares/csrf.middleware.js";

const router = express.Router();

// HOD - Create Faculty in Own Department
router.post(
  "/faculty",
  authenticateUser,
  authorizeRoles("hod"),
  requireCollegeTenant,
  doubleCsrfProtection,
  createDepartmentFaculty
);

// College Admin - Get All Faculty
router.get(
  "/admin/faculty",
  authenticateUser,
  authorizeRoles("college_admin"),
  requireCollegeTenant,
  getAllFaculty
);

// College Admin - Create Faculty
router.post(
  "/admin/faculty",
  authenticateUser,
  authorizeRoles("college_admin"),
  requireCollegeTenant,
  doubleCsrfProtection,
  createFaculty
);

// College Admin - Update Faculty
router.patch(
  "/admin/faculty/:id",
  authenticateUser,
  authorizeRoles("college_admin"),
  requireCollegeTenant,
  doubleCsrfProtection,
  updateFaculty
);

// College Admin - Update Faculty Status
router.patch(
  "/admin/faculty/:id/status",
  authenticateUser,
  authorizeRoles("college_admin"),
  requireCollegeTenant,
  doubleCsrfProtection,
  updateFacultyStatus
);

export default router;
