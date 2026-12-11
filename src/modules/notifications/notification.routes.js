
import express from "express";

import { authenticateUser } from "../../middlewares/auth.middleware.js";
import { authorizeRoles } from "../../middlewares/role.middleware.js";
import { requireCollegeTenant } from "../../middlewares/tenant.middleware.js";
import { doubleCsrfProtection } from "../../middlewares/csrf.middleware.js";

import {
  getNotifications,
  markNotificationAsRead,
  markAllNotificationsAsRead,
} from "./notification.controller.js";

const router = express.Router();

// Authentication required
router.use(authenticateUser);

// Only college users can access notifications
router.use(
  authorizeRoles("student", "faculty", "hod", "college_admin")
);

// Enforce college tenant isolation
router.use(requireCollegeTenant);

// Get logged-in user's notifications
router.get("/", getNotifications);

// Mark notification as read
router.patch(
  "/:id/read",
  doubleCsrfProtection,
  markNotificationAsRead
);

// Mark all notifications as read
router.patch(
  "/mark-all-read",
  doubleCsrfProtection,
  markAllNotificationsAsRead
);

export default router;
