
import express from "express";

import { authenticateUser } from "../../middlewares/auth.middleware.js";
import { authorizeRoles } from "../../middlewares/role.middleware.js";
import { doubleCsrfProtection } from "../../middlewares/csrf.middleware.js";


import {
  createCollege,
  getAllColleges,
  getCollegeById,
  updateCollege,
  updateCollegeStatus,
  deleteCollege,
} from "./college.controller.js";


const router = express.Router();

router.use(authenticateUser);

// Only Platform Super Admin can manage colleges
router.use(authorizeRoles("platform_super_admin"));


router.get("/", getAllColleges);
router.get("/:id", getCollegeById);

router.post("/", doubleCsrfProtection, createCollege);

router.patch("/:id", doubleCsrfProtection, updateCollege);

router.patch("/:id/status", doubleCsrfProtection, updateCollegeStatus);


router.delete("/:id", doubleCsrfProtection, deleteCollege);


export default router;


