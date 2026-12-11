import AIKnowledge from "./ai.knowledge.model.js";
import { generateEmbedding } from "./ai.embedding.service.js";

const MAX_RESULTS = 5;
const MIN_SIMILARITY = 0.35;

// Calculate cosine similarity between two vectors
const cosineSimilarity = (vectorA, vectorB) => {
  if (
    !Array.isArray(vectorA) ||
    !Array.isArray(vectorB) ||
    vectorA.length !== vectorB.length ||
    vectorA.length === 0
  ) {
    return 0;
  }

  let dotProduct = 0;
  let magnitudeA = 0;
  let magnitudeB = 0;

  for (let i = 0; i < vectorA.length; i++) {
    dotProduct += vectorA[i] * vectorB[i];
    magnitudeA += vectorA[i] ** 2;
    magnitudeB += vectorB[i] ** 2;
  }

  if (magnitudeA === 0 || magnitudeB === 0) {
    return 0;
  }

  return (
    dotProduct /
    (Math.sqrt(magnitudeA) * Math.sqrt(magnitudeB))
  );
};

// Retrieve relevant college knowledge
export const retrieveRelevantKnowledge = async (
  question,
  collegeId
) => {
  if (!question?.trim() || !collegeId) {
    return [];
  }

  const questionEmbedding = await generateEmbedding(question);

  const documents = await AIKnowledge.find({
    collegeId,
    status: "active",
  })
    .select("title chunks")
    .lean();

  if (!documents.length) {
    return [];
  }

  const results = [];

  for (const document of documents) {
    for (const chunk of document.chunks || []) {
      const similarity = cosineSimilarity(
        questionEmbedding,
        chunk.embedding
      );

      if (similarity >= MIN_SIMILARITY) {
        results.push({
          title: document.title,
          content: chunk.content,
          similarity,
        });
      }
    }
  }

  return results
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, MAX_RESULTS);
};