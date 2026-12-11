
const CHUNK_SIZE = 1000;
const CHUNK_OVERLAP = 150;

// Normalize extracted document text
export const normalizeDocumentText = (text) => {
  if (typeof text !== "string") {
    throw new Error("Invalid document text.");
  }

  return text
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
};

// Split document text into overlapping chunks
export const splitTextIntoChunks = (text) => {
  const cleanText = normalizeDocumentText(text);

  if (!cleanText) {
    throw new Error("Document contains no readable text.");
  }

  const chunks = [];

  let start = 0;

  while (start < cleanText.length) {
    let end = Math.min(
      start + CHUNK_SIZE,
      cleanText.length
    );

    // Prefer breaking at a word boundary
    if (end < cleanText.length) {
      const boundary = cleanText.lastIndexOf(" ", end);

      if (boundary > start + CHUNK_SIZE * 0.7) {
        end = boundary;
      }
    }

    const content = cleanText.slice(start, end).trim();

    if (content) {
      chunks.push({
        content,
        chunkIndex: chunks.length,
      });
    }

    if (end >= cleanText.length) {
      break;
    }

    start = Math.max(end - CHUNK_OVERLAP, start + 1);
  }

  return chunks;
};
