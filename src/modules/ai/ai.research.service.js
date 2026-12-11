
const TAVILY_API_URL = "https://api.tavily.com/search";

const MAX_RESULTS = 5;
const SEARCH_TIMEOUT = 20000;

export const searchResearchSources = async (query) => {
  if (typeof query !== "string" || !query.trim()) {
    throw new Error("A valid research query is required.");
  }

  const apiKey = process.env.TAVILY_API_KEY;

  if (!apiKey) {
    throw new Error("Tavily API key is not configured.");
  }

  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, SEARCH_TIMEOUT);

  try {
    const response = await fetch(TAVILY_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        api_key: apiKey,
        query: query.trim(),
        search_depth: "basic",
        topic: "general",
        max_results: MAX_RESULTS,
        include_answer: false,
        include_raw_content: false,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errorBody = await response.text();

      console.error("Tavily HTTP Error:", {
        status: response.status,
        body: errorBody.slice(0, 1000),
      });

      throw new Error("Research search provider failed.");
    }

    const data = await response.json();

    const sources = (Array.isArray(data.results) ? data.results : [])
      .filter((item) => {
        if (
          !item ||
          typeof item.title !== "string" ||
          typeof item.url !== "string" ||
          typeof item.content !== "string"
        ) {
          return false;
        }

        try {
          const url = new URL(item.url);

          return (
            ["http:", "https:"].includes(url.protocol) &&
            Boolean(url.hostname)
          );
        } catch {
          return false;
        }
      })
      .slice(0, MAX_RESULTS)
      .map((item) => ({
        title: item.title.trim(),
        url: item.url.trim(),
        content: item.content.trim().slice(0, 1500),
        source: item.url.trim(),
      }))
      .filter(
        (item) =>
          item.title &&
          item.content &&
          item.url
      );

    // Debug logs without exposing the API key
    console.log("========== TAVILY RESEARCH ==========");
    console.log("Query:", query);
    console.log("Sources Found:", sources.length);

    sources.forEach((source, index) => {
      console.log(`[${index + 1}] ${source.title}`);
      console.log("URL:", source.url);
    });

    console.log("=====================================");

    return sources;
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error("Research search timed out.");
    }

    console.error("Research Search Error:", error.message);

    throw error;
  } finally {
    clearTimeout(timeout);
  }
};
