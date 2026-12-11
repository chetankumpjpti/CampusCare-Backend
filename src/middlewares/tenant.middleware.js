export const requireCollegeTenant = (req, res, next) => {
  // User must be authenticated first
  if (!req.user) {
    return res.status(401).json({
      success: false,
      message: "Authentication required",
    });
  }

  // Platform Super Admin is handled separately
  if (req.user.role === "platform_super_admin") {
    return res.status(403).json({
      success: false,
      message: "Platform Super Admin requires separate access",
    });
  }

  // College-scoped users must have a collegeId
  if (!req.user.collegeId) {
    return res.status(403).json({
      success: false,
      message: "College access not assigned",
    });
  }

  // Set trusted tenant ID from authenticated user
  req.tenantId = req.user.collegeId;

  next();
};