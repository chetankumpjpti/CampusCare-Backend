
const OLLAMA_URL =
  process.env.OLLAMA_URL || "http://127.0.0.1:11434";

const EMBEDDING_MODEL =
  process.env.EMBEDDING_MODEL || "nomic-embed-text";

const EMBEDDING_TIMEOUT = 60000;

const getEmbeddingEndpoint = () => {
  try {
    const url = new URL(OLLAMA_URL);

    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password
    ) {
      throw new Error("Invalid Ollama configuration.");
    }

    return `${url.origin}${url.pathname.replace(/\/+$/, "")}/api/embed`;
  } catch {
    throw new Error("Invalid Ollama URL configuration.");
  }
};

// Generate embedding for text
export const generateEmbedding = async (text) => {
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("Valid text is required for embedding.");
  }

  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    EMBEDDING_TIMEOUT
  );

  try {
    const response = await fetch(getEmbeddingEndpoint(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: EMBEDDING_MODEL,
        input: text.trim(),
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Embedding provider error: ${response.status}`);
    }

    const data = await response.json();
    const embedding = data?.embeddings?.[0];

    if (
      !Array.isArray(embedding) ||
      embedding.length === 0 ||
      !embedding.every(Number.isFinite)
    ) {
      throw new Error("Invalid embedding received from Ollama.");
    }

    return embedding;
  } catch (error) {
    console.error("Embedding Service Error:", error.message);

    if (error.name === "AbortError") {
      throw new Error("Embedding request timed out.");
    }

    throw new Error("Unable to generate text embedding.");
  } finally {
    clearTimeout(timeout);
  }
};
