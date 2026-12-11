
import mongoose from "mongoose";

import AIKnowledge from "./ai.knowledge.model.js";

import {
  processKnowledgeDocument,
} from "./ai.document.service.js";

// Upload college knowledge document
export const uploadKnowledgeDocument = async (req, res) => {
  try {
    const { title } = req.body;

    if (!req.file) {
      return res.status(400).json({
        success: false,
        message: "Please select a PDF or DOCX document.",
      });
    }

    if (
      typeof title !== "string" ||
      !title.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Document title is required.",
      });
    }

    if (title.trim().length > 200) {
      return res.status(400).json({
        success: false,
        message: "Document title cannot exceed 200 characters.",
      });
    }

    const collegeId = req.tenantId;
    const uploadedBy = req.user.userId;

    const document = await processKnowledgeDocument({
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      title: title.trim(),
      collegeId,
      uploadedBy,
    });

    return res.status(201).json({
      success: true,
      message: "Knowledge document uploaded and processed successfully.",
      data: {
        id: document._id,
        title: document.title,
        originalName: document.originalName,
        status: document.status,
        totalChunks: document.chunks.length,
        createdAt: document.createdAt,
      },
    });

  } catch (error) {
    console.error("Knowledge Upload Error:", error.message);

    return res.status(500).json({
      success: false,
      message: error.message || "Unable to process knowledge document.",
    });
  }
};

// Get college knowledge documents
export const getKnowledgeDocuments = async (req, res) => {
  try {
    const documents = await AIKnowledge.find({
      collegeId: req.tenantId,
    })
      .select("-content -chunks.embedding -chunks.content")
      .populate("uploadedBy", "name email")
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      success: true,
      message: "Knowledge documents fetched successfully.",
      data: documents,
    });

  } catch (error) {
    console.error("Knowledge Fetch Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch knowledge documents.",
    });
  }
};

// Delete college knowledge document
export const deleteKnowledgeDocument = async (req, res) => {
  try {
    const { documentId } = req.params;

    if (!mongoose.isValidObjectId(documentId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid document ID.",
      });
    }

    const document = await AIKnowledge.findOneAndDelete({
      _id: documentId,
      collegeId: req.tenantId,
    });

    if (!document) {
      return res.status(404).json({
        success: false,
        message: "Knowledge document not found.",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Knowledge document deleted successfully.",
    });

  } catch (error) {
    console.error("Knowledge Delete Error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Unable to delete knowledge document.",
    });
  }
};
