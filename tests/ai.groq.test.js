// Tests for the Groq adapter in ai.service.js.
//
// The module-under-test reads GROQ_API_KEY from process.env at import time,
// so each describe block manipulates the env variable before importing the
// module.  Jest ESM module isolation means every test suite that changes env
// vars must import a fresh module instance; we use jest.resetModules() /
// dynamic import for each suite.
//
// What is tested:
//   1. useGroq() selects Groq when GROQ_API_KEY is present.
//   2. Groq success path returns the expected response shape.
//   3. Groq HTTP error (non-200) produces "AI provider request failed".
//   4. Groq timeout (AbortError) produces "AI response timed out".
//   5. Missing GROQ_API_KEY falls back to Ollama path.
//   6. generateAIResponse() interface is unchanged regardless of provider.
//   7. No API key or sensitive request data appears in log output.

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  jest,
  test,
} from "@jest/globals";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const FAKE_GROQ_RESPONSE = {
  choices: [{ message: { content: "Hello from Groq!" } }],
  model: "llama-3.1-8b-instant",
};

const FAKE_OLLAMA_RESPONSE = {
  message: { content: "Hello from Ollama!" },
  model: "llama3.2:3b",
  done: true,
};

/** Minimal mock that returns a 200 JSON response. */
const mockFetchSuccess = (body) =>
  jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => body,
    text: async () => JSON.stringify(body),
  });

/** Mock that returns a non-200 error response. */
const mockFetchError = (status = 500, text = "Internal Server Error") =>
  jest.fn().mockResolvedValue({
    ok: false,
    status,
    json: async () => ({ error: text }),
    text: async () => text,
  });

/** Mock that rejects with AbortError (simulating timeout). */
const mockFetchAbort = () => {
  const err = new Error("The operation was aborted.");
  err.name = "AbortError";
  return jest.fn().mockRejectedValue(err);
};

/** Mock that rejects with a network error. */
const mockFetchNetworkError = () =>
  jest.fn().mockRejectedValue(new Error("ECONNREFUSED"));

// ---------------------------------------------------------------------------
// Suite 1: Groq provider selected when GROQ_API_KEY is set
// ---------------------------------------------------------------------------

