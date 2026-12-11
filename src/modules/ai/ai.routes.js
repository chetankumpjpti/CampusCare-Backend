
import express from "express";
import multer from "multer";

import {
  chatWithAI,
  getMyChats,
  getMyChatById,
  deleteMyChat,
} from "./ai.controller.js";

import {
  uploadKnowledgeDocument,
  getKnowledgeDocuments,
  deleteKnowledgeDocument,
} from "./ai.knowledge.controller.js";

import { authenticateUser } from "../../middlewares/auth.middleware.js";
import { requireCollegeTenant } from "../../middlewares/tenant.middleware.js";
import { authorizeRoles } from "../../middlewares/role.middleware.js";
import { doubleCsrfProtection } from "../../middlewares/csrf.middleware.js";

const router = express.Router();

// Multer configuration
const storage = multer.memoryStorage();

const upload = multer({
  storage,
  limits: {
    fileSize: 10 * 1024 * 1024,
    files: 1,
  },
  fileFilter: (req, file, cb) => {
  console.log("UPLOAD FILE DETAILS:", {
    originalname: file.originalname,
    mimetype: file.mimetype,
  });

  const fileName = file.originalname.toLowerCase();

  const isAllowed =
    fileName.endsWith(".pdf") ||
    fileName.endsWith(".docx");

  if (!isAllowed) {
    return cb(
      new Error("Only PDF and DOCX files are allowed.")
    );
  }

  cb(null, true);
},
});

// All AI routes require authentication and college access
router.use(authenticateUser, requireCollegeTenant);

// Chat routes
router.post("/chat", doubleCsrfProtection, chatWithAI);
router.get("/chats", getMyChats);
router.get("/chats/:chatId", getMyChatById);
router.delete("/chats/:chatId", doubleCsrfProtection, deleteMyChat);

// Knowledge document routes - College Admin only
router.get(
  "/knowledge",
  authorizeRoles("college_admin"),
  getKnowledgeDocuments
);

router.post(
  "/knowledge",
  authorizeRoles("college_admin"),
  doubleCsrfProtection,
  upload.single("document"),
  uploadKnowledgeDocument
);

router.delete(
  "/knowledge/:documentId",
  authorizeRoles("college_admin"),
  doubleCsrfProtection,
  deleteKnowledgeDocument
);

export default router;
