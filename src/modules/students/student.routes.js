
import express from "express";

import { authenticateUser } from "../../middlewares/auth.middleware.js";
import { authorizeRoles } from "../../middlewares/role.middleware.js";
import { requireCollegeTenant } from "../../middlewares/tenant.middleware.js";
import { doubleCsrfProtection } from "../../middlewares/csrf.middleware.js";

import {
  createStudent,
  getAllStudents,
  getStudentById,
  updateStudent,
  deleteStudent,
} from "./student.controller.js";

const router = express.Router();

router.use(authenticateUser);
router.use(authorizeRoles("college_admin"));
router.use(requireCollegeTenant);

// Get all students
router.get("/", getAllStudents);

// Get single student
router.get("/:id", getStudentById);

// Create student
router.post("/", doubleCsrfProtection, createStudent);

// Update student
router.patch("/:id", doubleCsrfProtection, updateStudent);

// Delete student
router.delete("/:id", doubleCsrfProtection, deleteStudent);

export default router;
