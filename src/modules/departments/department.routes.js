
import express from "express";

import { authenticateUser } from "../../middlewares/auth.middleware.js";
import { authorizeRoles } from "../../middlewares/role.middleware.js";
import { requireCollegeTenant } from "../../middlewares/tenant.middleware.js";
import { doubleCsrfProtection } from "../../middlewares/csrf.middleware.js";

import {
  createDepartment,
  getAllDepartments,
  updateDepartment,
  updateDepartmentStatus,
  createDepartmentHOD,
} from "./department.controller.js";

const router = express.Router();

router.use(authenticateUser);
router.use(authorizeRoles("college_admin"));
router.use(requireCollegeTenant);

router.get("/", getAllDepartments);

router.post("/", doubleCsrfProtection, createDepartment);

// Create and assign HOD to a department
router.post(
  "/:id/hod",
  doubleCsrfProtection,
  createDepartmentHOD
);

router.patch("/:id", doubleCsrfProtection, updateDepartment);

router.patch(
  "/:id/status",
  doubleCsrfProtection,
  updateDepartmentStatus
);

export default router;
