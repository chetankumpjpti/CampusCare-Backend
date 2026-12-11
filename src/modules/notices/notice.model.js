
import mongoose from "mongoose";

const noticeSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
      trim: true,
    },

    content: {
      type: String,
      required: true,
      trim: true,
    },

    category: {
      type: String,
      enum: [
        "academic",
        "examination",
        "event",
        "holiday",
        "general",
        "other",
      ],
      default: "general",
    },

    targetAudience: {
      type: [String],
      enum: ["student", "faculty", "college_admin", "hod"],
      default: ["student"],
      required: true,
    },

    departmentIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Department",
      },
    ],

    status: {
      type: String,
      enum: ["draft", "published", "archived"],
      default: "draft",
    },

    authorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    collegeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "College",
      required: true,
      index: true,
    },

    publishedAt: {
      type: Date,
      default: null,
    },

    expiresAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Tenant-wise notice queries
noticeSchema.index({
  collegeId: 1,
  status: 1,
  publishedAt: -1,
});

const Notice = mongoose.model("Notice", noticeSchema);

export default Notice;
