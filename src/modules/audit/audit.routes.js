
import express from "express";

import { getAuditLogs } from "./audit.service.js";

import { authenticateUser } from "../../middlewares/auth.middleware.js";
import { authorizeRoles } from "../../middlewares/role.middleware.js";
import { requireCollegeTenant } from "../../middlewares/tenant.middleware.js";

const router = express.Router();

// College Admin + Auditor - Get Audit Logs (tenant-scoped, read-only)
// Read-only: no create, update or delete endpoints exist for audit logs.
router.get(
  "/",
  authenticateUser,
  authorizeRoles("college_admin", "auditor"),
  requireCollegeTenant,
  getAuditLogs
);

export default router;