describe("provider selection — GROQ_API_KEY present", () => {
  let generateAIResponse;
  let originalFetch;

  beforeAll(async () => {
    originalFetch = global.fetch;
    process.env.GROQ_API_KEY = "gsk_test_key_not_a_real_secret";
    delete process.env.OLLAMA_URL; // ensure we don't accidentally hit Ollama
    // Dynamically import AFTER env is set so the module reads the new value.
    const mod = await import("../src/modules/ai/ai.service.js");
    generateAIResponse = mod.generateAIResponse;
  });

  afterAll(() => {
    global.fetch = originalFetch;
    delete process.env.GROQ_API_KEY;
  });

  test("Groq success: returns response with correct shape", async () => {
    global.fetch = mockFetchSuccess(FAKE_GROQ_RESPONSE);

    const result = await generateAIResponse("Hello");

    expect(result.success).toBe(true);
    expect(result.response).toBe("Hello from Groq!");
    expect(typeof result.model).toBe("string");
  });

  test("Groq success: response field is a non-empty string", async () => {
    global.fetch = mockFetchSuccess(FAKE_GROQ_RESPONSE);

    const result = await generateAIResponse("Test prompt");

    expect(result.response.trim().length).toBeGreaterThan(0);
  });

  test("Groq call receives correct endpoint (never Ollama localhost)", async () => {
    global.fetch = mockFetchSuccess(FAKE_GROQ_RESPONSE);

    await generateAIResponse("check endpoint");

    const calledUrl = global.fetch.mock.calls[0][0];
    expect(calledUrl).toContain("api.groq.com");
    expect(calledUrl).not.toContain("127.0.0.1");
    expect(calledUrl).not.toContain("localhost");
  });

  test("Groq request uses Bearer auth header — key is present but never logged", async () => {
    global.fetch = mockFetchSuccess(FAKE_GROQ_RESPONSE);
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    const logSpy   = jest.spyOn(console, "log").mockImplementation(() => {});

    await generateAIResponse("auth check");

    // The key must be in the Authorization header sent to fetch.
    const headers = global.fetch.mock.calls[0][1].headers;
    expect(headers["Authorization"]).toMatch(/^Bearer /);

    // The key value must NOT appear in any log output.
    const allLogged = [
      ...logSpy.mock.calls.flat(),
      ...errorSpy.mock.calls.flat(),
    ].join(" ");
    expect(allLogged).not.toContain("gsk_test_key_not_a_real_secret");

    errorSpy.mockRestore();
    logSpy.mockRestore();
  });

  test("Groq HTTP error: throws 'AI provider request failed'", async () => {
    global.fetch = mockFetchError(400, "model_not_found");
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    await expect(generateAIResponse("bad request")).rejects.toThrow(
      "AI provider request failed. Please try again."
    );

    errorSpy.mockRestore();
  });

  test("Groq HTTP 429 rate limit: throws 'AI provider request failed'", async () => {
    global.fetch = mockFetchError(429, "rate_limit_exceeded");
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    await expect(generateAIResponse("rate limited")).rejects.toThrow(
      "AI provider request failed. Please try again."
    );

    errorSpy.mockRestore();
  });

  test("Groq timeout (AbortError): throws 'AI response timed out'", async () => {
    global.fetch = mockFetchAbort();
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    await expect(generateAIResponse("slow request")).rejects.toThrow(
      "AI response timed out. Please try again."
    );

    errorSpy.mockRestore();
  });

  test("Groq network error: throws user-facing message without exposing internals", async () => {
    global.fetch = mockFetchNetworkError();
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    const err = await generateAIResponse("network fail").catch((e) => e);

    // Should not expose ECONNREFUSED directly to the user
    expect(err.message).toMatch(/Unable to reach AI service/i);
    expect(err.message).not.toContain("ECONNREFUSED");

    errorSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// Suite 2: Ollama fallback when GROQ_API_KEY is absent
//
// Because useGroq() now reads process.env.GROQ_API_KEY at call time (not at
// module load time), deleting the env var in beforeAll is sufficient to route
// requests through the Ollama path even though the module was already cached
// by Suite 1.
// ---------------------------------------------------------------------------

describe("provider selection — GROQ_API_KEY absent (Ollama fallback)", () => {
  let generateAIResponse;
  let originalFetch;

  beforeAll(async () => {
    originalFetch = global.fetch;
    // Remove the key set by Suite 1. useGroq() reads process.env at call time,
    // so this takes effect immediately on the cached module.
    delete process.env.GROQ_API_KEY;
    process.env.OLLAMA_URL = "http://127.0.0.1:11434";
    const mod = await import("../src/modules/ai/ai.service.js");
    generateAIResponse = mod.generateAIResponse;
  });

  afterAll(() => {
    global.fetch = originalFetch;
    delete process.env.GROQ_API_KEY;
  });

  test("Ollama path: calls 127.0.0.1 (not Groq endpoint)", async () => {
    global.fetch = mockFetchSuccess(FAKE_OLLAMA_RESPONSE);

    await generateAIResponse("local dev prompt");

    const calledUrl = global.fetch.mock.calls[0][0];
    expect(calledUrl).toContain("127.0.0.1");
    expect(calledUrl).not.toContain("api.groq.com");
  });

  test("Ollama path: returns response with correct shape", async () => {
    global.fetch = mockFetchSuccess(FAKE_OLLAMA_RESPONSE);

    const result = await generateAIResponse("ollama test");

    expect(result.success).toBe(true);
    expect(result.response).toBe("Hello from Ollama!");
  });

  test("Ollama ECONNREFUSED: throws Ollama-specific error message", async () => {
    global.fetch = mockFetchNetworkError();
    const errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});

    const err = await generateAIResponse("ollama down").catch((e) => e);

    // The Ollama-specific message must name the solution (run Ollama).
    expect(err.message).toMatch(/Ollama is running/i);
    // Must not expose raw Node.js error codes to the user.
    expect(err.message).not.toContain("ECONNREFUSED");

    errorSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// Suite 3: generateAIResponse() interface contract (provider-agnostic)
// ---------------------------------------------------------------------------

describe("generateAIResponse() interface contract", () => {
  let generateAIResponse;
  let originalFetch;

  beforeAll(async () => {
    originalFetch = global.fetch;
    // Use Groq so we don't need a local Ollama.
    process.env.GROQ_API_KEY = "gsk_interface_test_key";
    const mod = await import("../src/modules/ai/ai.service.js");
    generateAIResponse = mod.generateAIResponse;
  });

  afterAll(() => {
    global.fetch = originalFetch;
    delete process.env.GROQ_API_KEY;
  });

  test("rejects empty prompt", async () => {
    await expect(generateAIResponse("")).rejects.toThrow(
      "A valid prompt is required."
    );
  });

  test("rejects prompt exceeding 2000 characters", async () => {
    const longPrompt = "a".repeat(2001);
    await expect(generateAIResponse(longPrompt)).rejects.toThrow(
      "Prompt cannot exceed 2000 characters."
    );
  });

  test("accepts prompt with RAG context and passes it to provider", async () => {
    global.fetch = mockFetchSuccess(FAKE_GROQ_RESPONSE);

    const result = await generateAIResponse(
      "What is the library policy?",
      [],
      [{ title: "Library Rules", content: "No food allowed." }],
      []
    );

    expect(result.success).toBe(true);

    // The messages sent to fetch must contain the document context.
    const body = JSON.parse(global.fetch.mock.calls[0][1].body);
    const userMsg = body.messages.find((m) => m.role === "user");
    expect(userMsg.content).toContain("Library Rules");
    expect(userMsg.content).toContain("No food allowed.");
  });

  test("accepts prompt with research sources and passes them to provider", async () => {
    global.fetch = mockFetchSuccess(FAKE_GROQ_RESPONSE);

    await generateAIResponse(
      "AI in education",
      [],
      [],
      [{
        title: "AI Study",
        url: "https://example.com/ai",
        content: "AI improves learning outcomes.",
      }]
    );

    const body = JSON.parse(global.fetch.mock.calls[0][1].body);
    const userMsg = body.messages.find((m) => m.role === "user");
    expect(userMsg.content).toContain("AI Study");
    expect(userMsg.content).toContain("https://example.com/ai");
  });

  test("system prompt is always the first message regardless of provider", async () => {
    global.fetch = mockFetchSuccess(FAKE_GROQ_RESPONSE);

    await generateAIResponse("system check");

    const body = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(body.messages[0].role).toBe("system");
    expect(body.messages[0].content).toContain("CampusCare AI");
  });

  test("sanitises conversation history to remove malformed entries", async () => {
    global.fetch = mockFetchSuccess(FAKE_GROQ_RESPONSE);

    const badHistory = [
      { role: "user",      content: "good message" },
      { role: "unknown",   content: "bad role"     },  // filtered out
      { role: "assistant", content: ""              },  // filtered out (empty)
      null,                                             // filtered out
    ];

    await generateAIResponse("history test", badHistory);

    const body = JSON.parse(global.fetch.mock.calls[0][1].body);
    const historyEntries = body.messages.filter(
      (m) => !["system"].includes(m.role) && m.content !== "history test" &&
              !body.messages.find((x) => x.role === "user" && x.content === m.content)
    );
    // Only the valid "good message" entry should survive.
    const badRoleEntry = body.messages.find((m) => m.role === "unknown");
    expect(badRoleEntry).toBeUndefined();
  });
});
