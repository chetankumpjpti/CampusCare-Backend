
import express from "express";

import { authenticateUser } from "../../middlewares/auth.middleware.js";
import { authorizeRoles } from "../../middlewares/role.middleware.js";
import { doubleCsrfProtection } from "../../middlewares/csrf.middleware.js";

import { requireNotificationScope } from "./notification.middleware.js";

import {
  getNotifications,
  markNotificationAsRead,
  markAllNotificationsAsRead,
} from "./notification.controller.js";

const router = express.Router();

// Authentication required
router.use(authenticateUser);

// Every signed-in role has a notification bell. College roles are limited to
// their own college; a platform super admin is limited to platform-level
// notifications (see requireNotificationScope).
router.use(
  authorizeRoles(
    "student",
    "faculty",
    "hod",
    "college_admin",
    "platform_super_admin"
  )
);

// College roles: college tenant isolation, exactly as before.
// Platform super admin: platform scope only, never college rows.
router.use(requireNotificationScope);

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
