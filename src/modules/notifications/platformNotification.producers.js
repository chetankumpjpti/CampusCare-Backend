
import User from "../users/user.model.js";
import { createPlatformNotification } from "./notification.service.js";

// Producers for platform-level events. Each one is called AFTER its business
// operation has succeeded, never before, and none of them throws: a notification
// problem must never fail or roll back the operation that triggered it.
//
// Messages carry only data a platform super admin already sees in the admin UI
// (college name/code, admin name). No email addresses, credentials or tokens.

const DUPLICATE_KEY_ERROR = 11000;

// Active, non-deleted super admins only. Soft-deleted accounts keep
// isDeleted: true, so they are excluded explicitly.
const findActivePlatformSuperAdmins = () =>
  User.find({
    role: "platform_super_admin",
    status: "active",
    isDeleted: { $ne: true },
  }).select("_id");

/**
 * Fan a single event out to every active platform super admin.
 *
 * dedupeKey identifies the event; the recipient id is appended per row so the
 * unique index yields exactly one notification per admin per event, no matter
 * how often the producer is called.
 */
const notifyActivePlatformSuperAdmins = async ({ dedupeKey, title, message }) => {
  try {
    const recipients = await findActivePlatformSuperAdmins();

    for (const recipient of recipients) {
      try {
        await createPlatformNotification({
          recipientId: recipient._id,
          title,
          message,
          dedupeKey: `${dedupeKey}:${String(recipient._id)}`,
        });
      } catch (error) {
        // Already notified for this event: expected, not a failure.
        if (error?.code === DUPLICATE_KEY_ERROR) continue;

        console.error(
          `Platform notification failed (${dedupeKey}):`,
          error?.message || "unknown error"
        );
      }
    }
  } catch (error) {
    console.error(
      `Platform notification lookup failed (${dedupeKey}):`,
      error?.message || "unknown error"
    );
  }
};

// College created by a platform super admin.
export const notifyPlatformSuperAdminsOfCollegeCreated = async (college) => {
  if (!college?._id) return;

  await notifyActivePlatformSuperAdmins({
    dedupeKey: `college.created:${String(college._id)}`,
    title: "New college registered",
    message: `College "${college.name}" (${college.code}) was added to the platform.`,
  });
};

// College admin created for an existing active college.
export const notifyPlatformSuperAdminsOfCollegeAdminCreated = async ({
  admin,
  college,
}) => {
  if (!admin?._id || !college?._id) return;

  await notifyActivePlatformSuperAdmins({
    dedupeKey: `college_admin.created:${String(admin._id)}`,
    title: "New college admin created",
    message: `College admin "${admin.name}" was created for "${college.name}" (${college.code}).`,
  });
};

const STATUS_LABELS = {
  active: { title: "College activated", state: "active" },
  inactive: { title: "College deactivated", state: "inactive" },
  suspended: { title: "College suspended", state: "suspended" },
};

// College activated, deactivated or suspended. Only a real transition notifies,
// so re-sending the current status produces nothing.
export const notifyPlatformSuperAdminsOfCollegeStatusChanged = async ({
  college,
  previousStatus,
}) => {
  if (!college?._id || !previousStatus) return;
  if (previousStatus === college.status) return;

  const label = STATUS_LABELS[college.status];
  if (!label) return;

  // The transition timestamp keeps two different changes of the same college
  // apart while still collapsing a retry of the very same change.
  const changedAt = new Date(college.updatedAt || Date.now()).getTime();

  await notifyActivePlatformSuperAdmins({
    dedupeKey: `college.status_changed:${String(college._id)}:${previousStatus}:${college.status}:${changedAt}`,
    title: label.title,
    message: `College "${college.name}" (${college.code}) is now ${label.state}.`,
  });
};
