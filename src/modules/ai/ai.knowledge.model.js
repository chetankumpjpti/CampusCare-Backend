
import mongoose from "mongoose";

const knowledgeChunkSchema = new mongoose.Schema(
  {
    content: {
      type: String,
      required: true,
    },

    embedding: {
      type: [Number],
      required: true,
    },

    chunkIndex: {
      type: Number,
      required: true,
    },
  },
  {
    _id: false,
  }
);

const aiKnowledgeSchema = new mongoose.Schema(
  {
    collegeId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "College",
      required: true,
      index: true,
    },

    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },

    originalName: {
      type: String,
      required: true,
      maxlength: 255,
    },

    mimeType: {
      type: String,
      required: true,
      enum: [
        "application/pdf",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ],
    },

    content: {
      type: String,
      required: true,
    },

    chunks: {
      type: [knowledgeChunkSchema],
      default: [],
    },

    uploadedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    status: {
      type: String,
      enum: ["processing", "active", "failed"],
      default: "processing",
    },
  },
  {
    timestamps: true,
  }
);

aiKnowledgeSchema.index({
  collegeId: 1,
  status: 1,
  createdAt: -1,
});

const AIKnowledge = mongoose.model(
  "AIKnowledge",
  aiKnowledgeSchema
);

export default AIKnowledge;
