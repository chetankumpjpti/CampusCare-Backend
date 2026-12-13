
import { requireCollegeTenant } from "../../middlewares/tenant.middleware.js";

// Notification scope resolution.
//
// College roles keep the existing tenant guarantee unchanged: requireCollegeTenant
// derives req.tenantId from the authenticated user and rejects any user without
// a college, so cross-college reads and writes stay impossible.
//
// A platform super admin belongs to no college, so it is given the platform
// scope (req.tenantId = null) here rather than being pushed through the college
// tenant guard. Only this router opts in: the global middleware is untouched
// and every other route still refuses a platform super admin.
export const requireNotificationScope = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: "Authentication required",
    });
  }

  if (req.user.role === "platform_super_admin") {
    req.tenantId = null;
    return next();
  }

  return requireCollegeTenant(req, res, next);
};
