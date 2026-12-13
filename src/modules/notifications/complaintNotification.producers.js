
import Department from "../departments/department.model.js";
import { createCollegeNotification } from "./notification.service.js";

// Producers for the complaint lifecycle. Each one runs AFTER its complaint
// operation has succeeded and never throws: a notification problem must not
// fail or roll back the complaint workflow.
//
// Messages never carry the complaint title, description, resolution remarks or
// any student/staff personal data. Only the category, the status and the event
// are mentioned, so the bell can never leak complaint content.

const DUPLICATE_KEY_ERROR = 11000;

const STATUS_LABELS = {
  pending: "pending",
  in_progress: "in progress",
  resolved: "resolved",
  rejected: "rejected",
};

const safeNotify = async (payload) => {
  try {
    await createCollegeNotification(payload);
  } catch (error) {
    // Already notified for this event: expected, not a failure.
    if (error?.code === DUPLICATE_KEY_ERROR) return;

    console.error(
      `Complaint notification failed (${payload.dedupeKey || "no-key"}):`,
      error?.message || "unknown error"
    );
  }
};

/**
 * Complaint submitted by a student.
 *
 * The complaint itself carries no assignee, so the recipient is the HOD that
 * owns the complaint's department. When the student has no department, or the
 * department has no active HOD, nothing is sent - the workflow has nobody
 * responsible at that point and no recipient is invented.
 */
export const notifyOfComplaintSubmitted = async (complaint) => {
  if (!complaint?._id || !complaint.departmentId) return;

  try {
    const department = await Department.findOne({
      _id: complaint.departmentId,
      collegeId: complaint.collegeId,
      status: "active",
    }).select("hodId");

    if (!department?.hodId) return;

    await safeNotify({
      collegeId: complaint.collegeId,
      recipientId: department.hodId,
      title: "New complaint in your department",
      message: `A new ${complaint.category} complaint was submitted in your department. Open the app to review it.`,
      type: "complaint",
      dedupeKey: `complaint.submitted:${complaint._id}:${department.hodId}`,
    });
  } catch (error) {
    console.error(
      `Complaint notification failed (complaint.submitted:${complaint._id}):`,
      error?.message || "unknown error"
    );
  }
};

/**
 * Complaint assigned or reassigned to a faculty member.
 *
 * Re-sending the same assignee is not a change, so it produces nothing.
 */
export const notifyOfComplaintAssigned = async ({
  complaint,
  assignedToId,
  previousAssignedToId,
}) => {
  if (!complaint?._id || !assignedToId) return;
  if (
    previousAssignedToId &&
    String(previousAssignedToId) === String(assignedToId)
  ) {
    return;
  }

  const assignedAt = new Date(complaint.assignedAt || Date.now()).getTime();

  await safeNotify({
    collegeId: complaint.collegeId,
    recipientId: assignedToId,
    title: "Complaint assigned to you",
    message: `A ${complaint.category} complaint has been assigned to you. Open the app to review it.`,
    type: "complaint",
    dedupeKey: `complaint.assigned:${complaint._id}:${assignedToId}:${assignedAt}`,
  });
};

/**
 * Complaint status changed, from either the admin or the faculty workflow.
 *
 * The student is the only recipient. A status that did not actually change
 * produces nothing, so repeated updates never duplicate a notification.
 */
export const notifyOfComplaintStatusChanged = async ({
  complaint,
  previousStatus,
}) => {
  if (!complaint?._id || !complaint.studentId) return;
  if (!previousStatus || previousStatus === complaint.status) return;

  const isResolved = complaint.status === "resolved";

  const updatedAt = new Date(complaint.updatedAt || Date.now()).getTime();

  await safeNotify({
    collegeId: complaint.collegeId,
    recipientId: complaint.studentId,
    title: isResolved ? "Complaint resolved" : "Complaint status updated",
    // Admin and HOD status updates never capture resolution remarks, so the
    // message must not promise resolution details the student cannot see.
    message: isResolved
      ? `Your ${complaint.category} complaint has been resolved. You can check its updated status in the app.`
      : `Your ${complaint.category} complaint is now ${STATUS_LABELS[complaint.status] || complaint.status}.`,
    type: "complaint",
    dedupeKey: `complaint.status:${complaint._id}:${previousStatus}:${complaint.status}:${updatedAt}`,
  });
};
