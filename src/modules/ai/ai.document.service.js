
import { createRequire } from "module";
import mammoth from "mammoth";

import AIKnowledge from "./ai.knowledge.model.js";
import { generateEmbedding } from "./ai.embedding.service.js";
import { splitTextIntoChunks } from "./ai.chunk.service.js";

const require = createRequire(import.meta.url);
const pdfParse = require("pdf-parse/lib/pdf-parse.js");

const MAX_DOCUMENT_SIZE = 10 * 1024 * 1024;
const MAX_DOCUMENT_CHARACTERS = 100000;
const MAX_CHUNKS = 100;

// Extract text from uploaded PDF or DOCX
const extractDocumentText = async (buffer, mimeType) => {
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    throw new Error("Invalid document file.");
  }

  if (mimeType === "application/pdf") {
    const result = await pdfParse(buffer);
    return result.text || "";
  }

  if (
    mimeType ===
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    const result = await mammoth.extractRawText({ buffer });
    return result.value || "";
  }

  throw new Error("Only PDF and DOCX documents are supported.");
};

// Process and save college knowledge document
export const processKnowledgeDocument = async ({
  buffer,
  originalName,
  mimeType,
  title,
  collegeId,
  uploadedBy,
}) => {
  if (!buffer || buffer.length > MAX_DOCUMENT_SIZE) {
    throw new Error("Document size cannot exceed 10 MB.");
  }

  const allowedTypes = [
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ];

  if (!allowedTypes.includes(mimeType)) {
    throw new Error("Only PDF and DOCX files are supported.");
  }

  let knowledgeDocument;

  try {
    const extractedText = await extractDocumentText(
      buffer,
      mimeType
    );

    const content = extractedText.trim();

    if (!content) {
      throw new Error("No readable text found in document.");
    }

    if (content.length > MAX_DOCUMENT_CHARACTERS) {
      throw new Error("Document text exceeds the allowed limit.");
    }

    const chunks = splitTextIntoChunks(content);

    if (chunks.length > MAX_CHUNKS) {
      throw new Error("Document contains too many text sections.");
    }

    knowledgeDocument = await AIKnowledge.create({
      collegeId,
      title,
      originalName,
      mimeType,
      content,
      uploadedBy,
      status: "processing",
      chunks: [],
    });

    const embeddedChunks = [];

    for (const chunk of chunks) {
      const embedding = await generateEmbedding(chunk.content);

      embeddedChunks.push({
        content: chunk.content,
        embedding,
        chunkIndex: chunk.chunkIndex,
      });
    }

    knowledgeDocument.chunks = embeddedChunks;
    knowledgeDocument.status = "active";

    await knowledgeDocument.save();

    return knowledgeDocument;

  } catch (error) {
    if (knowledgeDocument) {
      knowledgeDocument.status = "failed";
      knowledgeDocument.chunks = [];

      await knowledgeDocument.save().catch(() => {});
    }

    throw error;
  }
};
