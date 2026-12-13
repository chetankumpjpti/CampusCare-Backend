
import mongoose from "mongoose";

import User from "../users/user.model.js";

// A notification belongs either to one college (tenant-scoped, the default and
// the only shape produced by the notice workflow) or to the platform itself
// (addressed to a platform super admin, who has no college). The discriminator
// keeps the two namespaces apart: a platform row can never be returned by a
// college query, and a college row can never be returned by a platform query.
//
// "college" is the default so every pre-existing notification, including rows
// written before this field existed, keeps its original meaning without a data
// migration.
export const NOTIFICATION_SCOPES = Object.freeze(["college", "platform"]);

const PLATFORM_RECIPIENT_ROLE = "platform_super_admin";

const notificationSchema = new mongoose.Schema(
  {
    recipientId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    noticeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Notice",
      default: null,
    },

    title: {
      type: String,
      required: true,
      trim: true,
    },

    message: {
      type: String,
      required: true,
      trim: true,
    },

    type: {
      type: String,
      enum: ["notice", "complaint", "system"],
      default: "notice",
    },

    scope: {
      type: String,
      enum: NOTIFICATION_SCOPES,
      default: "college",
      required: true,
    },

    // Optional deterministic key for platform events. It makes producers
    // idempotent: one successful operation can never notify the same recipient
    // twice, even if the producer is retried or runs concurrently. College rows
    // leave it unset, so the unique index below ignores them.
    dedupeKey: {
      type: String,
      trim: true,
    },

    isRead: {
      type: Boolean,
      default: false,
    },

    readAt: {
      type: Date,
      default: null,
    },

    collegeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "College",
      default: null,
      // Mandatory for college rows; a platform row must not name a college.
      required: function () {
        return this.scope !== "platform";
      },
      validate: {
        validator(value) {
          return this.scope === "platform" ? value == null : value != null;
        },
        message:
          "collegeId is required for college notifications and must be null for platform notifications.",
      },
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

// Efficient tenant-wise recipient notification queries (college scope and every
// pre-existing row, which has no scope field and matches on collegeId alone).
notificationSchema.index({
  collegeId: 1,
  recipientId: 1,
  isRead: 1,
  createdAt: -1,
});

// Platform super admin queries: scope + recipient first, then unread and recency.
notificationSchema.index({
  scope: 1,
  recipientId: 1,
  isRead: 1,
  createdAt: -1,
});

// Sparse: only documents that carry a dedupeKey take part, so pre-existing and
// college rows are unaffected.
notificationSchema.index({ dedupeKey: 1 }, { unique: true, sparse: true });

// Platform rows may only be addressed to a platform super admin. Checked here as
// well as in createPlatformNotification() so a direct model write cannot create
// a platform row that no signed-in user could ever read. The lookup runs only
// when the row is new or its scope/recipient changed.
notificationSchema.pre("validate", async function validatePlatformRecipient() {
  if (this.scope !== "platform") return;

  if (
    !this.isNew &&
    !this.isModified("scope") &&
    !this.isModified("recipientId")
  ) {
    return;
  }

  const recipient = await User.findById(this.recipientId).select("role");

  if (!recipient || recipient.role !== PLATFORM_RECIPIENT_ROLE) {
    throw new Error(
      "Platform notifications can only be addressed to a platform super admin."
    );
  }
});

const Notification = mongoose.model(
  "Notification",
  notificationSchema
);

export default Notification;
