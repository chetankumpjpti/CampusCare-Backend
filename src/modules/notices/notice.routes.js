
import express from "express";

import { authenticateUser } from "../../middlewares/auth.middleware.js";
import { authorizeRoles } from "../../middlewares/role.middleware.js";
import { requireCollegeTenant } from "../../middlewares/tenant.middleware.js";
import { doubleCsrfProtection } from "../../middlewares/csrf.middleware.js";

import {
  createNotice,
  getNotices,
  getAllNotices,
  getHODNotices,
  publishNotice,
} from "./notice.controller.js";

const router = express.Router();

// All notice routes require authentication
router.use(authenticateUser);

// Only college users can access notice routes
router.use(
  authorizeRoles("student", "faculty", "hod", "college_admin")
);

// Enforce college tenant isolation
router.use(requireCollegeTenant);

// Published notices for college users
router.get("/", getNotices);

// HOD: view own department notices
router.get(
  "/hod",
  authorizeRoles("hod"),
  getHODNotices
);

// College Admin: view all college notices
router.get(
  "/all",
  authorizeRoles("college_admin"),
  getAllNotices
);

// College Admin and HOD: create notice
router.post(
  "/",
  authorizeRoles("college_admin", "hod"),
  doubleCsrfProtection,
  createNotice
);

// College Admin and HOD: publish draft notice
router.patch(
  "/:id/publish",
  authorizeRoles("college_admin", "hod"),
  doubleCsrfProtection,
  publishNotice
);

export default router;
