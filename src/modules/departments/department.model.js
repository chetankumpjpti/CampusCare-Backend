
import mongoose from "mongoose";

const departmentSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    code: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
    },

    collegeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "College",
      required: true,
    },

    description: {
      type: String,
      trim: true,
      default: "",
    },

    hodId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    status: {
      type: String,
      enum: ["active", "inactive"],
      default: "active",
    },
  },
  {
    timestamps: true,
  }
);

// Same college cannot have duplicate department codes.
departmentSchema.index(
  { collegeId: 1, code: 1 },
  { unique: true }
);

const Department = mongoose.model(
  "Department",
  departmentSchema
);

export default Department;
