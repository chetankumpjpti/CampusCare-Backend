
import mongoose from "mongoose";

import Notification from "./notification.model.js";
import User from "../users/user.model.js";

// Platform-level notifications are addressed to a platform super admin only.
// Every other role belongs to a college and must be reached through that
// college's own notifications, so the helper refuses them instead of silently
// creating a row nobody could ever read.
const PLATFORM_RECIPIENT_ROLE = "platform_super_admin";

/**
 * Create a platform-level notification.
 *
 * The row is written with scope "platform" and no collegeId, so it is invisible
 * to every college-scoped query. Only system messages can be generated here:
 * notices and complaints are college workflows and must keep using the college
 * producer.
 *
 * Throws (with a clear message) when the recipient is missing, inactive,
 * soft-deleted or not a platform super admin.
 *
 * An optional dedupeKey makes the write idempotent: a second call with the same
 * key raises a duplicate-key error (code 11000) instead of storing a second
 * notification, which is how producers avoid duplicates for one event.
 */
export const createPlatformNotification = async ({
  recipientId,
  title,
  message,
  dedupeKey,
}) => {
  if (!mongoose.isValidObjectId(recipientId)) {
    throw new Error(
      "A valid platform super admin recipientId is required to create a platform notification."
    );
  }

  if (
    typeof title !== "string" ||
    !title.trim() ||
    typeof message !== "string" ||
    !message.trim()
  ) {
    throw new Error("Platform notifications require a title and a message.");
  }

  if (
    dedupeKey !== undefined &&
    (typeof dedupeKey !== "string" || !dedupeKey.trim())
  ) {
    throw new Error(
      "dedupeKey must be a non-empty string when provided."
    );
  }

  const recipient = await User.findOne({
    _id: recipientId,
    status: "active",
    isDeleted: { $ne: true },
  }).select("role");

  if (!recipient) {
    throw new Error("Platform notification recipient not found or inactive.");
  }

  if (recipient.role !== PLATFORM_RECIPIENT_ROLE) {
    throw new Error(
      "Platform notifications can only be addressed to a platform super admin."
    );
  }

  return Notification.create({
    recipientId: recipient._id,
    noticeId: null,
    title: title.trim(),
    message: message.trim(),
    type: "system",
    scope: "platform",
    collegeId: null,
    ...(dedupeKey === undefined ? {} : { dedupeKey: dedupeKey.trim() }),
  });
};

/**
 * Create a notification inside one college.
 *
 * The recipient must be an active, non-deleted user of the same college, so a
 * producer can never deliver a college notification across tenants. The row is
 * always written with scope "college" and that college's id.
 *
 * Throws (with a clear message) when the recipient is missing, inactive,
 * soft-deleted or belongs to another college.
 */
export const createCollegeNotification = async ({
  collegeId,
  recipientId,
  title,
  message,
  type = "complaint",
  dedupeKey,
}) => {
  if (!mongoose.isValidObjectId(collegeId)) {
    throw new Error(
      "A valid collegeId is required to create a college notification."
    );
  }

  if (!mongoose.isValidObjectId(recipientId)) {
    throw new Error(
      "A valid recipientId is required to create a college notification."
    );
  }

  if (
    typeof title !== "string" ||
    !title.trim() ||
    typeof message !== "string" ||
    !message.trim()
  ) {
    throw new Error("College notifications require a title and a message.");
  }

  if (
    dedupeKey !== undefined &&
    (typeof dedupeKey !== "string" || !dedupeKey.trim())
  ) {
    throw new Error("dedupeKey must be a non-empty string when provided.");
  }

  const recipient = await User.findOne({
    _id: recipientId,
    status: "active",
    isDeleted: { $ne: true },
  }).select("collegeId");

  if (!recipient) {
    throw new Error("College notification recipient not found or inactive.");
  }

  if (!recipient.collegeId || String(recipient.collegeId) !== String(collegeId)) {
    throw new Error(
      "College notification recipient does not belong to this college."
    );
  }

  return Notification.create({
    recipientId: recipient._id,
    noticeId: null,
    title: title.trim(),
    message: message.trim(),
    type,
    scope: "college",
    collegeId: recipient.collegeId,
    ...(dedupeKey === undefined ? {} : { dedupeKey: dedupeKey.trim() }),
  });
};
