
import express from "express";

import { authenticateUser } from "../../middlewares/auth.middleware.js";
import { authorizeRoles } from "../../middlewares/role.middleware.js";
import { doubleCsrfProtection } from "../../middlewares/csrf.middleware.js";

import {
  createAdmin,
  getAllAdmins,
  getAdminById,
  updateAdmin,
  updateAdminStatus,
  deleteAdmin,
} from "./admin.controller.js";

const router = express.Router();

// Verify logged-in user
router.use(authenticateUser);

// Only Platform Super Admin can manage College Admins
router.use(authorizeRoles("platform_super_admin"));

// Get all College Admins
router.get("/", getAllAdmins);

// Get single College Admin
router.get("/:id", getAdminById);

// Create College Admin
router.post("/", doubleCsrfProtection, createAdmin);

// Update College Admin
router.patch("/:id", doubleCsrfProtection, updateAdmin);

// Update Admin Status
router.patch("/:id/status", doubleCsrfProtection, updateAdminStatus);

// Soft Delete College Admin
router.delete("/:id", doubleCsrfProtection, deleteAdmin);

export default router;
