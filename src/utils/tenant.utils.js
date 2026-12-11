
import mongoose from "mongoose";

// Build secure Tenant Filter
export const buildTenantFilter = (req, filters = {}) => {
  // Tenant ID must come from authenticated middleware
  if (!req?.tenantId) {
    throw new Error("Tenant ID missing. College access denied.");
  }

  // Validate tenant ID
  if (!mongoose.Types.ObjectId.isValid(req.tenantId)) {
    throw new Error("Invalid tenant ID. College access denied.");
  }

  // Prevent filters from overriding tenant ID
  return {
    ...filters,
    collegeId: req.tenantId,
  };
};
